/**
 * The three workspace records as one tagged union, plus file read and write.
 * Writing checks the slug, refuses to overwrite unless asked, and re-parses before it touches disk.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type ClientDocument, parseClient, serializeClient } from "./client.ts";
import { isSlug } from "./fields.ts";
import type { OpportunityDocument } from "./opportunity.ts";
import { parseOpportunity, serializeOpportunity } from "./opportunity.ts";
import type { ProposalDocument } from "./proposal.ts";
import { parseProposal, serializeProposal } from "./proposal.ts";
import { readFrontmatter } from "./read.ts";
import type { FieldIssue, Result } from "./result.ts";
import { mappingValue } from "./yaml.ts";

/** A client, opportunity, or proposal. Switch on `kind`. */
export type WorkspaceRecord = ClientDocument | OpportunityDocument | ProposalDocument;

/** Record kind, also the discriminator for {@link WorkspaceRecord}. */
export type RecordKind = WorkspaceRecord["kind"];

/** Directory name for each kind. */
export const RECORD_DIRECTORIES = {
	client: "clients",
	opportunity: "opportunities",
	proposal: "proposals",
} as const;

/** Options for {@link writeRecordFile}. */
export interface WriteOptions {
	overwrite?: boolean;
}

/** Disk write outcome. `created` is false when an existing file was overwritten. */
export type WriteResult =
	| { ok: true; path: string; created: boolean }
	| { ok: false; path: string; issues: FieldIssue[] };

/** Parse whichever record the frontmatter `kind` names. */
export function parseRecord(markdown: string): Result<WorkspaceRecord> {
	const read = readFrontmatter(markdown);
	if (!read.ok) return read;
	const kind = mappingValue(read.value.entries, "kind");
	if (kind === undefined || kind.kind === "null") {
		return { ok: false, issues: [{ path: "kind", message: "is required" }] };
	}
	if (kind.kind !== "string") {
		return { ok: false, issues: [{ path: "kind", message: "expected client, opportunity, or proposal" }] };
	}
	switch (kind.value) {
		case "client":
			return parseClient(markdown);
		case "opportunity":
			return parseOpportunity(markdown);
		case "proposal":
			return parseProposal(markdown);
		default:
			return { ok: false, issues: [{ path: "kind", message: "expected client, opportunity, or proposal" }] };
	}
}

/**
 * Apply `update` and serialize.
 * The callback sees a validated record. Returning a different `kind` is rejected.
 * The body is whatever the callback returns, so leaving `body` intact keeps user prose.
 */
export function mapRecord(markdown: string, update: (record: WorkspaceRecord) => WorkspaceRecord): Result<string> {
	const parsed = parseRecord(markdown);
	if (!parsed.ok) return parsed;
	const next = update(parsed.value);
	if (next.kind !== parsed.value.kind) {
		return { ok: false, issues: [{ path: "kind", message: "cannot change the record kind" }] };
	}
	const text = serializeRecord(next);
	const checked = parseRecord(text);
	if (!checked.ok) return checked;
	return { ok: true, value: text };
}

/** Serialize a record. The markdown body is preserved. */
export function serializeRecord(record: WorkspaceRecord): string {
	switch (record.kind) {
		case "client":
			return serializeClient(record);
		case "opportunity":
			return serializeOpportunity(record);
		case "proposal":
			return serializeProposal(record);
	}
}

/** Relative path `clients/<id>.md` for a slug, or undefined when the id is not a slug. */
export function recordRelativePath(kind: RecordKind, id: string): string | undefined {
	if (!isSlug(id)) return undefined;
	return `${directoryFor(kind)}/${id}.md`;
}

/** Read and validate one record file. The path must be `<directory>/<id>.md`. */
export function readRecordFile(root: string, relativePath: string): Result<WorkspaceRecord> {
	const normalized = relativePath.split("\\").join("/");
	const absolute = join(root, normalized);
	let text: string;
	try {
		text = readFileSync(absolute, "utf8");
	} catch (error) {
		const code = nodeErrorCode(error);
		const message =
			code === "ENOENT" ? "file not found" : error instanceof Error ? error.message : "could not read file";
		return { ok: false, issues: [{ path: normalized, message }] };
	}
	const parsed = parseRecord(text);
	if (!parsed.ok) return parsed;
	const expected = recordRelativePath(parsed.value.kind, parsed.value.id);
	if (expected !== normalized) {
		return {
			ok: false,
			issues: [{ path: "id", message: `record id ${parsed.value.id} does not match path ${normalized}` }],
		};
	}
	return parsed;
}

/**
 * Write a record to `<directory>/<id>.md`.
 * Existing files are left in place unless `overwrite` is set. The text is re-parsed before writing.
 */
export function writeRecordFile(root: string, record: WorkspaceRecord, options?: WriteOptions): WriteResult {
	const relative = recordRelativePath(record.kind, record.id);
	if (relative === undefined) {
		return { ok: false, path: "", issues: [{ path: "id", message: "must be a lowercase slug" }] };
	}
	const text = serializeRecord(record);
	const checked = parseRecord(text);
	if (!checked.ok) return { ok: false, path: relative, issues: checked.issues };
	const absolute = join(root, relative);
	const existed = existsSync(absolute);
	if (existed && !options?.overwrite) {
		return { ok: false, path: relative, issues: [{ path: relative, message: "file already exists" }] };
	}
	mkdirSync(dirname(absolute), { recursive: true });
	writeFileSync(absolute, text, "utf8");
	return { ok: true, path: relative, created: !existed };
}

/** Markdown record paths in one directory, excluding `README.md`, sorted. */
export function listRecordFiles(root: string, kind: RecordKind): string[] {
	const directory = directoryFor(kind);
	const absolute = join(root, directory);
	if (!existsSync(absolute)) return [];
	const paths: string[] = [];
	for (const name of readdirSync(absolute)) {
		if (!name.endsWith(".md") || name === "README.md") continue;
		paths.push(`${directory}/${name}`);
	}
	paths.sort();
	return paths;
}

function directoryFor(kind: RecordKind): string {
	switch (kind) {
		case "client":
			return RECORD_DIRECTORIES.client;
		case "opportunity":
			return RECORD_DIRECTORIES.opportunity;
		case "proposal":
			return RECORD_DIRECTORIES.proposal;
	}
}

/** Node filesystem errors are a trust boundary: the code is an unknown property. */
function nodeErrorCode(error: unknown): string | undefined {
	if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
	const code = error.code;
	return typeof code === "string" ? code : undefined;
}
