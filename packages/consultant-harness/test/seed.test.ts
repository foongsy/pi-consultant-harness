import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	listMeddpiccGaps,
	listMissingProposalSections,
	listSeedFiles,
	parseRecord,
	proposalReviewNotes,
	readSeedFile,
	serializeRecord,
	type WorkspaceRecord,
} from "../src/index.ts";
import { splitFrontmatter } from "../src/markdown.ts";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function diskSeedFiles(): Array<{ path: string; contents: string }> {
	const files: Array<{ path: string; contents: string }> = [];
	const seedRoot = join(packageRoot, "seed");
	const visit = (directory: string): void => {
		for (const name of readdirSync(directory).sort()) {
			const path = join(directory, name);
			if (statSync(path).isDirectory()) {
				visit(path);
				continue;
			}
			if (!name.endsWith(".md")) continue;
			files.push({
				path: relative(seedRoot, path).split("\\").join("/"),
				contents: readFileSync(path, "utf8"),
			});
		}
	};
	visit(seedRoot);
	return files;
}

function requireRecord(path: string): WorkspaceRecord {
	const contents = readSeedFile(path);
	expect(contents).toBeTypeOf("string");
	const parsed = parseRecord(contents ?? "");
	expect(parsed.ok, JSON.stringify(parsed.ok ? "" : parsed.issues)).toBe(true);
	if (!parsed.ok) throw new Error(path);
	return parsed.value;
}

describe("seed dataset", () => {
	it("matches the markdown files on disk and the embedded copy", () => {
		const disk = diskSeedFiles();
		expect(disk.map((file) => file.path)).toEqual([
			"clients/helios-grid.md",
			"clients/lumen-health.md",
			"opportunities/helios-oms.md",
			"opportunities/lumen-data-platform.md",
			"proposals/helios-oms-proposal.md",
		]);
		expect(listSeedFiles()).toEqual(disk);
	});

	it("parses every file, round-trips prose, and keeps links consistent", () => {
		const records = listSeedFiles().map((file) => ({ path: file.path, record: requireRecord(file.path) }));
		const clients = new Set(records.flatMap((entry) => (entry.record.kind === "client" ? [entry.record.id] : [])));
		const opportunities = new Set(
			records.flatMap((entry) => (entry.record.kind === "opportunity" ? [entry.record.id] : [])),
		);
		expect(clients).toEqual(new Set(["helios-grid", "lumen-health"]));
		expect(opportunities).toEqual(new Set(["helios-oms", "lumen-data-platform"]));
		for (const entry of records) {
			const contents = readSeedFile(entry.path) ?? "";
			const written = serializeRecord(entry.record);
			const again = parseRecord(written);
			expect(again).toEqual({ ok: true, value: entry.record });
			const original = splitFrontmatter(contents);
			const serialized = splitFrontmatter(written);
			expect(original.ok && serialized.ok).toBe(true);
			if (!original.ok || !serialized.ok) continue;
			expect(serialized.value.body).toBe(original.value.body);
			if (entry.record.kind === "opportunity") expect(clients.has(entry.record.clientId)).toBe(true);
			if (entry.record.kind === "proposal") {
				expect(clients.has(entry.record.clientId)).toBe(true);
				expect(opportunities.has(entry.record.opportunityId)).toBe(true);
				expect(listMissingProposalSections(entry.record.body)).toEqual([]);
				expect(proposalReviewNotes(entry.record.body)).toContain("economic buyer");
			}
		}
	});

	it("carries mixed MEDDPICC strength so gap detection has something to find", () => {
		const helios = requireRecord("opportunities/helios-oms.md");
		const lumen = requireRecord("opportunities/lumen-data-platform.md");
		expect(helios.kind).toBe("opportunity");
		expect(lumen.kind).toBe("opportunity");
		if (helios.kind !== "opportunity" || lumen.kind !== "opportunity") return;
		expect(helios.stage).not.toBe(lumen.stage);
		expect(listMeddpiccGaps(helios.meddpicc)).toEqual([
			{ element: "decisionProcess", reason: "weak" },
			{ element: "paperProcess", reason: "missing" },
		]);
		expect(listMeddpiccGaps(lumen.meddpicc)).toEqual([
			{ element: "metrics", reason: "weak" },
			{ element: "economicBuyer", reason: "missing" },
			{ element: "decisionCriteria", reason: "absent" },
			{ element: "decisionProcess", reason: "absent" },
			{ element: "paperProcess", reason: "absent" },
			{ element: "competition", reason: "weak" },
		]);
		expect(helios.meddpicc?.metrics?.status).toBe("strong");
		expect(helios.meddpicc?.champion?.evidence).toContain("Priya Shah");
	});

	it("keeps stakeholders, a discovery log, and extracted action items on each client", () => {
		for (const path of ["clients/helios-grid.md", "clients/lumen-health.md"]) {
			const record = requireRecord(path);
			expect(record.kind).toBe("client");
			if (record.kind !== "client") continue;
			expect(record.stakeholders?.length).toBeGreaterThanOrEqual(2);
			expect(record.meetings?.length).toBeGreaterThanOrEqual(1);
			const actions = record.meetings?.[0]?.actionItems ?? [];
			expect(actions.length).toBeGreaterThanOrEqual(2);
			expect(actions.every((item) => item.text.length > 0)).toBe(true);
		}
		const helios = requireRecord("clients/helios-grid.md");
		expect(helios.kind === "client" && helios.source).toEqual({ type: "manual", ref: "seed:helios-grid" });
		expect(helios.kind === "client" && helios.stakeholders?.[0]?.extra?.[0]?.key).toBe("email");
	});
});
