import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dispatchClientRequest } from "./clients.ts";
import { dispatchOpportunityRequest } from "./opportunities.ts";
import { dispatchProposalRequest } from "./proposals.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-ui-proposal-"));
	roots.push(root);
	return root;
}

const painEvidence = 'Rostering takes a weekend | each timetable change <script>alert(1)</script> AT&T';

const clientBody = {
	slug: "northwind",
	name: "Northwind Transit",
	industry: "Transit",
	context: "Regional rail operator for AT&T <script>alert(1)</script>",
	stakeholders: [{ name: "Mina Cho", role: "COO", influence: "high", stance: "champion" }],
};

const opportunityBody = {
	slug: "roster",
	title: "Crew rostering",
	client: "northwind",
	stage: "discovery",
	value: 420000,
	currency: "USD",
	close: "2026-10-15",
};

const sections = [
	"Executive Summary",
	"Problem & Objectives",
	"Proposed Approach",
	"Scope & Deliverables",
	"Timeline",
	"Assumptions & Risks",
];

function setup(root: string): void {
	dispatchClientRequest(root, "POST", "/api/clients", clientBody);
	dispatchClientRequest(root, "POST", "/api/clients/northwind/log", {
		at: "2026-05-04T15:00:00Z",
		title: "Discovery call",
		kind: "call",
		attendees: ["Mina Cho"],
		notes: "Crew rostering still takes a weekend after each timetable change.",
		actions: [{ text: "Send the rostering baseline", owner: "Mina Cho", due: "2026-05-11", status: "open" }],
	});
	dispatchOpportunityRequest(root, "POST", "/api/opportunities", opportunityBody);
	dispatchOpportunityRequest(root, "POST", "/api/opportunities/roster/qualify", {
		elements: [{ element: "identifyPain", status: "strong", score: 4, evidence: painEvidence }],
	});
}

