import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	listRecordFiles,
	mapRecord,
	parseRecord,
	readRecordFile,
	serializeRecord,
	writeRecordFile,
} from "../src/index.ts";
import { findSection, splitFrontmatter } from "../src/markdown.ts";

const minimal = `---
kind: client
id: acme
name: Acme
---

# Acme

Kept prose.

## Private notes

Do not summarize this away.
`;

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-records-"));
	roots.push(root);
	return root;
}

function issuesOf(markdown: string): string[] {
	const parsed = parseRecord(markdown);
	expect(parsed.ok).toBe(false);
	if (parsed.ok) return [];
	return parsed.issues.map((issue) => `${issue.path}: ${issue.message}`);
}

describe("record round-trip", () => {
	it("preserves prose, extra sections, and unknown frontmatter keys", () => {
		const markdown = minimal.replace(
			"name: Acme\n",
			"name: Acme\naccountOwner: Ada\nstakeholders:\n  - name: Ada\n    role: CTO\n    email: ada@acme.example\n",
		);
		const parsed = parseRecord(markdown);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok || parsed.value.kind !== "client") return;
		expect(parsed.value.industry).toBeUndefined();
		expect(parsed.value.stakeholders?.[0]?.extra?.[0]).toEqual({
			key: "email",
			value: { kind: "string", value: "ada@acme.example" },
		});
		expect(parsed.value.extra?.[0]?.key).toBe("accountOwner");
		const written = serializeRecord(parsed.value);
		const again = parseRecord(written);
		expect(again).toEqual(parsed);
		const originalBody = splitFrontmatter(markdown);
		const writtenBody = splitFrontmatter(written);
		expect(originalBody.ok && writtenBody.ok).toBe(true);
		if (!originalBody.ok || !writtenBody.ok) return;
		expect(writtenBody.value.body).toBe(originalBody.value.body);
		expect(findSection(parsed.value.body, "Private notes")?.body).toContain("Do not summarize");
	});

	it("updates one frontmatter field without rewriting the body", () => {
		const markdown = `---
kind: opportunity
id: oms
title: OMS
clientId: acme
stage: discovery
---

## Qualification notes

Steering meets Tuesday.
`;
		const updated = mapRecord(markdown, (record) => {
			if (record.kind !== "opportunity") return record;
			return { ...record, stage: "proposal" };
		});
		expect(updated.ok).toBe(true);
		if (!updated.ok) return;
		const parsed = parseRecord(updated.value);
		expect(parsed.ok && parsed.value.kind === "opportunity" && parsed.value.stage).toBe("proposal");
		const before = splitFrontmatter(markdown);
		const after = splitFrontmatter(updated.value);
		expect(before.ok && after.ok).toBe(true);
		if (!before.ok || !after.ok) return;
		expect(after.value.body).toBe(before.value.body);
	});

	it("omits optional fields that were not in the file", () => {
		const parsed = parseRecord(minimal);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok || parsed.value.kind !== "client") return;
		expect(parsed.value.stakeholders).toBeUndefined();
		expect(parsed.value.meetings).toBeUndefined();
		expect(parsed.value.source).toBeUndefined();
		const written = serializeRecord(parsed.value);
		expect(written).not.toContain("stakeholders");
		expect(written).not.toContain("meetings");
		expect(written).not.toContain("source");
	});
});

