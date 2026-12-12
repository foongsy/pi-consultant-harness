import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { completeClientArguments, runClientCommand } from "../src/client-command.ts";
import {
	CONSULTANT_CLIENT_COMMAND,
	CONSULTANT_CONTEXT_ENTRY,
	CONSULTANT_OPP_COMMAND,
	CONSULTANT_PROPOSAL_COMMAND,
	CONSULTANT_STATUS_KEY,
	type ConsultantCommandContext,
	type ConsultantExtensionApi,
	type ConsultantExtensionContext,
	type ConsultantResourcesDiscoverEvent,
	type ConsultantResourcesDiscoverResult,
	createConsultantExtension,
	parseClient,
	parseOpportunity,
} from "../src/index.ts";
import { splitFrontmatter } from "../src/markdown.ts";
import { completeOpportunityArguments, runOpportunityCommand } from "../src/opportunity-command.ts";
import { renderPipeline, runPipelineCommand } from "../src/pipeline.ts";
import { scaffoldWorkspace } from "../src/workspace.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
	vi.useRealTimers();
});

function workspace(seed = false): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-crm-"));
	roots.push(root);
	scaffoldWorkspace(root, seed ? { seed: true } : undefined);
	return root;
}

function notifyOf(root: string) {
	const notify = vi.fn();
	const setStatus = vi.fn();
	const ctx: ConsultantCommandContext = {
		hasUI: true,
		mode: "rpc",
		cwd: root,
		ui: { notify, setStatus },
	};
	return { ctx, notify, setStatus };
}

interface Installed {
	commands: Map<
		string,
		{
			getArgumentCompletions?: (prefix: string) =>
				| Promise<Array<{ value: string; label: string }> | null>
				| Array<{
						value: string;
						label: string;
				  }>
				| null;
			handler: (args: string, ctx: ConsultantCommandContext) => Promise<void>;
		}
	>;
	resources?: (
		event: ConsultantResourcesDiscoverEvent,
		ctx: ConsultantExtensionContext,
	) => ConsultantResourcesDiscoverResult | Promise<ConsultantResourcesDiscoverResult | undefined> | undefined;
	start: (root: string) => void;
	entries: Array<{ customType: string; data?: unknown }>;
}

function install(): Installed {
	const commands: Installed["commands"] = new Map();
	const entries: Installed["entries"] = [];
	let resources: Installed["resources"];
	let start: ((event: { type: "session_start"; reason: string }, ctx: ConsultantExtensionContext) => void) | undefined;
	const pi: ConsultantExtensionApi = {
		registerCommand(name, options) {
			commands.set(name, options);
		},
		appendEntry(customType, data) {
			entries.push({ customType, data });
		},
		on(event, handler) {
			if (event === "session_start") start = handler as NonNullable<typeof start>;
			else if (event === "resources_discover") resources = handler as Installed["resources"];
			return () => {};
		},
	};
	createConsultantExtension()(pi);
	return {
		commands,
		resources,
		entries,
		start(root) {
			start?.(
				{ type: "session_start", reason: "startup" },
				{
					hasUI: true,
					cwd: root,
					ui: { notify() {}, setStatus() {} },
					sessionManager: { getBranch: () => [] },
				},
			);
		},
	};
}

async function completions(installed: Installed, command: string, prefix: string) {
	const result = await installed.commands.get(command)?.getArgumentCompletions?.(prefix);
	return result ?? [];
}