describe("proposal routes", () => {
	it("drafts six grounded sections and refuses to overwrite unless force is set", () => {
		const root = workspace();
		setup(root);

		const created = dispatchProposalRequest(root, "POST", "/api/proposals", {
			client: "northwind",
			opportunity: "roster",
		});
		expect(created.kind).toBe("response");
		if (created.kind !== "response") return;
		expect(created.status).toBe(200);
		expect(created.body.ok).toBe(true);
		expect(created.body.through).toBe("harness");
		expect(created.body.modelCalled).toBe(false);
		expect(created.body.path).toBe("proposals/roster-proposal.md");
		expect(created.body.proposal?.clientId).toBe("northwind");
		expect(created.body.proposal?.opportunityId).toBe("roster");
		expect(created.body.proposal?.status).toBe("draft");
		expect(created.body.proposal?.requiredSections.map((section) => section.title)).toEqual(sections);
		expect(created.body.proposal?.requiredSections.every((section) => section.present)).toBe(true);
		const file = readFileSync(join(root, "proposals", "roster-proposal.md"), "utf8");
		expect(file).toBe(created.body.markdown);
		expect(file).toContain("command:/proposal draft");
		expect(file).toContain("clientId: northwind");
		expect(file).toContain("opportunityId: roster");
		expect(file).toContain("Northwind Transit");
		expect(file).toContain("Crew rostering");
		expect(file).toContain("USD 420000");
		expect(file).toContain("2026-10-15");
		expect(file).toContain("Mina Cho");
		expect(file).toContain("Discovery call");
		expect(file).toContain("Send the rostering baseline");
		expect(file).toContain(painEvidence);
		for (const title of sections) expect(file).toContain(`## ${title}`);
		expect(file).not.toContain("## Review & Red Team");

		const refused = dispatchProposalRequest(root, "POST", "/api/proposals", {
			client: "northwind",
			opportunity: "roster",
		});
		expect(refused.kind).toBe("response");
		if (refused.kind !== "response") return;
		expect(refused.status).toBe(400);
		expect(refused.body.ok).toBe(false);
		expect(refused.body.modelCalled).toBe(false);
		expect(refused.body.through).toBe("harness");
		expect(refused.body.message).toContain("proposals/roster-proposal.md already exists");
		expect(refused.body.message).toContain("--force");
		expect(refused.body.markdown).toBeUndefined();
		expect(readFileSync(join(root, "proposals", "roster-proposal.md"), "utf8")).toBe(file);

		const reviewed = dispatchProposalRequest(root, "POST", "/api/proposals/roster-proposal/review", { write: true });
		expect(reviewed.kind).toBe("response");
		if (reviewed.kind !== "response") return;
		const withNotes = readFileSync(join(root, "proposals", "roster-proposal.md"), "utf8");
		expect(withNotes).toContain("## Review & Red Team");

		const refreshed = dispatchProposalRequest(root, "POST", "/api/proposals", {
			client: "northwind",
			opportunity: "roster",
			title: "Refreshed roster",
			force: true,
		});
		expect(refreshed.kind).toBe("response");
		if (refreshed.kind !== "response") return;
		expect(refreshed.body.ok).toBe(true);
		expect(refreshed.body.modelCalled).toBe(false);
		expect(refreshed.body.message).toContain("Replaced proposals/roster-proposal.md.");
		expect(refreshed.body.message).toContain("Review & Red Team was left in place");
		const after = readFileSync(join(root, "proposals", "roster-proposal.md"), "utf8");
		expect(after).toContain("title: Refreshed roster");
		expect(after).toContain("## Review & Red Team");
		expect(after).toContain(painEvidence);
		for (const title of sections) expect(after).toContain(`## ${title}`);
	});

	it("shows review findings and writes them only when asked", () => {
		const root = workspace();
		setup(root);
		dispatchProposalRequest(root, "POST", "/api/proposals", { client: "northwind", opportunity: "roster" });
		const path = join(root, "proposals", "roster-proposal.md");
		const before = readFileSync(path, "utf8");

		const shown = dispatchProposalRequest(root, "POST", "/api/proposals/roster-proposal/review", {});
		expect(shown.kind).toBe("response");
		if (shown.kind !== "response") return;
		expect(shown.status).toBe(200);
		expect(shown.body.ok).toBe(true);
		expect(shown.body.modelCalled).toBe(false);
		expect(shown.body.through).toBe("harness");
		expect(shown.body.review).toContain("Findings:");
		expect(shown.body.review).toContain("Critical:");
		expect(shown.body.review).toContain("Economic buyer");
		expect(shown.body.review?.indexOf("Critical:")).toBeLessThan(shown.body.review?.indexOf("High:") ?? -1);
		expect(shown.body.findings?.length).toBeGreaterThan(0);
		expect(shown.body.counts?.critical).toBeGreaterThan(0);
		expect(shown.body.review).not.toContain("is not mentioned");
		expect(shown.body.review).not.toContain("is not reflected");
		expect(readFileSync(path, "utf8")).toBe(before);

		const written = dispatchProposalRequest(root, "POST", "/api/proposals/roster-proposal/review", { write: true });
		expect(written.kind).toBe("response");
		if (written.kind !== "response") return;
		expect(written.body.modelCalled).toBe(false);
		expect(written.body.message).toContain("Wrote proposals/roster-proposal.md (Review & Red Team).");
		const after = readFileSync(path, "utf8");
		expect(after).toContain("## Review & Red Team");
		expect(after).toContain("Economic buyer");
		expect(after).toContain("version: \"0.1\"");
		for (const title of sections) expect(after).toContain(`## ${title}`);
		expect(after).toContain("Send the rostering baseline");
		expect(written.body.markdown).toBe(after);
	});

	it("exports markdown and escaped standalone HTML without frontmatter or review notes", () => {
		const root = workspace();
		setup(root);
		dispatchProposalRequest(root, "POST", "/api/proposals", { client: "northwind", opportunity: "roster" });
		dispatchProposalRequest(root, "POST", "/api/proposals/roster-proposal/review", { write: true });
		const source = readFileSync(join(root, "proposals", "roster-proposal.md"), "utf8");

		const markdownOnly = dispatchProposalRequest(root, "POST", "/api/proposals/roster-proposal/export", {});
		expect(markdownOnly.kind).toBe("response");
		if (markdownOnly.kind !== "response") return;
		expect(markdownOnly.body.ok).toBe(true);
		expect(markdownOnly.body.modelCalled).toBe(false);
		expect(markdownOnly.body.through).toBe("harness");
		expect(markdownOnly.body.exports).toHaveLength(1);
		const markdownPath = join(root, "exports", "roster-proposal.md");
		expect(markdownOnly.body.exports?.[0]?.path).toBe(markdownPath);
		const markdown = markdownOnly.body.exports?.[0]?.text ?? "";
		expect(markdown.startsWith("---")).toBe(false);
		expect(markdown).not.toContain("kind: proposal");
		expect(markdown).not.toContain("## Review & Red Team");
		expect(markdown).not.toContain("Findings:");
		for (const title of sections) expect(markdown).toContain(`## ${title}`);
		expect(readFileSync(markdownPath, "utf8")).toBe(markdown);
		expect(readFileSync(join(root, "proposals", "roster-proposal.md"), "utf8")).toBe(source);

		const both = dispatchProposalRequest(root, "POST", "/api/proposals/roster-proposal/export", {
			format: "both",
			out: "exports",
		});
		expect(both.kind).toBe("response");
		if (both.kind !== "response") return;
		expect(both.body.modelCalled).toBe(false);
		expect(both.body.exports).toHaveLength(2);
		const html = both.body.exports?.find((file) => file.path.endsWith(".html"))?.text ?? "";
		expect(html).toContain("<!DOCTYPE html>");
		expect(html).toContain("<style>");
		expect(html).toContain("@media print");
		expect(html).toContain("Executive Summary");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(html).toContain("AT&amp;T");
		expect(html).not.toContain("AT&amp;amp;T");
		expect(html).not.toMatch(/<script/i);
		expect(html).not.toContain("<link");
		expect(html).not.toContain("href=");
		expect(html).not.toContain("src=");
		expect(html).not.toContain("url(");
		expect(html).not.toContain("@import");
		expect(html).not.toMatch(/https?:\/\//);
		expect(html).not.toContain("Findings:");
		expect(html).not.toContain("## Review & Red Team");

		const withReview = dispatchProposalRequest(root, "POST", "/api/proposals/roster-proposal/export", {
			format: "md",
			includeReview: true,
			out: "exports/with-review.md",
		});
		expect(withReview.kind).toBe("response");
		if (withReview.kind !== "response") return;
		const reviewed = withReview.body.exports?.[0]?.text ?? "";
		expect(reviewed.startsWith("---")).toBe(false);
		expect(reviewed).toContain("## Review & Red Team");
		expect(reviewed).toContain("Economic buyer");

		const refused = dispatchProposalRequest(root, "POST", "/api/proposals/roster-proposal/export", {
			out: "proposals/roster-proposal.md",
		});
		expect(refused.kind).toBe("response");
		if (refused.kind !== "response") return;
		expect(refused.body.ok).toBe(false);
		expect(refused.body.modelCalled).toBe(false);
		expect(refused.body.message).toContain("Refusing to overwrite the proposal record");
		expect(readFileSync(join(root, "proposals", "roster-proposal.md"), "utf8")).toBe(source);
	});

	it("asks for a slug when more than one proposal is linked, and rejects a client mismatch", () => {
		const root = workspace();
		setup(root);
		dispatchProposalRequest(root, "POST", "/api/proposals", {
			client: "northwind",
			opportunity: "roster",
			slug: "roster-a",
		});
		dispatchProposalRequest(root, "POST", "/api/proposals", {
			client: "northwind",
			opportunity: "roster",
			slug: "roster-b",
		});
		const many = dispatchProposalRequest(root, "POST", "/api/proposals", {
			client: "northwind",
			opportunity: "roster",
		});
		expect(many.kind).toBe("response");
		if (many.kind !== "response") return;
		expect(many.body.ok).toBe(false);
		expect(many.body.modelCalled).toBe(false);
		expect(many.body.message).toContain("More than one proposal");

		const mismatch = dispatchProposalRequest(root, "POST", "/api/proposals", {
			client: "other",
			opportunity: "roster",
			slug: "other-proposal",
		});
		expect(mismatch.kind).toBe("response");
		if (mismatch.kind !== "response") return;
		expect(mismatch.body.ok).toBe(false);
		expect(mismatch.body.modelCalled).toBe(false);
		expect(mismatch.body.message).toContain("does not match");
		expect(existsSync(join(root, "proposals", "other-proposal.md"))).toBe(false);

		const listed = dispatchProposalRequest(root, "GET", "/api/proposals", undefined);
		expect(listed.kind).toBe("response");
		if (listed.kind !== "response") return;
		expect(listed.body.modelCalled).toBe(false);
		expect(listed.body.through).toBe("harness");
		expect(listed.body.opportunities).toEqual([
			{ slug: "roster", title: "Crew rostering", clientId: "northwind" },
		]);
		expect(listed.body.proposals?.map((item) => item.slug)).toEqual(["roster-a", "roster-b"]);
	});

	it("leaves client, opportunity, and pipeline routes on the harness", () => {
		const root = workspace();
		setup(root);
		dispatchProposalRequest(root, "POST", "/api/proposals", { client: "northwind", opportunity: "roster" });

		const brief = dispatchClientRequest(root, "POST", "/api/clients/northwind/brief", {});
		expect(brief.kind).toBe("response");
		if (brief.kind !== "response") return;
		expect(brief.body.modelCalled).toBe(false);
		expect(brief.body.through).toBe("harness");
		expect(brief.body.brief).toContain("Northwind Transit");
		expect(brief.body.brief).toContain("Mina Cho");

		const opportunity = dispatchOpportunityRequest(root, "GET", "/api/opportunities/roster", undefined);
		expect(opportunity.kind).toBe("response");
		if (opportunity.kind !== "response") return;
		expect(opportunity.body.modelCalled).toBe(false);
		expect(opportunity.body.through).toBe("harness");
		expect(
			opportunity.body.qualification?.elements.find((element) => element.element === "identifyPain")?.evidence,
		).toBe(painEvidence);

		const pipeline = dispatchOpportunityRequest(root, "GET", "/api/pipeline", undefined);
		expect(pipeline.kind).toBe("response");
		if (pipeline.kind !== "response") return;
		expect(pipeline.body.modelCalled).toBe(false);
		expect(pipeline.body.through).toBe("harness");
		expect(pipeline.body.pipeline).toContain("roster");
		expect(pipeline.body.pipeline).toContain("Northwind Transit");
	});

	it("keeps proposal actions off the coding agent", () => {
		const source = readFileSync(new URL("./proposals.ts", import.meta.url), "utf8");
		expect(source.includes("@earendil-works/pi-consultant-harness")).toBe(true);
		expect(source.includes("@earendil-works/pi-coding-agent")).toBe(false);
		expect(source.includes(".prompt(")).toBe(false);
		expect(source.includes("buildProposalDocument")).toBe(true);
		expect(source.includes("reviewProposal")).toBe(true);
		expect(source.includes("withProposalReview")).toBe(true);
		expect(source.includes("writeProposalExport")).toBe(true);
		const server = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
		const route = server.slice(server.indexOf('path.startsWith("/api/proposals")'), server.indexOf("vite.middlewares"));
		expect(route.includes("dispatchProposalRequest")).toBe(true);
		expect(route.includes("session.")).toBe(false);
	});
});
