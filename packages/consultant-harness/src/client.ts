/**
 * Client records: profile, stakeholders, and meeting logs with action items.
 * Prose lives in the markdown body and is not rewritten except through section edits.
 */

import {
	extraEntries,
	hasKey,
	optionalDateTime,
	optionalEnum,
	optionalMappingList,
	optionalString,
	optionalStringList,
	requiredDateTime,
	requiredSlug,
	requiredString,
} from "./fields.ts";
import { composeMarkdown, type MarkdownBody, parseMarkdownBody, serializeMarkdownBody } from "./markdown.ts";
import { readFrontmatter } from "./read.ts";
import type { FieldIssue, Result } from "./result.ts";
import { pushIssue } from "./result.ts";
import { parseSource, type SourceMeta, sourceNode } from "./source.ts";
import { addExtra, addNode, addString, stringListNode } from "./write.ts";
import { stringifyYaml, type YamlEntry, type YamlNode } from "./yaml.ts";

/** How much a stakeholder can move the decision. */
export const INFLUENCE_LEVELS = ["high", "medium", "low"] as const;

/** A stakeholder's posture toward the work. */
export const STANCES = ["champion", "supporter", "neutral", "skeptic", "blocker", "unknown"] as const;

/** Whether a logged conversation was a meeting or a call. */
export const MEETING_KINDS = ["meeting", "call"] as const;

/** Lifecycle of an action item extracted from a meeting. */
export const ACTION_ITEM_STATUSES = ["open", "done", "cancelled"] as const;

/** Influence of a stakeholder. */
export type Influence = (typeof INFLUENCE_LEVELS)[number];

/** Stance of a stakeholder. */
export type Stance = (typeof STANCES)[number];

/** Meeting or call. */
export type MeetingKind = (typeof MEETING_KINDS)[number];

/** Action item status. */
export type ActionItemStatus = (typeof ACTION_ITEM_STATUSES)[number];

/** An action item taken from a meeting or call. */
export interface ActionItem {
	id?: string;
	text: string;
	owner?: string;
	due?: string;
	status?: ActionItemStatus;
	extra?: YamlEntry[];
}

/** One meeting or call, including extracted action items. */
export interface MeetingLog {
	id?: string;
	occurredAt: string;
	title: string;
	kind?: MeetingKind;
	attendees?: string[];
	notes?: string;
	actionItems?: ActionItem[];
	extra?: YamlEntry[];
}

/** A person on the client side. */
export interface Stakeholder {
	name: string;
	role: string;
	influence?: Influence;
	stance?: Stance;
	notes?: string;
	extra?: YamlEntry[];
}

/** A client profile stored as Markdown with YAML frontmatter. */
export interface ClientDocument {
	kind: "client";
	id: string;
	name: string;
	industry?: string;
	website?: string;
	accountContext?: string;
	stakeholders?: Stakeholder[];
	meetings?: MeetingLog[];
	source?: SourceMeta;
	extra?: YamlEntry[];
	body: MarkdownBody;
}

const CLIENT_KEYS = [
	"kind",
	"id",
	"name",
	"industry",
	"website",
	"accountContext",
	"stakeholders",
	"meetings",
	"source",
];

const STAKEHOLDER_KEYS = ["name", "role", "influence", "stance", "notes"];
const MEETING_KEYS = ["id", "occurredAt", "title", "kind", "attendees", "notes", "actionItems"];
const ACTION_KEYS = ["id", "text", "owner", "due", "status"];

/** Parse a client markdown file. Optional fields may be omitted. Invalid fields become issues. */
export function parseClient(markdown: string): Result<ClientDocument> {
	const read = readFrontmatter(markdown);
	if (!read.ok) return read;
	const issues: FieldIssue[] = [];
	const entries = read.value.entries;
	const kind = requiredString(entries, "kind", "kind", issues);
	if (kind !== undefined && kind !== "client") pushIssue(issues, "kind", "expected client");
	const id = requiredSlug(entries, "id", "id", issues);
	const name = requiredString(entries, "name", "name", issues);
	const industry = optionalString(entries, "industry", "industry", issues);
	const website = optionalString(entries, "website", "website", issues);
	const accountContext = optionalString(entries, "accountContext", "accountContext", issues);
	const stakeholders = parseStakeholders(entries, issues);
	const meetings = parseMeetings(entries, issues);
	const source = parseSource(entries, "source", issues);
	const extra = extraEntries(entries, CLIENT_KEYS);
	if (issues.length > 0 || id === undefined || name === undefined) return { ok: false, issues };
	const document: ClientDocument = { kind: "client", id, name, body: parseMarkdownBody(read.value.body) };
	if (industry !== undefined) document.industry = industry;
	if (website !== undefined) document.website = website;
	if (accountContext !== undefined) document.accountContext = accountContext;
	if (stakeholders !== undefined) document.stakeholders = stakeholders;
	if (meetings !== undefined) document.meetings = meetings;
	if (source !== undefined) document.source = source;
	if (extra.length > 0) document.extra = extra;
	return { ok: true, value: document };
}

