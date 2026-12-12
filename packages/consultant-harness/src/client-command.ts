/**
 * `/client new`, `/client log`, and `/client brief`.
 * Structured flags write the record. Free-text notes are not guessed; they point at the client-log skill.
 */

import {
	completeLabeled,
	completeValues,
	completionTokens,
	mergeCompletions,
	parseFlagTokens,
	repeatedFlag,
	singleFlag,
	splitLimit,
	tokenizeCommand,
} from "./args.ts";
import { renderClientBrief } from "./brief.ts";
import {
	ACTION_ITEM_STATUSES,
	type ActionItem,
	type ActionItemStatus,
	type ClientDocument,
	INFLUENCE_LEVELS,
	type Influence,
	MEETING_KINDS,
	type MeetingKind,
	type MeetingLog,
	STANCES,
	type Stakeholder,
	type Stance,
} from "./client.ts";
import type { ActiveContextState, ContextCompletion } from "./context.ts";
import { writeRecordFile } from "./document.ts";
import { isDateTime, isSlug } from "./fields.ts";
import { loadClientFile, loadMessage } from "./load.ts";
import type { MarkdownBody } from "./markdown.ts";
import { parseMarkdownBody } from "./markdown.ts";
import type { CommandOutcome } from "./outcome.ts";

/** Help text for `/client` with no arguments, and for an invalid invocation. */
export const CLIENT_COMMAND_USAGE = [
	"Usage:",
	"  /client new <slug> [--name <text>] [--industry <text>] [--website <url>] [--context <text>]",
	"      [--stakeholder <name>|<role>|<influence>|<stance>|<notes>] [--activate] [--force]",
	"  /client log [<slug>] [--at <datetime>] [--title <text>] [--kind meeting|call]",
	"      [--attendee <name>] [--notes <text>] [--action <text>|<owner>|<due>|<status>] [--client <slug>]",
	"  /client brief [<slug>] [--client <slug>]",
	"Unstructured notes are not written. Use /client-log or /skill:client-log to draft a structured /client log.",
	"Pre-meeting coaching: /client-brief or /skill:client-brief.",
].join("\n");

const NEW_FLAGS = { valued: ["name", "industry", "website", "context", "stakeholder"], boolean: ["activate", "force"] };
const LOG_FLAGS = { valued: ["at", "title", "kind", "attendee", "notes", "action", "client"], boolean: [] };
const BRIEF_FLAGS = { valued: ["client"], boolean: [] };
const LOG_STRUCTURED = ["at", "title", "kind", "attendee", "notes", "action", "client"];
const FREE_TEXT = new Set([
	"--name",
	"--industry",
	"--website",
	"--context",
	"--stakeholder",
	"--at",
	"--title",
	"--attendee",
	"--notes",
	"--action",
]);

const CLIENT_SUBCOMMANDS: readonly ContextCompletion[] = [
	{ value: "new ", label: "new", description: "Create a client record" },
	{ value: "log ", label: "log", description: "Append a meeting or call" },
	{ value: "brief ", label: "brief", description: "Print a pre-meeting dossier" },
];

const NEW_FLAG_COMPLETIONS: readonly ContextCompletion[] = [
	{ value: "--name ", label: "--name", description: "Display name" },
	{ value: "--industry ", label: "--industry", description: "Industry" },
	{ value: "--website ", label: "--website", description: "Website" },
	{ value: "--context ", label: "--context", description: "Account context" },
	{ value: "--stakeholder ", label: "--stakeholder", description: "name|role|influence|stance|notes" },
	{ value: "--activate", label: "--activate", description: "Set the new client as active" },
	{ value: "--force", label: "--force", description: "Replace an existing client file" },
];

const LOG_FLAG_COMPLETIONS: readonly ContextCompletion[] = [
	{ value: "--at ", label: "--at", description: "When it happened" },
	{ value: "--title ", label: "--title", description: "Meeting or call title" },
	{ value: "--kind ", label: "--kind", description: "meeting or call" },
	{ value: "--attendee ", label: "--attendee", description: "Person who attended" },
	{ value: "--notes ", label: "--notes", description: "Notes" },
	{ value: "--action ", label: "--action", description: "text|owner|due|status" },
	{ value: "--client ", label: "--client", description: "Client slug" },
];

const BRIEF_FLAG_COMPLETIONS: readonly ContextCompletion[] = [
	{ value: "--client ", label: "--client", description: "Client slug" },
];