describe("client commands", () => {
	it("creates a client, refuses to overwrite, and activates it", async () => {
		const root = workspace();
		const installed = install();
		installed.start(root);
		const { ctx, notify, setStatus } = notifyOf(root);
		const client = installed.commands.get(CONSULTANT_CLIENT_COMMAND);
		await client?.handler(
			'new acme --name "Acme Grid" --industry Energy --website https://acme.example --context "Municipal utility" --stakeholder "Ada Lovelace|CTO|high|champion|Owns the budget" --activate',
			ctx,
		);
		const text = readFileSync(join(root, "clients", "acme.md"), "utf8");
		const parsed = parseClient(text);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.value.name).toBe("Acme Grid");
		expect(parsed.value.industry).toBe("Energy");
		expect(parsed.value.stakeholders?.[0]).toMatchObject({
			name: "Ada Lovelace",
			influence: "high",
			stance: "champion",
		});
		expect(notify.mock.calls[0]?.[0]).toContain("Created clients/acme.md.");
		expect(notify.mock.calls[0]?.[0]).toContain("Active client: acme (Acme Grid)");
		expect(setStatus).toHaveBeenCalledWith(CONSULTANT_STATUS_KEY, "client acme · opp -");
		expect(installed.entries.at(-1)).toEqual({ customType: CONSULTANT_CONTEXT_ENTRY, data: { client: "acme" } });

		notify.mockClear();
		await client?.handler("new acme --name Other", ctx);
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("already exists"), "warning");
		expect(readFileSync(join(root, "clients", "acme.md"), "utf8")).toBe(text);
	});

	it("appends a meeting without rewriting prose, then briefs and defaults to the active client", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-04-02T15:04:05.123Z"));
		const root = workspace();
		const installed = install();
		installed.start(root);
		const { ctx, notify } = notifyOf(root);
		const client = installed.commands.get(CONSULTANT_CLIENT_COMMAND);
		await client?.handler("new acme --activate", ctx);
		const created = readFileSync(join(root, "clients", "acme.md"), "utf8");
		const withProse = created.replace("kind: client\n", "kind: client\naccountOwner: Ada\n");
		writeFileSync(join(root, "clients", "acme.md"), `${withProse}\n\`\`\`\n## Not a heading\n\`\`\`\n`);
		const before = readFileSync(join(root, "clients", "acme.md"), "utf8");
		const beforeBody = splitFrontmatter(before);
		notify.mockClear();
		await client?.handler("log talked to Ada about overtime", ctx);
		expect(readFileSync(join(root, "clients", "acme.md"), "utf8")).toBe(before);
		expect(notify.mock.calls[0]?.[0]).toContain("Unstructured notes were not written.");
		expect(notify.mock.calls[0]?.[0]).toContain("/client-log");

		await client?.handler(
			'log --title "Discovery call" --kind call --attendee "Ada Lovelace" --notes "Walked the plant: two event types." --action "Send the one-pager|Ada|2026-04-09|open"',
			ctx,
		);
		const after = readFileSync(join(root, "clients", "acme.md"), "utf8");
		const afterBody = splitFrontmatter(after);
		expect(beforeBody.ok && afterBody.ok).toBe(true);
		if (!beforeBody.ok || !afterBody.ok) return;
		expect(afterBody.value.body).toBe(beforeBody.value.body);
		expect(after).toContain("accountOwner: Ada");
		expect(after).toContain("## Not a heading");
		const parsed = parseClient(after);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.value.meetings).toEqual([
			expect.objectContaining({
				occurredAt: "2026-04-02T15:04:05Z",
				title: "Discovery call",
				kind: "call",
				attendees: ["Ada Lovelace"],
				notes: "Walked the plant: two event types.",
			}),
		]);
		expect(parsed.value.meetings?.[0]?.actionItems?.[0]).toMatchObject({
			text: "Send the one-pager",
			owner: "Ada",
			due: "2026-04-09",
			status: "open",
		});

		notify.mockClear();
		await client?.handler("brief", ctx);
		const brief = String(notify.mock.calls[0]?.[0]);
		expect(brief).toContain("Brief: Acme (acme)");
		expect(brief).toContain("Discovery call");
		expect(brief).toContain("Send the one-pager (Ada, due 2026-04-09)");
		expect(brief).toContain("Linked opportunities:\nnone");
	});

	it("prints usage for a bare or invalid invocation", () => {
		const root = workspace();
		const bare = runClientCommand(root, {}, "");
		const invalid = runClientCommand(root, {}, "nope");
		const quote = runClientCommand(root, {}, 'log "unterminated');
		expect(bare.kind).toBe("show");
		expect(invalid.kind).toBe("show");
		expect(quote.kind).toBe("show");
		if (bare.kind !== "show" || invalid.kind !== "show" || quote.kind !== "show") return;
		expect(bare.message).toContain("Usage:");
		expect(invalid.level).toBe("warning");
		expect(quote.message).toContain("Unclosed quote");
	});
});

