/**
 * Consulting MEDDPICC score, gap questions, and field updates.
 * `partial` and `strong` are not gaps. An explicit score is kept. Otherwise strong is 5,
 * partial is 3, weak is 1, and missing, unknown, or absent is 0. The total is out of 40.
 * Ready means no gaps and at least 80 percent. Developing means at least 50 percent.
 */

import type { MeddpiccAssessment, MeddpiccElement, MeddpiccField, MeddpiccGap, MeddpiccStatus } from "./opportunity.ts";
import { listMeddpiccGaps, MEDDPICC_ELEMENTS, meddpiccField, withMeddpiccField } from "./opportunity.ts";

/** Highest total, eight elements times a score of 5. */
export const MEDDPICC_SCORE_MAX = MEDDPICC_ELEMENTS.length * 5;

/** How far a pursuit is from a qualified recommendation. */
export type MeddpiccReadiness = "early" | "developing" | "ready";

/** Score of one element. Absent elements score 0. */
export interface MeddpiccElementScore {
	element: MeddpiccElement;
	status: MeddpiccStatus | "absent";
	score: number;
}

/** Overall readiness for one assessment. */
export interface MeddpiccScoreReport {
	total: number;
	maximum: number;
	percent: number;
	readiness: MeddpiccReadiness;
	gaps: MeddpiccGap[];
	elements: MeddpiccElementScore[];
}

/** One `--set` or `--gap` update. Unset fields are left as they were. */
export interface MeddpiccFieldPatch {
	element: MeddpiccElement;
	status?: MeddpiccStatus;
	score?: number;
	evidence?: string;
	/** True when the evidence segment was present. An empty evidence clears it. */
	evidenceSet: boolean;
	/** When set, replaces the element's gap list. */
	gaps?: string[];
}

const QUESTIONS: Record<MeddpiccElement, { unknown: string; missing: string; weak: string }> = {
	metrics: {
		unknown:
			"What business outcomes will this engagement change in the first two quarters, and what baseline will the client defend?",
		missing: "Which outcome metric is still unmeasured, and who can produce the baseline before the proposal?",
		weak: "The metric is named but not quantified. What is the baseline, the target, and the cost of leaving it unchanged?",
	},
	economicBuyer: {
		unknown: "Who can sign the statement of work, and what fee threshold forces them into the decision?",
		missing: "The signer is not identified. Who approves fees at this size, and have they been in a working session?",
		weak: "A possible signer is named but has not engaged. What would make them take a meeting, and who can introduce them?",
	},
	decisionCriteria: {
		unknown:
			"What must the approach satisfy for the client to choose it: scope, operating model, integration, risk, or timeline?",
		missing: "Decision criteria are not recorded. Which requirements are must-have, and who wrote them?",
		weak: "Criteria are vague. Which ones are scored, and which would eliminate a competitor or the incumbent?",
	},
	decisionProcess: {
		unknown: "What are the stage gates from this conversation to award, who votes at each gate, and who can stop it?",
		missing:
			"No decision path is documented. What meeting or committee turns a recommendation into a signed engagement?",
		weak: "A forum exists but the path is unclear. Who votes, what do they read, and what happens after a yes?",
	},
	paperProcess: {
		unknown:
			"What procurement, security, and contracting steps sit between a verbal yes and a signed statement of work?",
		missing:
			"Procurement is not engaged. Is an RFP, a master agreement, or a security review required above this fee?",
		weak: "The paper process is only partly known. Who owns the contract vehicle, and how long do legal and security review take?",
	},
	identifyPain: {
		unknown: "What operating pain is costly enough that the client will fund work this quarter, and who feels it?",
		missing:
			"The pain is not evidenced. Which incident, metric, or failed workaround shows the cost of doing nothing?",
		weak: "The pain is described but not tied to cost or urgency. What happens if this waits two quarters?",
	},
	champion: {
		unknown: "Who will sell this internally when we are not in the room, and do they have access to the signer?",
		missing: "No champion is identified. Who has already spent political capital on this problem?",
		weak: "A supporter is named but is not yet a champion. Will they host the steering review and defend the recommendation?",
	},
	competition: {
		unknown: "Who else can win this work: an incumbent, another firm, an internal team, or a decision to wait?",
		missing:
			"Alternatives are not named. What is the incumbent offering, and is an internal team bidding to do it themselves?",
		weak: "A competitor is named but not compared. Where do we win and lose against them on the decision criteria?",
	},
};

/** Score an assessment. Missing elements are absent and count as gaps. */
export function scoreMeddpicc(assessment: MeddpiccAssessment | undefined): MeddpiccScoreReport {
	const elements: MeddpiccElementScore[] = [];
	let total = 0;
	for (const element of MEDDPICC_ELEMENTS) {
		const field = meddpiccField(assessment, element);
		const score = fieldScore(field);
		total += score;
		elements.push({ element, status: field?.status ?? "absent", score });
	}
	const gaps = listMeddpiccGaps(assessment);
	const percent = Math.round((total / MEDDPICC_SCORE_MAX) * 100);
	return {
		total,
		maximum: MEDDPICC_SCORE_MAX,
		percent,
		readiness: readinessOf(percent, gaps.length),
		gaps,
		elements,
	};
}

