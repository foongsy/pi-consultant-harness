/**
 * Client, stakeholder, discovery-log, and brief requests.
 * Writes go through `runClientCommand` in the consultant harness. Listing reads those
 * records through the same package. This module does not import the coding agent and
 * does not call a model.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	ACTION_ITEM_STATUSES,
	type ActionItemStatus,
	type CommandOutcome,
	INFLUENCE_LEVELS,
	type Influence,
	listRecordFiles,
	MEETING_KINDS,
	type MeetingKind,
	readRecordFile,
	recordRelativePath,
	runClientCommand,
	STANCES,
	type Stance,
} from "@earendil-works/pi-consultant-harness";

/** JSON response for a client route. `modelCalled` is false because the harness writes the file. */
export interface ClientApiResponse {
	ok: boolean;
	level: "info" | "warning" | "error";
	message: string;
	path?: string;
	markdown?: string;
	brief?: string;
	clients?: { slug: string; name: string }[];
	through: "harness";
	modelCalled: false;
}

/** A matched client route, or a path this module does not own. */
export type ClientDispatch = { kind: "unmatched" } | { kind: "response"; status: number; body: ClientApiResponse };

interface StakeholderInput {
	name: string;
	role: string;
	influence?: Influence;
	stance?: Stance;
	notes?: string;
}

interface ActionInput {
	text: string;
	owner?: string;
	due?: string;
	status?: ActionItemStatus;
}

interface CreateInput {
	slug: string;
	name?: string;
	industry?: string;
	website?: string;
	context?: string;
	stakeholders: StakeholderInput[];
}

interface LogInput {
	slug: string;
	at?: string;
	title: string;
	kind?: MeetingKind;
	attendees: string[];
	notes?: string;
	actions: ActionInput[];
}

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const CLIENT_PATH = /^\/api\/clients\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/(log|brief))?$/;

/** Run a client API call against `root`, or report that the path is not a client route. */
export function dispatchClientRequest(root: string, method: string, path: string, body: unknown): ClientDispatch {
	if (method === "POST" && path === "/api/clients") {
		const parsed = parseCreate(body);
		if (!parsed.ok) return failure(parsed.message);
		return createClient(root, parsed.value);
	}
	if (method === "GET" && path === "/api/clients") return listClients(root);
	if (!path.startsWith("/api/clients/")) return { kind: "unmatched" };
	const match = CLIENT_PATH.exec(path);
	if (!match) return failure("Client slug must be lowercase letters, numbers, and single hyphens.");
	const slug = match[1] ?? "";
	if (slug.length > 80) return failure("Client slug must be at most 80 characters.");
	const action = match[2];
	if (method === "GET" && action === undefined) return readClient(root, slug);
	if (method === "POST" && action === "log") {
		const parsed = parseLog(slug, body);
		if (!parsed.ok) return failure(parsed.message);
		return logClient(root, parsed.value);
	}
	if (method === "POST" && action === "brief") return briefClient(root, slug);
	return { kind: "unmatched" };
}

function createClient(root: string, input: CreateInput): ClientDispatch {
	const args = ["new", quoteArg(input.slug)];
	pushFlag(args, "name", input.name);
	pushFlag(args, "industry", input.industry);
	pushFlag(args, "website", input.website);
	pushFlag(args, "context", input.context);
	for (const person of input.stakeholders) {
		args.push("--stakeholder", quoteArg(stakeholderFlag(person)));
	}
	return applyCommand(root, input.slug, args.join(" "), false);
}

function logClient(root: string, input: LogInput): ClientDispatch {
	const args = ["log", quoteArg(input.slug)];
	pushFlag(args, "at", input.at);
	pushFlag(args, "title", input.title);
	pushFlag(args, "kind", input.kind);
	for (const attendee of input.attendees) args.push("--attendee", quoteArg(attendee));
	pushFlag(args, "notes", input.notes);
	for (const action of input.actions) args.push("--action", quoteArg(actionFlag(action)));
	return applyCommand(root, input.slug, args.join(" "), false);
}

function briefClient(root: string, slug: string): ClientDispatch {
	return applyCommand(root, slug, `brief ${quoteArg(slug)}`, true);
}

function applyCommand(root: string, slug: string, args: string, brief: boolean): ClientDispatch {
	const outcome = runClientCommand(root, {}, args);
	const ok = commandSucceeded(outcome);
	const relative = recordRelativePath("client", slug);
	const markdown = ok && relative !== undefined ? readMarkdown(root, relative) : undefined;
	const body: ClientApiResponse = {
		ok,
		level: outcome.kind === "show" ? outcome.level : "info",
		message: brief && ok ? `Generated a pre-meeting brief for ${slug}.` : outcome.message,
		through: "harness",
		modelCalled: false,
	};
	if (relative !== undefined && markdown !== undefined) {
		body.path = relative;
		body.markdown = markdown;
	}
	if (brief && ok) body.brief = outcome.message;
	return { kind: "response", status: ok ? 200 : 400, body };
}

