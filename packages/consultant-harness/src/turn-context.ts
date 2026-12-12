/**
 * The per-turn consultant block: live client and opportunity fields, bounded so a long
 * history cannot grow the prompt without a visible truncation mark.
 */

import type { ActionItem, ClientDocument, Influence, MeetingLog, Stakeholder } from "./client.ts";
import type { MarkdownBody } from "./markdown.ts";
import {
	listMeddpiccGaps,
	MEDDPICC_ELEMENTS,
	type MeddpiccAssessment,
	type MeddpiccElement,
	meddpiccField,
	type OpportunityDocument,
} from "./opportunity.ts";

/** System-prompt section name. Pi wraps it as `<consultant_context>`. */
export const CONSULTANT_CONTEXT_SECTION = "consultant_context";

/** Maximum characters of the injected block, including the truncation mark when used. */
export const TURN_CONTEXT_CHAR_LIMIT = 4000;

const TRUNCATION_MARK = "\n[truncated]";
const MAX_STAKEHOLDERS = 12;
const MAX_MEETINGS = 5;
const MAX_OPEN_ACTIONS = 12;
const ACCOUNT_LIMIT = 2000;
const NOTE_LIMIT = 800;
const EVIDENCE_LIMIT = 500;
const PREAMBLE_LIMIT = 1000;
const SECTION_LIMIT = 800;
const MAX_SECTIONS = 6;

/** A loaded record, or the warning to show instead of its fields. */
export type ContextRecord<T> = { kind: "ok"; document: T } | { kind: "problem"; slug: string; message: string };

/** Render the block for one turn. Undefined when neither a client nor an opportunity is active. */
export function renderTurnContext(input: {
	client?: ContextRecord<ClientDocument>;
	opportunity?: ContextRecord<OpportunityDocument>;
	warnings?: readonly string[];
}): string | undefined {
	if (
		input.client === undefined &&
		input.opportunity === undefined &&
		(input.warnings === undefined || input.warnings.length === 0)
	) {
		return undefined;
	}
	const built: Built = { lines: ["Consultant context"], truncated: false };
	for (const warning of input.warnings ?? []) built.lines.push(`Warning: ${warning}`);
	if (input.client) renderClient(built, input.client);
	if (input.opportunity) renderOpportunity(built, input.opportunity);
	return bound(built.lines.join("\n"), built.truncated);
}

interface Built {
	lines: string[];
	truncated: boolean;
}

function renderClient(built: Built, record: ContextRecord<ClientDocument>): void {
	if (record.kind === "problem") {
		built.lines.push(`Client: ${record.slug}`);
		built.lines.push(`Warning: ${record.message}`);
		return;
	}
	const document = record.document;
	built.lines.push(`Client: ${document.name} (${document.id})`);
	built.lines.push(`File: clients/${document.id}.md`);
	if (document.industry !== undefined) built.lines.push(`Industry: ${document.industry}`);
	if (document.website !== undefined) built.lines.push(`Website: ${document.website}`);
	if (document.accountContext !== undefined) pushLabeled(built, "Account", document.accountContext, ACCOUNT_LIMIT);
	renderStakeholders(built, document.stakeholders ?? []);
	renderMeetings(built, document.meetings ?? []);
	renderNotes(built, document.body);
}

function renderOpportunity(built: Built, record: ContextRecord<OpportunityDocument>): void {
	if (record.kind === "problem") {
		built.lines.push(`Opportunity: ${record.slug}`);
		built.lines.push(`Warning: ${record.message}`);
		return;
	}
	const document = record.document;
	built.lines.push(`Opportunity: ${document.title} (${document.id})`);
	built.lines.push(`File: opportunities/${document.id}.md`);
	built.lines.push(`Linked client: ${document.clientId}`);
	built.lines.push(`Stage: ${document.stage}`);
	if (document.estimatedValue !== undefined) {
		const currency = document.currency === undefined ? "" : ` ${document.currency}`;
		built.lines.push(`Value: ${document.estimatedValue}${currency}`);
	}
	if (document.targetClose !== undefined) built.lines.push(`Target close: ${document.targetClose}`);
	renderMeddpicc(built, document.meddpicc);
	renderNotes(built, document.body);
}

function renderStakeholders(built: Built, stakeholders: readonly Stakeholder[]): void {
	if (stakeholders.length === 0) return;
	const ranked = rankStakeholders(stakeholders);
	const shown = ranked.slice(0, MAX_STAKEHOLDERS);
	if (ranked.length > shown.length) built.truncated = true;
	built.lines.push("Stakeholders:");
	for (const stakeholder of shown) {
		const influence = stakeholder.influence === undefined ? "" : `, influence ${stakeholder.influence}`;
		const stance = stakeholder.stance === undefined ? "" : `, stance ${stakeholder.stance}`;
		let line = `- ${stakeholder.name}, ${stakeholder.role}${influence}${stance}`;
		if (stakeholder.notes !== undefined) {
			const notes = clip(stakeholder.notes, NOTE_LIMIT);
			if (notes.clipped) built.truncated = true;
			if (notes.text.length > 0) line = `${line}. ${notes.text}`;
		}
		built.lines.push(line);
	}
}

