import { mkdtempSync, rmSync } from "node:fs";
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
