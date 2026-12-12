import { describe, expect, it } from "vitest";
import {
	applyMeddpiccUpdates,
	MEDDPICC_ELEMENTS,
	MEDDPICC_SCORE_MAX,
	type MeddpiccAssessment,
	meddpiccDiscoveryQuestion,
	scoreMeddpicc,
} from "../src/index.ts";

function strongAssessment(): MeddpiccAssessment {
	const assessment: MeddpiccAssessment = {};
	for (const element of MEDDPICC_ELEMENTS) assessment[element] = { status: "strong", score: 5 };
	return assessment;
}

describe("MEDDPICC scoring", () => {
	it("scores an empty assessment as eight absent gaps", () => {
		const report = scoreMeddpicc(undefined);
		expect(report.total).toBe(0);
		expect(report.maximum).toBe(MEDDPICC_SCORE_MAX);
		expect(report.percent).toBe(0);
		expect(report.readiness).toBe("early");
		expect(report.gaps.map((gap) => gap.reason)).toEqual(MEDDPICC_ELEMENTS.map(() => "absent"));
		expect(meddpiccDiscoveryQuestion("metrics", "absent")).toBe(meddpiccDiscoveryQuestion("metrics", "unknown"));
		expect(meddpiccDiscoveryQuestion("paperProcess", "missing").length).toBeGreaterThan(0);
	});

	it("keeps an explicit score and still treats weak as a gap", () => {
		const report = scoreMeddpicc({
			metrics: { status: "weak", score: 4 },
			champion: { status: "partial", score: 3 },
		});
		expect(report.elements.find((element) => element.element === "metrics")).toEqual({
			element: "metrics",
			status: "weak",
			score: 4,
		});
		expect(report.gaps.map((gap) => gap.element)).toContain("metrics");
		expect(report.gaps.map((gap) => gap.element)).not.toContain("champion");
	});

	it("is ready only when nothing is a gap and the score is at least 80 percent", () => {
		expect(scoreMeddpicc(strongAssessment()).readiness).toBe("ready");
		const partial: MeddpiccAssessment = {};
		for (const element of MEDDPICC_ELEMENTS) partial[element] = { status: "partial", score: 3 };
		const developing = scoreMeddpicc(partial);
		expect(developing.gaps).toEqual([]);
		expect(developing.percent).toBe(60);
		expect(developing.readiness).toBe("developing");
	});

	it("updates one element and leaves the others in place", () => {
		const applied = applyMeddpiccUpdates(
			{ metrics: { status: "unknown", score: 0, evidence: "old" }, champion: { status: "strong", score: 5 } },
			[
				{ element: "metrics", status: "strong", score: 4, evidence: "Winter overtime", evidenceSet: true },
				{ element: "paperProcess", evidenceSet: false, gaps: ["RFP unknown"] },
			],
		);
		expect(applied.ok).toBe(true);
		if (!applied.ok) return;
		expect(applied.elements).toEqual(["metrics", "paperProcess"]);
		expect(applied.assessment.metrics).toEqual({ status: "strong", score: 4, evidence: "Winter overtime" });
		expect(applied.assessment.champion).toEqual({ status: "strong", score: 5 });
		expect(applied.assessment.paperProcess).toEqual({ status: "unknown", gaps: ["RFP unknown"] });
		expect(scoreMeddpicc(applied.assessment).gaps.map((gap) => gap.element)).toContain("paperProcess");
		expect(scoreMeddpicc(applied.assessment).gaps.map((gap) => gap.element)).not.toContain("metrics");
	});

	it("refuses a new element without a status and a repeated status", () => {
		const missing = applyMeddpiccUpdates(undefined, [{ element: "metrics", evidenceSet: true, evidence: "named" }]);
		expect(missing).toEqual({ ok: false, message: "metrics needs a status." });
		const twice = applyMeddpiccUpdates(undefined, [
			{ element: "metrics", status: "weak", evidenceSet: false },
			{ element: "metrics", status: "strong", evidenceSet: false },
		]);
		expect(twice).toEqual({ ok: false, message: "metrics was set more than once." });
	});
});