/** The discovery question for one gap. Absent and unknown share a question. */
export function meddpiccDiscoveryQuestion(element: MeddpiccElement, reason: MeddpiccGap["reason"]): string {
	const entry = QUESTIONS[element];
	switch (reason) {
		case "absent":
		case "unknown":
			return entry.unknown;
		case "missing":
			return entry.missing;
		case "weak":
			return entry.weak;
	}
}

/** `early 0/40 (0%)`. */
export function formatMeddpiccReadiness(report: MeddpiccScoreReport): string {
	return `${report.readiness} ${report.total}/${report.maximum} (${report.percent}%)`;
}

/** `metrics (unknown), paperProcess (missing)`, or `none`. */
export function formatMeddpiccGaps(gaps: readonly MeddpiccGap[]): string {
	if (gaps.length === 0) return "none";
	return gaps.map((gap) => `${gap.element} (${gap.reason})`).join(", ");
}

/**
 * Apply patches onto a copy of the assessment.
 * A new element needs a status. Gap lists replace, and other elements are left in place.
 */
export function applyMeddpiccUpdates(
	assessment: MeddpiccAssessment | undefined,
	patches: readonly MeddpiccFieldPatch[],
): { ok: true; assessment: MeddpiccAssessment; elements: MeddpiccElement[] } | { ok: false; message: string } {
	const merged = mergePatches(patches);
	if (!merged.ok) return merged;
	let next = assessment;
	const elements: MeddpiccElement[] = [];
	for (const patch of merged.patches) {
		const applied = applyPatch(meddpiccField(next, patch.element), patch);
		if (!applied.ok) return applied;
		next = withMeddpiccField(next, patch.element, applied.field);
		elements.push(patch.element);
	}
	return { ok: true, assessment: next ?? {}, elements };
}

function fieldScore(field: MeddpiccField | undefined): number {
	if (field?.score !== undefined) return field.score;
	if (field === undefined) return 0;
	switch (field.status) {
		case "strong":
			return 5;
		case "partial":
			return 3;
		case "weak":
			return 1;
		case "missing":
		case "unknown":
			return 0;
	}
}

function readinessOf(percent: number, gapCount: number): MeddpiccReadiness {
	if (gapCount === 0 && percent >= 80) return "ready";
	if (percent >= 50) return "developing";
	return "early";
}

function mergePatches(
	patches: readonly MeddpiccFieldPatch[],
): { ok: true; patches: MeddpiccFieldPatch[] } | { ok: false; message: string } {
	const byElement = new Map<MeddpiccElement, MeddpiccFieldPatch>();
	for (const patch of patches) {
		const existing = byElement.get(patch.element);
		if (!existing) {
			byElement.set(patch.element, { ...patch, gaps: patch.gaps ? [...patch.gaps] : undefined });
			continue;
		}
		const combined = combinePatch(existing, patch);
		if (!combined.ok) return combined;
		byElement.set(patch.element, combined.patch);
	}
	const merged: MeddpiccFieldPatch[] = [];
	for (const element of MEDDPICC_ELEMENTS) {
		const patch = byElement.get(element);
		if (patch) merged.push(patch);
	}
	return { ok: true, patches: merged };
}

function combinePatch(
	existing: MeddpiccFieldPatch,
	patch: MeddpiccFieldPatch,
): { ok: true; patch: MeddpiccFieldPatch } | { ok: false; message: string } {
	let status = existing.status;
	let score = existing.score;
	let evidence = existing.evidence;
	let evidenceSet = existing.evidenceSet;
	let gaps = existing.gaps ? [...existing.gaps] : undefined;
	if (patch.status !== undefined) {
		if (status !== undefined) return { ok: false, message: `${patch.element} was set more than once.` };
		status = patch.status;
	}
	if (patch.score !== undefined) {
		if (score !== undefined) return { ok: false, message: `${patch.element} score was set more than once.` };
		score = patch.score;
	}
	if (patch.evidenceSet) {
		if (evidenceSet) return { ok: false, message: `${patch.element} evidence was set more than once.` };
		evidenceSet = true;
		evidence = patch.evidence;
	}
	if (patch.gaps) gaps = [...(gaps ?? []), ...patch.gaps];
	const next: MeddpiccFieldPatch = { element: existing.element, evidenceSet };
	if (status !== undefined) next.status = status;
	if (score !== undefined) next.score = score;
	if (evidence !== undefined) next.evidence = evidence;
	if (gaps) next.gaps = gaps;
	return { ok: true, patch: next };
}

function applyPatch(
	existing: MeddpiccField | undefined,
	patch: MeddpiccFieldPatch,
): { ok: true; field: MeddpiccField } | { ok: false; message: string } {
	const status = patch.status ?? existing?.status ?? (patch.gaps !== undefined ? "unknown" : undefined);
	if (status === undefined) return { ok: false, message: `${patch.element} needs a status.` };
	const field: MeddpiccField = { status };
	const score = patch.score !== undefined ? patch.score : existing?.score;
	if (score !== undefined) field.score = score;
	if (patch.evidenceSet) {
		if (patch.evidence !== undefined) field.evidence = patch.evidence;
	} else if (existing?.evidence !== undefined) {
		field.evidence = existing.evidence;
	}
	if (patch.gaps !== undefined) field.gaps = patch.gaps;
	else if (existing?.gaps) field.gaps = existing.gaps;
	if (existing?.extra && existing.extra.length > 0) field.extra = existing.extra;
	return { ok: true, field };
}
