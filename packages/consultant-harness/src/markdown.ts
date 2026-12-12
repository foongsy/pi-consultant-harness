/**
 * Markdown body for a record: YAML frontmatter is separate, and level-2-or-any
 * column-0 ATX headings are sections. Text inside a column-0 fence stays in the
 * current section, so a later edit does not split user prose on a sample heading.
 */

import type { Result } from "./result.ts";

/** One ATX section. `heading` and `body` keep the user's original text. */
export interface MarkdownSection {
	level: number;
	title: string;
	heading: string;
	/** Newline sequence that ended the heading line. Empty when the heading was the last line. */
	headingNewline: string;
	body: string;
}

/** Prose before the first heading, then sections in order. */
export interface MarkdownBody {
	preamble: string;
	sections: MarkdownSection[];
}

interface KeptLine {
	text: string;
	newline: string;
}

/** Split a Markdown file into frontmatter YAML (without the `---` markers) and the body that follows. */
export function splitFrontmatter(content: string): Result<{ yaml: string | undefined; body: string }> {
	const source = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
	if (!source.startsWith("---")) return { ok: true, value: { yaml: undefined, body: source } };
	const newline = source.indexOf("\n");
	if (newline === -1) {
		return { ok: false, issues: [{ path: "frontmatter", message: "unterminated frontmatter" }] };
	}
	const opening = source.slice(0, newline).replace(/\r$/, "");
	if (!/^---[ \t]*$/.test(opening)) {
		return { ok: false, issues: [{ path: "frontmatter", message: "opening frontmatter marker must be ---" }] };
	}
	const rest = source.slice(newline + 1);
	const match = /\n---[ \t]*(?:\r?\n|$)/.exec(rest);
	if (!match) {
		return { ok: false, issues: [{ path: "frontmatter", message: "unterminated frontmatter" }] };
	}
	const yaml = rest.slice(0, match.index).replace(/\r/g, "");
	const body = rest.slice(match.index + match[0].length);
	return { ok: true, value: { yaml, body } };
}

/** Join frontmatter YAML and a markdown body. `yaml` may be empty. The body is appended unchanged. */
export function composeMarkdown(yaml: string, body: string): string {
	const frontmatter = yaml.length === 0 || yaml.endsWith("\n") ? yaml : `${yaml}\n`;
	return `---\n${frontmatter}---\n${body}`;
}

/** Parse a markdown body into a preamble and ordered sections. Reconstruction is exact. */
export function parseMarkdownBody(body: string): MarkdownBody {
	const lines = splitKeptNewlines(body);
	let fence: { char: "`" | "~"; length: number } | undefined;
	let preamble = "";
	const sections: MarkdownSection[] = [];
	let current: MarkdownSection | undefined;
	for (const line of lines) {
		if (fence) {
			append(line);
			if (isClosingFence(line.text, fence.char, fence.length)) fence = undefined;
			continue;
		}
		const opened = openFence(line.text);
		if (opened) {
			fence = opened;
			append(line);
			continue;
		}
		const heading = parseHeading(line.text);
		if (heading) {
			current = { ...heading, headingNewline: line.newline, body: "" };
			sections.push(current);
			continue;
		}
		append(line);
	}
	return { preamble, sections };

	function append(line: KeptLine): void {
		const chunk = line.text + line.newline;
		if (current) current.body += chunk;
		else preamble += chunk;
	}
}

/** Rebuild a body from {@link parseMarkdownBody}. */
export function serializeMarkdownBody(body: MarkdownBody): string {
	let out = body.preamble;
	for (const section of body.sections) {
		if (out.length > 0 && !endsWithNewline(out)) out += section.headingNewline || "\n";
		out += section.heading + section.headingNewline + section.body;
	}
	return out;
}

/** The section with this exact title, if the body has one. */
export function findSection(body: MarkdownBody, title: string): MarkdownSection | undefined {
	for (const section of body.sections) {
		if (section.title === title) return section;
	}
	return undefined;
}

/**
 * Replace the body of a section, or append a new one.
 * Other sections and the preamble stay as they were.
 */
export function upsertSection(body: MarkdownBody, title: string, content: string, level = 2): MarkdownBody {
	if (level < 1 || level > 6) throw new Error(`heading level must be 1 to 6, got ${level}`);
	const index = body.sections.findIndex((section) => section.title === title);
	if (index !== -1) {
		const sections = body.sections.map((section, sectionIndex) => {
			if (sectionIndex !== index) return section;
			const followed = sectionIndex < body.sections.length - 1;
			const next = followed && !endsWithNewline(content) ? `${content}\n` : content;
			return { ...section, body: next };
		});
		return { preamble: body.preamble, sections };
	}
	const sections = body.sections.map((section) => section);
	let preamble = body.preamble;
	if (sections.length === 0) {
		if (preamble.length > 0 && !endsWithNewline(preamble)) preamble += "\n";
	} else {
		const last = sections[sections.length - 1];
		if (last && !endsWithNewline(last.body)) {
			sections[sections.length - 1] = { ...last, body: `${last.body}\n` };
		}
	}
	const stored = endsWithNewline(content) ? content : `${content}\n`;
	sections.push({
		level,
		title,
		heading: `${"#".repeat(level)} ${title}`,
		headingNewline: "\n",
		body: stored,
	});
	return { preamble, sections };
}

function splitKeptNewlines(body: string): KeptLine[] {
	if (body.length === 0) return [];
	const lines: KeptLine[] = [];
	let start = 0;
	let index = 0;
	while (index < body.length) {
		const char = body[index];
		if (char === "\r") {
			const paired = body[index + 1] === "\n";
			lines.push({ text: body.slice(start, index), newline: paired ? "\r\n" : "\r" });
			index += paired ? 2 : 1;
			start = index;
			continue;
		}
		if (char === "\n") {
			lines.push({ text: body.slice(start, index), newline: "\n" });
			index += 1;
			start = index;
			continue;
		}
		index += 1;
	}
	if (start < body.length) lines.push({ text: body.slice(start), newline: "" });
	return lines;
}

function parseHeading(text: string): { level: number; title: string; heading: string } | undefined {
	let index = 0;
	while (index < text.length && text[index] === "#") index += 1;
	if (index === 0 || index > 6) return undefined;
	const marker = text[index];
	if (marker !== " " && marker !== "\t") return undefined;
	const title = text.slice(index + 1).trim();
	if (title.length === 0) return undefined;
	return { level: index, title, heading: text };
}

function openFence(text: string): { char: "`" | "~"; length: number } | undefined {
	const char = text[0];
	if (char !== "`" && char !== "~") return undefined;
	let length = 0;
	while (length < text.length && text[length] === char) length += 1;
	if (length < 3) return undefined;
	return { char, length };
}

function isClosingFence(text: string, char: "`" | "~", length: number): boolean {
	let index = 0;
	while (index < text.length && text[index] === char) index += 1;
	if (index < length) return false;
	for (; index < text.length; index++) {
		const charAt = text[index];
		if (charAt !== " " && charAt !== "\t") return false;
	}
	return true;
}

function endsWithNewline(value: string): boolean {
	return value.endsWith("\n") || value.endsWith("\r");
}