/** Run `/client`. `state` supplies the active client when the slug is omitted. */
export function runClientCommand(root: string, state: ActiveContextState, args: string): CommandOutcome {
	const tokens = tokenizeCommand(args);
	if (!tokens.ok) return invalid(tokens.message);
	const subcommand = tokens.tokens[0];
	if (subcommand === undefined) return { kind: "show", message: CLIENT_COMMAND_USAGE, level: "info" };
	const rest = tokens.tokens.slice(1);
	switch (subcommand) {
		case "new":
			return runNew(root, rest);
		case "log":
			return runLog(root, state, rest);
		case "brief":
			return runBrief(root, state, rest);
		default:
			return invalid(CLIENT_COMMAND_USAGE);
	}
}

/** Completions for `/client`: subcommands, then client slugs and flags. */
export function completeClientArguments(prefix: string, clientSlugs: readonly string[]): ContextCompletion[] | null {
	const { committed, partial } = completionTokens(prefix);
	if (committed.length === 0) return completeLabeled(committed, partial, CLIENT_SUBCOMMANDS);
	const action = committed[0];
	if (action !== "new" && action !== "log" && action !== "brief") return null;
	const last = committed[committed.length - 1];
	if (last === "--kind") return completeValues(committed, partial, MEETING_KINDS);
	if (last === "--client") return completeValues(committed, partial, clientSlugs);
	if (last !== undefined && FREE_TEXT.has(last)) return null;
	const flags =
		action === "new" ? NEW_FLAG_COMPLETIONS : action === "log" ? LOG_FLAG_COMPLETIONS : BRIEF_FLAG_COMPLETIONS;
	if (partial.startsWith("-")) return completeLabeled(committed, partial, flags);
	if (action === "new") return committed.length >= 2 ? completeLabeled(committed, partial, flags) : null;
	if (committed.length === 1) {
		return partial.length === 0
			? mergeCompletions([
					completeValues(committed, partial, clientSlugs),
					completeLabeled(committed, partial, flags),
				])
			: completeValues(committed, partial, clientSlugs);
	}
	return partial.length === 0 ? completeLabeled(committed, partial, flags) : null;
}

function runNew(root: string, tokens: readonly string[]): CommandOutcome {
	const parsed = parseFlagTokens(tokens, NEW_FLAGS);
	if (!parsed.ok) return invalid(parsed.message);
	const flags = parsed.flags;
	if (flags.positionals.length !== 1) return invalid(CLIENT_COMMAND_USAGE);
	const slug = flags.positionals[0] ?? "";
	if (!isSlug(slug)) return warn(`${slug} must be a lowercase slug.`);
	const name = singleFlag(flags, "name");
	if (!name.ok) return warn(name.message);
	const industry = singleFlag(flags, "industry");
	if (!industry.ok) return warn(industry.message);
	const website = singleFlag(flags, "website");
	if (!website.ok) return warn(website.message);
	const context = singleFlag(flags, "context");
	if (!context.ok) return warn(context.message);
	const stakeholders: Stakeholder[] = [];
	for (const value of repeatedFlag(flags, "stakeholder")) {
		const stakeholder = parseStakeholder(value);
		if (!stakeholder.ok) return warn(stakeholder.message);
		stakeholders.push(stakeholder.stakeholder);
	}
	const document: ClientDocument = {
		kind: "client",
		id: slug,
		name: name.value ?? nameFromSlug(slug),
		body: clientBody(name.value ?? nameFromSlug(slug)),
		source: { type: "manual", ref: "command:/client new" },
	};
	if (industry.value !== undefined) document.industry = industry.value;
	if (website.value !== undefined) document.website = website.value;
	if (context.value !== undefined) document.accountContext = context.value;
	if (stakeholders.length > 0) document.stakeholders = stakeholders;
	const written = writeRecordFile(root, document, flags.booleans.has("force") ? { overwrite: true } : undefined);
	if (!written.ok) return writeError(written, `clients/${slug}.md already exists. Pass --force to replace it.`);
	const message = `${written.created ? "Created" : "Replaced"} ${written.path}.`;
	if (flags.booleans.has("activate")) return { kind: "select-client", slug, message };
	return info(message);
}

