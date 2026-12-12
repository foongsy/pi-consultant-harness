import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { listEmbeddedResources, resolveConsultantResources } from "../src/resources.ts";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function diskResources(): Array<{ path: string; contents: string }> {
	const files: Array<{ path: string; contents: string }> = [];
	const resourceRoot = join(packageRoot, "resources");
	const visit = (directory: string): void => {
		for (const name of readdirSync(directory).sort()) {
			const path = join(directory, name);
			if (statSync(path).isDirectory()) {
				visit(path);
				continue;
			}
			if (!name.endsWith(".md")) continue;
			files.push({
				path: relative(resourceRoot, path).split("\\").join("/"),
				contents: readFileSync(path, "utf8"),
			});
		}
	};
	visit(resourceRoot);
	return files;
}

describe("bundled skills and prompts", () => {
	it("matches the markdown files on disk", () => {
		const disk = diskResources();
		expect(disk.map((file) => file.path)).toEqual([
			"prompts/client-brief.md",
			"prompts/client-log.md",
			"prompts/meddpicc-qualify.md",
			"prompts/proposal-draft.md",
			"prompts/proposal-review.md",
			"skills/client-brief/SKILL.md",
			"skills/client-log/SKILL.md",
			"skills/meddpicc-qualify/SKILL.md",
			"skills/proposal-draft/SKILL.md",
			"skills/proposal-review/SKILL.md",
		]);
		expect(listEmbeddedResources()).toEqual(disk);
		for (const file of disk) {
			expect(file.contents.startsWith("---\n")).toBe(true);
			expect(file.contents).toContain("description:");
		}
	});

	it("resolves the package directory from the src and dist layouts", () => {
		const fromSrc = resolveConsultantResources(join(packageRoot, "src"));
		const fromDist = resolveConsultantResources(join(packageRoot, "dist"));
		expect(fromSrc.origin).toBe("package");
		expect(fromDist).toEqual(fromSrc);
		expect(fromSrc.skillPaths).toEqual([join(packageRoot, "resources", "skills")]);
		expect(fromSrc.promptPaths).toEqual([join(packageRoot, "resources", "prompts")]);
		expect(readFileSync(join(fromSrc.skillPaths[0] ?? "", "client-log", "SKILL.md"), "utf8")).toContain(
			"name: client-log",
		);
		expect(readFileSync(join(fromSrc.promptPaths[0] ?? "", "meddpicc-qualify.md"), "utf8")).toContain("$ARGUMENTS");
	});

	it("materializes a cache when the module directory has no matching resources", () => {
		const root = mkdtempSync(join(tmpdir(), "consultant-resources-"));
		roots.push(root);
		mkdirSync(join(root, "src"), { recursive: true });
		mkdirSync(join(root, "resources", "prompts"), { recursive: true });
		writeFileSync(join(root, "resources", "prompts", "client-log.md"), "stale\n");
		const resolved = resolveConsultantResources(join(root, "src"));
		expect(resolved.origin).toBe("cache");
		expect(resolved.skillPaths[0]?.startsWith(join(packageRoot, "resources"))).toBe(false);
		for (const file of listEmbeddedResources()) {
			const base = file.path.startsWith("skills/") ? resolved.skillPaths[0] : resolved.promptPaths[0];
			const relativePath = file.path.startsWith("skills/")
				? file.path.slice("skills/".length)
				: file.path.slice("prompts/".length);
			expect(readFileSync(join(base ?? "", relativePath), "utf8")).toBe(file.contents);
		}
	});
});
