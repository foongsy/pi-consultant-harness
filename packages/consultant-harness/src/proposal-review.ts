/**
 * Deterministic red-team review of a proposal against its client and opportunity.
 * Findings are ordered by severity. The review section is the only body text this module rewrites.
 */

import { type ClientDocument, formatActionItem, openActionItems, type Stakeholder } from "./client.ts";
import { findSection, type MarkdownBody, upsertSection } from "./markdown.ts";
import {
	listMeddpiccGaps,
	MEDDPICC_ELEMENTS,
	type MeddpiccElement,
	type MeddpiccGap,
	meddpiccField,
	type OpportunityDocument,
} from "./opportunity.ts";
import { PROPOSAL_REVIEW_SECTION, PROPOSAL_SECTIONS, type ProposalDocument } from "./proposal.ts";
import { meddpiccDiscoveryQuestion } from "./qualify.ts";

/** How urgently a finding should be fixed before the proposal leaves the pursuit team. */
export type FindingSeverity = "critical" | "high" | "medium" | "low";

/** One red-team finding. `code` is stable; `message` is the sentence shown to the user. */
export interface ProposalFinding {
	severity: FindingSeverity;
	code: string;
	message: string;
}

/** The full review for one proposal. */
export interface ProposalReview {
	findings: ProposalFinding[];
	counts: Record<FindingSeverity, number>;
}

/** Records the review reads. A problem string means that linked file could not be used. */
export interface ProposalReviewInput {
	proposal: ProposalDocument;
	client?: ClientDocument;
	opportunity?: OpportunityDocument;
	clientProblem?: string;
	opportunityProblem?: string;
}

const SECTION_MIN_CHARS = 80;

const SEVERITY_RANK: Record<FindingSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

const PLACEHOLDER_LINE =
	/^(tbd|todo|fixme|tk|lorem ipsum|placeholder|to be determined|to be completed|\[placeholder\]|<placeholder>|insert here|n\/a|xxx)[.!]?$/i;

const PLACEHOLDER_MARKER = /\b(tbd|todo|fixme|lorem ipsum|placeholder)\b|\[insert[^\]]*\]|to be determined/i;

const COMMERCIAL: ReadonlySet<MeddpiccElement> = new Set(["economicBuyer", "paperProcess", "decisionProcess"]);

/** Display name for one MEDDPICC element, used in proposal prose and review findings. */
export function meddpiccElementLabel(element: MeddpiccElement): string {
	switch (element) {
		case "metrics":
			return "Metrics";
		case "economicBuyer":
			return "Economic buyer";
		case "decisionCriteria":
			return "Decision criteria";
		case "decisionProcess":
			return "Decision process";
		case "paperProcess":
			return "Paper process";
		case "identifyPain":
			return "Identify pain";
		case "champion":
			return "Champion";
		case "competition":
			return "Competition";
	}
}

/** Score section completeness, MEDDPICC deal risk, stakeholder coverage, and open actions. */
export function reviewProposal(input: ProposalReviewInput): ProposalReview {
	const findings: ProposalFinding[] = [];
	reviewSections(input.proposal.body, findings);
	if (input.clientProblem) {
		findings.push({
			severity: "critical",
			code: "record-client",
			message: `Linked client ${input.proposal.clientId} could not be read. ${input.clientProblem}`,
		});
	}
	if (input.opportunityProblem) {
		findings.push({
			severity: "critical",
			code: "record-opportunity",
			message: `Linked opportunity ${input.proposal.opportunityId} could not be read. ${input.opportunityProblem}`,
		});
	}
	if (input.opportunity) reviewMeddpicc(input.proposal.body, input.opportunity, findings);
	if (input.client) {
		reviewStakeholders(input.proposal.body, input.client, findings);
		reviewActions(input.proposal.body, input.client, findings);
	}
	findings.sort(bySeverity);
	return { findings, counts: countFindings(findings) };
}