/** Action items still open, in meeting order. An item with no status counts as open. */
export function openActionItems(client: ClientDocument): ActionItem[] {
	const items: ActionItem[] = [];
	for (const meeting of client.meetings ?? []) {
		for (const item of meeting.actionItems ?? []) {
			if (item.status === undefined || item.status === "open") items.push(item);
		}
	}
	return items;
}

/** One line for an action item, including owner and due date when they are set. */
export function formatActionItem(item: ActionItem): string {
	const extras: string[] = [];
	if (item.owner !== undefined) extras.push(item.owner);
	if (item.due !== undefined) extras.push(`due ${item.due}`);
	if (extras.length === 0) return item.text;
	return `${item.text} (${extras.join(", ")})`;
}

/** Serialize a client. The markdown body is preserved, including sections this schema does not own. */
export function serializeClient(document: ClientDocument): string {
	const entries: YamlEntry[] = [];
	addString(entries, "kind", "client");
	addString(entries, "id", document.id);
	addString(entries, "name", document.name);
	addString(entries, "industry", document.industry);
	addString(entries, "website", document.website);
	addString(entries, "accountContext", document.accountContext);
	if (document.stakeholders) {
		addNode(entries, "stakeholders", {
			kind: "sequence",
			items: document.stakeholders.map(stakeholderNode),
		});
	}
	if (document.meetings) addNode(entries, "meetings", { kind: "sequence", items: document.meetings.map(meetingNode) });
	addNode(entries, "source", sourceNode(document.source));
	addExtra(entries, document.extra, CLIENT_KEYS);
	return composeMarkdown(stringifyYaml({ kind: "mapping", entries }), serializeMarkdownBody(document.body));
}

function parseStakeholders(entries: readonly YamlEntry[], issues: FieldIssue[]): Stakeholder[] | undefined {
	if (!hasKey(entries, "stakeholders")) return undefined;
	const lists = optionalMappingList(entries, "stakeholders", "stakeholders", issues);
	if (!lists) return undefined;
	const stakeholders: Stakeholder[] = [];
	for (let index = 0; index < lists.length; index++) {
		const parsed = parseStakeholder(lists[index] ?? [], `stakeholders[${index}]`, issues);
		if (parsed) stakeholders.push(parsed);
	}
	return stakeholders;
}

function parseStakeholder(entries: readonly YamlEntry[], path: string, issues: FieldIssue[]): Stakeholder | undefined {
	const before = issues.length;
	const name = requiredString(entries, "name", `${path}.name`, issues);
	const role = requiredString(entries, "role", `${path}.role`, issues);
	const influence = optionalEnum(entries, "influence", `${path}.influence`, INFLUENCE_LEVELS, issues);
	const stance = optionalEnum(entries, "stance", `${path}.stance`, STANCES, issues);
	const notes = optionalString(entries, "notes", `${path}.notes`, issues);
	if (issues.length !== before || name === undefined || role === undefined) return undefined;
	const stakeholder: Stakeholder = { name, role };
	if (influence !== undefined) stakeholder.influence = influence;
	if (stance !== undefined) stakeholder.stance = stance;
	if (notes !== undefined) stakeholder.notes = notes;
	const extra = extraEntries(entries, STAKEHOLDER_KEYS);
	if (extra.length > 0) stakeholder.extra = extra;
	return stakeholder;
}

function parseMeetings(entries: readonly YamlEntry[], issues: FieldIssue[]): MeetingLog[] | undefined {
	if (!hasKey(entries, "meetings")) return undefined;
	const lists = optionalMappingList(entries, "meetings", "meetings", issues);
	if (!lists) return undefined;
	const meetings: MeetingLog[] = [];
	for (let index = 0; index < lists.length; index++) {
		const parsed = parseMeeting(lists[index] ?? [], `meetings[${index}]`, issues);
		if (parsed) meetings.push(parsed);
	}
	return meetings;
}

