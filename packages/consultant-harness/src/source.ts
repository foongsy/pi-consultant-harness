/**
 * Optional provenance on a record. v2 may set `type` to gmail, calendar, or drive.
 * This package stores the metadata only and does not call those APIs.
 */

import { extraEntries, optionalDateTime, optionalString } from "./fields.ts";
import type { FieldIssue } from "./result.ts";
import { pushIssue } from "./result.ts";
import { addExtra, addString } from "./write.ts";
import { mappingValue, type YamlEntry, type YamlNode } from "./yaml.ts";

/** Where a record came from, when a sync or import recorded it. */
export interface SourceMeta {
	type?: string;
	ref?: string;
	syncedAt?: string;
	extra?: YamlEntry[];
}

const SOURCE_KEYS = ["type", "ref", "syncedAt"];

/** Read a `source` mapping. Omission and null become undefined. */
export function parseSource(entries: readonly YamlEntry[], path: string, issues: FieldIssue[]): SourceMeta | undefined {
	const node = mappingValue(entries, "source");
	if (node === undefined || node.kind === "null") return undefined;
	if (node.kind !== "mapping") {
		pushIssue(issues, path, "expected a mapping");
		return undefined;
	}
	const before = issues.length;
	const source: SourceMeta = {
		type: optionalString(node.entries, "type", `${path}.type`, issues),
		ref: optionalString(node.entries, "ref", `${path}.ref`, issues),
		syncedAt: optionalDateTime(node.entries, "syncedAt", `${path}.syncedAt`, issues),
	};
	const extra = extraEntries(node.entries, SOURCE_KEYS);
	if (extra.length > 0) source.extra = extra;
	if (issues.length !== before) return undefined;
	return source;
}

/** Serialize `source`, or return undefined when the record has none. */
export function sourceNode(source: SourceMeta | undefined): YamlNode | undefined {
	if (source === undefined) return undefined;
	const entries: YamlEntry[] = [];
	addString(entries, "type", source.type);
	addString(entries, "ref", source.ref);
	addString(entries, "syncedAt", source.syncedAt);
	addExtra(entries, source.extra, SOURCE_KEYS);
	return { kind: "mapping", entries };
}
