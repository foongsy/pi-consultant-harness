/**
 * Pre-meeting dossier for one client.
 * It reads the profile, the latest meetings, open action items, and linked opportunities.
 */

import { type ClientDocument, formatActionItem, type MeetingLog, openActionItems, type Stakeholder } from "./client.ts";
import { loadOpportunities } from "./load.ts";
import { formatOpportunityValue, listMeddpiccGaps, type OpportunityDocument } from "./opportunity.ts";
import { formatMeddpiccGaps, formatMeddpiccReadiness, meddpiccDiscoveryQuestion, scoreMeddpicc } from "./qualify.ts";

/** The dossier text for a client that has already been loaded. */
export function renderClientBrief(root: string, client: ClientDocument): string {
	const lines: string[] = [`Brief: ${client.name} (${client.id})`];
	if (client.industry !== undefined) lines.push(`Industry: ${client.industry}`);
	if (client.website !== undefined) lines.push(`Website: ${client.website}`);
	const account = client.accountContext?.trim();
	if (account) lines.push("Account:", account);
	lines.push("", "Stakeholders:");
	if (!client.stakeholders || client.stakeholders.length === 0) lines.push("none");
	else for (const person of client.stakeholders) lines.push(stakeholderLine(person));

	lines.push("", "Recent meetings:");
	const recent = recentMeetings(client);
	if (recent.length === 0) lines.push("none");
	else for (const meeting of recent) lines.push(meetingLine(meeting));

	lines.push("", "Open action items:");
	const open = openActionItems(client);
	if (open.length === 0) lines.push("none");
	else for (const item of open) lines.push(`- ${formatActionItem(item)}`);

	const loaded = loadOpportunities(root);
	const linked = loaded.records.filter((record) => record.clientId === client.id);
	lines.push("", "Linked opportunities:");
	if (linked.length === 0) lines.push("none");
	for (const opportunity of linked) lines.push(opportunityLine(opportunity));

	lines.push("", "Focus:", focusLine(open, linked));
	if (loaded.problems.length > 0) {
		lines.push("", "Unreadable:");
		for (const problem of loaded.problems) lines.push(`- ${problem}`);
	}
	return lines.join("\n");
}

function recentMeetings(client: ClientDocument): MeetingLog[] {
	return [...(client.meetings ?? [])]
		.sort((left, right) => (left.occurredAt < right.occurredAt ? 1 : left.occurredAt > right.occurredAt ? -1 : 0))
		.slice(0, 3);
}

function stakeholderLine(person: Stakeholder): string {
	const meta = [person.influence, person.stance].filter((part) => part !== undefined);
	const who =
		meta.length > 0 ? `${person.name}, ${person.role} (${meta.join(", ")})` : `${person.name}, ${person.role}`;
	const notes = compact(person.notes);
	return notes ? `- ${who} - ${notes}` : `- ${who}`;
}

function meetingLine(meeting: MeetingLog): string {
	const kind = meeting.kind ? ` (${meeting.kind})` : "";
	const notes = compact(meeting.notes);
	const head = `- ${meeting.occurredAt} ${meeting.title}${kind}`;
	return notes ? `${head} - ${notes}` : head;
}

function opportunityLine(opportunity: OpportunityDocument): string {
	const report = scoreMeddpicc(opportunity.meddpicc);
	const close = opportunity.targetClose ? `, close ${opportunity.targetClose}` : "";
	const value = formatOpportunityValue(opportunity);
	const score = formatMeddpiccReadiness(report);
	return `- ${opportunity.id}: ${opportunity.title} - ${opportunity.stage}, ${value}${close}, ${score}. Gaps: ${formatMeddpiccGaps(report.gaps)}`;
}

function focusLine(open: ReturnType<typeof openActionItems>, linked: readonly OpportunityDocument[]): string {
	const first = open[0];
	if (first) return formatActionItem(first);
	for (const opportunity of linked) {
		const gap = listMeddpiccGaps(opportunity.meddpicc)[0];
		if (gap) return meddpiccDiscoveryQuestion(gap.element, gap.reason);
	}
	return "No open actions or qualification gaps.";
}

function compact(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const text = value.replace(/\s+/g, " ").trim();
	if (text.length === 0) return undefined;
	if (text.length <= 180) return text;
	return `${text.slice(0, 177)}...`;
}