function listClients(root: string): ClientDispatch {
	const clients: { slug: string; name: string }[] = [];
	for (const path of listRecordFiles(root, "client")) {
		const record = readRecordFile(root, path);
		if (!record.ok || record.value.kind !== "client") continue;
		clients.push({ slug: record.value.id, name: record.value.name });
	}
	return {
		kind: "response",
		status: 200,
		body: {
			ok: true,
			level: "info",
			message: clients.length === 0 ? "No clients." : `Listed ${clients.length} clients.`,
			clients,
			through: "harness",
			modelCalled: false,
		},
	};
}

function readClient(root: string, slug: string): ClientDispatch {
	const relative = recordRelativePath("client", slug);
	if (relative === undefined) return failure(`${slug} must be a lowercase slug.`);
	const markdown = readMarkdown(root, relative);
	if (markdown === undefined) return failure(`Could not read ${relative}.`);
	return {
		kind: "response",
		status: 200,
		body: {
			ok: true,
			level: "info",
			message: `Read ${relative}.`,
			path: relative,
			markdown,
			through: "harness",
			modelCalled: false,
		},
	};
}

function commandSucceeded(outcome: CommandOutcome): boolean {
	switch (outcome.kind) {
		case "show":
			return outcome.level === "info";
		case "select-client":
		case "select-opportunity":
			return true;
	}
}

function readMarkdown(root: string, relative: string): string | undefined {
	try {
		return readFileSync(join(root, relative), "utf8");
	} catch {
		return undefined;
	}
}

function failure(message: string): ClientDispatch {
	return {
		kind: "response",
		status: 400,
		body: { ok: false, level: "warning", message, through: "harness", modelCalled: false },
	};
}

function parseCreate(body: unknown): Parsed<CreateInput> {
	const record = asRecord(body);
	if (!record.ok) return record;
	const slug = requiredString(record.value, "slug");
	if (!slug.ok) return slug;
	const name = optionalString(record.value, "name");
	if (!name.ok) return name;
	const industry = optionalString(record.value, "industry");
	if (!industry.ok) return industry;
	const website = optionalString(record.value, "website");
	if (!website.ok) return website;
	const context = optionalString(record.value, "context");
	if (!context.ok) return context;
	const stakeholders = parseStakeholders(record.value.stakeholders);
	if (!stakeholders.ok) return stakeholders;
	return {
		ok: true,
		value: {
			slug: slug.value,
			...(name.value !== undefined ? { name: name.value } : {}),
			...(industry.value !== undefined ? { industry: industry.value } : {}),
			...(website.value !== undefined ? { website: website.value } : {}),
			...(context.value !== undefined ? { context: context.value } : {}),
			stakeholders: stakeholders.value,
		},
	};
}

function parseLog(slug: string, body: unknown): Parsed<LogInput> {
	const record = asRecord(body);
	if (!record.ok) return record;
	const title = requiredString(record.value, "title");
	if (!title.ok) return title;
	const at = optionalString(record.value, "at");
	if (!at.ok) return at;
	const kind = optionalEnum(record.value.kind, "kind", MEETING_KINDS);
	if (!kind.ok) return kind;
	const notes = optionalString(record.value, "notes");
	if (!notes.ok) return notes;
	const attendees = parseStringList(record.value.attendees, "attendees");
	if (!attendees.ok) return attendees;
	const actions = parseActions(record.value.actions);
	if (!actions.ok) return actions;
	return {
		ok: true,
		value: {
			slug,
			title: title.value,
			attendees: attendees.value,
			actions: actions.value,
			...(at.value !== undefined ? { at: at.value } : {}),
			...(kind.value !== undefined ? { kind: kind.value } : {}),
			...(notes.value !== undefined ? { notes: notes.value } : {}),
		},
	};
}

function parseStakeholders(value: unknown): Parsed<StakeholderInput[]> {
	if (value === undefined) return { ok: true, value: [] };
	if (!Array.isArray(value)) return { ok: false, message: "stakeholders must be a list." };
	const people: StakeholderInput[] = [];
	for (const entry of value) {
		const record = asRecord(entry);
		if (!record.ok) return { ok: false, message: "Each stakeholder must be an object." };
		const name = requiredPlain(record.value, "name", "Stakeholder name");
		if (!name.ok) return name;
		const role = requiredPlain(record.value, "role", "Stakeholder role");
		if (!role.ok) return role;
		const influence = optionalEnum(record.value.influence, "influence", INFLUENCE_LEVELS);
		if (!influence.ok) return influence;
		const stance = optionalEnum(record.value.stance, "stance", STANCES);
		if (!stance.ok) return stance;
		const notes = optionalPlain(record.value, "notes", "Stakeholder notes");
		if (!notes.ok) return notes;
		people.push({
			name: name.value,
			role: role.value,
			...(influence.value !== undefined ? { influence: influence.value } : {}),
			...(stance.value !== undefined ? { stance: stance.value } : {}),
			...(notes.value !== undefined ? { notes: notes.value } : {}),
		});
	}
	return { ok: true, value: people };
}