function runLog(root: string, state: ActiveContextState, tokens: readonly string[]): CommandOutcome {
	const parsed = parseFlagTokens(tokens, LOG_FLAGS);
	if (!parsed.ok) return invalid(parsed.message);
	const flags = parsed.flags;
	const structured = LOG_STRUCTURED.some((name) => (flags.values.get(name)?.length ?? 0) > 0);
	if (!structured) {
		if (flags.positionals.length === 1 && isSlug(flags.positionals[0] ?? "")) return invalid(CLIENT_COMMAND_USAGE);
		if (flags.positionals.length === 0) return invalid(CLIENT_COMMAND_USAGE);
		return info(
			[
				"Unstructured notes were not written.",
				"Send them through /client-log or /skill:client-log so a model can draft a structured /client log.",
				"Or pass --title and --notes.",
				"",
				"Notes:",
				flags.positionals.join(" "),
			].join("\n"),
		);
	}
	if (flags.positionals.length > 1) return invalid(CLIENT_COMMAND_USAGE);
	const clientFlag = singleFlag(flags, "client");
	if (!clientFlag.ok) return warn(clientFlag.message);
	const slug = resolveSlug(flags.positionals[0], clientFlag.value, state.client);
	if (!slug.ok) return warn(slug.message);
	if (slug.slug === undefined) return warn("No active client. Pass a slug, or set one with /context client <slug>.");
	const loaded = loadClientFile(root, slug.slug);
	if (loaded.kind !== "ok") return warn(`Could not log to client ${slug.slug}. ${loadMessage(loaded)}`);
	const title = singleFlag(flags, "title");
	if (!title.ok) return warn(title.message);
	if (title.value === undefined) return warn("--title is required.");
	const at = singleFlag(flags, "at");
	if (!at.ok) return warn(at.message);
	const occurredAt = at.value ?? nowUtc();
	if (!isDateTime(occurredAt)) return warn("--at must be an ISO date (YYYY-MM-DD) or date-time.");
	const kindFlag = singleFlag(flags, "kind");
	if (!kindFlag.ok) return warn(kindFlag.message);
	const kind = parseKind(kindFlag.value);
	if (!kind.ok) return warn(kind.message);
	const notes = singleFlag(flags, "notes");
	if (!notes.ok) return warn(notes.message);
	const attendees = repeatedFlag(flags, "attendee");
	const actionItems: ActionItem[] = [];
	const actionIds = new Set<string>();
	for (const value of repeatedFlag(flags, "action")) {
		const action = parseAction(value, actionIds);
		if (!action.ok) return warn(action.message);
		actionItems.push(action.item);
	}
	const meetingIds = new Set<string>();
	for (const meeting of loaded.document.meetings ?? []) {
		if (meeting.id !== undefined) meetingIds.add(meeting.id);
	}
	const meeting: MeetingLog = { id: meetingId(occurredAt, title.value, meetingIds), occurredAt, title: title.value };
	if (kind.kind !== undefined) meeting.kind = kind.kind;
	if (attendees.length > 0) meeting.attendees = attendees;
	if (notes.value !== undefined) meeting.notes = notes.value;
	if (actionItems.length > 0) meeting.actionItems = actionItems;
	const next: ClientDocument = { ...loaded.document, meetings: [...(loaded.document.meetings ?? []), meeting] };
	const written = writeRecordFile(root, next, { overwrite: true });
	if (!written.ok) return writeError(written, `Could not update ${loaded.document.id}.`);
	const openCount = actionItems.filter((item) => item.status === undefined || item.status === "open").length;
	const noun = openCount === 1 ? "item" : "items";
	return info(`Logged "${meeting.title}" on ${written.path}. ${openCount} open action ${noun}.`);
}

function runBrief(root: string, state: ActiveContextState, tokens: readonly string[]): CommandOutcome {
	const parsed = parseFlagTokens(tokens, BRIEF_FLAGS);
	if (!parsed.ok) return invalid(parsed.message);
	const flags = parsed.flags;
	if (flags.positionals.length > 1) return invalid(CLIENT_COMMAND_USAGE);
	const clientFlag = singleFlag(flags, "client");
	if (!clientFlag.ok) return warn(clientFlag.message);
	const slug = resolveSlug(flags.positionals[0], clientFlag.value, state.client);
	if (!slug.ok) return warn(slug.message);
	if (slug.slug === undefined) return warn("No active client. Pass a slug, or set one with /context client <slug>.");
	const loaded = loadClientFile(root, slug.slug);
	if (loaded.kind !== "ok") return warn(`Could not brief client ${slug.slug}. ${loadMessage(loaded)}`);
	return info(renderClientBrief(root, loaded.document));
}

function parseStakeholder(value: string): { ok: true; stakeholder: Stakeholder } | { ok: false; message: string } {
	const parts = splitLimit(value, "|", 5);
	const name = parts[0]?.trim() ?? "";
	const role = parts[1]?.trim() ?? "";
	if (name.length === 0 || role.length === 0) {
		return { ok: false, message: "--stakeholder needs name|role|influence|stance|notes." };
	}
	const stakeholder: Stakeholder = { name, role };
	const influence = parts[2]?.trim() ?? "";
	const stance = parts[3]?.trim() ?? "";
	const notes = parts[4]?.trim() ?? "";
	if (influence.length > 0) {
		const parsed = asInfluence(influence);
		if (!parsed)
			return { ok: false, message: `--stakeholder influence must be one of ${INFLUENCE_LEVELS.join(", ")}.` };
		stakeholder.influence = parsed;
	}
	if (stance.length > 0) {
		const parsed = asStance(stance);
		if (!parsed) return { ok: false, message: `--stakeholder stance must be one of ${STANCES.join(", ")}.` };
		stakeholder.stance = parsed;
	}
	if (notes.length > 0) stakeholder.notes = notes;
	return { ok: true, stakeholder };
}

