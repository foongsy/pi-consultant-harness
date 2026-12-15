import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	buildProposalDocument,
	formatProposalReview,
	meddpiccElementLabel,
	PIPELINE_COMMAND_USAGE,
	PROPOSAL_REVIEW_SECTION,
	type ProposalDraftInput,
	type ProposalExportFormat,
	type ProposalExportScope,
	readRecordFile,
	renderPipeline,
	renderProposalHtml,
	renderProposalMarkdown,
	reviewProposal,
	runClientCommand,
	runOpportunityCommand,
	runPipelineCommand,
	scaffoldWorkspace,
	withProposalReview,
	writeProposalExport,
} from "@earendil-works/pi-consultant-harness";
import { afterEach, describe, expect, it } from "vitest";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-public-"));
	roots.push(root);
	scaffoldWorkspace(root, { seed: true });
	return root;
}

describe("public pipeline and proposal entry", () => {
	it("calls pipeline, draft, review, and export through the package entry", () => {
		const root = workspace();
		const rejected = runPipelineCommand(root, "extra");
		expect(rejected.kind).toBe("show");
		if (rejected.kind !== "show") return;
		expect(rejected.message).toContain(PIPELINE_COMMAND_USAGE);

		const pipeline = runPipelineCommand(root, "");
		expect(pipeline.kind).toBe("show");
		if (pipeline.kind !== "show") return;
		expect(pipeline.level).toBe("info");
		expect(pipeline.message).toContain("helios-oms");
		expect(renderPipeline(root)).toBe(pipeline.message);

		const client = readRecordFile(root, "clients/helios-grid.md");
		const opportunity = readRecordFile(root, "opportunities/helios-oms.md");
		const proposal = readRecordFile(root, "proposals/helios-oms-proposal.md");
		expect(client.ok).toBe(true);
		expect(opportunity.ok).toBe(true);
		expect(proposal.ok).toBe(true);
		if (!client.ok || client.value.kind !== "client") return;
		if (!opportunity.ok || opportunity.value.kind !== "opportunity") return;
		if (!proposal.ok || proposal.value.kind !== "proposal") return;

		const draftInput = {
			id: "helios-oms-working",
			title: proposal.value.title,
			version: "0.1",
			updatedAt: "2026-12-15",
			client: client.value,
			opportunity: opportunity.value,
		} satisfies ProposalDraftInput;
		const drafted = buildProposalDocument(draftInput);
		expect(drafted.clientId).toBe("helios-grid");
		expect(drafted.opportunityId).toBe("helios-oms");
		expect(meddpiccElementLabel("identifyPain")).toBe("Identify pain");

		const review = reviewProposal({
			proposal: proposal.value,
			client: client.value,
			opportunity: opportunity.value,
		});
		expect(review.counts.critical + review.counts.high + review.counts.medium + review.counts.low).toBe(
			review.findings.length,
		);
		expect(formatProposalReview(proposal.value, review).length).toBeGreaterThan(0);
		const stored = withProposalReview(proposal.value, review);
		expect(stored.body.sections.some((section) => section.title === PROPOSAL_REVIEW_SECTION)).toBe(true);

		const format: ProposalExportFormat = "md";
		const scope: ProposalExportScope = "client";
		const markdown = renderProposalMarkdown(proposal.value, scope);
		expect(markdown.startsWith("---")).toBe(false);
		expect(markdown).not.toContain(PROPOSAL_REVIEW_SECTION);
		const html = renderProposalHtml(proposal.value.title, markdown);
		expect(html).toContain("<!DOCTYPE html>");
		expect(html).not.toContain("<script");
		const written = writeProposalExport(root, proposal.value, format, scope, "exports");
		expect(written.ok).toBe(true);
		if (!written.ok) return;
		expect(written.paths).toHaveLength(1);
	});
});

