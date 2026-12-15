import {
	AssistantRuntimeProvider,
	ComposerPrimitive,
	ErrorPrimitive,
	MessagePrimitive,
	ThreadPrimitive,
	useLocalRuntime,
	type ChatModelAdapter,
	type ThreadMessage,
} from "@assistant-ui/react";
import { useEffect, useMemo, useState } from "react";
import { takeAssistantSse, type AssistantStreamEvent } from "../server/events.ts";

interface Selection {
	client?: string;
	opportunity?: string;
}

interface ContextPayload {
	ok: boolean;
	message: string;
}

interface SessionNotice {
	model?: { provider: string; id: string };
	modelFallbackMessage?: string;
}

const adapter: ChatModelAdapter = {
	async *run({ messages, abortSignal }) {
		const text = userText(messages);
		if (text.trim().length === 0) throw new Error("Type a message for the assistant.");
		const selection = selectionRef.current;
		const response = await fetch("/api/assistant", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				text,
				...(selection.client !== undefined ? { client: selection.client } : {}),
				...(selection.opportunity !== undefined ? { opportunity: selection.opportunity } : {}),
			}),
			signal: abortSignal,
		});
		const contentType = response.headers.get("content-type") ?? "";
		if (!response.ok || !contentType.includes("text/event-stream")) {
			throw new Error(await errorMessage(response));
		}
		if (response.body === null) throw new Error("The assistant returned an empty stream.");
		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = "";
		let accumulated = "";
		let finished = false;
		while (true) {
			const chunk = await reader.read();
			if (chunk.done) break;
			buffer += decoder.decode(chunk.value, { stream: true });
			const pulled = takeAssistantSse(buffer);
			buffer = pulled.rest;
			for (const event of pulled.events) {
				const next = applyStreamEvent(event, accumulated);
				accumulated = next.accumulated;
				if (next.yieldText !== undefined) yield { content: [{ type: "text", text: next.yieldText }] };
				if (next.error !== undefined) throw new Error(next.error);
				if (event.type === "done" || event.type === "error") finished = true;
			}
		}
		if (buffer.trim().length > 0) throw new Error("The assistant stream ended mid-frame.");
		if (!finished) throw new Error("The assistant stream ended before the reply finished.");
	},
};

const selectionRef: { current: Selection } = { current: {} };

function applyStreamEvent(
	event: AssistantStreamEvent,
	accumulated: string,
): { accumulated: string; yieldText?: string; error?: string } {
	if (event.type === "delta") {
		const yieldText = accumulated + event.text;
		return { accumulated: yieldText, yieldText };
	}
	if (event.type === "done") return { accumulated, yieldText: event.text.length > 0 ? event.text : accumulated };
	return { accumulated, error: event.message };
}

function userText(messages: readonly ThreadMessage[]): string {
	const last = messages[messages.length - 1];
	if (last === undefined || last.role !== "user") return "";
	return last.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("");
}

async function errorMessage(response: Response): Promise<string> {
	try {
		const payload: unknown = await response.json();
		if (typeof payload === "object" && payload !== null && "message" in payload && typeof payload.message === "string") {
			return payload.message;
		}
	} catch {
		// The body was not JSON. The status line below is the fallback.
	}
	return `The assistant returned ${response.status}.`;
}

function UserMessage() {
	return (
		<MessagePrimitive.Root className="ml-8 rounded-md border px-3 py-2 text-sm whitespace-pre-wrap">
			<MessagePrimitive.Parts />
		</MessagePrimitive.Root>
	);
}

function AssistantMessage() {
	return (
		<MessagePrimitive.Root className="mr-8 rounded-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap">
			<MessagePrimitive.Parts />
			<MessagePrimitive.Error>
				<ErrorPrimitive.Root className="mt-1 text-destructive">
					<ErrorPrimitive.Message />
				</ErrorPrimitive.Root>
			</MessagePrimitive.Error>
		</MessagePrimitive.Root>
	);
}

