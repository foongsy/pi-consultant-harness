/**
 * Field readers for record frontmatter. YAML nodes are untrusted file input;
 * each reader switches on the node tag and records a field issue instead of coercing.
 */

import type { FieldIssue } from "./result.ts";
import { pushIssue } from "./result.ts";
import { mappingValue, type YamlEntry, type YamlNode } from "./yaml.ts";

/** Slug used as a record id and as the file name. */
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?)?$/;

/** True when `value` is a safe record id. */
export function isSlug(value: string): boolean {
	return value.length <= 80 && SLUG.test(value);
}

/** Entries whose keys are not in `known`, in source order. */
export function extraEntries(entries: readonly YamlEntry[], known: readonly string[]): YamlEntry[] {
	const names = new Set(known);
	const extra: YamlEntry[] = [];
	for (const entry of entries) {
		if (!names.has(entry.key)) extra.push(entry);
	}
	return extra;
}

/** Optional string. Null and omission become undefined. Any other node is an issue. */
export function optionalString(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	issues: FieldIssue[],
): string | undefined {
	const node = mappingValue(entries, key);
	if (node === undefined || node.kind === "null") return undefined;
	if (node.kind !== "string") {
		pushIssue(issues, path, "expected a string");
		return undefined;
	}
	return node.value;
}

/** Required non-empty string. */
export function requiredString(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	issues: FieldIssue[],
): string | undefined {
	const node = mappingValue(entries, key);
	if (node === undefined || node.kind === "null") {
		pushIssue(issues, path, "is required");
		return undefined;
	}
	if (node.kind !== "string") {
		pushIssue(issues, path, "expected a string");
		return undefined;
	}
	if (node.value.trim().length === 0) {
		pushIssue(issues, path, "must not be empty");
		return undefined;
	}
	return node.value;
}

/** Required slug. */
export function requiredSlug(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	issues: FieldIssue[],
): string | undefined {
	const value = requiredString(entries, key, path, issues);
	if (value === undefined) return undefined;
	if (!isSlug(value)) {
		pushIssue(issues, path, "must be a lowercase slug (letters, numbers, and single hyphens)");
		return undefined;
	}
	return value;
}

/** Optional enum. An unknown string is an issue. */
export function optionalEnum<T extends string>(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	allowed: readonly T[],
	issues: FieldIssue[],
): T | undefined {
	const node = mappingValue(entries, key);
	if (node === undefined || node.kind === "null") return undefined;
	if (node.kind !== "string") {
		pushIssue(issues, path, `expected one of ${allowed.join(", ")}`);
		return undefined;
	}
	for (const candidate of allowed) {
		if (candidate === node.value) return candidate;
	}
	pushIssue(issues, path, `expected one of ${allowed.join(", ")}`);
	return undefined;
}

/** Required enum. */
export function requiredEnum<T extends string>(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	allowed: readonly T[],
	issues: FieldIssue[],
): T | undefined {
	const node = mappingValue(entries, key);
	if (node === undefined || node.kind === "null") {
		pushIssue(issues, path, "is required");
		return undefined;
	}
	if (node.kind !== "string") {
		pushIssue(issues, path, `expected one of ${allowed.join(", ")}`);
		return undefined;
	}
	for (const candidate of allowed) {
		if (candidate === node.value) return candidate;
	}
	pushIssue(issues, path, `expected one of ${allowed.join(", ")}`);
	return undefined;
}

/** Optional finite number. */
export function optionalNumber(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	issues: FieldIssue[],
): number | undefined {
	const node = mappingValue(entries, key);
	if (node === undefined || node.kind === "null") return undefined;
	if (node.kind !== "number" || !Number.isFinite(node.value)) {
		pushIssue(issues, path, "expected a number");
		return undefined;
	}
	return node.value;
}

/** Optional ISO date or date-time. Quoted and unquoted forms both stay strings when they contain hyphens. */
export function optionalDateTime(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	issues: FieldIssue[],
): string | undefined {
	const value = optionalString(entries, key, path, issues);
	if (value === undefined) return undefined;
	if (!isDateTime(value)) {
		pushIssue(issues, path, "expected an ISO date (YYYY-MM-DD) or date-time");
		return undefined;
	}
	return value;
}

/** Required ISO date or date-time. */
export function requiredDateTime(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	issues: FieldIssue[],
): string | undefined {
	const value = requiredString(entries, key, path, issues);
	if (value === undefined) return undefined;
	if (!isDateTime(value)) {
		pushIssue(issues, path, "expected an ISO date (YYYY-MM-DD) or date-time");
		return undefined;
	}
	return value;
}

/** Optional sequence of strings. */
export function optionalStringList(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	issues: FieldIssue[],
): string[] | undefined {
	const node = mappingValue(entries, key);
	if (node === undefined) return undefined;
	if (node.kind === "null") {
		pushIssue(issues, path, "expected a sequence of strings");
		return undefined;
	}
	if (node.kind !== "sequence") {
		pushIssue(issues, path, "expected a sequence of strings");
		return undefined;
	}
	const values: string[] = [];
	for (let index = 0; index < node.items.length; index++) {
		const item = node.items[index];
		if (!item || item.kind !== "string" || item.value.trim().length === 0) {
			pushIssue(issues, `${path}[${index}]`, "expected a non-empty string");
			continue;
		}
		values.push(item.value);
	}
	return values;
}

/** A mapping node, or an issue. */
export function expectMapping(node: YamlNode | undefined, path: string, issues: FieldIssue[]): YamlEntry[] | undefined {
	if (node === undefined) return undefined;
	if (node.kind !== "mapping") {
		pushIssue(issues, path, "expected a mapping");
		return undefined;
	}
	return node.entries;
}

/** A sequence of mappings. Omission is undefined. */
export function optionalMappingList(
	entries: readonly YamlEntry[],
	key: string,
	path: string,
	issues: FieldIssue[],
): YamlEntry[][] | undefined {
	const node = mappingValue(entries, key);
	if (node === undefined) return undefined;
	if (node.kind === "null") {
		pushIssue(issues, path, "expected a sequence");
		return undefined;
	}
	if (node.kind !== "sequence") {
		pushIssue(issues, path, "expected a sequence");
		return undefined;
	}
	const items: YamlEntry[][] = [];
	for (let index = 0; index < node.items.length; index++) {
		const item = node.items[index];
		if (!item || item.kind !== "mapping") {
			pushIssue(issues, `${path}[${index}]`, "expected a mapping");
			items.push([]);
			continue;
		}
		items.push(item.entries);
	}
	return items;
}

/** True when the mapping contains the key, including an explicit null. */
export function hasKey(entries: readonly YamlEntry[], key: string): boolean {
	return mappingValue(entries, key) !== undefined;
}

/** True when `value` is an ISO date or date-time the record schema accepts. */
export function isDateTime(value: string): boolean {
	const match = DATE_TIME.exec(value);
	if (!match) return false;
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const hour = match[4];
	if (hour === undefined) return true;
	const minute = Number(match[5]);
	const second = match[6] === undefined ? 0 : Number(match[6]);
	const hourNumber = Number(hour);
	return hourNumber >= 0 && hourNumber <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59;
}
