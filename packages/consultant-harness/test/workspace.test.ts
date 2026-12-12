import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listSeedFiles, loadSeedDataset, scaffoldWorkspace } from "../src/index.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-workspace-"));
	roots.push(root);
	return root;
}

describe("workspace scaffolding and seed loading", () => {
	it("creates directories and READMEs once", () => {
		const root = workspace();
		const first = scaffoldWorkspace(root);
		expect(first.failed).toEqual([]);
		expect(first.created).toEqual([
			"clients/",
			"clients/README.md",
			"opportunities/",
			"opportunities/README.md",
			"proposals/",
			"proposals/README.md",
		]);
		const readme = readFileSync(join(root, "clients", "README.md"), "utf8");
		writeFileSync(join(root, "clients", "README.md"), `${readme}User note.\n`);
		const second = scaffoldWorkspace(root);
		expect(second.created).toEqual([]);
		expect(second.skipped).toEqual(first.created);
		expect(readFileSync(join(root, "clients", "README.md"), "utf8")).toBe(`${readme}User note.\n`);
	});

	it("loads the seed without overwriting an edited file", () => {
		const root = workspace();
		const first = loadSeedDataset(root);
		const paths = listSeedFiles().map((file) => file.path);
		expect(first.failed).toEqual([]);
		expect(first.created.filter((path) => path.endsWith(".md"))).toEqual(paths);
		const target = join(root, "clients", "helios-grid.md");
		const original = readFileSync(target, "utf8");
		writeFileSync(target, `${original}\nEdited by hand.\n`);
		const second = loadSeedDataset(root);
		expect(second.created).toEqual([]);
		expect(second.skipped.filter((path) => path.endsWith(".md"))).toEqual(paths);
		expect(readFileSync(target, "utf8")).toBe(`${original}\nEdited by hand.\n`);
	});

	it("scaffolds and seeds together, then skips everything that exists", () => {
		const root = workspace();
		const first = scaffoldWorkspace(root, { seed: true });
		expect(first.failed).toEqual([]);
		expect(first.created).toContain("clients/helios-grid.md");
		expect(first.created).toContain("proposals/helios-oms-proposal.md");
		const second = scaffoldWorkspace(root, { seed: true });
		expect(second.created).toEqual([]);
		expect(second.failed).toEqual([]);
		expect(second.skipped).toEqual(first.created);
	});

	it("reports a directory that is blocked by a file", () => {
		const root = workspace();
		writeFileSync(join(root, "clients"), "not a directory\n");
		const report = scaffoldWorkspace(root);
		expect(report.failed).toContainEqual({ path: "clients/", message: "path exists and is not a directory" });
		expect(report.created).not.toContain("clients/");
	});
});