export function AssistantPane({ client, opportunity }: Selection) {
	const runtime = useLocalRuntime(adapter);
	const [context, setContext] = useState<ContextPayload | undefined>(undefined);
	const [contextError, setContextError] = useState<string | undefined>(undefined);
	const [notice, setNotice] = useState<SessionNotice>({});
	const selection = useMemo(() => ({ client, opportunity }), [client, opportunity]);
	selectionRef.current = selection;

	useEffect(() => {
		const controller = new AbortController();
		void fetch("/api/session", { signal: controller.signal })
			.then(async (response) => readNotice(await response.json()))
			.then((next) => {
				if (!controller.signal.aborted) setNotice(next);
			})
			.catch(() => {
				if (!controller.signal.aborted) setNotice({});
			});
		return () => controller.abort();
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		setContextError(undefined);
		void fetch("/api/assistant/context", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				...(client !== undefined ? { client } : {}),
				...(opportunity !== undefined ? { opportunity } : {}),
			}),
			signal: controller.signal,
		})
			.then(async (response) => {
				const payload: unknown = await response.json();
				if (!isContextPayload(payload)) throw new Error("The assistant context could not be read.");
				if (!controller.signal.aborted) setContext(payload);
			})
			.catch((cause: unknown) => {
				if (controller.signal.aborted) return;
				setContextError(cause instanceof Error ? cause.message : "The assistant context could not be updated.");
			});
		return () => controller.abort();
	}, [client, opportunity]);

	const modelLine =
		notice.modelFallbackMessage ??
		(notice.model !== undefined ? `Replies use ${notice.model.provider}/${notice.model.id}.` : undefined);

	return (
		<AssistantRuntimeProvider runtime={runtime}>
			<section
				aria-label="Assistant"
				className="flex h-[32rem] flex-col gap-3 rounded-lg border p-4 lg:sticky lg:top-6 lg:h-[calc(100svh-3rem)]"
			>
				<div>
					<h2 className="text-xl font-semibold tracking-tight">Assistant</h2>
					<p className="mt-1 text-sm text-muted-foreground">
						Asks the Pi session for this app. Client, opportunity, and proposal edits stay on the harness.
					</p>
				</div>
				<p className={context !== undefined && !context.ok ? "text-sm text-destructive" : "text-sm"} aria-live="polite">
					Active context: {context?.message ?? "updating"}
				</p>
				{contextError !== undefined ? <p className="text-sm text-destructive">{contextError}</p> : null}
				{modelLine !== undefined ? <p className="text-sm text-muted-foreground">{modelLine}</p> : null}
				<ThreadPrimitive.Root className="flex min-h-0 flex-1 flex-col gap-3">
					<ThreadPrimitive.Viewport className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
						<ThreadPrimitive.Empty>
							<p className="text-sm text-muted-foreground">
								Ask about the selected client or opportunity. The reply streams from the Pi session.
							</p>
						</ThreadPrimitive.Empty>
						<ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
					</ThreadPrimitive.Viewport>
					<ComposerPrimitive.Root className="flex flex-col gap-2">
						<ComposerPrimitive.Input
							placeholder="Ask Pi"
							aria-label="Message"
							className="flex min-h-20 w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
						/>
						<div className="flex gap-2">
							<ComposerPrimitive.Send className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">
								Send
							</ComposerPrimitive.Send>
							<ComposerPrimitive.Cancel className="inline-flex h-9 items-center rounded-md border px-4 text-sm font-medium disabled:opacity-50">
								Stop
							</ComposerPrimitive.Cancel>
						</div>
					</ComposerPrimitive.Root>
				</ThreadPrimitive.Root>
			</section>
		</AssistantRuntimeProvider>
	);
}

function isContextPayload(value: unknown): value is ContextPayload {
	if (typeof value !== "object" || value === null) return false;
	if (!("ok" in value) || !("message" in value)) return false;
	return typeof value.ok === "boolean" && typeof value.message === "string";
}

function readNotice(value: unknown): SessionNotice {
	if (typeof value !== "object" || value === null) return {};
	const record = value as Record<string, unknown>;
	const notice: SessionNotice = {};
	if (typeof record.modelFallbackMessage === "string") notice.modelFallbackMessage = record.modelFallbackMessage;
	if (typeof record.model === "object" && record.model !== null) {
		const model = record.model as Record<string, unknown>;
		if (typeof model.provider === "string" && typeof model.id === "string") {
			notice.model = { provider: model.provider, id: model.id };
		}
	}
	return notice;
}
