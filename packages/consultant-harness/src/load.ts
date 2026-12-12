/**
 * Read workspace records for commands and turn context.
 * Missing, malformed, and unreadable files become a result; they do not throw.
 */

import type { ClientDocument } from "./client.ts";
import type { RecordKind, WorkspaceRecord } from "./document.ts";
import { listRecordFiles, RECORD_DIRECTORIES, readRecordFile, recordRelativePath } from "./document.ts";
import { isSlug } from "./fields.ts";
import type { OpportunityDocument } from "./opportunity.ts";
import type { ProposalDocument } from "./proposal.ts";
import type { Result } from "./result.ts";

/** A record file, or why it could not be used. */
export type RecordLoad<T> =
	| { kind: "ok"; document: T }
	| { kind: "missing"; path: string; message: string }
	| { kind: "invalid"; path: string; message: string };

/** How many readable records a workspace has, and which files could not be read. */
export interface WorkspaceSummary {
	clients: number;
	opportunities: number;
	proposals: number;
	unreadable: string[];
}

/** One-line description of a failed load. */
export function loadMessage(loaded: RecordLoad<unknown>): string {
	switch (loaded.kind) {
		case "ok":
			return "";
		case "missing":
		case "invalid":
			return `${loaded.path}: ${loaded.message}`;
	}
}

/** Read `clients/<slug>.md`. A bad slug, a missing file, or a failed parse is a result. */
export function loadClientFile(root: string, slug: string): RecordLoad<ClientDocument> {
	const loaded = loadAny(root, "client", slug);
	if (loaded.kind !== "ok") return loaded;
	if (loaded.document.kind !== "client") {
		return { kind: "invalid", path: loaded.path, message: "expected a client record" };
	}
	return { kind: "ok", document: loaded.document };
}

/** Read `opportunities/<slug>.md`. A bad slug, a missing file, or a failed parse is a result. */
export function loadOpportunityFile(root: string, slug: string): RecordLoad<OpportunityDocument> {
	const loaded = loadAny(root, "opportunity", slug);
	if (loaded.kind !== "ok") return loaded;
	if (loaded.document.kind !== "opportunity") {
		return { kind: "invalid", path: loaded.path, message: "expected an opportunity record" };
	}
	return { kind: "ok", document: loaded.document };
}

/** Read `proposals/<slug>.md`. A bad slug, a missing file, or a failed parse is a result. */
export function loadProposalFile(root: string, slug: string): RecordLoad<ProposalDocument> {
	const loaded = loadAny(root, "proposal", slug);
	if (loaded.kind !== "ok") return loaded;
	if (loaded.document.kind !== "proposal") {
		return { kind: "invalid", path: loaded.path, message: "expected a proposal record" };
	}
	return { kind: "ok", document: loaded.document };
}

/** Slugs of `clients/*.md`, skipping names that are not slugs. An unreadable directory yields none. */
export function listClientSlugs(root: string): string[] {
	return listSlugs(root, "client");
}

/** Slugs of `opportunities/*.md`, skipping names that are not slugs. An unreadable directory yields none. */
export function listOpportunitySlugs(root: string): string[] {
	return listSlugs(root, "opportunity");
}

/** Slugs of `proposals/*.md`, skipping names that are not slugs. An unreadable directory yields none. */
export function listProposalSlugs(root: string): string[] {
	return listSlugs(root, "proposal");
}

/** Readable opportunities, plus one line for each file that could not be used. */
export function loadOpportunities(root: string): { records: OpportunityDocument[]; problems: string[] } {
	const records: OpportunityDocument[] = [];
	const problems: string[] = [];
	let paths: string[];
	try {
		paths = listRecordFiles(root, "opportunity");
	} catch (error) {
		problems.push(`opportunities: ${error instanceof Error ? error.message : "could not read directory"}`);
		return { records, problems };
	}
	for (const path of paths) {
		const loaded = readCounted(root, path);
		if (loaded.kind === "ok" && loaded.document.kind === "opportunity") {
			records.push(loaded.document);
			continue;
		}
		const message = loaded.kind === "ok" ? "expected an opportunity record" : loaded.message;
		problems.push(`${path}: ${message}`);
	}
	return { records, problems };
}

/** Count records that parse, and list files or directories that do not. */
export function summarizeWorkspace(root: string): WorkspaceSummary {
	const summary: WorkspaceSummary = { clients: 0, opportunities: 0, proposals: 0, unreadable: [] };
	countKind(root, "client", summary);
	countKind(root, "opportunity", summary);
	countKind(root, "proposal", summary);
	return summary;
}

function loadAny(
	root: string,
	kind: RecordKind,
	slug: string,
):
	| { kind: "ok"; path: string; document: WorkspaceRecord }
	| { kind: "missing" | "invalid"; path: string; message: string } {
	const relative = recordRelativePath(kind, slug);
	if (relative === undefined) {
		return { kind: "invalid", path: slug, message: "must be a lowercase slug" };
	}
	let result: Result<WorkspaceRecord>;
	try {
		result = readRecordFile(root, relative);
	} catch (error) {
		return {
			kind: "invalid",
			path: relative,
			message: error instanceof Error ? error.message : "could not read file",
		};
	}
	if (!result.ok) {
		const missing = result.issues.some((issue) => issue.message === "file not found");
		const message = result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
		return { kind: missing ? "missing" : "invalid", path: relative, message };
	}
	return { kind: "ok", path: relative, document: result.value };
}

function listSlugs(root: string, kind: RecordKind): string[] {
	let paths: string[];
	try {
		paths = listRecordFiles(root, kind);
	} catch {
		return [];
	}
	const slugs: string[] = [];
	for (const path of paths) {
		const name = path.slice(path.lastIndexOf("/") + 1);
		if (!name.endsWith(".md")) continue;
		const slug = name.slice(0, -".md".length);
		if (isSlug(slug)) slugs.push(slug);
	}
	return slugs;
}

function countKind(root: string, kind: RecordKind, summary: WorkspaceSummary): void {
	let paths: string[];
	try {
		paths = listRecordFiles(root, kind);
	} catch (error) {
		summary.unreadable.push(
			`${RECORD_DIRECTORIES[kind]}: ${error instanceof Error ? error.message : "could not read directory"}`,
		);
		return;
	}
	for (const path of paths) {
		const loaded = readCounted(root, path);
		if (loaded.kind === "ok" && loaded.document.kind === kind) {
			addCount(summary, kind);
			continue;
		}
		const message = loaded.kind === "ok" ? `expected a ${kind} record` : loaded.message;
		summary.unreadable.push(`${path}: ${message}`);
	}
}

function readCounted(
	root: string,
	path: string,
): { kind: "ok"; document: WorkspaceRecord } | { kind: "invalid"; message: string } {
	try {
		const result = readRecordFile(root, path);
		if (!result.ok) {
			return {
				kind: "invalid",
				message: result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "),
			};
		}
		return { kind: "ok", document: result.value };
	} catch (error) {
		return { kind: "invalid", message: error instanceof Error ? error.message : "could not read file" };
	}
}

function addCount(summary: WorkspaceSummary, kind: RecordKind): void {
	switch (kind) {
		case "client":
			summary.clients += 1;
			return;
		case "opportunity":
			summary.opportunities += 1;
			return;
		case "proposal":
			summary.proposals += 1;
			return;
	}
}