function renderMeetings(built: Built, meetings: readonly MeetingLog[]): void {
	const ranked = rankMeetings(meetings);
	const shown = ranked.slice(0, MAX_MEETINGS);
	if (ranked.length > shown.length) built.truncated = true;
	if (shown.length > 0) {
		built.lines.push("Latest meetings:");
		for (const meeting of shown) {
			const kind = meeting.kind === undefined ? "" : ` ${meeting.kind}`;
			built.lines.push(`- ${meeting.occurredAt}${kind}: ${meeting.title}`);
			if (meeting.notes !== undefined) pushLabeled(built, "  Notes", meeting.notes, NOTE_LIMIT);
		}
	}
	const actions = openActions(ranked);
	const shownActions = actions.slice(0, MAX_OPEN_ACTIONS);
	if (actions.length > shownActions.length) built.truncated = true;
	if (shownActions.length === 0) return;
	built.lines.push("Open action items:");
	for (const action of shownActions) {
		const owner = action.item.owner === undefined ? "" : `, owner ${action.item.owner}`;
		const due = action.item.due === undefined ? "" : `, due ${action.item.due}`;
		built.lines.push(`- ${action.item.text}${owner}${due}`);
	}
}

function renderMeddpicc(built: Built, assessment: MeddpiccAssessment | undefined): void {
	built.lines.push("MEDDPICC:");
	for (const element of MEDDPICC_ELEMENTS) {
		built.lines.push(meddpiccLine(built, element, assessment));
	}
	built.lines.push("Gaps:");
	const gaps = listMeddpiccGaps(assessment);
	if (gaps.length === 0) {
		built.lines.push("- none");
		return;
	}
	for (const gap of gaps) built.lines.push(`- ${gap.element}: ${gap.reason}`);
}

function meddpiccLine(built: Built, element: MeddpiccElement, assessment: MeddpiccAssessment | undefined): string {
	const field = meddpiccField(assessment, element);
	if (field === undefined) return `- ${element}: absent`;
	const score = field.score === undefined ? "" : ` score ${field.score}`;
	if (field.evidence === undefined) return `- ${element}: ${field.status}${score}`;
	const evidence = clip(field.evidence, EVIDENCE_LIMIT);
	if (evidence.clipped) built.truncated = true;
	const suffix = evidence.text.length > 0 ? `; ${evidence.text}` : "";
	return `- ${element}: ${field.status}${score}${suffix}`;
}

function renderNotes(built: Built, body: MarkdownBody): void {
	const preamble = clip(body.preamble, PREAMBLE_LIMIT);
	if (preamble.clipped) built.truncated = true;
	if (preamble.text.length > 0) {
		built.lines.push("Notes:");
		built.lines.push(preamble.text);
	}
	const sections = body.sections.slice(0, MAX_SECTIONS);
	if (body.sections.length > sections.length) built.truncated = true;
	for (const section of sections) {
		built.lines.push(`## ${section.title}`);
		const text = clip(section.body, SECTION_LIMIT);
		if (text.clipped) built.truncated = true;
		if (text.text.length > 0) built.lines.push(text.text);
	}
}

function pushLabeled(built: Built, label: string, value: string, limit: number): void {
	const clipped = clip(value, limit);
	if (clipped.clipped) built.truncated = true;
	if (clipped.text.length > 0) built.lines.push(`${label}: ${clipped.text}`);
}

function openActions(meetings: readonly MeetingLog[]): Array<{ item: ActionItem }> {
	const actions: Array<{ item: ActionItem }> = [];
	for (const meeting of meetings) {
		for (const item of meeting.actionItems ?? []) {
			if (item.status === "open") actions.push({ item });
		}
	}
	return actions;
}

/** High influence first, then file order within the same influence. */
function rankStakeholders(stakeholders: readonly Stakeholder[]): Stakeholder[] {
	const ranked = stakeholders.map((stakeholder, index) => ({ stakeholder, index }));
	ranked.sort((left, right) => {
		const byInfluence = influenceRank(left.stakeholder.influence) - influenceRank(right.stakeholder.influence);
		if (byInfluence !== 0) return byInfluence;
		return left.index - right.index;
	});
	return ranked.map((item) => item.stakeholder);
}

/**
 * Newest stored date-time first. The text is compared as written: the schema's date-time
 * forms sort in chronological order for a consistent offset, and the comparison stays
 * deterministic when two values differ only by offset.
 */
function rankMeetings(meetings: readonly MeetingLog[]): MeetingLog[] {
	const ranked = meetings.map((meeting, index) => ({ meeting, index }));
	ranked.sort((left, right) => {
		if (left.meeting.occurredAt !== right.meeting.occurredAt) {
			return left.meeting.occurredAt < right.meeting.occurredAt ? 1 : -1;
		}
		return left.index - right.index;
	});
	return ranked.map((item) => item.meeting);
}

function influenceRank(influence: Influence | undefined): number {
	switch (influence) {
		case "high":
			return 0;
		case "medium":
			return 1;
		case "low":
			return 2;
		case undefined:
			return 3;
	}
}

function clip(value: string, limit: number): { text: string; clipped: boolean } {
	const trimmed = value.trim();
	if (trimmed.length <= limit) return { text: trimmed, clipped: false };
	return { text: trimmed.slice(0, limit), clipped: true };
}

function bound(text: string, truncated: boolean): string {
	const marked = truncated ? `${text}${TRUNCATION_MARK}` : text;
	if (marked.length <= TURN_CONTEXT_CHAR_LIMIT) return marked;
	const room = TURN_CONTEXT_CHAR_LIMIT - TRUNCATION_MARK.length;
	return `${text.slice(0, Math.max(0, room))}${TRUNCATION_MARK}`;
}
