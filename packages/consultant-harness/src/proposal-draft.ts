/**
 * Build a proposal from the linked client and opportunity.
 * The six required sections are replaced. Review notes and any other sections stay.
 */

import { type ClientDocument, formatActionItem, type MeetingLog, openActionItems, type Stakeholder } from "./client.ts";
import { type MarkdownBody, parseMarkdownBody, upsertSection } from "./markdown.ts";
import {
	formatOpportunityValue,
	listMeddpiccGaps,
	MEDDPICC_ELEMENTS,
	type MeddpiccElement,
	meddpiccField,
	type OpportunityDocument,
} from "./opportunity.ts";
import { PROPOSAL_SECTIONS, type ProposalDocument, type ProposalSectionTitle } from "./proposal.ts";
import { meddpiccElementLabel } from "./proposal-review.ts";
import { meddpiccDiscoveryQuestion } from "./qualify.ts";

/** Fields the draft is allowed to set. An existing document keeps status, source, and extra frontmatter. */
export interface ProposalDraftInput {
	id: string;
	title: string;
	version: string;
	updatedAt: string;
	preparedBy?: string;
	client: ClientDocument;
	opportunity: OpportunityDocument;
	existing?: ProposalDocument;
}

/** A proposal whose six sections quote the client and opportunity. Other sections are kept when refreshing. */
export function buildProposalDocument(input: ProposalDraftInput): ProposalDocument {
	const title = singleLine(input.title);
	const existing = input.existing;
	const document: ProposalDocument = existing
		? {
				...existing,
				id: input.id,
				title,
				clientId: input.client.id,
				opportunityId: input.opportunity.id,
				version: input.version,
				updatedAt: input.updatedAt,
			}
		: {
				kind: "proposal",
				id: input.id,
				title,
				clientId: input.client.id,
				opportunityId: input.opportunity.id,
				status: "draft",
				version: input.version,
				updatedAt: input.updatedAt,
				source: { type: "manual", ref: "command:/proposal draft" },
				body: parseMarkdownBody(`# ${title}\n\nDraft grounded in the linked client and opportunity records.\n`),
			};
	if (input.preparedBy !== undefined) document.preparedBy = input.preparedBy;
	document.body = withRequiredSections(document.body, input.client, input.opportunity);
	return document;
}

function withRequiredSections(
	body: MarkdownBody,
	client: ClientDocument,
	opportunity: OpportunityDocument,
): MarkdownBody {
	let next = body;
	for (const title of PROPOSAL_SECTIONS) {
		const text = sectionText(title, client, opportunity);
		next = upsertSection(next, title, text.endsWith("\n") ? text : `${text}\n`);
	}
	return next;
}

function sectionText(title: ProposalSectionTitle, client: ClientDocument, opportunity: OpportunityDocument): string {
	switch (title) {
		case "Executive Summary":
			return executiveSummary(client, opportunity);
		case "Problem & Objectives":
			return problemAndObjectives(client, opportunity);
		case "Proposed Approach":
			return proposedApproach(opportunity);
		case "Scope & Deliverables":
			return scopeAndDeliverables(client, opportunity);
		case "Timeline":
			return timeline(client, opportunity);
		case "Assumptions & Risks":
			return assumptionsAndRisks(client, opportunity);
	}
}

function executiveSummary(client: ClientDocument, opportunity: OpportunityDocument): string {
	const industry = client.industry ? ` (${client.industry})` : "";
	const lines = [
		`${client.name}${industry} is the client for ${opportunity.title}.`,
		`The opportunity is at stage ${opportunity.stage}, valued at ${formatOpportunityValue(opportunity)}, with a target close of ${opportunity.targetClose ?? "not recorded"}.`,
	];
	const account = prose(client.accountContext);
	if (account) lines.push("", account);
	const pain = evidence("identifyPain", opportunity);
	if (pain) lines.push("", `The recorded pain is: ${pain}`);
	const metrics = evidence("metrics", opportunity);
	if (metrics) lines.push("", `The outcome the work is meant to move: ${metrics}`);
	lines.push(
		"",
		"This draft uses the client and opportunity records as the only source. MEDDPICC gaps are conditions in Assumptions & Risks, not settled facts.",
	);
	return lines.join("\n");
}

function problemAndObjectives(client: ClientDocument, opportunity: OpportunityDocument): string {
	const lines = ["Pain points:", "", elementSentence("identifyPain", opportunity)];
	const account = prose(client.accountContext);
	if (account) lines.push("", "Account context:", "", account);
	lines.push("", "Objectives:", "", elementSentence("metrics", opportunity), "", "Discovery logs:");
	const meetings = [...(client.meetings ?? [])].sort((left, right) =>
		left.occurredAt < right.occurredAt ? -1 : left.occurredAt > right.occurredAt ? 1 : 0,
	);
	if (meetings.length === 0) lines.push("", "No discovery logs are recorded on the client.");
	else for (const meeting of meetings) lines.push("", meetingBullet(meeting));
	return lines.join("\n");
}

function proposedApproach(opportunity: OpportunityDocument): string {
	return [
		"The approach has to satisfy the decision criteria already recorded on the opportunity. Where an element is absent, unknown, missing, or weak, this draft does not treat it as decided.",
		"",
		elementSentence("decisionCriteria", opportunity),
		elementSentence("decisionProcess", opportunity),
		elementSentence("champion", opportunity),
		elementSentence("competition", opportunity),
	].join("\n");
}

