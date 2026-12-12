/**
 * Block YAML subset for record frontmatter.
 * File text is untrusted: every node is tagged before a record parser reads it.
 * Supported: mappings, sequences, plain and quoted scalars, literal and folded blocks, flow sequences, and `{}` / `[]`.
 * Not supported: anchors, tags, flow mappings other than `{}`, and comment preservation.
 */

import type { Result } from "./result.ts";

/** One mapping entry, in source order. */
export interface YamlEntry {
	key: string;
	value: YamlNode;
}

/** A YAML value produced by {@link parseYaml}. */
export type YamlNode =
	| { kind: "null" }
	| { kind: "boolean"; value: boolean }
	| { kind: "number"; value: number }
	| { kind: "string"; value: string }
	| { kind: "sequence"; items: YamlNode[] }
	| { kind: "mapping"; entries: YamlEntry[] };

interface Line {
	number: number;
	indent: number;
	text: string;
	raw: string;
	blank: boolean;
}

interface Parsed {
	node: YamlNode;
	index: number;
}

/** Parser failure that stays inside this module and becomes a {@link Result}. */
class YamlParseError extends Error {
	readonly line: number;

	constructor(line: number, message: string) {
		super(message);
		this.name = "YamlParseError";
		this.line = line;
	}
}

const MAX_DEPTH = 32;

/** Parse a YAML document into a tagged node. Empty input is an empty mapping. */
export function parseYaml(source: string): Result<YamlNode> {
	try {
		const lines = lex(source);
		let index = skipIgnorable(lines, 0);
		if (index >= lines.length) return { ok: true, value: { kind: "mapping", entries: [] } };
		const line = lines[index];
		if (!line) return { ok: true, value: { kind: "mapping", entries: [] } };
		if (line.indent !== 0) throw new YamlParseError(line.number, "document content cannot be indented");
		const parsed = parseNode(lines, index, 0, 0);
		index = skipIgnorable(lines, parsed.index);
		if (index < lines.length) {
			const extra = lines[index];
			throw new YamlParseError(extra?.number ?? 1, "unexpected content after the document");
		}
		return { ok: true, value: parsed.node };
	} catch (error) {
		if (error instanceof YamlParseError) {
			return { ok: false, issues: [{ path: "frontmatter", message: `line ${error.line}: ${error.message}` }] };
		}
		throw error;
	}
}

/** Serialize a node to block YAML. The result ends with a newline when it is non-empty. */
export function stringifyYaml(node: YamlNode): string {
	switch (node.kind) {
		case "mapping":
			return node.entries.length === 0 ? "" : emitMapping(node, 0);
		case "sequence":
			return emitSequence(node, 0);
		case "null":
		case "boolean":
		case "number":
		case "string":
			return `${emitScalar(node)}\n`;
	}
}

/** First entry with this key, if any. */
export function mappingValue(entries: readonly YamlEntry[], key: string): YamlNode | undefined {
	for (const entry of entries) {
		if (entry.key === key) return entry.value;
	}
	return undefined;
}

function lex(source: string): Line[] {
	const normalized = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
	const parts = normalized.split("\n");
	if (normalized.endsWith("\n")) parts.pop();
	const lines: Line[] = [];
	for (let index = 0; index < parts.length; index++) {
		const raw = parts[index] ?? "";
		const tab = raw.indexOf("\t");
		const first = firstNonSpace(raw);
		if (tab !== -1 && (first === -1 || tab < first)) {
			throw new YamlParseError(index + 1, "tabs are not allowed in indentation");
		}
		const indent = first === -1 ? 0 : first;
		const text = first === -1 ? "" : raw.slice(first).trimEnd();
		lines.push({ number: index + 1, indent, text, raw, blank: first === -1 });
	}
	return lines;
}

function firstNonSpace(value: string): number {
	for (let index = 0; index < value.length; index++) {
		const char = value[index];
		if (char !== " " && char !== "\t") return index;
	}
	return -1;
}

function skipIgnorable(lines: readonly Line[], index: number): number {
	let cursor = index;
	while (cursor < lines.length) {
		const line = lines[cursor];
		if (!line || (!line.blank && !line.text.startsWith("#"))) break;
		cursor += 1;
	}
	return cursor;
}

