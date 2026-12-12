/**
 * Client-facing proposal export.
 * Markdown drops frontmatter. HTML escapes every dynamic character and loads nothing from the network.
 */

import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import { type MarkdownBody, serializeMarkdownBody } from "./markdown.ts";
import { PROPOSAL_REVIEW_SECTION, type ProposalDocument } from "./proposal.ts";

/** `client` omits red-team notes. `internal` keeps them. */
export type ProposalExportScope = "client" | "internal";

/** Which files to write. */
export type ProposalExportFormat = "md" | "html" | "both";

/** A written export, or why the path was refused. */
export type ProposalExportWrite = { ok: true; paths: string[] } | { ok: false; message: string };

/** Markdown with no frontmatter. Red-team notes are omitted unless `scope` is `internal`. */
export function renderProposalMarkdown(document: ProposalDocument, scope: ProposalExportScope): string {
	const body: MarkdownBody = {
		preamble: document.body.preamble,
		sections:
			scope === "internal"
				? document.body.sections
				: document.body.sections.filter((section) => section.title !== PROPOSAL_REVIEW_SECTION),
	};
	return serializeMarkdownBody(body);
}

/** A standalone HTML document. User text is escaped. The stylesheet is inline and has no external URLs. */
export function renderProposalHtml(title: string, markdown: string): string {
	const heading = title.trim().length > 0 ? title.trim() : "Proposal";
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(heading)}</title>
<style>
${PROPOSAL_CSS}
</style>
</head>
<body>
<article>
${renderMarkdown(markdown)}
</article>
</body>
</html>
`;
}

/** Write the export under `root`. `out` is a file or a directory, resolved from the workspace. */
export function writeProposalExport(
	root: string,
	document: ProposalDocument,
	format: ProposalExportFormat,
	scope: ProposalExportScope,
	out?: string,
): ProposalExportWrite {
	const targets = exportTargets(root, document.id, format, out);
	if (!targets.ok) return targets;
	const source = resolve(join(root, "proposals", `${document.id}.md`));
	if (targets.md !== undefined && resolve(targets.md) === source) {
		return {
			ok: false,
			message: "Refusing to overwrite the proposal record. Pass --out to a different path.",
		};
	}
	const markdown = renderProposalMarkdown(document, scope);
	const paths: string[] = [];
	try {
		if (targets.md !== undefined) {
			writeText(targets.md, markdown.endsWith("\n") ? markdown : `${markdown}\n`);
			paths.push(targets.md);
		}
		if (targets.html !== undefined) {
			writeText(targets.html, renderProposalHtml(document.title, markdown));
			paths.push(targets.html);
		}
	} catch (error) {
		return { ok: false, message: error instanceof Error ? error.message : "Could not write the export." };
	}
	return { ok: true, paths };
}

const PROPOSAL_CSS = `body {
  margin: 0;
  background: #f4f1ea;
  color: #1c1915;
  font-family: Georgia, "Iowan Old Style", Palatino, "Palatino Linotype", "Times New Roman", serif;
  line-height: 1.5;
}
article {
  max-width: 42rem;
  margin: 2rem auto;
  padding: 2.5rem 2.75rem;
  background: #fff;
}
h1, h2, h3, h4, h5, h6 {
  font-family: Palatino, "Palatino Linotype", Georgia, serif;
  line-height: 1.25;
  break-after: avoid;
}
h1 { font-size: 1.8rem; margin: 0 0 1rem; }
h2 { font-size: 1.25rem; margin: 1.6rem 0 0.5rem; border-bottom: 1px solid #e4dfd4; padding-bottom: 0.2rem; }
p { margin: 0.6rem 0; }
ul, ol { margin: 0.4rem 0 0.8rem; padding-left: 1.3rem; }
li { margin: 0.2rem 0; }
code, pre {
  font-family: ui-monospace, "Cascadia Code", Menlo, Consolas, monospace;
  font-size: 0.92em;
}
code { background: #f6f3ec; padding: 0.05em 0.3em; }
pre { background: #f6f3ec; padding: 0.8rem 1rem; overflow: auto; }
pre code { background: transparent; padding: 0; }
@media print {
  body { background: #fff; }
  article { margin: 0; max-width: none; padding: 0; }
  p, li, pre { break-inside: avoid; }
  @page { margin: 18mm; }
}`;

function exportTargets(
	root: string,
	id: string,
	format: ProposalExportFormat,
	out: string | undefined,
): { ok: true; md?: string; html?: string } | { ok: false; message: string } {
	if (out === undefined) return { ok: true, ...filesIn(join(root, "exports"), id, format) };
	const absolute = isAbsolute(out) ? out : join(root, out);
	if (out.endsWith("/") || out.endsWith("\\")) return { ok: true, ...filesIn(absolute, id, format) };
	if (existsSync(absolute)) {
		try {
			if (statSync(absolute).isDirectory()) return { ok: true, ...filesIn(absolute, id, format) };
		} catch (error) {
			return { ok: false, message: error instanceof Error ? error.message : "Could not read the output path." };
		}
	}
	const extension = extname(absolute).toLowerCase();
	if (extension.length === 0) return { ok: true, ...filesIn(absolute, id, format) };
	if (format === "md") return { ok: true, md: absolute };
	if (format === "html") return { ok: true, html: absolute };
	if (extension === ".html") return { ok: true, html: absolute, md: `${absolute.slice(0, -".html".length)}.md` };
	if (extension === ".md") return { ok: true, md: absolute, html: `${absolute.slice(0, -".md".length)}.html` };
	return { ok: true, md: `${absolute}.md`, html: `${absolute}.html` };
}

function filesIn(directory: string, id: string, format: ProposalExportFormat): { md?: string; html?: string } {
	const targets: { md?: string; html?: string } = {};
	if (format === "md" || format === "both") targets.md = join(directory, `${id}.md`);
	if (format === "html" || format === "both") targets.html = join(directory, `${id}.html`);
	return targets;
}

function writeText(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text, "utf8");
}

function renderMarkdown(markdown: string): string {
	const lines = markdown.split(/\r?\n/);
	const html: string[] = [];
	let index = 0;
	while (index < lines.length) {
		const line = lines[index] ?? "";
		if (line.trim().length === 0) {
			index += 1;
			continue;
		}
		const fence = openFence(line);
		if (fence) {
			const collected: string[] = [];
			index += 1;
			while (index < lines.length && !closesFence(lines[index] ?? "", fence)) {
				collected.push(lines[index] ?? "");
				index += 1;
			}
			if (index < lines.length) index += 1;
			html.push(`<pre><code>${escapeHtml(collected.join("\n"))}</code></pre>`);
			continue;
		}
		const heading = parseHeading(line);
		if (heading) {
			html.push(`<h${heading.level}>${inline(heading.text)}</h${heading.level}>`);
			index += 1;
			continue;
		}
		if (isBullet(line)) {
			const items: string[] = [];
			while (index < lines.length && isBullet(lines[index] ?? "")) {
				items.push(inline((lines[index] ?? "").replace(/^[-*][ \t]+/, "")));
				index += 1;
			}
			html.push(`<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`);
			continue;
		}
		if (isOrdered(line)) {
			const items: string[] = [];
			while (index < lines.length && isOrdered(lines[index] ?? "")) {
				items.push(inline((lines[index] ?? "").replace(/^\d+\.[ \t]+/, "")));
				index += 1;
			}
			html.push(`<ol>${items.map((item) => `<li>${item}</li>`).join("")}</ol>`);
			continue;
		}
		const paragraph = [line];
		index += 1;
		while (index < lines.length && continuesParagraph(lines[index] ?? "")) {
			paragraph.push(lines[index] ?? "");
			index += 1;
		}
		html.push(`<p>${inline(paragraph.join(" "))}</p>`);
	}
	return html.join("\n");
}

function inline(raw: string): string {
	const parts: string[] = [];
	const pattern = /`([^`]*)`/g;
	let last = 0;
	for (const match of raw.matchAll(pattern)) {
		const start = match.index ?? last;
		parts.push(emphasis(escapeHtml(raw.slice(last, start))));
		parts.push(`<code>${escapeHtml(match[1] ?? "")}</code>`);
		last = start + match[0].length;
	}
	parts.push(emphasis(escapeHtml(raw.slice(last))));
	return parts.join("");
}

function emphasis(escaped: string): string {
	const bold = escaped.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
	return bold.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
}

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function parseHeading(line: string): { level: number; text: string } | undefined {
	let level = 0;
	while (level < line.length && line[level] === "#") level += 1;
	if (level === 0 || level > 6) return undefined;
	const marker = line[level];
	if (marker !== " " && marker !== "\t") return undefined;
	const text = line.slice(level + 1).trim();
	if (text.length === 0) return undefined;
	return { level, text };
}

function isBullet(line: string): boolean {
	return /^[-*][ \t]+\S/.test(line);
}

function isOrdered(line: string): boolean {
	return /^\d+\.[ \t]+\S/.test(line);
}

function continuesParagraph(line: string): boolean {
	if (line.trim().length === 0) return false;
	if (openFence(line) || parseHeading(line) || isBullet(line) || isOrdered(line)) return false;
	return true;
}

function openFence(line: string): { char: "`" | "~"; length: number } | undefined {
	const char = line[0];
	if (char !== "`" && char !== "~") return undefined;
	let length = 0;
	while (length < line.length && line[length] === char) length += 1;
	if (length < 3) return undefined;
	return { char, length };
}

function closesFence(line: string, fence: { char: "`" | "~"; length: number }): boolean {
	let index = 0;
	while (index < line.length && line[index] === fence.char) index += 1;
	if (index < fence.length) return false;
	for (; index < line.length; index++) {
		const char = line[index];
		if (char !== " " && char !== "\t") return false;
	}
	return true;
}