function scopeAndDeliverables(client: ClientDocument, opportunity: OpportunityDocument): string {
	const lines = ["Stakeholders:"];
	const people = client.stakeholders ?? [];
	if (people.length === 0) lines.push("", "No stakeholders are recorded on the client.");
	else for (const person of people) lines.push("", stakeholderBullet(person));
	lines.push("", "Open client action items:");
	const open = openActionItems(client);
	if (open.length === 0) lines.push("", "No open client action items are recorded.");
	else for (const item of open) lines.push("", bullet(formatActionItem(item)));
	lines.push(
		"",
		"Deliverables:",
		"",
		"- A written recommendation that stays inside the recorded decision criteria.",
		"",
		bullet(`Decision criteria to satisfy: ${evidence("decisionCriteria", opportunity) ?? "none recorded"}`),
	);
	for (const item of open) lines.push(bullet(`Follow-up already owned with the client: ${formatActionItem(item)}`));
	return lines.join("\n");
}

function timeline(client: ClientDocument, opportunity: OpportunityDocument): string {
	const lines = [
		`Target close: ${opportunity.targetClose ?? "not recorded"}.`,
		`Current stage: ${opportunity.stage}.`,
		`Value: ${formatOpportunityValue(opportunity)}.`,
		"",
		elementSentence("paperProcess", opportunity),
		"",
		"The target close is the date on the opportunity record. It holds only when the paper process can finish before that date.",
	];
	const meetings = [...(client.meetings ?? [])].sort((left, right) =>
		left.occurredAt < right.occurredAt ? -1 : left.occurredAt > right.occurredAt ? 1 : 0,
	);
	if (meetings.length > 0) {
		lines.push("", "Discovery already on the calendar:");
		for (const meeting of meetings) lines.push("", meetingBullet(meeting));
	}
	return lines.join("\n");
}

function assumptionsAndRisks(client: ClientDocument, opportunity: OpportunityDocument): string {
	const open = openActionItems(client);
	const lines = [
		"Assumptions:",
		"",
		`- The client record is ${client.id} (${client.name}) and the opportunity record is ${opportunity.id} (${opportunity.title}).`,
	];
	if (open.length > 0) {
		lines.push("- Open client action items are still unresolved, and this draft does not treat them as done.");
	}
	lines.push("", "Recorded MEDDPICC:");
	for (const element of MEDDPICC_ELEMENTS) lines.push(elementBullet(element, opportunity));
	if (open.length > 0) {
		lines.push("", "Open action items carried into the risk list:");
		for (const item of open) lines.push(bullet(formatActionItem(item)));
	}
	return lines.join("\n");
}

function elementSentence(element: MeddpiccElement, opportunity: OpportunityDocument): string {
	const field = meddpiccField(opportunity.meddpicc, element);
	const status = field?.status ?? "absent";
	const recorded = prose(field?.evidence) || "No evidence is recorded.";
	return `${meddpiccElementLabel(element)} (${status}): ${recorded}`;
}

function elementBullet(element: MeddpiccElement, opportunity: OpportunityDocument): string {
	const field = meddpiccField(opportunity.meddpicc, element);
	const label = meddpiccElementLabel(element);
	const recorded = prose(field?.evidence) || "No evidence is recorded.";
	const gap = listMeddpiccGaps(opportunity.meddpicc).find((item) => item.element === element);
	if (gap) return bullet(`${label} (${gap.reason}): ${recorded} ${meddpiccDiscoveryQuestion(element, gap.reason)}`);
	return bullet(`${label} (${field?.status ?? "absent"}): ${recorded}`);
}

function evidence(element: MeddpiccElement, opportunity: OpportunityDocument): string | undefined {
	return prose(meddpiccField(opportunity.meddpicc, element)?.evidence);
}

function stakeholderBullet(person: Stakeholder): string {
	const meta = [person.influence, person.stance].filter((part) => part !== undefined);
	const who =
		meta.length > 0 ? `${person.name}, ${person.role} (${meta.join(", ")})` : `${person.name}, ${person.role}`;
	const notes = prose(person.notes);
	return bullet(notes ? `${who}. ${notes}` : who);
}

function meetingBullet(meeting: MeetingLog): string {
	const kind = meeting.kind ? ` (${meeting.kind})` : "";
	const head = `${meeting.occurredAt} ${meeting.title}${kind}`;
	const notes = prose(meeting.notes);
	if (!notes) return bullet(head);
	const lines = notes.split("\n");
	return [`- ${head}`, ...lines.map((line) => (line.length === 0 ? "" : `  ${line}`))].join("\n");
}

function bullet(text: string): string {
	const lines = embed(text).split("\n");
	const first = lines[0] ?? "";
	const rest = lines.slice(1).map((line) => (line.length === 0 ? "" : `  ${line}`));
	return [`- ${first}`, ...rest].join("\n");
}

function prose(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const trimmed = value.trim();
	if (trimmed.length === 0) return undefined;
	return embed(trimmed);
}

/** Keep record prose inside the current section. A column-0 heading or fence would split the proposal. */
function embed(value: string): string {
	return value
		.replaceAll("\r\n", "\n")
		.replaceAll("\r", "\n")
		.split("\n")
		.map((line) => {
			if (/^#{1,6}[ \t]/.test(line)) return `\\${line}`;
			if (/^(`{3,}|~{3,})/.test(line)) return ` ${line}`;
			return line;
		})
		.join("\n");
}

function singleLine(value: string): string {
	return value.replace(/[\r\n]+/g, " ").trim();
}
