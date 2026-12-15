/**
 * Assistant pane host: keep the consultant session's active client and opportunity
 * aligned with the UI, then stream that session's model reply.
 * Domain file writes do not come through here.
 */

import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { contextFromEntries, contextStatusText } from "@earendil-works/pi-consultant-harness";
import type { AssistantStreamEvent } from "./events.ts";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The client and opportunity the pane should treat as active. Omitted fields are unset. */
export interface AssistantSelection {
	client?: string;
	opportunity?: string;
}

/** Context after a `/context` command. `modelCalled` stays false: the command does not prompt. */
export type AssistantContextResult = {
	kind: "ready" | "rejected";
	ok: boolean;
	message: string;
	client?: string;
	opportunity?: string;
	through: "harness";
	modelCalled: false;
};

/**
 * Run session work one at a time.
 * `syncContext` and `streamReply` do not queue on their own: a caller that needs
 * both under one lock calls them inside `run`, so a context change cannot start
 * while a reply is in flight and a second `run` cannot deadlock on this queue.
 */
export function createAssistantHost(session: AgentSession) {
	let tail: Promise<void> = Promise.resolve();
	return {
		run<T>(work: () => Promise<T>): Promise<T> {
			const pending = tail.then(work, work);
			tail = pending.then(
				() => undefined,
				() => undefined,
			);
			return pending;
		},
		readContext(): AssistantContextResult {
			return ready(readContext(session));
		},
		syncContext(selection: AssistantSelection): Promise<AssistantContextResult> {
			return syncAssistantContext(session, selection);
		},
		streamReply(
			text: string,
			emit: (event: AssistantStreamEvent) => void,
			signal: AbortSignal,
		): Promise<void> {
			return streamAssistantTurn(session, text, emit, signal);
		},
	};
}

/** Read a selection object from request JSON. */
export function parseAssistantSelection(body: unknown): AssistantSelection {
	const record = objectBody(body);
	return {
		client: optionalSlug(record.client, "client"),
		opportunity: optionalSlug(record.opportunity, "opportunity"),
	};
}

/** Read the user text and the selection that should be active for that turn. */
export function parseAssistantPrompt(body: unknown): { text: string; selection: AssistantSelection } {
	const record = objectBody(body);
	if (typeof record.text !== "string" || record.text.trim().length === 0) {
		throw new Error("Type a message for the assistant.");
	}
	return { text: record.text, selection: parseAssistantSelection(body) };
}

/**
 * Make the session's consultant context match `selection`.
 * `/context` updates the extension's in-memory slugs. Appending a session entry
 * alone would leave the next prompt on the previous client: the extension reloads
 * entries on session start and session tree, not on every prompt.
 */
export async function syncAssistantContext(
	session: AgentSession,
	selection: AssistantSelection,
): Promise<AssistantContextResult> {
	let state = readContext(session);
	if (selection.opportunity !== undefined) {
		if (state.opportunity !== selection.opportunity) {
			await session.prompt(`/context opp ${selection.opportunity}`);
			state = readContext(session);
			if (state.opportunity !== selection.opportunity) {
				return rejected(`Could not select opportunity ${selection.opportunity}.`, state);
			}
		}
		if (selection.client !== undefined && state.client !== selection.client) {
			await session.prompt(`/context client ${selection.client}`);
			state = readContext(session);
			if (state.client !== selection.client) {
				return rejected(`Could not select client ${selection.client}.`, state);
			}
		}
		return ready(state);
	}
	if (selection.client !== undefined) {
		// Selecting a client keeps an opportunity linked to that client. The pane
		// asked for no opportunity, so clear first and then select the client.
		if (state.opportunity !== undefined && state.client === selection.client) {
			await session.prompt("/context clear");
			state = readContext(session);
		}
		if (state.client !== selection.client || state.opportunity !== undefined) {
			await session.prompt(`/context client ${selection.client}`);
			state = readContext(session);
		}
		if (state.client !== selection.client || state.opportunity !== undefined) {
			return rejected(`Could not select client ${selection.client}.`, state);
		}
		return ready(state);
	}
	if (state.client !== undefined || state.opportunity !== undefined) {
		await session.prompt("/context clear");
		state = readContext(session);
	}
	if (state.client !== undefined || state.opportunity !== undefined) {
		return rejected("Could not clear the active client and opportunity.", state);
	}
	return ready(state);
}

/**
 * Prompt the session and forward assistant text as it arrives.
 * Slash commands finish with no model text. That is reported as done with an
 * empty reply, not as a streamed answer.
 */
export async function streamAssistantTurn(
	session: AgentSession,
	promptText: string,
	emit: (event: AssistantStreamEvent) => void,
	signal: AbortSignal,
): Promise<void> {
	if (signal.aborted) {
		emit({ type: "error", message: "The reply was cancelled." });
		return;
	}
	let streamed = "";
	let finalText: string | undefined;
	let assistantError: string | undefined;
	const unsubscribe = session.subscribe((event) => {
		if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
			streamed += event.assistantMessageEvent.delta;
			emit({ type: "delta", text: event.assistantMessageEvent.delta });
		}
		if (event.type !== "message_end" || event.message.role !== "assistant") return;
		const message = event.message;
		finalText = message.content
			.filter((part) => part.type === "text")
			.map((part) => part.text)
			.join("");
		if (message.errorMessage !== undefined && message.errorMessage.length > 0) assistantError = message.errorMessage;
	});
	const onAbort = () => {
		void session.abort();
	};
	signal.addEventListener("abort", onAbort, { once: true });
	try {
		await session.prompt(promptText);
		if (signal.aborted) {
			emit({ type: "error", message: "The reply was cancelled." });
			return;
		}
		if (assistantError !== undefined) {
			emit({ type: "error", message: assistantError });
			return;
		}
		const reply = finalText ?? streamed;
		if (reply.startsWith(streamed) && reply.length > streamed.length) {
			emit({ type: "delta", text: reply.slice(streamed.length) });
		}
		emit({ type: "done", text: reply });
	} catch (error) {
		emit({ type: "error", message: error instanceof Error ? error.message : "The assistant could not reply." });
	} finally {
		signal.removeEventListener("abort", onAbort);
		unsubscribe();
	}
}

function readContext(session: AgentSession): { client?: string; opportunity?: string } {
	return contextFromEntries(
		session.sessionManager.getBranch().map((entry) => {
			if (entry.type === "custom") return { type: entry.type, customType: entry.customType, data: entry.data };
			return { type: entry.type };
		}),
	);
}

function ready(state: { client?: string; opportunity?: string }): AssistantContextResult {
	return {
		kind: "ready",
		ok: true,
		message: contextStatusText(state, false),
		...(state.client !== undefined ? { client: state.client } : {}),
		...(state.opportunity !== undefined ? { opportunity: state.opportunity } : {}),
		through: "harness",
		modelCalled: false,
	};
}

function rejected(message: string, state: { client?: string; opportunity?: string }): AssistantContextResult {
	return {
		kind: "rejected",
		ok: false,
		message,
		...(state.client !== undefined ? { client: state.client } : {}),
		...(state.opportunity !== undefined ? { opportunity: state.opportunity } : {}),
		through: "harness",
		modelCalled: false,
	};
}

function objectBody(body: unknown): Record<string, unknown> {
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		throw new Error("The request body must be a JSON object.");
	}
	return body as Record<string, unknown>;
}

function optionalSlug(value: unknown, label: string): string | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	if (typeof value !== "string" || value.length > 80 || !SLUG.test(value)) {
		throw new Error(`The ${label} must be a lowercase slug.`);
	}
	return value;
}
