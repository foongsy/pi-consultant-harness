import { describe, expect, it } from "vitest";
import {
	composeMarkdown,
	parseMarkdownBody,
	serializeMarkdownBody,
	splitFrontmatter,
	upsertSection,
} from "../src/markdown.ts";

const fenced = `# Intro

## One

Before the sample.

\`\`\`
## not a heading
still one
\`\`\`

## Two

After.
`;

describe("markdown frontmatter and sections", () => {
	it("returns the whole file when frontmatter is absent", () => {
		const split = splitFrontmatter("# Hello\n\nProse\n");
		expect(split).toEqual({ ok: true, value: { yaml: undefined, body: "# Hello\n\nProse\n" } });
	});

	it("reports unterminated frontmatter", () => {
		const split = splitFrontmatter("---\nkind: client\n");
		expect(split.ok).toBe(false);
		if (!split.ok) expect(split.issues[0]?.message).toContain("unterminated");
	});

	it("keeps the body byte for byte, including CRLF", () => {
		const body = "\r\n# Title\r\n\r\nLine one.\r\n";
		const file = composeMarkdown("kind: client\n", body);
		const split = splitFrontmatter(file);
		expect(split.ok).toBe(true);
		if (!split.ok) return;
		expect(split.value.body).toBe(body);
		expect(serializeMarkdownBody(parseMarkdownBody(split.value.body))).toBe(body);
	});

	it("round-trips a fenced sample that contains a heading", () => {
		expect(serializeMarkdownBody(parseMarkdownBody(fenced))).toBe(fenced);
		const parsed = parseMarkdownBody(fenced);
		expect(parsed.sections.map((section) => section.title)).toEqual(["Intro", "One", "Two"]);
	});

	it("replaces one section and leaves the others untouched", () => {
		const parsed = parseMarkdownBody(fenced);
		const updated = upsertSection(parsed, "Two", "Replaced ending.\n");
		expect(updated.preamble).toBe(parsed.preamble);
		expect(updated.sections[0]).toBe(parsed.sections[0]);
		expect(updated.sections[1]).toBe(parsed.sections[1]);
		expect(updated.sections[2]?.body).toBe("Replaced ending.\n");
		const serialized = serializeMarkdownBody(updated);
		expect(serialized).toContain("## not a heading");
		expect(serialized).toContain("Before the sample.");
		expect(serialized).toContain("Replaced ending.");
		expect(serialized).not.toContain("After.");
	});
});