describe("opportunity commands", () => {
	it("links a new opportunity to the active client and qualifies it in place", async () => {
		const root = workspace(true);
		const installed = install();
		installed.start(root);
		const { ctx, notify, setStatus } = notifyOf(root);
		await installed.commands
			.get(CONSULTANT_CLIENT_COMMAND)
			?.handler("new northwind --name Northwind --activate", ctx);
		notify.mockClear();
		await installed.commands
			.get(CONSULTANT_OPP_COMMAND)
			?.handler(
				'new grid-ops --title "Grid operations" --value 250000 --currency USD --close 2026-06-30 --activate',
				ctx,
			);
		const created = readFileSync(join(root, "opportunities", "grid-ops.md"), "utf8");
		const parsed = parseOpportunity(created);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.value.clientId).toBe("northwind");
		expect(parsed.value.stage).toBe("qualifying");
		expect(parsed.value.estimatedValue).toBe(250000);
		expect(parsed.value.meddpicc?.metrics).toEqual({ status: "unknown", score: 0 });
		expect(parsed.value.meddpicc?.competition).toEqual({ status: "unknown", score: 0 });
		expect(notify.mock.calls[0]?.[0]).toContain("Created opportunities/grid-ops.md.");
		expect(notify.mock.calls[0]?.[0]).toContain("Active opportunity: grid-ops");
		expect(setStatus).toHaveBeenCalledWith(CONSULTANT_STATUS_KEY, "client northwind · opp grid-ops");
		const beforeBody = splitFrontmatter(created);

		notify.mockClear();
		await installed.commands
			.get(CONSULTANT_OPP_COMMAND)
			?.handler(
				'qualify --set "metrics|strong|4|Winter overtime was 1,100 hours" --gap "metrics|Baseline is not signed"',
				ctx,
			);
		const updated = readFileSync(join(root, "opportunities", "grid-ops.md"), "utf8");
		const afterBody = splitFrontmatter(updated);
		expect(beforeBody.ok && afterBody.ok).toBe(true);
		if (!beforeBody.ok || !afterBody.ok) return;
		expect(afterBody.value.body).toBe(beforeBody.value.body);
		const again = parseOpportunity(updated);
		expect(again.ok).toBe(true);
		if (!again.ok) return;
		expect(again.value.meddpicc?.metrics).toEqual({
			status: "strong",
			score: 4,
			evidence: "Winter overtime was 1,100 hours",
			gaps: ["Baseline is not signed"],
		});
		expect(again.value.meddpicc?.champion).toEqual({ status: "unknown", score: 0 });
		const report = String(notify.mock.calls[0]?.[0]);
		expect(report).toContain("Score: 4/40 (10%)");
		expect(report).toContain("Readiness: early");
		expect(report).not.toContain("metrics (unknown)");
		expect(report).toContain("Updated: metrics.");
		expect(report).toContain("economicBuyer (unknown):");
	});

	it("qualifies the seed opportunity without writing, and pipelines malformed files", () => {
		const root = workspace(true);
		const before = readFileSync(join(root, "opportunities", "helios-oms.md"), "utf8");
		const qualify = runOpportunityCommand(root, { opportunity: "helios-oms" }, "qualify");
		expect(qualify.kind).toBe("show");
		if (qualify.kind !== "show") return;
		expect(qualify.message).toContain("Opportunity: helios-oms");
		expect(qualify.message).toContain("decisionProcess (weak):");
		expect(qualify.message).toContain("paperProcess (missing):");
		expect(qualify.message).not.toContain("Updated:");
		expect(qualify.message).not.toContain("economicBuyer (partial)");
		expect(readFileSync(join(root, "opportunities", "helios-oms.md"), "utf8")).toBe(before);

		mkdirSync(join(root, "opportunities"), { recursive: true });
		writeFileSync(join(root, "opportunities", "broken.md"), "not a record\n");
		writeFileSync(join(root, "opportunities", "README.md"), "# skip\n");
		const pipeline = renderPipeline(root);
		expect(pipeline).toContain("helios-oms");
		expect(pipeline).toContain("lumen-data-platform");
		expect(pipeline).toContain("Client: helios-grid (Helios Grid)");
		expect(pipeline).toContain("Value: USD 1800000");
		expect(pipeline).toContain("Introduce Marcus Hale");
		expect(pipeline).toContain("Unreadable:");
		expect(pipeline).toContain("opportunities/broken.md");
		expect(pipeline).not.toContain("README.md");
		const extra = runPipelineCommand(root, "extra");
		expect(extra.kind).toBe("show");
		if (extra.kind !== "show") return;
		expect(extra.level).toBe("warning");
		expect(renderPipeline(workspace())).toContain("No opportunities");
	});

	it("refuses an opportunity whose client does not exist", () => {
		const root = workspace();
		const result = runOpportunityCommand(root, {}, "new grid-ops");
		expect(result.kind).toBe("show");
		if (result.kind !== "show") return;
		expect(result.level).toBe("warning");
		expect(result.message).toContain("No active client");
	});
});

