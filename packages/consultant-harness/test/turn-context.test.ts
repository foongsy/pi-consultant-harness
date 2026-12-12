import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ClientDocument, MeetingLog } from "../src/client.ts";
import { parseClient } from "../src/client.ts";
import { parseOpportunity } from "../src/opportunity.ts";
import { renderTurnContext, TURN_CONTEXT_CHAR_LIMIT } from "../src/turn-context.ts";

const seedDir = join(dirname(fileURLToPath(import.meta.url)), "../seed");

function seedClient(): ClientDocument {
	const parsed = parseClient(readFileSync(join(seedDir, "clients/helios-grid.md"), "utf8"));
	if (!parsed.ok) throw new Error(parsed.issues.map((issue) => issue.message).join("; "));
	return parsed.value;
}

function emptyBody(): ClientDocument["body"] {
	return { preamble: "", sections: [] };
}

describe("per-turn consultant context", () => {
	it("renders the active client and its open action items", () => {
		const text = renderTurnContext({ client: { kind: "ok", document: seedClient() } });
		expect(text).toBeDefined();
		if (text === undefined) return;
		expect(text.startsWith("Consultant context")).toBe(true);
		expect(text).toContain("Client: Helios Grid (helios-grid)");
		expect(text).toContain("Priya Shah, VP of Grid Operations, influence high, stance champion");
		expect(text).toContain("2026-02-18T15:00:00Z call: Discovery call");
		expect(text).toContain("Introduce Marcus Hale for a 30-minute benefits review");
		expect(text).not.toContain("Opportunity:");
		expect(text).not.toContain("[truncated]");
		expect(text.length).toBeLessThanOrEqual(TURN_CONTEXT_CHAR_LIMIT);
	});

	it("adds the opportunity stage, value, and MEDDPICC gaps", () => {
		const opportunity = parseOpportunity(readFileSync(join(seedDir, "opportunities/helios-oms.md"), "utf8"));
		if (!opportunity.ok) throw new Error(opportunity.issues.map((issue) => issue.message).join("; "));
		const text = renderTurnContext({
			client: { kind: "ok", document: seedClient() },
			opportunity: { kind: "ok", document: opportunity.value },
		});
		expect(text).toBeDefined();
		if (text === undefined) return;
		expect(text).toContain("Opportunity: Outage management modernization (helios-oms)");
		expect(text).toContain("Stage: proposal");
		expect(text).toContain("Value: 1800000 USD");
		expect(text).toContain("Target close: 2026-06-30");
		expect(text).toContain("- metrics: strong score 4");
		const gaps = text.slice(text.indexOf("Gaps:"));
		expect(gaps).toContain("- decisionProcess: weak");
		expect(gaps).toContain("- paperProcess: missing");
		expect(gaps).not.toContain("metrics");
		expect(gaps).not.toContain("economicBuyer");
		expect(text).not.toContain("[truncated]");
	});

	it("shows a warning for a missing or malformed record and injects nothing when unset", () => {
		expect(renderTurnContext({})).toBeUndefined();
		const text = renderTurnContext({
			client: { kind: "problem", slug: "gone", message: "clients/gone.md: file not found" },
		});
		expect(text).toContain("Client: gone");
		expect(text).toContain("Warning: clients/gone.md: file not found");
	});

	it("lists the newest meetings first and skips actions that are not open", () => {
		const document = seedClient();
		const meetings: MeetingLog[] = [
			{
				occurredAt: "2026-01-02T00:00:00Z",
				title: "Older",
				actionItems: [{ text: "Finished item", status: "done" }],
			},
			{
				occurredAt: "2026-04-01T00:00:00Z",
				title: "Newer",
				actionItems: [{ text: "Still open", status: "open" }],
			},
		];
		document.meetings = meetings;
		const text = renderTurnContext({ client: { kind: "ok", document } });
		expect(text).toBeDefined();
		if (text === undefined) return;
		expect(text.indexOf("Newer")).toBeLessThan(text.indexOf("Older"));
		expect(text).toContain("Still open");
		expect(text).not.toContain("Finished item");
	});

	it("bounds a large history and marks the block truncated", () => {
		const document = seedClient();
		document.accountContext = "A".repeat(10_000);
		document.stakeholders = Array.from({ length: 12 }, (_, index) => ({
			name: `Person ${index}`,
			role: "Role",
			influence: "low" as const,
			notes: "n".repeat(400),
		}));
		document.meetings = Array.from({ length: 10 }, (_, index) => ({
			occurredAt: `2026-03-${String(index + 1).padStart(2, "0")}T00:00:00Z`,
			title: `Meet ${index}`,
			notes: "m".repeat(400),
			actionItems: [{ text: `Do ${index} ${"x".repeat(200)}`, status: "open" as const }],
		}));
		document.body = {
			preamble: "p".repeat(1000),
			sections: Array.from({ length: 6 }, (_, index) => ({
				level: 2,
				title: `Section ${index}`,
				heading: `## Section ${index}`,
				headingNewline: "\n",
				body: "b".repeat(500),
			})),
		};
		const text = renderTurnContext({ client: { kind: "ok", document } });
		expect(text).toBeDefined();
		if (text === undefined) return;
		expect(text.length).toBeLessThanOrEqual(TURN_CONTEXT_CHAR_LIMIT);
		expect(text.endsWith("[truncated]")).toBe(true);
		expect(text).toContain("Client: Helios Grid (helios-grid)");
	});

	it("uses an empty body without throwing", () => {
		const document = seedClient();
		document.body = emptyBody();
		document.meetings = [];
		document.stakeholders = [];
		const text = renderTurnContext({ client: { kind: "ok", document } });
		expect(text).toContain("Client: Helios Grid (helios-grid)");
		expect(text).not.toContain("[truncated]");
	});
});
