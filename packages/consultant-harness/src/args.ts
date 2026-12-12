/**
 * Argument splitting for consultant slash commands.
 * Quotes group one token. Completions stay whitespace-based, matching `/context`.
 */

import type { ContextCompletion } from "./context.ts";

/** Tokens from a command argument string, or why the quotes could not be read. */
export type TokenizeResult = { ok: true; tokens: string[] } | { ok: false; message: string };

/** Flags collected from tokens. Booleans are present or absent. Valued flags keep every occurrence. */
export interface FlagParse {
	positionals: string[];
	values: Map<string, string[]>;
	booleans: Set<string>;
}

/** Which flags a subcommand accepts. */
export interface FlagSpec {
	valued: readonly string[];
	boolean: readonly string[];
}

/** Split `input` on whitespace. Quotes group a token, and a backslash keeps the next character. */
export function tokenizeCommand(input: string): TokenizeResult {
	const tokens: string[] = [];
	let current = "";
	let hasToken = false;
	let quote: "'" | '"' | undefined;
	for (let index = 0; index < input.length; index++) {
		const char = input[index] ?? "";
		if (quote) {
			if (char === "\\" && input[index + 1] === quote) {
				current += quote;
				hasToken = true;
				index += 1;
				continue;
			}
			if (char === quote) {
				quote = undefined;
				hasToken = true;
				continue;
			}
			current += char;
			hasToken = true;
			continue;
		}
		if (char === "\\" && index + 1 < input.length) {
			current += input[index + 1] ?? "";
			hasToken = true;
			index += 1;
			continue;
		}
		if (char === "'" || char === '"') {
			quote = char;
			hasToken = true;
			continue;
		}
		if (char === " " || char === "\t" || char === "\n" || char === "\r") {
			if (hasToken) {
				tokens.push(current);
				current = "";
				hasToken = false;
			}
			continue;
		}
		current += char;
		hasToken = true;
	}
	if (quote) return { ok: false, message: "Unclosed quote in command arguments." };
	if (hasToken) tokens.push(current);
	return { ok: true, tokens };
}

/** Read flags from tokens. `--` ends flag parsing. An unknown flag or a missing value is an error. */
export function parseFlagTokens(
	tokens: readonly string[],
	spec: FlagSpec,
): { ok: true; flags: FlagParse } | { ok: false; message: string } {
	const valued = new Set(spec.valued);
	const boolean = new Set(spec.boolean);
	const positionals: string[] = [];
	const values = new Map<string, string[]>();
	const booleans = new Set<string>();
	for (let index = 0; index < tokens.length; index++) {
		const token = tokens[index] ?? "";
		if (token === "--") {
			for (const rest of tokens.slice(index + 1)) positionals.push(rest);
			break;
		}
		if (!token.startsWith("--")) {
			positionals.push(token);
			continue;
		}
		const body = token.slice(2);
		const eq = body.indexOf("=");
		const name = eq === -1 ? body : body.slice(0, eq);
		const inline = eq === -1 ? undefined : body.slice(eq + 1);
		if (name.length === 0) return { ok: false, message: "Unknown option --." };
		if (boolean.has(name)) {
			if (inline !== undefined) return { ok: false, message: `--${name} does not take a value.` };
			booleans.add(name);
			continue;
		}
		if (!valued.has(name)) return { ok: false, message: `Unknown option --${name}.` };
		const value = inline !== undefined ? inline : tokens[index + 1];
		if (inline === undefined) index += 1;
		if (value === undefined || value.length === 0 || (inline === undefined && value.startsWith("--"))) {
			return { ok: false, message: `--${name} needs a value.` };
		}
		const list = values.get(name);
		if (list) list.push(value);
		else values.set(name, [value]);
	}
	return { ok: true, flags: { positionals, values, booleans } };
}

/** The single value of a flag. Missing is undefined. Repeated is an error. */
export function singleFlag(
	flags: FlagParse,
	name: string,
): { ok: true; value?: string } | { ok: false; message: string } {
	const values = flags.values.get(name) ?? [];
	if (values.length > 1) return { ok: false, message: `--${name} was given more than once.` };
	const value = values[0];
	if (value !== undefined && value.length === 0) return { ok: false, message: `--${name} needs a value.` };
	return { ok: true, value };
}

/** Every value of a repeatable flag, in order. */
export function repeatedFlag(flags: FlagParse, name: string): string[] {
	return flags.values.get(name) ?? [];
}

/** Split `value` on `separator` into at most `limit` parts. The last part keeps any remaining separators. */
export function splitLimit(value: string, separator: string, limit: number): string[] {
	const parts: string[] = [];
	let start = 0;
	while (parts.length < limit - 1) {
		const index = value.indexOf(separator, start);
		if (index === -1) break;
		parts.push(value.slice(start, index));
		start = index + separator.length;
	}
	parts.push(value.slice(start));
	return parts;
}

/** Committed completion tokens, plus the token the user is still typing. */
export function completionTokens(prefix: string): { committed: string[]; partial: string } {
	if (prefix.trim().length === 0) return { committed: [], partial: "" };
	const trailing = /\s$/.test(prefix);
	const parts = prefix.trim().split(/\s+/);
	if (trailing) return { committed: parts, partial: "" };
	const partial = parts[parts.length - 1] ?? "";
	return { committed: parts.slice(0, -1), partial };
}

/** Completions whose label starts with `partial`. `value` is the whole argument text. */
export function completeLabeled(
	committed: readonly string[],
	partial: string,
	items: readonly ContextCompletion[],
): ContextCompletion[] | null {
	const matched = items.filter((item) => item.label.startsWith(partial));
	if (matched.length === 0) return null;
	return matched.map((item) => ({
		value: committed.length === 0 ? item.value : `${committed.join(" ")} ${item.value}`,
		label: item.label,
		...(item.description ? { description: item.description } : {}),
	}));
}

/** Completions for a fixed set of values, such as slugs or stages. */
export function completeValues(
	committed: readonly string[],
	partial: string,
	choices: readonly string[],
): ContextCompletion[] | null {
	const matched = choices.filter((choice) => choice.startsWith(partial));
	if (matched.length === 0) return null;
	return matched.map((choice) => ({
		value: committed.length === 0 ? choice : `${committed.join(" ")} ${choice}`,
		label: choice,
	}));
}

/** Join completion lists, dropping empty ones. */
export function mergeCompletions(groups: Array<ContextCompletion[] | null>): ContextCompletion[] | null {
	const items: ContextCompletion[] = [];
	for (const group of groups) {
		if (group) items.push(...group);
	}
	return items.length > 0 ? items : null;
}