function parseNode(lines: readonly Line[], index: number, indent: number, depth: number): Parsed {
	assertDepth(depth, lines[index]?.number ?? 1);
	const cursor = skipIgnorable(lines, index);
	const line = lines[cursor];
	if (!line) throw new YamlParseError(lines[lines.length - 1]?.number ?? 1, "expected a value");
	if (line.indent < indent) throw new YamlParseError(line.number, "expected a nested value");
	if (isSequenceItem(line.text)) return parseSequence(lines, cursor, line.indent, depth);
	if (isMappingEntry(line.text)) return parseMapping(lines, cursor, line.indent, depth);
	throw new YamlParseError(line.number, "expected a mapping or a sequence");
}

function parseMapping(
	lines: readonly Line[],
	index: number,
	indent: number,
	depth: number,
	pending?: { text: string; number: number },
): Parsed {
	assertDepth(depth, lines[index]?.number ?? pending?.number ?? 1);
	const entries: YamlEntry[] = [];
	const seen = new Set<string>();
	let cursor = index;
	const consume = (text: string, lineNumber: number, nextIndex: number): number => {
		const split = splitKey(text, lineNumber);
		if (seen.has(split.key)) throw new YamlParseError(lineNumber, `duplicate key ${split.key}`);
		seen.add(split.key);
		const parsed = parseValue(lines, nextIndex, indent, split.rest, lineNumber, depth);
		entries.push({ key: split.key, value: parsed.node });
		return parsed.index;
	};
	if (pending) cursor = consume(pending.text, pending.number, cursor);
	while (cursor < lines.length) {
		cursor = skipIgnorable(lines, cursor);
		if (cursor >= lines.length) break;
		const line = lines[cursor];
		if (!line || line.blank) break;
		if (line.indent < indent) break;
		if (line.indent > indent) throw new YamlParseError(line.number, "unexpected indented line");
		if (!isMappingEntry(line.text)) break;
		cursor = consume(line.text, line.number, cursor + 1);
	}
	return { node: { kind: "mapping", entries }, index: cursor };
}

function parseSequence(lines: readonly Line[], index: number, indent: number, depth: number): Parsed {
	assertDepth(depth, lines[index]?.number ?? 1);
	const items: YamlNode[] = [];
	let cursor = index;
	while (cursor < lines.length) {
		cursor = skipIgnorable(lines, cursor);
		if (cursor >= lines.length) break;
		const line = lines[cursor];
		if (!line || line.blank) break;
		if (line.indent < indent) break;
		if (line.indent > indent) throw new YamlParseError(line.number, "unexpected indented line");
		if (!isSequenceItem(line.text)) break;
		const rest = sequenceRest(line);
		cursor += 1;
		const parsed = parseSequenceValue(lines, cursor, line, rest, depth);
		items.push(parsed.node);
		cursor = parsed.index;
	}
	return { node: { kind: "sequence", items }, index: cursor };
}

function parseSequenceValue(lines: readonly Line[], index: number, line: Line, rest: string, depth: number): Parsed {
	if (rest === "") {
		const next = skipIgnorable(lines, index);
		const nested = lines[next];
		if (!nested || nested.indent <= line.indent) return { node: { kind: "null" }, index };
		return parseNode(lines, next, nested.indent, depth + 1);
	}
	if (rest.startsWith("|") || rest.startsWith(">")) return parseBlock(lines, index, line.indent, rest, line.number);
	if (isMappingEntry(rest)) {
		const keyColumn = mappingKeyColumn(line);
		return parseMapping(lines, index, keyColumn, depth + 1, { text: rest, number: line.number });
	}
	return { node: parseScalarToken(rest, line.number), index };
}

function parseValue(
	lines: readonly Line[],
	index: number,
	keyIndent: number,
	rest: string,
	lineNumber: number,
	depth: number,
): Parsed {
	if (rest === "") {
		const next = skipIgnorable(lines, index);
		const nested = lines[next];
		if (!nested || nested.indent <= keyIndent) return { node: { kind: "null" }, index };
		return parseNode(lines, next, nested.indent, depth + 1);
	}
	if (rest.startsWith("|") || rest.startsWith(">")) {
		return parseBlock(lines, index, keyIndent, rest, lineNumber);
	}
	return { node: parseScalarToken(rest, lineNumber), index };
}

