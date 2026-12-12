/**
 * Seed dataset embedded in the module graph.
 * Source checkouts, `tsc` output, and the coding-agent bundle all load these strings.
 * They do not read the package directory, which is not next to the bundle.
 */

import { EMBEDDED_SEED_FILES } from "./seed/embedded.ts";

/** One seed file, path relative to a workspace root. */
export interface SeedFile {
	readonly path: string;
	readonly contents: string;
}

/** Every seed file, in stable path order. */
export function listSeedFiles(): readonly SeedFile[] {
	return EMBEDDED_SEED_FILES;
}

/** Contents of one seed path, such as `clients/helios-grid.md`, or undefined when it is not in the dataset. */
export function readSeedFile(path: string): string | undefined {
	for (const file of EMBEDDED_SEED_FILES) {
		if (file.path === path) return file.contents;
	}
	return undefined;
}