describe("public client entry", () => {
	it("creates a client, logs a discovery note, and renders a brief", () => {
		const root = mkdtempSync(join(tmpdir(), "consultant-public-client-"));
		roots.push(root);
		scaffoldWorkspace(root);

		const created = runClientCommand(
			root,
			{},
			[
				"new northwind",
				'--name "Northwind Transit"',
				"--industry Transit",
				"--website https://northwind.example",
				'--context "Regional rail operator"',
				'--stakeholder "Mina Cho|COO|high|champion|Owns the operating case"',
			].join(" "),
		);
		expect(created.kind).toBe("show");
		if (created.kind !== "show") return;
		expect(created.level).toBe("info");

		const logged = runClientCommand(
			root,
			{ client: "northwind" },
			[
				"log",
				"--at 2026-05-04T15:00:00Z",
				'--title "Discovery call"',
				"--kind call",
				'--attendee "Mina Cho"',
				'--notes "Crew rostering still takes a weekend after each timetable change."',
				'--action "Send the rostering baseline|Mina Cho|2026-05-11|open"',
			].join(" "),
		);
		expect(logged.kind).toBe("show");
		if (logged.kind !== "show") return;
		expect(logged.level).toBe("info");

		const brief = runClientCommand(root, { client: "northwind" }, "brief northwind");
		expect(brief.kind).toBe("show");
		if (brief.kind !== "show") return;
		expect(brief.level).toBe("info");
		expect(brief.message).toContain("Northwind Transit");
		expect(brief.message).toContain("Mina Cho");
		expect(brief.message).toContain("Send the rostering baseline");

		const markdown = readFileSync(join(root, "clients", "northwind.md"), "utf8");
		expect(markdown).toContain("command:/client new");
		expect(markdown).toContain("name: Mina Cho");
		expect(markdown).toContain("title: Discovery call");
		expect(markdown).toContain("text: Send the rostering baseline");
		const record = readRecordFile(root, "clients/northwind.md");
		expect(record.ok).toBe(true);
		if (!record.ok || record.value.kind !== "client") return;
		expect(record.value.stakeholders?.[0]?.role).toBe("COO");
		expect(record.value.meetings?.[0]?.actionItems?.[0]?.status).toBe("open");
	});
});

describe("public opportunity entry", () => {
	it("creates an opportunity, qualifies MEDDPICC, and lists the pipeline", () => {
		const root = mkdtempSync(join(tmpdir(), "consultant-public-opp-"));
		roots.push(root);
		scaffoldWorkspace(root);
		runClientCommand(root, {}, 'new northwind --name "Northwind Transit"');

		const created = runOpportunityCommand(
			root,
			{},
			[
				"new roster",
				'--title "Crew rostering"',
				"--client northwind",
				"--stage discovery",
				"--value 420000",
				"--currency USD",
				"--close 2026-10-15",
			].join(" "),
		);
		expect(created.kind).toBe("show");
		if (created.kind !== "show") return;
		expect(created.level).toBe("info");

		const qualified = runOpportunityCommand(
			root,
			{},
			[
				"qualify roster",
				'--set "identifyPain|strong|4|Rostering takes a weekend | each timetable change"',
				'--set "champion|partial|3|Mina Cho is the COO and is sponsoring the case"',
				'--gap "champion|Access to the signer | still unconfirmed"',
			].join(" "),
		);
		expect(qualified.kind).toBe("show");
		if (qualified.kind !== "show") return;
		expect(qualified.level).toBe("info");
		expect(qualified.message).toContain("Readiness: early");
		expect(qualified.message).toContain("identifyPain");

		const pipeline = runPipelineCommand(root, "");
		expect(pipeline.kind).toBe("show");
		if (pipeline.kind !== "show") return;
		expect(pipeline.message).toContain("roster");
		expect(pipeline.message).toContain("northwind (Northwind Transit)");
		expect(renderPipeline(root)).toBe(pipeline.message);

		const markdown = readFileSync(join(root, "opportunities", "roster.md"), "utf8");
		expect(markdown).toContain("command:/opp new");
		const record = readRecordFile(root, "opportunities/roster.md");
		expect(record.ok).toBe(true);
		if (!record.ok || record.value.kind !== "opportunity") return;
		expect(record.value.clientId).toBe("northwind");
		expect(record.value.meddpicc?.identifyPain?.evidence).toBe("Rostering takes a weekend | each timetable change");
		expect(record.value.meddpicc?.champion?.gaps).toEqual(["Access to the signer | still unconfirmed"]);
	});
});
