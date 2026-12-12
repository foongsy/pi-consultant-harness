import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { writeRecordFile } from "../src/document.ts";
import { findSection, upsertSection } from "../src/markdown.ts";
import {
	listMissingProposalSections,
	PROPOSAL_REVIEW_SECTION,
	PROPOSAL_SECTIONS,
	parseProposal,
	proposalReviewNotes,
	serializeProposal,
} from "../src/proposal.ts";
import { completeProposalArguments, runProposalCommand } from "../src/proposal-command.ts";
import { renderProposalHtml, renderProposalMarkdown } from "../src/proposal-export.ts";
import { scaffoldWorkspace } from "../src/workspace.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
	vi.useRealTimers();
});

function workspace(seed = true): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-proposal-"));
	roots.push(root);
	scaffoldWorkspace(root, seed ? { seed: true } : undefined);
	return root;
}

describe("/proposal draft", () => {
	it("writes the six sections from the active client and opportunity, and refuses to overwrite", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-12-12T15:00:00.000Z"));
		const root = workspace();
		const state = { client: "helios-grid", opportunity: "helios-oms" };
		const created = runProposalCommand(root, state, "draft helios-oms-working");
		expect(created.kind).toBe("show");
		if (created.kind !== "show") return;
		expect(created.level).toBe("info");
		expect(created.message).toContain("Created proposals/helios-oms-working.md.");
		const text = readFileSync(join(root, "proposals", "helios-oms-working.md"), "utf8");
		const parsed = parseProposal(text);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.value.clientId).toBe("helios-grid");
		expect(parsed.value.opportunityId).toBe("helios-oms");
		expect(parsed.value.status).toBe("draft");
		expect(parsed.value.version).toBe("0.1");
		expect(parsed.value.updatedAt).toBe("2026-12-12");
		expect(parsed.value.title).toBe("Helios Grid: Outage management modernization");
		expect(listMissingProposalSections(parsed.value.body)).toEqual([]);
		expect(findSection(parsed.value.body, PROPOSAL_REVIEW_SECTION)).toBeUndefined();
		const summary = findSection(parsed.value.body, "Executive Summary")?.body ?? "";
		expect(summary).toContain("Helios Grid");
		expect(summary).toContain("Electric utilities");
		expect(summary).toContain("USD 1800000");
		expect(summary).toContain("2026-06-30");
		expect(summary).toContain("1,100");
		const scope = findSection(parsed.value.body, "Scope & Deliverables")?.body ?? "";
		expect(scope).toContain("Priya Shah");
		expect(scope).toContain("Marcus Hale");
		expect(scope).toContain("Elena Voss");
		expect(scope).toContain("Introduce Marcus Hale for a 30-minute benefits review");
		const problem = findSection(parsed.value.body, "Problem & Objectives")?.body ?? "";
		expect(problem).toContain("2026-02-18T15:00:00Z");
		expect(problem).toContain("Discovery call");
		const risks = findSection(parsed.value.body, "Assumptions & Risks")?.body ?? "";
		expect(risks).toContain("Paper process");
		expect(risks).toContain("Economic buyer");
		const again = serializeProposal(parsed.value);
		const roundTrip = parseProposal(again);
		expect(roundTrip.ok).toBe(true);
		if (!roundTrip.ok) return;
		expect(roundTrip.value.body.sections.map((section) => section.title)).toEqual(
			parsed.value.body.sections.map((section) => section.title),
		);

		const refused = runProposalCommand(root, state, "draft helios-oms-working");
		expect(refused.kind).toBe("show");
		if (refused.kind !== "show") return;
		expect(refused.level).toBe("warning");
		expect(refused.message).toContain("already exists");
		expect(readFileSync(join(root, "proposals", "helios-oms-working.md"), "utf8")).toBe(text);
	});

	it("refreshes the six sections and keeps review notes and other sections", () => {
		const root = workspace();
		const before = readFileSync(join(root, "proposals", "helios-oms-proposal.md"), "utf8");
		const parsed = parseProposal(before);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const withNotes = {
			...parsed.value,
			body: upsertSection(parsed.value.body, "Commercial notes", "Keep this.\n"),
		};
		const saved = writeRecordFile(root, withNotes, { overwrite: true });
		expect(saved.ok).toBe(true);
		const refreshed = runProposalCommand(
			root,
			{ opportunity: "helios-oms" },
			'draft helios-oms-proposal --force --title "Refreshed Helios"',
		);
		expect(refreshed.kind).toBe("show");
		if (refreshed.kind !== "show") return;
		expect(refreshed.message).toContain("Replaced proposals/helios-oms-proposal.md.");
		expect(refreshed.message).toContain("Review & Red Team was left in place.");
		const after = parseProposal(readFileSync(join(root, "proposals", "helios-oms-proposal.md"), "utf8"));
		expect(after.ok).toBe(true);
		if (!after.ok) return;
		expect(after.value.title).toBe("Refreshed Helios");
		expect(after.value.version).toBe("0.3");
		expect(after.value.preparedBy).toBe("Northline Advisory");
		expect(after.value.status).toBe("draft");
		expect(after.value.clientId).toBe("helios-grid");
		expect(findSection(after.value.body, "Commercial notes")?.body).toContain("Keep this.");
		expect(findSection(after.value.body, "Open questions")?.body).toContain("Who besides Marcus");
		expect(proposalReviewNotes(after.value.body)).toContain("economic buyer");
		expect(findSection(after.value.body, "Executive Summary")?.body).toContain("MEDDPICC gaps are conditions");
		expect(listMissingProposalSections(after.value.body)).toEqual([]);
	});

	it("defaults to the linked proposal and points unstructured notes at the skill", () => {
		const root = workspace();
		const blocked = runProposalCommand(root, { client: "helios-grid", opportunity: "helios-oms" }, "draft");
		expect(blocked.kind).toBe("show");
		if (blocked.kind !== "show") return;
		expect(blocked.level).toBe("warning");
		expect(blocked.message).toContain("proposals/helios-oms-proposal.md already exists");
		const coached = runProposalCommand(root, {}, "draft please write something compelling");
		expect(coached.kind).toBe("show");
		if (coached.kind !== "show") return;
		expect(coached.message).toContain("/proposal-draft");
		expect(coached.message).toContain("/skill:proposal-draft");
		const missing = runProposalCommand(root, {}, "draft");
		expect(missing.kind).toBe("show");
		if (missing.kind !== "show") return;
		expect(missing.message).toContain("No active opportunity");
	});
});

