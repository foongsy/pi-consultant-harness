/** Build YAML nodes while serializing a record. Omitted optional fields are left out of the mapping. */

import type { YamlEntry, YamlNode } from "./yaml.ts";

/** Append a string entry when the value is present. */
export function addString(entries: YamlEntry[], key: string, value: string | undefined): void {
	if (value === undefined) return;
	entries.push({ key, value: { kind: "string", value } });
}

/** Append a number entry when the value is present. */
export function addNumber(entries: YamlEntry[], key: string, value: number | undefined): void {
	if (value === undefined) return;
	entries.push({ key, value: { kind: "number", value } });
}

/** Append a node when it is present. */
export function addNode(entries: YamlEntry[], key: string, value: YamlNode | undefined): void {
	if (value === undefined) return;
	entries.push({ key, value });
}

/** Append unknown entries that this schema does not own, skipping keys already written. */
export function addExtra(
	entries: YamlEntry[],
	extra: readonly YamlEntry[] | undefined,
	known: readonly string[],
): void {
	if (!extra) return;
	const names = new Set(known);
	for (const entry of entries) names.add(entry.key);
	for (const entry of extra) {
		if (!names.has(entry.key)) {
			names.add(entry.key);
			entries.push(entry);
		}
	}
}

/** A sequence of strings. */
export function stringListNode(values: readonly string[]): YamlNode {
	return { kind: "sequence", items: values.map((value) => ({ kind: "string" as const, value })) };
}
