/**
 * Active client and opportunity: the session entry, selection rules, and `/context` text.
 * Disk reads go through `load.ts`. A bad file rejects or warns; it does not throw.
 */

import { isSlug } from "./fields.ts";
import {
	listClientSlugs,
	listOpportunitySlugs,
	listProposalSlugs,
	loadClientFile,
	loadMessage,
	loadOpportunityFile,
	summarizeWorkspace,
} from "./load.ts";
import type { ContextRecord } from "./turn-context.ts";
import { renderTurnContext } from "./turn-context.ts";

/** Custom session entry. The latest valid one on the current branch is the active context. */
export const CONSULTANT_CONTEXT_ENTRY = "consultant-context";

/** Footer text when no client and no opportunity are active. */
export const CONSULTANT_CONTEXT_EMPTY_STATUS = "no context";

/** One argument completion. `value` replaces the whole argument text. */
export interface ContextCompletion {
	value: string;
	label: string;
	description?: string;
}

/** Slugs remembered for this session. Absent fields are unset. */
export interface ActiveContextState {
	client?: string;
	opportunity?: string;
}

/** A session entry the restore walk can see. Custom entries carry `customType` and `data`. */
export interface ContextSessionEntry {
	type: string;
	customType?: string;
	data?: unknown;
}

/** What `/context` was asked to do. */
export type ContextCommand =
	| { kind: "view" }
	| { kind: "clear" }
	| { kind: "client"; slug: string }
	| { kind: "opportunity"; slug: string }
	| { kind: "invalid"; message: string };

/** What `/workspace` was asked to do. */
export type WorkspaceCommand =
	| { kind: "status" }
	| { kind: "init"; seed: boolean }
	| { kind: "invalid"; message: string };

/** A selection or clear that the command should show, and whether to append a session entry. */
export interface ContextChange {
	state: ActiveContextState;
	info: string;
	warnings: string[];
	persist: boolean;
}

/** A selection either replaces the state or explains why it was refused. */
export type SelectionResult = { kind: "rejected"; message: string } | { kind: "selected"; change: ContextChange };

const CONTEXT_USAGE = "Usage: /context [client <slug> | opp <slug> | clear]";
const WORKSPACE_USAGE = "Usage: /workspace init [--seed]";

const CONTEXT_SUBCOMMANDS: readonly ContextCompletion[] = [
	{ value: "client ", label: "client", description: "Set the active client" },
	{ value: "opp ", label: "opp", description: "Set the active opportunity" },
	{ value: "clear", label: "clear", description: "Clear the active client and opportunity" },
];

const WORKSPACE_COMPLETIONS: readonly ContextCompletion[] = [
	{ value: "init", label: "init", description: "Create clients, opportunities, and proposals" },
	{ value: "init --seed", label: "init --seed", description: "Create the workspace and copy the seed dataset" },
];

/** Parse `/context` arguments. Extra words and unknown subcommands are invalid, not a selection. */
export function parseContextCommand(args: string): ContextCommand {
	const parts = args
		.trim()
		.split(/\s+/)
		.filter((part) => part.length > 0);
	if (parts.length === 0) return { kind: "view" };
	const action = parts[0];
	const slug = parts[1];
	if (action === undefined || parts.length > 2) return { kind: "invalid", message: CONTEXT_USAGE };
	if (action === "clear") {
		if (slug !== undefined) return { kind: "invalid", message: CONTEXT_USAGE };
		return { kind: "clear" };
	}
	if (action !== "client" && action !== "opp") return { kind: "invalid", message: CONTEXT_USAGE };
	if (slug === undefined) return { kind: "invalid", message: CONTEXT_USAGE };
	if (!isSlug(slug)) return { kind: "invalid", message: `${slug} must be a lowercase slug.` };
	return action === "client" ? { kind: "client", slug } : { kind: "opportunity", slug };
}

/** Parse `/workspace` arguments. Only `init` and `init --seed` change the disk. */
export function parseWorkspaceCommand(args: string): WorkspaceCommand {
	const parts = args
		.trim()
		.split(/\s+/)
		.filter((part) => part.length > 0);
	if (parts.length === 0) return { kind: "status" };
	if (parts[0] !== "init" || parts.length > 2) return { kind: "invalid", message: WORKSPACE_USAGE };
	if (parts.length === 1) return { kind: "init", seed: false };
	if (parts[1] === "--seed") return { kind: "init", seed: true };
	return { kind: "invalid", message: WORKSPACE_USAGE };
}

/** Completions for `/context`: subcommands, then slugs from the workspace lists. */
export function completeContextArguments(
	prefix: string,
	slugs: { clients: readonly string[]; opportunities: readonly string[] },
): ContextCompletion[] | null {
	const parts = prefix.trimStart().split(/\s+/);
	if (parts.length > 2) return null;
	const action = parts[0] ?? "";
	const slug = parts[1];
	if (slug === undefined) {
		const items = CONTEXT_SUBCOMMANDS.filter((item) => item.value.startsWith(action));
		return items.length > 0 ? items : null;
	}
	const choices = action === "client" ? slugs.clients : action === "opp" ? slugs.opportunities : undefined;
	if (choices === undefined) return null;
	const items = choices
		.filter((candidate) => candidate.startsWith(slug))
		.map((candidate) => ({ value: `${action} ${candidate}`, label: candidate }));
	return items.length > 0 ? items : null;
}

