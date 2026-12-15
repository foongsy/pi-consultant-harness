/** Wire events for the assistant stream. Shared by the Node host and the page. */

/** One server-sent event from `POST /api/assistant`. */
export type AssistantStreamEvent =
	| { type: "delta"; text: string }
	| { type: "done"; text: string }
	| { type: "error"; message: string };

/** Encode one event as an SSE frame. */
export function encodeAssistantSse(event: AssistantStreamEvent): string {
	return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/**
 * Take complete SSE frames out of a byte buffer.
 * `rest` is the trailing incomplete frame. A frame that is not one of the
 * assistant events is rejected: the stream is a private contract, not free text.
 */
export function takeAssistantSse(buffer: string): { events: AssistantStreamEvent[]; rest: string } {
	const frames = buffer.split("\n\n");
	const rest = frames.pop() ?? "";
	const events: AssistantStreamEvent[] = [];
	for (const frame of frames) {
		if (frame.trim().length === 0) continue;
		events.push(parseAssistantFrame(frame));
	}
	return { events, rest };
}

function parseAssistantFrame(frame: string): AssistantStreamEvent {
	let event = "message";
	const data: string[] = [];
	for (const line of frame.split("\n")) {
		if (line.startsWith("event:")) event = line.slice("event:".length).trim();
		else if (line.startsWith("data:")) data.push(line.slice("data:".length).trim());
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(data.join("\n"));
	} catch {
		throw new Error("The assistant stream sent a frame that is not JSON.");
	}
	if (!isAssistantStreamEvent(parsed) || parsed.type !== event) {
		throw new Error("The assistant stream sent an unexpected frame.");
	}
	return parsed;
}

/** JSON from the assistant stream is wire input. */
export function isAssistantStreamEvent(value: unknown): value is AssistantStreamEvent {
	if (typeof value !== "object" || value === null) return false;
	if (!("type" in value)) return false;
	if (value.type === "delta" || value.type === "done") return "text" in value && typeof value.text === "string";
	if (value.type === "error") return "message" in value && typeof value.message === "string";
	return false;
}