function parseBlock(
	lines: readonly Line[],
	index: number,
	keyIndent: number,
	header: string,
	lineNumber: number,
): Parsed {
	const style = parseBlockHeader(header, lineNumber);
	const content: Line[] = [];
	let cursor = index;
	while (cursor < lines.length) {
		const line = lines[cursor];
		if (!line) break;
		if (!line.blank && line.indent <= keyIndent) break;
		content.push(line);
		cursor += 1;
	}
	const contentIndent = blockContentIndent(content, keyIndent, style.explicit, lineNumber);
	const pieces: string[] = [];
	for (const line of content) {
		if (line.blank) {
			pieces.push("");
			continue;
		}
		if (line.indent < contentIndent) {
			throw new YamlParseError(line.number, "block scalar line is less indented than the block");
		}
		pieces.push(line.raw.slice(contentIndent));
	}
	const text = style.style === "folded" ? foldContent(pieces) : literalContent(pieces);
	return { node: { kind: "string", value: applyChomp(text, style.chomp) }, index: cursor };
}

function literalContent(pieces: readonly string[]): string {
	if (pieces.length === 0) return "";
	return `${pieces.join("\n")}\n`;
}

function foldContent(pieces: readonly string[]): string {
	if (pieces.length === 0) return "";
	let out = pieces[0] ?? "";
	for (let index = 1; index < pieces.length; index++) {
		const previous = pieces[index - 1] ?? "";
		const line = pieces[index] ?? "";
		out += previous === "" || line === "" ? `\n${line}` : ` ${line}`;
	}
	return `${out}\n`;
}

function applyChomp(text: string, chomp: "clip" | "strip" | "keep"): string {
	if (text.length === 0) return "";
	if (chomp === "keep") return text;
	if (chomp === "strip") return text.replace(/\n+$/, "");
	return text.replace(/\n+$/, "\n");
}

function blockContentIndent(
	content: readonly Line[],
	keyIndent: number,
	explicit: number | undefined,
	lineNumber: number,
): number {
	if (explicit !== undefined) {
		const indent = keyIndent + explicit;
		if (indent <= keyIndent) throw new YamlParseError(lineNumber, "block scalar indent must increase");
		return indent;
	}
	let indent = -1;
	for (const line of content) {
		if (line.blank) continue;
		if (indent === -1 || line.indent < indent) indent = line.indent;
	}
	if (indent === -1) return keyIndent + 1;
	if (indent <= keyIndent) throw new YamlParseError(lineNumber, "block scalar indent must increase");
	return indent;
}

interface BlockHeader {
	style: "literal" | "folded";
	chomp: "clip" | "strip" | "keep";
	explicit?: number;
}

function parseBlockHeader(header: string, lineNumber: number): BlockHeader {
	const match = /^([|>])([+-])?([1-9])?$/.exec(header);
	if (!match) throw new YamlParseError(lineNumber, `invalid block scalar header ${JSON.stringify(header)}`);
	const chomp = match[2] === "-" ? "strip" : match[2] === "+" ? "keep" : "clip";
	return {
		style: match[1] === "|" ? "literal" : "folded",
		chomp,
		explicit: match[3] ? Number(match[3]) : undefined,
	};
}

function parseScalarToken(text: string, lineNumber: number): YamlNode {
	if (text === "{}") return { kind: "mapping", entries: [] };
	if (text.startsWith("{")) {
		throw new YamlParseError(lineNumber, "flow mappings are not supported; use a block mapping");
	}
	if (text.startsWith("[")) return parseFlowSequence(text, lineNumber);
	if (text.startsWith('"') || text.startsWith("'")) {
		const quoted = parseQuoted(text, lineNumber);
		if (text.slice(quoted.end).trim().length > 0) {
			throw new YamlParseError(lineNumber, "unexpected trailing characters after a quoted string");
		}
		return quoted.node;
	}
	return parsePlain(text, lineNumber);
}

function parseFlowSequence(text: string, lineNumber: number): YamlNode {
	const items: YamlNode[] = [];
	let cursor = 1;
	while (cursor < text.length) {
		cursor = skipSpaces(text, cursor);
		if (text[cursor] === "]") {
			if (text.slice(cursor + 1).trim().length > 0) {
				throw new YamlParseError(lineNumber, "unexpected trailing characters after a flow sequence");
			}
			return { kind: "sequence", items };
		}
		if (cursor >= text.length) break;
		if (text[cursor] === "[") throw new YamlParseError(lineNumber, "nested flow sequences are not supported");
		if (text[cursor] === '"' || text[cursor] === "'") {
			const quoted = parseQuoted(text.slice(cursor), lineNumber);
			items.push(quoted.node);
			cursor += quoted.end;
		} else {
			const start = cursor;
			while (cursor < text.length && text[cursor] !== "," && text[cursor] !== "]") cursor += 1;
			const plain = text.slice(start, cursor).trim();
			if (plain.length === 0) throw new YamlParseError(lineNumber, "empty flow sequence item");
			items.push(parsePlain(plain, lineNumber));
		}
		cursor = skipSpaces(text, cursor);
		if (text[cursor] === ",") {
			cursor += 1;
			continue;
		}
		if (text[cursor] === "]") continue;
		throw new YamlParseError(lineNumber, "expected a comma or ] in a flow sequence");
	}
	throw new YamlParseError(lineNumber, "unterminated flow sequence");
}