function parseAction(
	value: string,
	taken: Set<string>,
): { ok: true; item: ActionItem } | { ok: false; message: string } {
	const parts = splitLimit(value, "|", 4);
	const text = parts[0]?.trim() ?? "";
	if (text.length === 0) return { ok: false, message: "--action needs text|owner|due|status." };
	const owner = parts[1]?.trim() ?? "";
	const due = parts[2]?.trim() ?? "";
	const statusText = parts[3]?.trim() ?? "";
	if (due.length > 0 && !isDateTime(due))
		return { ok: false, message: "--action due must be an ISO date or date-time." };
	let status: ActionItemStatus | undefined;
	if (statusText.length > 0) {
		status = asActionStatus(statusText);
		if (status === undefined) {
			return { ok: false, message: `--action status must be one of ${ACTION_ITEM_STATUSES.join(", ")}.` };
		}
	}
	const id = uniqueSlug(slugify(text), taken);
	taken.add(id);
	const item: ActionItem = { id, text, status: status ?? "open" };
	if (owner.length > 0) item.owner = owner;
	if (due.length > 0) item.due = due;
	return { ok: true, item };
}

function parseKind(value: string | undefined): { ok: true; kind?: MeetingKind } | { ok: false; message: string } {
	if (value === undefined) return { ok: true };
	for (const kind of MEETING_KINDS) {
		if (kind === value) return { ok: true, kind };
	}
	return { ok: false, message: "--kind must be meeting or call." };
}

function resolveSlug(
	positional: string | undefined,
	flag: string | undefined,
	active: string | undefined,
): { ok: true; slug?: string } | { ok: false; message: string } {
	if (positional !== undefined && flag !== undefined && positional !== flag) {
		return { ok: false, message: "Pass the client slug once." };
	}
	const slug = flag ?? positional ?? active;
	if (slug === undefined) return { ok: true };
	if (!isSlug(slug)) return { ok: false, message: `${slug} must be a lowercase slug.` };
	return { ok: true, slug };
}

function meetingId(occurredAt: string, title: string, taken: ReadonlySet<string>): string {
	const day = occurredAt.slice(0, 10);
	const titleSlug = slugify(title);
	const base = titleSlug.length > 0 ? slugify(`${day}-${titleSlug}`) : day;
	return uniqueSlug(base.length > 0 ? base : day, taken);
}

function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
	const stem = base.length > 0 ? base : "item";
	if (!taken.has(stem) && isSlug(stem)) return stem;
	for (let index = 2; index < 100; index++) {
		const suffix = `-${index}`;
		const candidate = `${stem.slice(0, 80 - suffix.length).replace(/-$/g, "")}${suffix}`;
		if (isSlug(candidate) && !taken.has(candidate)) return candidate;
	}
	return stem.slice(0, 80);
}

function slugify(value: string): string {
	const slug = value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 80)
		.replace(/-$/g, "");
	return isSlug(slug) ? slug : "";
}

function nameFromSlug(slug: string): string {
	return slug
		.split("-")
		.map((part) => (part.length === 0 ? part : `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`))
		.join(" ");
}

function clientBody(name: string): MarkdownBody {
	return parseMarkdownBody(`# ${name}\n\n## Working notes\n`);
}

function nowUtc(): string {
	return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function asInfluence(value: string): Influence | undefined {
	for (const level of INFLUENCE_LEVELS) if (level === value) return level;
	return undefined;
}

function asStance(value: string): Stance | undefined {
	for (const stance of STANCES) if (stance === value) return stance;
	return undefined;
}

function asActionStatus(value: string): ActionItemStatus | undefined {
	for (const status of ACTION_ITEM_STATUSES) if (status === value) return status;
	return undefined;
}

function invalid(message: string): CommandOutcome {
	if (message === CLIENT_COMMAND_USAGE) return { kind: "show", message, level: "warning" };
	return { kind: "show", message: `${message}\n${CLIENT_COMMAND_USAGE}`, level: "warning" };
}

function warn(message: string): CommandOutcome {
	return { kind: "show", message, level: "warning" };
}

function info(message: string): CommandOutcome {
	return { kind: "show", message, level: "info" };
}

function writeError(
	result: { ok: false; issues: Array<{ path: string; message: string }> },
	existsMessage: string,
): CommandOutcome {
	if (result.issues.some((issue) => issue.message === "file already exists")) return warn(existsMessage);
	return {
		kind: "show",
		message: result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"),
		level: "error",
	};
}