describe("/proposal review", () => {
	it("reports prioritized findings and writes only the review section", () => {
		const root = workspace();
		const path = join(root, "proposals", "helios-oms-proposal.md");
		const before = readFileSync(path, "utf8");
		const parsed = parseProposal(before);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const shown = runProposalCommand(root, { opportunity: "helios-oms" }, "review");
		expect(shown.kind).toBe("show");
		if (shown.kind !== "show") return;
		expect(shown.level).toBe("info");
		expect(shown.message).toContain("Critical:");
		expect(shown.message).toContain("Paper process is missing.");
		expect(shown.message).toContain("Decision process is weak.");
		expect(shown.message).toContain("Priya Shah (");
		expect(shown.message).toContain("Elena Voss (");
		expect(shown.message).toContain("Introduce Marcus Hale for a 30-minute benefits review");
		expect(shown.message).toContain("Decision process (weak) is not reflected in Assumptions & Risks.");
		expect(shown.message.indexOf("Critical:")).toBeLessThan(shown.message.indexOf("High:"));
		expect(readFileSync(path, "utf8")).toBe(before);

		const written = runProposalCommand(root, {}, "review helios-oms-proposal --write");
		expect(written.kind).toBe("show");
		if (written.kind !== "show") return;
		expect(written.message).toContain(`Wrote proposals/helios-oms-proposal.md (${PROPOSAL_REVIEW_SECTION}).`);
		const after = parseProposal(readFileSync(path, "utf8"));
		expect(after.ok).toBe(true);
		if (!after.ok) return;
		expect(after.value.version).toBe(parsed.value.version);
		expect(after.value.updatedAt).toBe(parsed.value.updatedAt);
		expect(after.value.preparedBy).toBe(parsed.value.preparedBy);
		expect(after.value.status).toBe(parsed.value.status);
		expect(after.value.clientId).toBe(parsed.value.clientId);
		expect(after.value.opportunityId).toBe(parsed.value.opportunityId);
		for (const title of [...PROPOSAL_SECTIONS, "Open questions"]) {
			expect(findSection(after.value.body, title)?.body).toBe(findSection(parsed.value.body, title)?.body);
		}
		expect(proposalReviewNotes(after.value.body)).toContain("Paper process is missing.");
	});

	it("flags missing, empty, and placeholder sections", () => {
		const root = workspace();
		const parsed = parseProposal(readFileSync(join(root, "proposals", "helios-oms-proposal.md"), "utf8"));
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const body = upsertSection(
			{
				preamble: parsed.value.body.preamble,
				sections: parsed.value.body.sections.filter((section) => section.title !== "Timeline"),
			},
			"Scope & Deliverables",
			"\n",
		);
		const document = {
			...parsed.value,
			id: "gap-check",
			body: upsertSection(body, "Proposed Approach", "TBD\n"),
		};
		expect(writeRecordFile(root, document).ok).toBe(true);
		const review = runProposalCommand(root, {}, "review gap-check");
		expect(review.kind).toBe("show");
		if (review.kind !== "show") return;
		expect(review.message).toContain("Timeline is missing.");
		expect(review.message).toContain("Scope & Deliverables is empty.");
		expect(review.message).toContain("Proposed Approach is a placeholder.");
	});

	it("does not flag stakeholders or actions that the draft quoted", () => {
		const root = workspace();
		const drafted = runProposalCommand(root, { opportunity: "helios-oms" }, "draft helios-quoted");
		expect(drafted.kind).toBe("show");
		if (drafted.kind !== "show") return;
		expect(drafted.level).toBe("info");
		const review = runProposalCommand(root, { opportunity: "helios-oms" }, "review helios-quoted");
		expect(review.kind).toBe("show");
		if (review.kind !== "show") return;
		for (const title of PROPOSAL_SECTIONS) {
			expect(review.message).not.toContain(`${title} is missing.`);
			expect(review.message).not.toContain(`${title} is empty.`);
			expect(review.message).not.toContain(`${title} is a placeholder.`);
			expect(review.message).not.toContain(`${title} is not substantive.`);
		}
		expect(review.message).not.toContain("is not mentioned");
		expect(review.message).not.toContain("is not reflected");
		expect(review.message).not.toContain("is not reflected in Assumptions & Risks.");
		expect(review.message).toContain("Paper process is missing.");
		const coached = runProposalCommand(root, {}, "review this looks risky");
		expect(coached.kind).toBe("show");
		if (coached.kind !== "show") return;
		expect(coached.message).toContain("/proposal-review");
	});
});