/** The review text stored in the proposal and shown by `/proposal review`. */
export function formatProposalReview(proposal: ProposalDocument, review: ProposalReview): string {
	const counts = review.counts;
	const lines = [
		`Proposal: ${proposal.id} (${proposal.title})`,
		`Client: ${proposal.clientId}`,
		`Opportunity: ${proposal.opportunityId}`,
		`Findings: ${counts.critical} critical, ${counts.high} high, ${counts.medium} medium, ${counts.low} low`,
	];
	if (review.findings.length === 0) {
		lines.push("", "No findings.");
		return lines.join("\n");
	}
	for (const severity of ["critical", "high", "medium", "low"] as const) {
		const group = review.findings.filter((finding) => finding.severity === severity);
		if (group.length === 0) continue;
		lines.push("", `${severityLabel(severity)}:`);
		for (const finding of group) lines.push(`- ${finding.message}`);
	}
	return lines.join("\n");
}

/** Copy `document` with `Review & Red Team` replaced. Other sections and frontmatter stay as they were. */
export function withProposalReview(document: ProposalDocument, review: ProposalReview): ProposalDocument {
	const text = formatProposalReview(document, review);
	const body = upsertSection(document.body, PROPOSAL_REVIEW_SECTION, text.endsWith("\n") ? text : `${text}\n`);
	return { ...document, body };
}

function reviewSections(body: MarkdownBody, findings: ProposalFinding[]): void {
	for (const title of PROPOSAL_SECTIONS) {
		const section = findSection(body, title);
		if (!section) {
			findings.push({
				severity: "critical",
				code: "section-missing",
				message: `${title} is missing.`,
			});
			continue;
		}
		const kind = classifySection(section.body);
		switch (kind) {
			case "empty":
				findings.push({ severity: "critical", code: "section-empty", message: `${title} is empty.` });
				break;
			case "placeholder":
				findings.push({
					severity: "high",
					code: "section-placeholder",
					message: `${title} is a placeholder.`,
				});
				break;
			case "marked":
				findings.push({
					severity: "medium",
					code: "section-placeholder",
					message: `${title} contains placeholder text.`,
				});
				break;
			case "thin":
				findings.push({
					severity: "medium",
					code: "section-thin",
					message: `${title} is not substantive.`,
				});
				break;
			case "ok":
				break;
		}
	}
}

function reviewMeddpicc(body: MarkdownBody, opportunity: OpportunityDocument, findings: ProposalFinding[]): void {
	const assumptions = findSection(body, "Assumptions & Risks");
	const assumptionText = assumptions?.body ?? "";
	const reflect = assumptionText.trim().length > 0;
	for (const element of MEDDPICC_ELEMENTS) {
		const field = meddpiccField(opportunity.meddpicc, element);
		const label = meddpiccElementLabel(element);
		const gap = gapFor(opportunity, element);
		if (gap) {
			const evidence = field?.evidence?.trim() || "No evidence is recorded.";
			findings.push({
				severity: gapSeverity(element, gap.reason),
				code: "meddpicc-gap",
				message: `${label} is ${gap.reason}. ${evidence} ${meddpiccDiscoveryQuestion(element, gap.reason)}`,
			});
			if (reflect && !reflectsRisk(assumptionText, element, label)) {
				findings.push({
					severity: "medium",
					code: "risk-unmitigated",
					message: `${label} (${gap.reason}) is not reflected in Assumptions & Risks.`,
				});
			}
			continue;
		}
		if (field?.status === "partial") {
			const evidence = field.evidence?.trim() || "No evidence is recorded.";
			findings.push({
				severity: partialSeverity(element),
				code: "meddpicc-partial",
				message: `${label} is partial. ${evidence}`,
			});
		}
	}
}

function reviewStakeholders(body: MarkdownBody, client: ClientDocument, findings: ProposalFinding[]): void {
	const people = client.stakeholders ?? [];
	if (people.length === 0) {
		findings.push({
			severity: "medium",
			code: "stakeholder-none",
			message: "The client has no stakeholders to align with the proposal.",
		});
		return;
	}
	const prose = clientFacingProse(body);
	for (const person of people) {
		if (prose.toLowerCase().includes(person.name.toLowerCase())) continue;
		findings.push({
			severity: stakeholderSeverity(person),
			code: "stakeholder-missing",
			message: `${person.name} (${person.role}${stakeholderMeta(person)}) is not mentioned in the proposal.`,
		});
	}
}

