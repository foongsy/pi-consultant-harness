import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	fauxAssistantMessage,
	getSystemMessageText,
	registerFauxProvider,
	type TranscriptContext,
} from "@earendil-works/pi-ai/compat";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { dispatchClientRequest } from "./clients.ts";
import { encodeAssistantSse, takeAssistantSse } from "./events.ts";
import { dispatchOpportunityRequest } from "./opportunities.ts";
import { createHostSession } from "./session.ts";
import { streamAssistantTurn, syncAssistantContext } from "./assistant.ts";

const roots: string[] = [];
const unregister: Array<() => void> = [];

afterEach(() => {
	for (const restore of unregister.splice(0)) restore();
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-ui-assistant-"));
	roots.push(root);
	return root;
}

function seed(root: string): void {
	dispatchClientRequest(root, "POST", "/api/clients", {
		slug: "northwind",
		name: "Northwind Transit",
		industry: "Transit",
		stakeholders: [{ name: "Mina Cho", role: "COO", influence: "high", stance: "champion" }],
	});
	dispatchClientRequest(root, "POST", "/api/clients", {
		slug: "acme",
		name: "Acme Rail",
		stakeholders: [{ name: "Jo Patel", role: "CFO" }],
	});
	dispatchOpportunityRequest(root, "POST", "/api/opportunities", {
		slug: "roster",
		title: "Crew rostering",
		client: "northwind",
		stage: "discovery",
	});
}

describe("assistant context", () => {
	it("follows the selected opportunity without calling a model", async () => {
		const root = workspace();
		seed(root);
		const { session, report } = await createHostSession(root);
		try {
			expect(report.model).toBeUndefined();
			expect(report.modelFallbackMessage).toContain("No models available");
			const selected = await syncAssistantContext(session, { client: "northwind", opportunity: "roster" });
			expect(selected.kind).toBe("ready");
			expect(selected.modelCalled).toBe(false);
			expect(selected.through).toBe("harness");
			expect(selected.client).toBe("northwind");
			expect(selected.opportunity).toBe("roster");
			expect(selected.message).toBe("client northwind · opp roster");
			expect(session.messages.filter((message) => message.role === "user")).toEqual([]);
		} finally {
			session.dispose();
		}
	});

	it("drops a linked opportunity when the selection is only the client", async () => {
		const root = workspace();
		seed(root);
		const { session } = await createHostSession(root);
		try {
			await syncAssistantContext(session, { opportunity: "roster" });
			const clientOnly = await syncAssistantContext(session, { client: "northwind" });
			expect(clientOnly.ok).toBe(true);
			expect(clientOnly.client).toBe("northwind");
			expect(clientOnly.opportunity).toBeUndefined();
			expect(clientOnly.modelCalled).toBe(false);
			const cleared = await syncAssistantContext(session, {});
			expect(cleared.message).toBe("no context");
			expect(cleared.client).toBeUndefined();
			expect(cleared.opportunity).toBeUndefined();
		} finally {
			session.dispose();
		}
	});

	it("rejects a missing opportunity and leaves the session unprompted", async () => {
		const root = workspace();
		const { session } = await createHostSession(root);
		try {
			const missing = await syncAssistantContext(session, { opportunity: "missing" });
			expect(missing.kind).toBe("rejected");
			expect(missing.modelCalled).toBe(false);
			expect(missing.opportunity).toBeUndefined();
			expect(session.messages.filter((message) => message.role === "user")).toEqual([]);
		} finally {
			session.dispose();
		}
	});
});

describe("assistant stream", () => {
	it("reports no model instead of a streamed reply", async () => {
		const root = workspace();
		const { session, report } = await createHostSession(root);
		try {
			expect(report.model).toBeUndefined();
			expect(report.modelFallbackMessage).toContain("No models available");
			const events = await collect(session, "Who is the client?");
			expect(events.some((event) => event.type === "delta")).toBe(false);
			const error = events.find((event) => event.type === "error");
			expect(error?.message).toContain("No API key found for the selected model");
		} finally {
			session.dispose();
		}
	});

	it("streams Pi text deltas for the selected client and leaves harness writes off the model", async () => {
		const root = workspace();
		seed(root);
		const faux = registerFauxProvider({ tokenSize: { min: 4, max: 4 } });
		unregister.push(() => faux.unregister());
		let system = "";
		faux.setResponses([
			(context: TranscriptContext) => {
				system = context.messages
					.filter((message) => message.role === "system")
					.map((message) => getSystemMessageText(message))
					.join("\n");
				return fauxAssistantMessage("Northwind Transit runs regional rail.");
			},
		]);
		const model = faux.getModel();
		const modelRuntime = await ModelRuntime.create({
			authPath: join(root, "auth.json"),
			modelsPath: join(root, "models.json"),
		});
		modelRuntime.registerProvider(model.provider, {
			baseUrl: model.baseUrl,
			apiKey: "faux-key",
			api: model.api,
			models: faux.models.map((item) => ({
				id: item.id,
				name: item.name,
				api: item.api,
				reasoning: item.reasoning,
				input: item.input.includes("image") ? (["text", "image"] as const) : (["text"] as const),
				cost: item.cost,
				contextWindow: item.contextWindow,
				maxTokens: item.maxTokens,
			})),
		});
		const { session } = await createHostSession(root, { model, modelRuntime });
		try {
			const selected = await syncAssistantContext(session, { client: "northwind", opportunity: "roster" });
			expect(selected.modelCalled).toBe(false);
			expect(faux.state.callCount).toBe(0);
			const events = await collect(session, "Who is the client?");
			const deltas = events.filter((event) => event.type === "delta");
			expect(deltas.length).toBeGreaterThan(1);
			expect(deltas.map((event) => (event.type === "delta" ? event.text : "")).join("")).toBe(
				"Northwind Transit runs regional rail.",
			);
			expect(events.at(-1)).toEqual({ type: "done", text: "Northwind Transit runs regional rail." });
			expect(system).toContain("Consultant context");
			expect(system).toContain("Northwind Transit");
			expect(system).toContain("Crew rostering");
			expect(faux.state.callCount).toBe(1);
			const logged = dispatchClientRequest(root, "POST", "/api/clients/northwind/log", {
				title: "Discovery call",
				kind: "call",
				attendees: ["Mina Cho"],
				notes: "Rostering still takes a weekend.",
				actions: [{ text: "Send the baseline", owner: "Mina Cho", status: "open" }],
			});
			expect(logged.kind).toBe("response");
			if (logged.kind === "response") {
				expect(logged.body.through).toBe("harness");
				expect(logged.body.modelCalled).toBe(false);
			}
			expect(faux.state.callCount).toBe(1);
		} finally {
			session.dispose();
		}
	});
});

describe("assistant frames", () => {
	it("splits a buffer on frame boundaries", () => {
		const encoded = `${encodeAssistantSse({ type: "delta", text: "Nor" })}${encodeAssistantSse({
			type: "delta",
			text: "th",
		})}`;
		const partial = takeAssistantSse(`${encoded}event: done`);
		expect(partial.events).toEqual([
			{ type: "delta", text: "Nor" },
			{ type: "delta", text: "th" },
		]);
		expect(partial.rest).toBe("event: done");
		const finished = takeAssistantSse(`${partial.rest}\ndata: ${JSON.stringify({ type: "done", text: "North" })}\n\n`);
		expect(finished.events).toEqual([{ type: "done", text: "North" }]);
	});
});

async function collect(
	session: Awaited<ReturnType<typeof createHostSession>>["session"],
	text: string,
): Promise<Array<{ type: string; text?: string; message?: string }>> {
	const events: Array<{ type: string; text?: string; message?: string }> = [];
	await streamAssistantTurn(session, text, (event) => events.push(event), new AbortController().signal);
	return events;
}
