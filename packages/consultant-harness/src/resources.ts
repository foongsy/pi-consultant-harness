/**
 * Bundled consultant skills and prompt templates.
 *
 * Pi's `resources_discover` loads `skillPaths` and `promptPaths` from disk.
 * A source checkout and `tsc` output both sit next to `resources/` (`src/../resources`,
 * `dist/../resources`). The coding-agent esbuild bundle does not, so the same bytes
 * are written to a content-addressed cache directory and those paths are returned instead.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EMBEDDED_RESOURCE_FILES } from "./resources/embedded.ts";

/** Directories Pi should scan, and whether they came from the package tree or the cache. */
export interface ConsultantResources {
	skillPaths: string[];
	promptPaths: string[];
	origin: "package" | "cache";
}

/** Every embedded skill and prompt, in path order. */
export function listEmbeddedResources(): readonly { readonly path: string; readonly contents: string }[] {
	return EMBEDDED_RESOURCE_FILES;
}

let resolved: ConsultantResources | undefined;

/** Skill and prompt directories for this process. Package files win when they match the embedded copy. */
export function consultantResources(): ConsultantResources {
	if (resolved) return resolved;
	resolved = resolveConsultantResources(dirname(fileURLToPath(import.meta.url)));
	return resolved;
}

/**
 * Resolve resources as if this module lived in `moduleDirectory`.
 * `src` and `dist` find the package `resources/` directory. Any other directory uses the cache.
 */
export function resolveConsultantResources(moduleDirectory: string): ConsultantResources {
	const packaged = join(moduleDirectory, "..", "resources");
	if (resourcesMatchEmbedded(packaged)) {
		return {
			skillPaths: [join(packaged, "skills")],
			promptPaths: [join(packaged, "prompts")],
			origin: "package",
		};
	}
	const cache = materializeResources();
	return {
		skillPaths: [join(cache, "skills")],
		promptPaths: [join(cache, "prompts")],
		origin: "cache",
	};
}

function resourcesMatchEmbedded(root: string): boolean {
	if (EMBEDDED_RESOURCE_FILES.length === 0) return false;
	for (const file of EMBEDDED_RESOURCE_FILES) {
		const absolute = join(root, ...file.path.split("/"));
		if (!existsSync(absolute)) return false;
		try {
			if (readFileSync(absolute, "utf8") !== file.contents) return false;
		} catch {
			return false;
		}
	}
	return true;
}

function materializeResources(): string {
	const directory = cacheDirectory();
	if (resourcesMatchEmbedded(directory)) return directory;
	for (const file of EMBEDDED_RESOURCE_FILES) {
		const absolute = join(directory, ...file.path.split("/"));
		mkdirSync(dirname(absolute), { recursive: true });
		writeFileSync(absolute, file.contents, "utf8");
	}
	return directory;
}

function cacheDirectory(): string {
	const hash = createHash("sha256");
	for (const file of EMBEDDED_RESOURCE_FILES) {
		hash.update(file.path);
		hash.update("\0");
		hash.update(file.contents);
		hash.update("\0");
	}
	return join(tmpdir(), "pi-consultant-harness", "resources", hash.digest("hex").slice(0, 16));
}