/** Completions for `/workspace`: `init` and `init --seed`. */
export function completeWorkspaceArguments(prefix: string): ContextCompletion[] | null {
	const body = prefix.trimStart().trimEnd();
	const items = WORKSPACE_COMPLETIONS.filter((item) => item.value.startsWith(body));
	return items.length > 0 ? items : null;
}

/** Client, opportunity, and proposal slugs currently on disk, for argument completion. */
export function workspaceSlugs(root: string): { clients: string[]; opportunities: string[]; proposals: string[] } {
	return {
		clients: listClientSlugs(root),
		opportunities: listOpportunitySlugs(root),
		proposals: listProposalSlugs(root),
	};
}

/**
 * Latest valid `consultant-context` entry on the branch.
 * Entry `data` is stored session JSON, so a value that is not a slug object is skipped.
 */
export function contextFromEntries(entries: readonly ContextSessionEntry[]): ActiveContextState {
	let state: ActiveContextState = {};
	for (const entry of entries) {
		if (entry.type !== "custom" || entry.customType !== CONSULTANT_CONTEXT_ENTRY) continue;
		const parsed = parseContextEntryData(entry.data);
		if (parsed) state = parsed;
	}
	return state;
}

/** The object written by `appendEntry`. Unset slugs are omitted. */
export function contextEntryData(state: ActiveContextState): { client?: string; opportunity?: string } {
	const data: { client?: string; opportunity?: string } = {};
	if (state.client !== undefined) data.client = state.client;
	if (state.opportunity !== undefined) data.opportunity = state.opportunity;
	return data;
}

/** True when both slugs are the same, including both unset. */
export function sameContext(left: ActiveContextState, right: ActiveContextState): boolean {
	return left.client === right.client && left.opportunity === right.opportunity;
}

/** Footer label. A trailing `!` means a selected file, or the opportunity's linked client, needs attention. */
export function contextStatusText(state: ActiveContextState, warning: boolean): string {
	const base =
		state.client === undefined && state.opportunity === undefined
			? CONSULTANT_CONTEXT_EMPTY_STATUS
			: `client ${state.client ?? "-"} · opp ${state.opportunity ?? "-"}`;
	return warning ? `${base} !` : base;
}

/** Select a client. An unrelated opportunity is cleared; one linked to this client is kept. */
export function selectClient(root: string, state: ActiveContextState, slug: string): SelectionResult {
	const loaded = loadClientFile(root, slug);
	if (loaded.kind !== "ok") {
		return { kind: "rejected", message: `Could not select client ${slug}. ${loadMessage(loaded)}` };
	}
	const next = stateOf(slug, undefined);
	const warnings: string[] = [];
	const notes: string[] = [];
	if (state.opportunity !== undefined) {
		const opportunity = loadOpportunityFile(root, state.opportunity);
		if (opportunity.kind === "ok" && opportunity.document.clientId === slug) {
			next.opportunity = state.opportunity;
		} else if (opportunity.kind === "ok") {
			notes.push(
				`Cleared opportunity ${state.opportunity}; it is linked to ${opportunity.document.clientId}, not ${slug}.`,
			);
		} else {
			warnings.push(`Cleared opportunity ${state.opportunity}. ${loadMessage(opportunity)}`);
		}
	}
	return selected(root, state, next, notes, warnings);
}

/**
 * Select an opportunity and its linked client.
 * A missing or invalid client file leaves the client unset and warns, and still selects the opportunity.
 */
export function selectOpportunity(root: string, state: ActiveContextState, slug: string): SelectionResult {
	const loaded = loadOpportunityFile(root, slug);
	if (loaded.kind !== "ok") {
		return { kind: "rejected", message: `Could not select opportunity ${slug}. ${loadMessage(loaded)}` };
	}
	const client = loadClientFile(root, loaded.document.clientId);
	const next = stateOf(client.kind === "ok" ? loaded.document.clientId : undefined, slug);
	const warnings: string[] = [];
	if (client.kind !== "ok") {
		warnings.push(`Linked client ${loaded.document.clientId} was not selected. ${loadMessage(client)}`);
	}
	return selected(root, state, next, [], warnings);
}

/** Clear both slugs. Already-empty context is not written again. */
export function clearContext(state: ActiveContextState): ContextChange {
	if (state.client === undefined && state.opportunity === undefined) {
		return { state, info: "No active client or opportunity.", warnings: [], persist: false };
	}
	return { state: {}, info: "Cleared the active client and opportunity.", warnings: [], persist: true };
}