describe("argument completions", () => {
	it("completes subcommands and workspace slugs", async () => {
		const root = workspace(true);
		const installed = install();
		installed.start(root);
		const client = (await completions(installed, CONSULTANT_CLIENT_COMMAND, "")).map((item) => item.label);
		expect(client).toEqual(["new", "log", "brief"]);
		const logged = await completions(installed, CONSULTANT_CLIENT_COMMAND, "log h");
		expect(logged.map((item) => item.label)).toEqual(["helios-grid"]);
		expect(logged[0]?.value).toBe("log helios-grid");
		const qualify = await completions(installed, CONSULTANT_OPP_COMMAND, "qualify ");
		expect(qualify.map((item) => item.label)).toContain("helios-oms");
		expect(
			completeOpportunityArguments("new grid --stage q", { clients: ["acme"], opportunities: [] })?.[0]?.label,
		).toBe("qualifying");
		expect(
			completeOpportunityArguments("new grid --client a", { clients: ["acme"], opportunities: [] })?.[0]?.value,
		).toBe("new grid --client acme");
		expect(completeClientArguments("new acme --act", [])?.[0]?.label).toBe("--activate");
		expect(completeClientArguments("nope", [])).toBeNull();
		const proposal = (await completions(installed, CONSULTANT_PROPOSAL_COMMAND, "")).map((item) => item.label);
		expect(proposal).toEqual(["draft", "review", "export"]);
		const drafted = await completions(installed, CONSULTANT_PROPOSAL_COMMAND, "draft ");
		expect(drafted.map((item) => item.label)).toContain("helios-oms-proposal");
		expect(drafted.map((item) => item.label)).toContain("helios-oms");
	});
});

describe("resources_discover", () => {
	it("returns skill and prompt directories that exist on disk", () => {
		const installed = install();
		const result = installed.resources?.(
			{ type: "resources_discover", cwd: workspace(), reason: "startup" },
			{
				hasUI: false,
				cwd: "/",
				ui: { notify() {}, setStatus() {} },
				sessionManager: { getBranch: () => [] },
			},
		);
		if (result === undefined || result instanceof Promise) throw new Error("resources_discover should return paths");
		expect(result.skillPaths?.[0]).toBeTruthy();
		const skill = readFileSync(join(result.skillPaths?.[0] ?? "", "meddpicc-qualify", "SKILL.md"), "utf8");
		const prompt = readFileSync(join(result.promptPaths?.[0] ?? "", "client-brief.md"), "utf8");
		expect(skill).toContain("name: meddpicc-qualify");
		expect(prompt).toContain("description:");
		expect(readFileSync(join(result.skillPaths?.[0] ?? "", "proposal-draft", "SKILL.md"), "utf8")).toContain(
			"name: proposal-draft",
		);
		expect(readFileSync(join(result.skillPaths?.[0] ?? "", "proposal-review", "SKILL.md"), "utf8")).toContain(
			"name: proposal-review",
		);
		expect(readFileSync(join(result.promptPaths?.[0] ?? "", "proposal-draft.md"), "utf8")).toContain(
			"/proposal draft",
		);
		expect(readFileSync(join(result.promptPaths?.[0] ?? "", "proposal-review.md"), "utf8")).toContain(
			"/proposal review",
		);
	});
});
