/**
 * Create a local workspace of clients, opportunities, and proposals.
 * Scaffolding and seed loading only add files that are not already there.
 */

import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listSeedFiles } from "./seed.ts";

/** Top-level directories of a consultant workspace. */
export const WORKSPACE_DIRECTORIES = ["clients", "opportunities", "proposals"] as const;

/** One workspace directory. */
export type WorkspaceDirectory = (typeof WORKSPACE_DIRECTORIES)[number];

/** What scaffolding or seed loading did. Paths are relative to the workspace root and use `/`. */
export interface ScaffoldReport {
	created: string[];
	skipped: string[];
	failed: Array<{ path: string; message: string }>;
}

/** Options for {@link scaffoldWorkspace}. */
export interface ScaffoldOptions {
	/** Also copy the seed dataset. Existing files are skipped. */
	seed?: boolean;
}

const DIRECTORY_README: Record<WorkspaceDirectory, string> = {
	clients:
		"# Clients\n\nOne Markdown file per client. Profile, stakeholders, and meeting logs are YAML frontmatter. Prose under headings is preserved.\n",
	opportunities:
		"# Opportunities\n\nOne Markdown file per opportunity. Link a client with `clientId`. MEDDPICC elements that are absent, missing, weak, or unknown are qualification gaps.\n",
	proposals:
		"# Proposals\n\nOne Markdown file per proposal. Link a client and an opportunity. The six proposal sections and `Review & Red Team` are level-2 headings; other headings are left untouched.\n",
};

/**
 * Create missing workspace directories and a README in each.
 * Does not overwrite a README or any other file that is already there.
 */
export function scaffoldWorkspace(root: string, options?: ScaffoldOptions): ScaffoldReport {
	const report = emptyReport();
	for (const directory of WORKSPACE_DIRECTORIES) {
		const ensured = ensureDirectory(root, directory);
		if (ensured === "created") report.created.push(`${directory}/`);
		else if (ensured === "exists") report.skipped.push(`${directory}/`);
		else report.failed.push({ path: `${directory}/`, message: "path exists and is not a directory" });
		if (ensured !== "failed") writeIfMissing(root, `${directory}/README.md`, DIRECTORY_README[directory], report);
	}
	if (options?.seed) loadSeedDataset(root, report);
	sortReport(report);
	return report;
}

/**
 * Copy each seed file into the workspace when that path is free.
 * Files that already exist are skipped, including files a user has edited.
 */
export function loadSeedDataset(root: string, report: ScaffoldReport = emptyReport()): ScaffoldReport {
	for (const file of listSeedFiles()) {
		const parent = file.path.split("/").slice(0, -1).join("/");
		if (parent.length > 0) {
			const ensured = ensureDirectory(root, parent);
			if (ensured === "created") report.created.push(`${parent}/`);
			if (ensured === "failed") {
				report.failed.push({ path: file.path, message: "parent path exists and is not a directory" });
				continue;
			}
		}
		writeIfMissing(root, file.path, file.contents, report);
	}
	sortReport(report);
	return report;
}

function writeIfMissing(root: string, relativePath: string, contents: string, report: ScaffoldReport): void {
	const absolute = join(root, relativePath);
	if (existsSync(absolute)) {
		report.skipped.push(relativePath);
		return;
	}
	try {
		mkdirSync(dirname(absolute), { recursive: true });
		writeFileSync(absolute, contents, { encoding: "utf8", flag: "wx" });
		report.created.push(relativePath);
	} catch (error) {
		if (nodeErrorCode(error) === "EEXIST") {
			report.skipped.push(relativePath);
			return;
		}
		report.failed.push({
			path: relativePath,
			message: error instanceof Error ? error.message : "could not write file",
		});
	}
}

function ensureDirectory(root: string, relativePath: string): "created" | "exists" | "failed" {
	const absolute = join(root, relativePath);
	if (existsSync(absolute)) {
		return statSync(absolute).isDirectory() ? "exists" : "failed";
	}
	mkdirSync(absolute, { recursive: true });
	return "created";
}

function emptyReport(): ScaffoldReport {
	return { created: [], skipped: [], failed: [] };
}

function sortReport(report: ScaffoldReport): void {
	report.created.sort();
	report.skipped.sort();
	report.failed.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

/** Node filesystem errors are a trust boundary: the code is an unknown property. */
function nodeErrorCode(error: unknown): string | undefined {
	if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
	const code = error.code;
	return typeof code === "string" ? code : undefined;
}