/** `/context` with no arguments: the active slugs, file problems, and a workspace count. */
export function formatContextView(root: string, state: ActiveContextState): { text: string; warning: boolean } {
	const warnings = contextWarnings(root, state);
	const summary = summarizeWorkspace(root);
	const lines = [
		describeSlot(root, "client", state.client),
		describeSlot(root, "opportunity", state.opportunity),
		`Workspace: ${summary.clients} clients, ${summary.opportunities} opportunities, ${summary.proposals} proposals`,
	];
	if (summary.clients + summary.opportunities + summary.proposals === 0 && summary.unreadable.length === 0) {
		lines.push(
			"No records yet. /workspace init creates the directories. /workspace init --seed copies the sample dataset.",
		);
	}
	if (summary.unreadable.length > 0) lines.push(`Unreadable: ${summary.unreadable.join(", ")}`);
	for (const warning of warnings) lines.push(warning);
	return { text: lines.join("\n"), warning: warnings.length > 0 || summary.unreadable.length > 0 };
}

/** Problems for the status bar: bad selected files, or an opportunity whose client is not active. */
export function contextWarnings(root: string, state: ActiveContextState): string[] {
	const warnings: string[] = [];
	if (state.client !== undefined) {
		const loaded = loadClientFile(root, state.client);
		if (loaded.kind !== "ok") warnings.push(loadMessage(loaded));
	}
	if (state.opportunity !== undefined) {
		const loaded = loadOpportunityFile(root, state.opportunity);
		if (loaded.kind !== "ok") warnings.push(loadMessage(loaded));
		else if (state.client !== loaded.document.clientId)
			warnings.push(linkedClientWarning(root, loaded.document.clientId, state.opportunity));
	}
	return warnings;
}

/** The prompt block for the active slugs, re-read from disk. Undefined when nothing is active. */
export function renderActiveContext(root: string, state: ActiveContextState): string | undefined {
	if (state.client === undefined && state.opportunity === undefined) return undefined;
	const client =
		state.client === undefined ? undefined : toContextRecord(state.client, loadClientFile(root, state.client));
	const opportunity =
		state.opportunity === undefined
			? undefined
			: toContextRecord(state.opportunity, loadOpportunityFile(root, state.opportunity));
	const warnings = linkedPromptWarnings(root, state);
	return renderTurnContext({ client, opportunity, warnings });
}

function linkedPromptWarnings(root: string, state: ActiveContextState): string[] {
	if (state.opportunity === undefined) return [];
	const opportunity = loadOpportunityFile(root, state.opportunity);
	if (opportunity.kind !== "ok" || state.client === opportunity.document.clientId) return [];
	return [linkedClientWarning(root, opportunity.document.clientId, state.opportunity)];
}

function linkedClientWarning(root: string, clientId: string, opportunity: string): string {
	const client = loadClientFile(root, clientId);
	if (client.kind !== "ok") return `Linked client ${clientId} was not selected. ${loadMessage(client)}`;
	return `Opportunity ${opportunity} is linked to ${clientId}, which is not the active client.`;
}

function toContextRecord<T>(
	slug: string,
	loaded: { kind: "ok"; document: T } | { kind: "missing" | "invalid"; path: string; message: string },
): ContextRecord<T> {
	if (loaded.kind === "ok") return { kind: "ok", document: loaded.document };
	return { kind: "problem", slug, message: loadMessage(loaded) };
}

function selected(
	root: string,
	previous: ActiveContextState,
	next: ActiveContextState,
	notes: string[],
	warnings: string[],
): SelectionResult {
	const info = [
		describeSlot(root, "client", next.client),
		describeSlot(root, "opportunity", next.opportunity),
		...notes,
	]
		.filter((line) => line.length > 0)
		.join("\n");
	return { kind: "selected", change: { state: next, info, warnings, persist: !sameContext(previous, next) } };
}

function describeSlot(root: string, kind: "client" | "opportunity", slug: string | undefined): string {
	const label = kind === "client" ? "Active client" : "Active opportunity";
	if (slug === undefined) return `${label}: none`;
	const loaded = kind === "client" ? loadClientFile(root, slug) : loadOpportunityFile(root, slug);
	if (loaded.kind !== "ok") return `${label}: ${slug} (unreadable)`;
	const name = loaded.document.kind === "client" ? loaded.document.name : loaded.document.title;
	return `${label}: ${slug} (${name})`;
}

function stateOf(client: string | undefined, opportunity: string | undefined): ActiveContextState {
	const state: ActiveContextState = {};
	if (client !== undefined) state.client = client;
	if (opportunity !== undefined) state.opportunity = opportunity;
	return state;
}

/**
 * Session entry `data` is untrusted stored JSON.
 * A non-object, an array, or a field that is not a slug rejects the whole entry.
 */
function parseContextEntryData(data: unknown): ActiveContextState | undefined {
	if (data === undefined) return {};
	if (typeof data !== "object" || data === null) return undefined;
	if (Array.isArray(data)) return undefined;
	const record = data as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		if (key !== "client" && key !== "opportunity") return undefined;
	}
	const client = optionalSlug(record.client);
	const opportunity = optionalSlug(record.opportunity);
	if (!client.ok || !opportunity.ok) return undefined;
	return stateOf(client.slug, opportunity.slug);
}

function optionalSlug(value: unknown): { ok: true; slug?: string } | { ok: false } {
	if (value === undefined) return { ok: true };
	if (typeof value !== "string" || !isSlug(value)) return { ok: false };
	return { ok: true, slug: value };
}
