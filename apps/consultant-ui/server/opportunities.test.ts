import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dispatchClientRequest } from "./clients.ts";
import { dispatchOpportunityRequest } from "./opportunities.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-ui-opp-"));
	roots.push(root);
	return root;
}

const clientBody = {
	slug: "northwind",
	name: "Northwind Transit",
	industry: "Transit",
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

const painEvidence = "Rostering takes a weekend | each timetable change";
const championGap = "Access to the signer | still unconfirmed";

describe("opportunity and pipeline routes", () => {
	it("creates an opportunity, updates MEDDPICC, and lists the pipeline without a model", () => {
		const root = workspace();
		dispatchClientRequest(root, "POST", "/api/clients", clientBody);
		dispatchClientRequest(root, "POST", "/api/clients/northwind/log", {
			title: "Discovery call",
			actions: [{ text: "Send the rostering baseline", owner: "Mina Cho", due: "2026-05-11", status: "open" }],
		});

		const created = dispatchOpportunityRequest(root, "POST", "/api/opportunities", opportunityBody);
		expect(created.kind).toBe("response");
		if (created.kind !== "response") return;
		expect(created.status).toBe(200);
		expect(created.body.ok).toBe(true);
		expect(created.body.through).toBe("harness");
		expect(created.body.modelCalled).toBe(false);
		expect(created.body.path).toBe("opportunities/roster.md");
		expect(created.body.markdown).toContain("command:/opp new");
		expect(created.body.markdown).toContain("clientId: northwind");
		const createdView = created.body.qualification;
		expect(createdView?.readiness).toBe("early");
		expect(createdView?.total).toBe(0);
		expect(createdView?.maximum).toBe(40);
		expect(createdView?.elements).toHaveLength(8);
		expect(createdView?.elements.map((element) => element.element)).toEqual([
			"metrics",
			"economicBuyer",
			"decisionCriteria",
			"decisionProcess",
			"paperProcess",
			"identifyPain",
			"champion",
			"competition",
		]);
		expect(createdView?.elements.every((element) => element.question !== undefined)).toBe(true);
		expect(createdView?.value).toBe("USD 420000");

		const qualified = dispatchOpportunityRequest(root, "POST", "/api/opportunities/roster/qualify", {
			elements: [
				{ element: "identifyPain", status: "strong", score: 4, evidence: painEvidence },
				{
					element: "champion",
					status: "partial",
					score: 3,
					evidence: 'Mina Cho is the COO and is "sponsoring" the case',
					gaps: [championGap],
				},
			],
		});
		expect(qualified.kind).toBe("response");
		if (qualified.kind !== "response") return;
		expect(qualified.body.modelCalled).toBe(false);
		expect(qualified.body.through).toBe("harness");
		expect(qualified.body.message).toContain("Readiness: early");
		expect(qualified.body.message).toContain("Score: 7/40");
		const view = qualified.body.qualification;
		expect(view?.readiness).toBe("early");
		expect(view?.total).toBe(7);
		const pain = view?.elements.find((element) => element.element === "identifyPain");
		const champion = view?.elements.find((element) => element.element === "champion");
		const buyer = view?.elements.find((element) => element.element === "economicBuyer");
		expect(pain?.status).toBe("strong");
		expect(pain?.score).toBe(4);
		expect(pain?.evidence).toBe(painEvidence);
		expect(pain?.question).toBeUndefined();
		expect(champion?.status).toBe("partial");
		expect(champion?.score).toBe(3);
		expect(champion?.evidence).toBe('Mina Cho is the COO and is "sponsoring" the case');
		expect(champion?.gaps).toEqual([championGap]);
		expect(champion?.question).toBeUndefined();
		expect(buyer?.reason).toBe("unknown");
		expect(buyer?.question).toContain("Who can sign");
		expect(view?.elements.filter((element) => element.question !== undefined)).toHaveLength(6);

		const read = dispatchOpportunityRequest(root, "GET", "/api/opportunities/roster", undefined);
		expect(read.kind).toBe("response");
		if (read.kind !== "response") return;
		expect(read.body.modelCalled).toBe(false);
		expect(read.body.qualification?.elements.find((element) => element.element === "identifyPain")?.evidence).toBe(
			painEvidence,
		);

		const pipeline = dispatchOpportunityRequest(root, "GET", "/api/pipeline", undefined);
		expect(pipeline.kind).toBe("response");
		if (pipeline.kind !== "response") return;
		expect(pipeline.body.modelCalled).toBe(false);
		expect(pipeline.body.through).toBe("harness");
		expect(pipeline.body.pipeline).toContain("roster");
		expect(pipeline.body.pipeline).toContain("Client: northwind (Northwind Transit)");
		expect(pipeline.body.pipeline).toContain("Stage: discovery");
		expect(pipeline.body.pipeline).toContain("Value: USD 420000");
		expect(pipeline.body.pipeline).toContain("early 7/40 (18%)");
		expect(pipeline.body.pipeline).toContain("Send the rostering baseline");

		const ready = dispatchOpportunityRequest(root, "POST", "/api/opportunities/roster/qualify", {
			elements: [
				"metrics",
				"economicBuyer",
				"decisionCriteria",
				"decisionProcess",
				"paperProcess",
				"identifyPain",
				"champion",
				"competition",
			].map((element) => ({
				element,
				status: "strong",
				score: 5,
				evidence: `${element} is evidenced`,
			})),
		});
		expect(ready.kind).toBe("response");
		if (ready.kind !== "response") return;
		expect(ready.body.modelCalled).toBe(false);
		expect(ready.body.qualification?.readiness).toBe("ready");
		expect(ready.body.qualification?.total).toBe(40);
		expect(ready.body.qualification?.percent).toBe(100);
		expect(ready.body.qualification?.elements.every((element) => element.question === undefined)).toBe(true);
		expect(ready.body.qualification?.elements.find((element) => element.element === "champion")?.gaps).toEqual([
			championGap,
		]);

		const listed = dispatchOpportunityRequest(root, "GET", "/api/pipeline", undefined);
		expect(listed.kind).toBe("response");
		if (listed.kind !== "response") return;
		expect(listed.body.pipeline).toContain("ready 40/40 (100%)");
		expect(listed.body.pipeline).toContain("Gaps: none");

		const file = readFileSync(join(root, "opportunities", "roster.md"), "utf8");
		expect(file).toBe(ready.body.markdown);
		expect(file).toContain("command:/opp new");
		expect(file).toContain("identifyPain is evidenced");
		expect(file).toContain(championGap);
	});

	it("keeps a pipe in evidence and does not clear a gap list", () => {
		const root = workspace();
		dispatchClientRequest(root, "POST", "/api/clients", clientBody);
		dispatchOpportunityRequest(root, "POST", "/api/opportunities", opportunityBody);
		const qualified = dispatchOpportunityRequest(root, "POST", "/api/opportunities/roster/qualify", {
			elements: [
				{
					element: "metrics",
					status: "weak",
					score: 1,
					evidence: "Line one\nLine two",
					gaps: ["Baseline | unsigned"],
				},
			],
		});
		expect(qualified.kind).toBe("response");
		if (qualified.kind !== "response") return;
		const metrics = qualified.body.qualification?.elements.find((element) => element.element === "metrics");
		expect(metrics?.evidence).toBe("Line one\nLine two");
		expect(metrics?.gaps).toEqual(["Baseline | unsigned"]);

		const cleared = dispatchOpportunityRequest(root, "POST", "/api/opportunities/roster/qualify", {
			elements: [{ element: "metrics", gaps: [] }],
		});
		expect(cleared.kind).toBe("response");
		if (cleared.kind !== "response") return;
		expect(cleared.body.ok).toBe(true);
		expect(cleared.body.modelCalled).toBe(false);
		expect(cleared.body.message).toContain("metrics gaps were left in place");
		expect(cleared.body.qualification?.elements.find((element) => element.element === "metrics")?.gaps).toEqual([
			"Baseline | unsigned",
		]);
	});

	it("rejects a missing client and a second create", () => {
		const root = workspace();
		const missing = dispatchOpportunityRequest(root, "POST", "/api/opportunities", opportunityBody);
		expect(missing.kind).toBe("response");
		if (missing.kind !== "response") return;
		expect(missing.status).toBe(400);
		expect(missing.body.ok).toBe(false);
		expect(missing.body.modelCalled).toBe(false);
		expect(missing.body.markdown).toBeUndefined();
		expect(existsSync(join(root, "opportunities", "roster.md"))).toBe(false);

		dispatchClientRequest(root, "POST", "/api/clients", clientBody);
		dispatchOpportunityRequest(root, "POST", "/api/opportunities", opportunityBody);
		const again = dispatchOpportunityRequest(root, "POST", "/api/opportunities", opportunityBody);
		expect(again.kind).toBe("response");
		if (again.kind !== "response") return;
		expect(again.status).toBe(400);
		expect(again.body.ok).toBe(false);
		expect(again.body.modelCalled).toBe(false);
	});

	it("keeps opportunity writes off the coding agent", () => {
		const source = readFileSync(new URL("./opportunities.ts", import.meta.url), "utf8");
		expect(source.includes("@earendil-works/pi-consultant-harness")).toBe(true);
		expect(source.includes("@earendil-works/pi-coding-agent")).toBe(false);
		expect(source.includes(".prompt(")).toBe(false);
		expect(source.includes("runOpportunityCommand")).toBe(true);
		expect(source.includes("runPipelineCommand")).toBe(true);
		const server = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
		const route = server.slice(
			server.indexOf('path.startsWith("/api/opportunities")'),
			server.indexOf("vite.middlewares"),
		);
		expect(route.includes("dispatchOpportunityRequest")).toBe(true);
		expect(route.includes("session.")).toBe(false);
	});
});