describe("/proposal export", () => {
	it("writes clean markdown and escaped standalone HTML with no external resources", () => {
		const root = workspace();
		const drafted = runProposalCommand(root, { opportunity: "helios-oms" }, "draft helios-export");
		expect(drafted.kind).toBe("show");
		if (drafted.kind !== "show") return;
		runProposalCommand(root, {}, "review helios-export --write");
		const markdownOnly = runProposalCommand(root, {}, "export helios-export --out exports");
		expect(markdownOnly.kind).toBe("show");
		if (markdownOnly.kind !== "show") return;
		const markdownPath = join(root, "exports", "helios-export.md");
		expect(markdownOnly.message).toContain(markdownPath);
		expect(markdownOnly.message).not.toContain(".html");
		const markdown = readFileSync(markdownPath, "utf8");
		expect(markdown.startsWith("---")).toBe(false);
		expect(markdown).not.toContain("kind: proposal");
		expect(markdown).not.toContain("Findings:");
		expect(markdown).toContain("## Executive Summary");
		for (const title of PROPOSAL_SECTIONS) expect(markdown).toContain(`## ${title}`);
		expect(markdown).not.toContain(`## ${PROPOSAL_REVIEW_SECTION}`);

		const both = runProposalCommand(root, {}, "export helios-export --format both --out exports");
		expect(both.kind).toBe("show");
		if (both.kind !== "show") return;
		const htmlPath = join(root, "exports", "helios-export.html");
		expect(both.message).toContain(markdownPath);
		expect(both.message).toContain(htmlPath);
		const html = readFileSync(htmlPath, "utf8");
		expect(html).toContain("<style>");
		expect(html).toContain("@media print");
		expect(html).toContain("Executive Summary");
		expect(html).not.toContain("<script");
		expect(html).not.toContain("<link");
		expect(html).not.toContain("href=");
		expect(html).not.toContain("src=");
		expect(html).not.toContain("url(");
		expect(html).not.toContain("@import");
		expect(html).not.toContain("cdn");
		expect(html).not.toMatch(/https?:\/\//);
		expect(html).not.toContain("Findings:");
		expect(readFileSync(join(root, "proposals", "helios-export.md"), "utf8")).toContain("kind: proposal");

		const withReview = runProposalCommand(
			root,
			{},
			"export helios-export --format md --include-review --out exports/with-review.md",
		);
		expect(withReview.kind).toBe("show");
		if (withReview.kind !== "show") return;
		const reviewed = readFileSync(join(root, "exports", "with-review.md"), "utf8");
		expect(reviewed).toContain(`## ${PROPOSAL_REVIEW_SECTION}`);
		expect(reviewed).toContain("Paper process is missing.");
		expect(reviewed.startsWith("---")).toBe(false);

		const source = runProposalCommand(root, {}, "export helios-export --out proposals/helios-export.md");
		expect(source.kind).toBe("show");
		if (source.kind !== "show") return;
		expect(source.level).toBe("warning");
		expect(source.message).toContain("Refusing to overwrite the proposal record");
	});

	it("escapes raw HTML in the standalone document", () => {
		const html = renderProposalHtml(
			`A & B <script>`,
			[
				"# Title",
				"",
				"<script>alert(1)</script>",
				"",
				"**bold** and AT&T",
				"",
				"`<img src=x onerror=alert(1)>`",
				"",
				"[click](javascript:alert(1))",
				"",
			].join("\n"),
		);
		expect(html).toContain("<title>A &amp; B &lt;script&gt;</title>");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(html).toContain("<strong>bold</strong>");
		expect(html).toContain("AT&amp;T");
		expect(html).not.toContain("AT&amp;amp;T");
		expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
		expect(html).not.toMatch(/<script/i);
		expect(html).not.toMatch(/<img/i);
		expect(html).not.toContain("href=");
		expect(html).not.toContain("<link");
		expect(html).not.toMatch(/https?:\/\//);
		expect(html).toContain("<style>");
		expect(html).toContain("@media print");

		const root = workspace();
		const parsed = parseProposal(readFileSync(join(root, "proposals", "helios-oms-proposal.md"), "utf8"));
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const clientFacing = renderProposalMarkdown(parsed.value, "client");
		expect(clientFacing).not.toContain("Do not send this version outside the pursuit team.");
		expect(clientFacing).not.toContain("kind: proposal");
		expect(renderProposalMarkdown(parsed.value, "internal")).toContain(
			"Do not send this version outside the pursuit team.",
		);
	});
});

describe("proposal argument completions", () => {
	it("completes subcommands, proposal slugs, opportunity slugs, and flags", () => {
		const slugs = {
			clients: ["helios-grid"],
			opportunities: ["helios-oms"],
			proposals: ["helios-oms-proposal"],
		};
		expect(completeProposalArguments("", slugs)?.map((item) => item.label)).toEqual(["draft", "review", "export"]);
		const draft = completeProposalArguments("draft ", slugs) ?? [];
		expect(draft.map((item) => item.label)).toEqual(
			expect.arrayContaining(["helios-oms-proposal", "helios-oms", "--force"]),
		);
		expect(draft.find((item) => item.label === "helios-oms")?.description).toBe("Opportunity");
		expect(draft.find((item) => item.label === "helios-oms-proposal")?.description).toBe("Proposal");
		expect(completeProposalArguments("export helios-oms-proposal --format h", slugs)?.[0]?.label).toBe("html");
		expect(completeProposalArguments("review --opp h", slugs)?.[0]?.value).toBe("review --opp helios-oms");
		expect(completeProposalArguments("draft acme --client h", slugs)?.[0]?.label).toBe("helios-grid");
		expect(completeProposalArguments("draft acme --title ", slugs)).toBeNull();
		expect(completeProposalArguments("nope", slugs)).toBeNull();
	});
});