function parseQuoted(text: string, lineNumber: number): { node: YamlNode; end: number } {
	const quote = text[0];
	let value = "";
	let cursor = 1;
	if (quote === "'") {
		while (cursor < text.length) {
			if (text[cursor] === "'") {
				if (text[cursor + 1] === "'") {
					value += "'";
					cursor += 2;
					continue;
				}
				return { node: { kind: "string", value }, end: cursor + 1 };
			}
			value += text[cursor] ?? "";
			cursor += 1;
		}
		throw new YamlParseError(lineNumber, "unterminated single-quoted string");
	}
	while (cursor < text.length) {
		const char = text[cursor];
		if (char === "\\") {
			const escaped = text[cursor + 1];
			value += decodeEscape(escaped, lineNumber);
			cursor += 2;
			continue;
		}
		if (char === '"') return { node: { kind: "string", value }, end: cursor + 1 };
		value += char ?? "";
		cursor += 1;
	}
	throw new YamlParseError(lineNumber, "unterminated double-quoted string");
}

function decodeEscape(escaped: string | undefined, lineNumber: number): string {
	switch (escaped) {
		case "n":
			return "\n";
		case "r":
			return "\r";
		case "t":
			return "\t";
		case '"':
			return '"';
		case "\\":
			return "\\";
		case "/":
			return "/";
		case "0":
			return "\0";
		default:
			throw new YamlParseError(lineNumber, `unsupported escape \\${escape ?? ""}`);
	}
}

function parsePlain(text: string, lineNumber: number): YamlNode {
	if (text === "null" || text === "~") return { kind: "null" };
	if (text === "true") return { kind: "boolean", value: true };
	if (text === "false") return { kind: "boolean", value: false };
	if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) {
		const value = Number(text);
		if (!Number.isFinite(value)) throw new YamlParseError(lineNumber, `invalid number ${text}`);
		return { kind: "number", value };
	}
	return { kind: "string", value: text };
}

function isSequenceItem(text: string): boolean {
	return text === "-" || text.startsWith("- ");
}

function isMappingEntry(text: string): boolean {
	if (text.startsWith('"')) return quotedKey(text, '"');
	if (text.startsWith("'")) return quotedKey(text, "'");
	return /^[A-Za-z_][A-Za-z0-9_-]*:/.test(text);
}

/** A quoted mapping key is `"name": value`, not a quoted sequence item. */
function quotedKey(text: string, quote: '"' | "'"): boolean {
	let cursor = 1;
	while (cursor < text.length) {
		if (quote === "'" && text[cursor] === "'" && text[cursor + 1] === "'") {
			cursor += 2;
			continue;
		}
		if (quote === '"' && text[cursor] === "\\") {
			cursor += 2;
			continue;
		}
		if (text[cursor] === quote)
			return text
				.slice(cursor + 1)
				.trimStart()
				.startsWith(":");
		cursor += 1;
	}
	return false;
}

function splitKey(text: string, lineNumber: number): { key: string; rest: string } {
	if (text.startsWith('"') || text.startsWith("'")) {
		const quoted = parseQuoted(text, lineNumber);
		const after = text.slice(quoted.end).trimStart();
		if (!after.startsWith(":")) throw new YamlParseError(lineNumber, "expected : after a quoted key");
		if (quoted.node.kind !== "string") throw new YamlParseError(lineNumber, "expected a string key");
		return { key: quoted.node.value, rest: after.slice(1).trim() };
	}
	const match = /^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/.exec(text);
	if (!match) throw new YamlParseError(lineNumber, `expected a key, found ${JSON.stringify(text)}`);
	return { key: match[1] ?? "", rest: (match[2] ?? "").trim() };
}

function sequenceRest(line: Line): string {
	if (line.text === "-") return "";
	return line.text.slice(2).trim();
}