function reviewActions(body: MarkdownBody, client: ClientDocument, findings: ProposalFinding[]): void {
	const prose = clientFacingProse(body).toLowerCase();
	for (const item of openActionItems(client)) {
		if (prose.includes(item.text.toLowerCase())) continue;
		findings.push({
			severity: "medium",
			code: "action-open",
			message: `Open action item is not reflected: ${formatActionItem(item)}.`,
		});
	}
}

function classifySection(body: string): "empty" | "placeholder" | "marked" | "thin" | "ok" {
	const trimmed = body.trim();
	if (trimmed.length === 0) return "empty";
	if (isPlaceholder(trimmed)) return "placeholder";
	if (PLACEHOLDER_MARKER.test(trimmed)) return "marked";
	if (trimmed.length < SECTION_MIN_CHARS) return "thin";
	return "ok";
}

function isPlaceholder(trimmed: string): boolean {
	const lines = trimmed
		.split("\n")
		.map((line) => line.replace(/^[-*]\s+/, "").trim())
		.filter((line) => line.length > 0);
	if (lines.length === 0) return true;
	for (const line of lines) {
		if (!PLACEHOLDER_LINE.test(line)) return false;
	}
	return true;
}

function gapFor(opportunity: OpportunityDocument, element: MeddpiccElement): MeddpiccGap | undefined {
	for (const gap of listMeddpiccGaps(opportunity.meddpicc)) {
		if (gap.element === element) return gap;
	}
	return undefined;
}

function gapSeverity(element: MeddpiccElement, reason: MeddpiccGap["reason"]): FindingSeverity {
	if (reason === "weak") return COMMERCIAL.has(element) ? "high" : "medium";
	return COMMERCIAL.has(element) ? "critical" : "high";
}

function partialSeverity(element: MeddpiccElement): FindingSeverity {
	return COMMERCIAL.has(element) ? "medium" : "low";
}

function reflectsRisk(text: string, element: MeddpiccElement, label: string): boolean {
	const haystack = text.toLowerCase();
	return haystack.includes(label.toLowerCase()) || haystack.includes(element.toLowerCase());
}

/** Preamble and every section except red-team notes. A name only in the review does not count as addressed. */
function clientFacingProse(body: MarkdownBody): string {
	const parts = [body.preamble];
	for (const section of body.sections) {
		if (section.title === PROPOSAL_REVIEW_SECTION) continue;
		parts.push(section.body);
	}
	return parts.join("\n");
}

function stakeholderSeverity(person: Stakeholder): FindingSeverity {
	if (person.influence === "high") return "high";
	if (person.stance === "champion" || person.stance === "blocker" || person.stance === "skeptic") return "high";
	if (person.influence === "medium") return "medium";
	return "low";
}

function stakeholderMeta(person: Stakeholder): string {
	const meta = [person.influence, person.stance].filter((part) => part !== undefined);
	return meta.length > 0 ? `, ${meta.join(", ")}` : "";
}

function severityLabel(severity: FindingSeverity): string {
	switch (severity) {
		case "critical":
			return "Critical";
		case "high":
			return "High";
		case "medium":
			return "Medium";
		case "low":
			return "Low";
	}
}

function bySeverity(left: ProposalFinding, right: ProposalFinding): number {
	const rank = SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity];
	if (rank !== 0) return rank;
	if (left.code < right.code) return -1;
	if (left.code > right.code) return 1;
	if (left.message < right.message) return -1;
	if (left.message > right.message) return 1;
	return 0;
}

function countFindings(findings: readonly ProposalFinding[]): Record<FindingSeverity, number> {
	const counts: Record<FindingSeverity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
	for (const finding of findings) counts[finding.severity] += 1;
	return counts;
}