function parseActions(value: unknown): Parsed<ActionInput[]> {
	if (value === undefined) return { ok: true, value: [] };
	if (!Array.isArray(value)) return { ok: false, message: "actions must be a list." };
	const actions: ActionInput[] = [];
	for (const entry of value) {
		const record = asRecord(entry);
		if (!record.ok) return { ok: false, message: "Each action item must be an object." };
		const text = requiredPlain(record.value, "text", "Action text");
		if (!text.ok) return text;
		const owner = optionalPlain(record.value, "owner", "Action owner");
		if (!owner.ok) return owner;
		const due = optionalString(record.value, "due");
		if (!due.ok) return due;
		const status = optionalEnum(record.value.status, "status", ACTION_ITEM_STATUSES);
		if (!status.ok) return status;
		actions.push({
			text: text.value,
			...(owner.value !== undefined ? { owner: owner.value } : {}),
			...(due.value !== undefined ? { due: due.value } : {}),
			...(status.value !== undefined ? { status: status.value } : {}),
		});
	}
	return { ok: true, value: actions };
}

function parseStringList(value: unknown, label: string): Parsed<string[]> {
	if (value === undefined) return { ok: true, value: [] };
	if (!Array.isArray(value)) return { ok: false, message: `${label} must be a list.` };
	const items: string[] = [];
	for (const entry of value) {
		if (typeof entry !== "string") return { ok: false, message: `${label} must be strings.` };
		const trimmed = entry.trim();
		if (trimmed.length > 0) items.push(trimmed);
	}
	return { ok: true, value: items };
}

function asRecord(value: unknown): Parsed<Record<string, unknown>> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return { ok: false, message: "Request body must be an object." };
	}
	// Wire JSON is an untrusted object. TypeScript does not narrow that to a string-keyed record.
	return { ok: true, value: value as Record<string, unknown> };
}

function requiredString(record: Record<string, unknown>, key: string): Parsed<string> {
	const parsed = optionalString(record, key);
	if (!parsed.ok) return parsed;
	if (parsed.value === undefined) return { ok: false, message: `${key} is required.` };
	return { ok: true, value: parsed.value };
}

function optionalString(record: Record<string, unknown>, key: string): Parsed<string | undefined> {
	const value = record[key];
	if (value === undefined) return { ok: true, value: undefined };
	if (typeof value !== "string") return { ok: false, message: `${key} must be a string.` };
	const trimmed = value.trim();
	return { ok: true, value: trimmed.length === 0 ? undefined : trimmed };
}

function requiredPlain(record: Record<string, unknown>, key: string, label: string): Parsed<string> {
	const parsed = optionalPlain(record, key, label);
	if (!parsed.ok) return parsed;
	if (parsed.value === undefined) return { ok: false, message: `${label} is required.` };
	return { ok: true, value: parsed.value };
}

function optionalPlain(record: Record<string, unknown>, key: string, label: string): Parsed<string | undefined> {
	const parsed = optionalString(record, key);
	if (!parsed.ok) return parsed;
	if (parsed.value?.includes("|")) {
		return { ok: false, message: `${label} cannot contain |.` };
	}
	return parsed;
}

function optionalEnum<T extends string>(value: unknown, label: string, allowed: readonly T[]): Parsed<T | undefined> {
	if (value === undefined || value === "") return { ok: true, value: undefined };
	if (typeof value !== "string") return { ok: false, message: `${label} must be a string.` };
	for (const item of allowed) {
		if (item === value) return { ok: true, value: item };
	}
	return { ok: false, message: `${label} must be one of ${allowed.join(", ")}.` };
}

function stakeholderFlag(person: StakeholderInput): string {
	return joinFields([person.name, person.role, person.influence ?? "", person.stance ?? "", person.notes ?? ""]);
}

function actionFlag(action: ActionInput): string {
	return [action.text, action.owner ?? "", action.due ?? "", action.status ?? "open"].join("|");
}

function joinFields(parts: readonly string[]): string {
	const copy = [...parts];
	while (copy.length > 2 && copy[copy.length - 1] === "") copy.pop();
	return copy.join("|");
}

function pushFlag(args: string[], name: string, value: string | undefined): void {
	if (value === undefined) return;
	args.push(`--${name}`, quoteArg(value));
}

function quoteArg(value: string): string {
	return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}