function parseMeeting(entries: readonly YamlEntry[], path: string, issues: FieldIssue[]): MeetingLog | undefined {
	const before = issues.length;
	const id = optionalString(entries, "id", `${path}.id`, issues);
	const occurredAt = requiredDateTime(entries, "occurredAt", `${path}.occurredAt`, issues);
	const title = requiredString(entries, "title", `${path}.title`, issues);
	const kind = optionalEnum(entries, "kind", `${path}.kind`, MEETING_KINDS, issues);
	const attendees = optionalStringList(entries, "attendees", `${path}.attendees`, issues);
	const notes = optionalString(entries, "notes", `${path}.notes`, issues);
	const actionItems = parseActionItems(entries, path, issues);
	if (issues.length !== before || occurredAt === undefined || title === undefined) return undefined;
	const meeting: MeetingLog = { occurredAt, title };
	if (id !== undefined) meeting.id = id;
	if (kind !== undefined) meeting.kind = kind;
	if (attendees !== undefined) meeting.attendees = attendees;
	if (notes !== undefined) meeting.notes = notes;
	if (actionItems !== undefined) meeting.actionItems = actionItems;
	const extra = extraEntries(entries, MEETING_KEYS);
	if (extra.length > 0) meeting.extra = extra;
	return meeting;
}

function parseActionItems(entries: readonly YamlEntry[], path: string, issues: FieldIssue[]): ActionItem[] | undefined {
	if (!hasKey(entries, "actionItems")) return undefined;
	const lists = optionalMappingList(entries, "actionItems", `${path}.actionItems`, issues);
	if (!lists) return undefined;
	const items: ActionItem[] = [];
	for (let index = 0; index < lists.length; index++) {
		const parsed = parseActionItem(lists[index] ?? [], `${path}.actionItems[${index}]`, issues);
		if (parsed) items.push(parsed);
	}
	return items;
}

function parseActionItem(entries: readonly YamlEntry[], path: string, issues: FieldIssue[]): ActionItem | undefined {
	const before = issues.length;
	const id = optionalString(entries, "id", `${path}.id`, issues);
	const text = requiredString(entries, "text", `${path}.text`, issues);
	const owner = optionalString(entries, "owner", `${path}.owner`, issues);
	const due = optionalDateTime(entries, "due", `${path}.due`, issues);
	const status = optionalEnum(entries, "status", `${path}.status`, ACTION_ITEM_STATUSES, issues);
	if (issues.length !== before || text === undefined) return undefined;
	const item: ActionItem = { text };
	if (id !== undefined) item.id = id;
	if (owner !== undefined) item.owner = owner;
	if (due !== undefined) item.due = due;
	if (status !== undefined) item.status = status;
	const extra = extraEntries(entries, ACTION_KEYS);
	if (extra.length > 0) item.extra = extra;
	return item;
}

function stakeholderNode(stakeholder: Stakeholder): YamlNode {
	const entries: YamlEntry[] = [];
	addString(entries, "name", stakeholder.name);
	addString(entries, "role", stakeholder.role);
	addString(entries, "influence", stakeholder.influence);
	addString(entries, "stance", stakeholder.stance);
	addString(entries, "notes", stakeholder.notes);
	addExtra(entries, stakeholder.extra, STAKEHOLDER_KEYS);
	return { kind: "mapping", entries };
}

function meetingNode(meeting: MeetingLog): YamlNode {
	const entries: YamlEntry[] = [];
	addString(entries, "id", meeting.id);
	addString(entries, "occurredAt", meeting.occurredAt);
	addString(entries, "title", meeting.title);
	addString(entries, "kind", meeting.kind);
	if (meeting.attendees) addNode(entries, "attendees", stringListNode(meeting.attendees));
	addString(entries, "notes", meeting.notes);
	if (meeting.actionItems) {
		addNode(entries, "actionItems", { kind: "sequence", items: meeting.actionItems.map(actionNode) });
	}
	addExtra(entries, meeting.extra, MEETING_KEYS);
	return { kind: "mapping", entries };
}

function actionNode(item: ActionItem): YamlNode {
	const entries: YamlEntry[] = [];
	addString(entries, "id", item.id);
	addString(entries, "text", item.text);
	addString(entries, "owner", item.owner);
	addString(entries, "due", item.due);
	addString(entries, "status", item.status);
	addExtra(entries, item.extra, ACTION_KEYS);
	return { kind: "mapping", entries };
}