function mappingKeyColumn(line: Line): number {
	const afterDash = line.raw.slice(line.indent + 1);
	let spaces = 0;
	while (spaces < afterDash.length && afterDash[spaces] === " ") spaces += 1;
	return line.indent + 1 + spaces;
}

function skipSpaces(text: string, index: number): number {
	let cursor = index;
	while (text[cursor] === " " || text[cursor] === "\t") cursor += 1;
	return cursor;
}

function assertDepth(depth: number, line: number): void {
	if (depth > MAX_DEPTH) throw new YamlParseError(line, "nesting is too deep");
}

function emitMapping(node: YamlNode & { kind: "mapping" }, indent: number): string {
	let out = "";
	for (const entry of node.entries) out += emitEntry(entry, indent);
	return out;
}

function emitSequence(node: YamlNode & { kind: "sequence" }, indent: number): string {
	const pad = " ".repeat(indent);
	let out = "";
	for (const item of node.items) {
		switch (item.kind) {
			case "mapping":
				out += emitMappingItem(item, indent);
				break;
			case "sequence":
				out += item.items.length === 0 ? `${pad}- []\n` : `${pad}-\n${emitSequence(item, indent + 2)}`;
				break;
			case "string":
				out += item.value.includes("\n") ? emitStringItem(item.value, indent) : `${pad}- ${emitScalar(item)}\n`;
				break;
			default:
				out += `${pad}- ${emitScalar(item)}\n`;
		}
	}
	return out;
}

function emitStringItem(value: string, indent: number): string {
	const pad = " ".repeat(indent);
	if (!value.includes("\n")) return `${pad}- ${emitScalar({ kind: "string", value })}\n`;
	const block = emitBlock(value, indent);
	return `${pad}- ${block}`;
}

function emitMappingItem(node: YamlNode & { kind: "mapping" }, indent: number): string {
	const pad = " ".repeat(indent);
	const first = node.entries[0];
	if (!first) return `${pad}- {}\n`;
	let out = `${pad}- ${emitEntryBody(first, indent + 2)}`;
	for (let index = 1; index < node.entries.length; index++) {
		const entry = node.entries[index];
		if (entry) out += emitEntry(entry, indent + 2);
	}
	return out;
}

function emitEntry(entry: YamlEntry, indent: number): string {
	return `${" ".repeat(indent)}${emitEntryBody(entry, indent)}`;
}

function emitEntryBody(entry: YamlEntry, indent: number): string {
	const key = emitKey(entry.key);
	const value = entry.value;
	switch (value.kind) {
		case "mapping":
			return value.entries.length === 0 ? `${key}: {}\n` : `${key}:\n${emitMapping(value, indent + 2)}`;
		case "sequence":
			return value.items.length === 0 ? `${key}: []\n` : `${key}:\n${emitSequence(value, indent + 2)}`;
		case "string":
			return value.value.includes("\n")
				? `${key}: ${emitBlock(value.value, indent)}`
				: `${key}: ${emitScalar(value)}\n`;
		default:
			return `${key}: ${emitScalar(value)}\n`;
	}
}

function emitKey(key: string): string {
	return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) ? key : JSON.stringify(key);
}

function emitScalar(node: YamlNode): string {
	switch (node.kind) {
		case "null":
			return "null";
		case "boolean":
			return node.value ? "true" : "false";
		case "number":
			return String(node.value);
		case "string":
			return emitString(node.value);
		case "mapping":
			return node.entries.length === 0 ? "{}" : "";
		case "sequence":
			return node.items.length === 0 ? "[]" : "";
	}
}

function emitString(value: string): string {
	if (isPlainString(value)) return value;
	return JSON.stringify(value);
}

function emitBlock(value: string, keyIndent: number): string {
	const keep = value.endsWith("\n\n");
	const header = keep ? "|+" : value.endsWith("\n") ? "|" : "|-";
	const body = value.endsWith("\n") ? value.slice(0, -1) : value;
	const pad = " ".repeat(keyIndent + 2);
	const lines = body.split("\n");
	const rendered = lines.map((line) => (line.length === 0 ? "" : `${pad}${line}`)).join("\n");
	return `${header}\n${rendered}\n`;
}

function isPlainString(value: string): boolean {
	if (value.length === 0 || value !== value.trim()) return false;
	if (value === "true" || value === "false" || value === "null" || value === "~") return false;
	if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return false;
	return /^[A-Za-z0-9][A-Za-z0-9 .,_/+@()'’-]*$/.test(value);
}