describe("record validation", () => {
	it("rejects missing, malformed, and invalid frontmatter", () => {
		expect(issuesOf("# No frontmatter\n")).toContain("frontmatter: missing frontmatter");
		expect(issuesOf("---\nkind: client\n")).toContain("frontmatter: unterminated frontmatter");
		expect(issuesOf("---\n\tkind: client\n---\n")[0]).toContain("tabs are not allowed");
		expect(issuesOf("---\n- just-a-list\n---\n")).toContain("frontmatter: frontmatter must be a mapping");
		expect(issuesOf("---\nname: Acme\n---\n")).toContain("kind: is required");
		expect(issuesOf("---\nkind: account\nid: acme\nname: Acme\n---\n")).toContain(
			"kind: expected client, opportunity, or proposal",
		);
		expect(issuesOf("---\nkind: client\nid: Acme\nname: Acme\n---\n")).toContain(
			"id: must be a lowercase slug (letters, numbers, and single hyphens)",
		);
		expect(issuesOf('---\nkind: client\nid: acme\nname: ""\n---\n')).toContain("name: must not be empty");
		expect(parseRecord("---\nkind: client\nid: acme\nname: Acme\nwebsite: null\n---\n").ok).toBe(true);
		expect(issuesOf("---\nkind: client\nid: acme\nname: Acme\nstakeholders: null\n---\n")).toContain(
			"stakeholders: expected a sequence",
		);
		expect(
			issuesOf(
				"---\nkind: client\nid: acme\nname: Acme\nstakeholders:\n  - name: Ada\n    influence: extreme\n---\n",
			),
		).toContain("stakeholders[0].influence: expected one of high, medium, low");
		expect(issuesOf("---\nkind: client\nid: acme\nname: Acme\nstakeholders:\n  - role: CTO\n---\n")).toContain(
			"stakeholders[0].name: is required",
		);
		expect(issuesOf("---\nkind: client\nid: acme\nname: Acme\nmeetings:\n  - title: Call\n---\n")).toContain(
			"meetings[0].occurredAt: is required",
		);
		expect(issuesOf("---\nkind: opportunity\nid: oms\ntitle: OMS\nclientId: acme\nstage: dreaming\n---\n")).toContain(
			"stage: expected one of qualifying, discovery, proposal, negotiation, verbal, won, lost, paused",
		);
		expect(
			issuesOf(
				"---\nkind: opportunity\nid: oms\ntitle: OMS\nclientId: acme\nstage: discovery\nestimatedValue: -1\n---\n",
			),
		).toContain("estimatedValue: expected a non-negative number");
		expect(
			issuesOf(
				"---\nkind: opportunity\nid: oms\ntitle: OMS\nclientId: acme\nstage: discovery\nmeddpicc:\n  metrics:\n    status: strong\n    score: 6\n---\n",
			),
		).toContain("meddpicc.metrics.score: expected an integer from 0 to 5");
		expect(
			issuesOf(
				"---\nkind: proposal\nid: p\ntitle: P\nclientId: acme\nopportunityId: oms\nstatus: draft\nversion: 0.3\n---\n",
			),
		).toContain("version: expected a string");
		expect(
			issuesOf(
				'---\nkind: proposal\nid: p\ntitle: P\nclientId: acme\nopportunityId: oms\nstatus: shipped\nversion: "0.3"\n---\n',
			),
		).toContain("status: expected one of draft, internal-review, client-review, accepted, declined, superseded");
	});

	it("accepts a partial opportunity and a proposal with no sections", () => {
		const opportunity = parseRecord(
			"---\nkind: opportunity\nid: oms\ntitle: OMS\nclientId: acme\nstage: discovery\n---\n",
		);
		expect(opportunity.ok).toBe(true);
		if (!opportunity.ok || opportunity.value.kind !== "opportunity") return;
		expect(opportunity.value.meddpicc).toBeUndefined();
		expect(opportunity.value.estimatedValue).toBeUndefined();
		const proposal = parseRecord(
			'---\nkind: proposal\nid: p\ntitle: P\nclientId: acme\nopportunityId: oms\nstatus: draft\nversion: "0.3"\n---\n',
		);
		expect(proposal.ok).toBe(true);
		if (!proposal.ok || proposal.value.kind !== "proposal") return;
		expect(proposal.value.body.sections).toEqual([]);
	});
});

describe("record files", () => {
	it("writes once, refuses a second write, and reads the id back from the path", () => {
		const root = workspace();
		const parsed = parseRecord(minimal);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const first = writeRecordFile(root, parsed.value);
		expect(first).toEqual({ ok: true, path: "clients/acme.md", created: true });
		const second = writeRecordFile(root, parsed.value);
		expect(second.ok).toBe(false);
		const read = readRecordFile(root, "clients/acme.md");
		expect(read).toEqual(parsed);
		expect(listRecordFiles(root, "client")).toEqual(["clients/acme.md"]);
		expect(readRecordFile(root, "clients/other.md").ok).toBe(false);
	});
});
