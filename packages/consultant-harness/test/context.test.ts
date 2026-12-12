import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseClient, serializeClient } from "../src/client.ts";
import {
	CONSULTANT_CLIENT_COMMAND,
	CONSULTANT_CONTEXT_COMMAND,
	CONSULTANT_CONTEXT_EMPTY_STATUS,
	CONSULTANT_CONTEXT_ENTRY,
	CONSULTANT_CONTEXT_SECTION,
	CONSULTANT_OPP_COMMAND,
	CONSULTANT_PIPELINE_COMMAND,
	CONSULTANT_PROPOSAL_COMMAND,
	CONSULTANT_STATUS_COMMAND,
	CONSULTANT_STATUS_KEY,
	CONSULTANT_WORKSPACE_COMMAND,
	type ConsultantBeforeAgentEvent,
	type ConsultantCommandContext,
	type ConsultantExtensionApi,
	type ConsultantExtensionContext,
	type ConsultantSessionStartEvent,
	createConsultantExtension,
	TURN_CONTEXT_CHAR_LIMIT,
} from "../src/index.ts";
import type { OpportunityDocument } from "../src/opportunity.ts";
import { serializeOpportunity } from "../src/opportunity.ts";
import { scaffoldWorkspace } from "../src/workspace.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(seed: boolean): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-context-"));
	roots.push(root);
	scaffoldWorkspace(root, seed ? { seed: true } : undefined);
	return root;
}

interface RegisteredCommand {
	description?: string;
	getArgumentCompletions?: (
		argumentPrefix: string,
	) => Promise<Array<{ value: string; label: string }> | null> | Array<{ value: string; label: string }> | null;
	handler: (args: string, ctx: ConsultantCommandContext) => Promise<void>;
}

interface HookFns {
	session_start?: (event: ConsultantSessionStartEvent, ctx: ConsultantExtensionContext) => Promise<void> | void;
	session_tree?: (event: { type: "session_tree" }, ctx: ConsultantExtensionContext) => Promise<void> | void;
	before_agent_start?: (event: ConsultantBeforeAgentEvent, ctx: ConsultantExtensionContext) => Promise<void> | void;
}

function install(): {
	commands: Map<string, RegisteredCommand>;
	hooks: HookFns;
	entries: Array<{ customType: string; data?: unknown }>;
} {
	const commands = new Map<string, RegisteredCommand>();
	const hooks: HookFns = {};
	const entries: Array<{ customType: string; data?: unknown }> = [];
	const pi: ConsultantExtensionApi = {
		registerCommand(name, options) {
			commands.set(name, options);
		},
		appendEntry(customType, data) {
			entries.push({ customType, data });
		},
		on(event, handler) {
			// The overloaded `on` types each handler from its event. This implementation sees the union.
			if (event === "session_start") hooks.session_start = handler as HookFns["session_start"];
			else if (event === "session_tree") hooks.session_tree = handler as HookFns["session_tree"];
			else if (event === "before_agent_start") hooks.before_agent_start = handler as HookFns["before_agent_start"];
			return () => {};
		},
	};
	createConsultantExtension()(pi);
	return { commands, hooks, entries };
}

function commandContext(
	root: string,
	hasUI: boolean,
): ConsultantCommandContext & {
	notify: ReturnType<typeof vi.fn>;
	setStatus: ReturnType<typeof vi.fn>;
} {
	const notify = vi.fn();
	const setStatus = vi.fn();
	if (!hasUI) {
		notify.mockImplementation(() => {
			throw new Error("notify must not run without a UI");
		});
		setStatus.mockImplementation(() => {
			throw new Error("setStatus must not run without a UI");
		});
	}
	return { hasUI, mode: hasUI ? "rpc" : "json", cwd: root, ui: { notify, setStatus }, notify, setStatus };
}

function eventContext(
	root: string,
	entries: readonly { type: string; customType?: string; data?: unknown }[],
	hasUI: boolean,
): ConsultantExtensionContext & { notify: ReturnType<typeof vi.fn>; setStatus: ReturnType<typeof vi.fn> } {
	const notify = vi.fn();
	const setStatus = vi.fn();
	if (!hasUI) {
		notify.mockImplementation(() => {
			throw new Error("notify must not run without a UI");
		});
		setStatus.mockImplementation(() => {
			throw new Error("setStatus must not run without a UI");
		});
	}
	return {
		hasUI,
		cwd: root,
		ui: { notify, setStatus },
		notify,
		setStatus,
		sessionManager: { getBranch: () => entries },
	};
}

async function command(
	installed: ReturnType<typeof install>,
	name: string,
	args: string,
	ctx: ConsultantCommandContext,
): Promise<void> {
	const registered = installed.commands.get(name);
	if (!registered) throw new Error(`/${name} was not registered`);
	await registered.handler(args, ctx);
}

function requireHook<T>(hook: T | undefined, name: string): T {
	if (hook === undefined) throw new Error(`${name} was not registered`);
	return hook;
}

describe("/context and /workspace", () => {
	it("registers both commands and completes subcommands from workspace files", async () => {
		const root = workspace(true);
		const installed = install();
		expect([...installed.commands.keys()]).toEqual([
			CONSULTANT_STATUS_COMMAND,
			CONSULTANT_CONTEXT_COMMAND,
			CONSULTANT_WORKSPACE_COMMAND,
			CONSULTANT_CLIENT_COMMAND,
			CONSULTANT_OPP_COMMAND,
			CONSULTANT_PIPELINE_COMMAND,
			CONSULTANT_PROPOSAL_COMMAND,
		]);
		const context = installed.commands.get(CONSULTANT_CONTEXT_COMMAND);
		const workspaceCommand = installed.commands.get(CONSULTANT_WORKSPACE_COMMAND);
		if (!context?.getArgumentCompletions || !workspaceCommand?.getArgumentCompletions) {
			throw new Error("completions were not registered");
		}
		expect(await context.getArgumentCompletions("")).toEqual([
			{ value: "client ", label: "client", description: "Set the active client" },
			{ value: "opp ", label: "opp", description: "Set the active opportunity" },
			{ value: "clear", label: "clear", description: "Clear the active client and opportunity" },
		]);
		expect(await context.getArgumentCompletions("client h")).toBeNull();
		await requireHook(installed.hooks.session_start, "session_start")(
			{ type: "session_start", reason: "startup" },
			eventContext(root, [], true),
		);
		expect((await context.getArgumentCompletions("c"))?.map((item) => item.label)).toEqual(["client", "clear"]);
		expect((await context.getArgumentCompletions("client "))?.map((item) => item.value)).toEqual([
			"client helios-grid",
			"client lumen-health",
		]);
		expect((await context.getArgumentCompletions("opp h"))?.map((item) => item.value)).toEqual(["opp helios-oms"]);
		expect(await context.getArgumentCompletions("clear extra")).toBeNull();
		expect(await context.getArgumentCompletions("nope")).toBeNull();
		expect((await workspaceCommand.getArgumentCompletions(""))?.map((item) => item.value)).toEqual([
			"init",
			"init --seed",
		]);
		expect((await workspaceCommand.getArgumentCompletions("init --"))?.map((item) => item.value)).toEqual([
			"init --seed",
		]);
		expect(await workspaceCommand.getArgumentCompletions("init --seed extra")).toBeNull();
	});

	it("selects an opportunity's client, keeps that opportunity for its client, and clears it for another", async () => {
		const root = workspace(true);
		const installed = install();
		const ctx = commandContext(root, true);
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "opp helios-oms", ctx);
		expect(installed.entries).toEqual([
			{ customType: CONSULTANT_CONTEXT_ENTRY, data: { client: "helios-grid", opportunity: "helios-oms" } },
		]);
		expect(ctx.setStatus).toHaveBeenLastCalledWith(CONSULTANT_STATUS_KEY, "client helios-grid · opp helios-oms");
		expect(ctx.notify).toHaveBeenCalledWith(expect.stringContaining("Helios Grid"), "info");

		await command(installed, CONSULTANT_CONTEXT_COMMAND, "client helios-grid", ctx);
		expect(installed.entries).toHaveLength(1);

		await command(installed, CONSULTANT_CONTEXT_COMMAND, "client lumen-health", ctx);
		expect(installed.entries.at(-1)).toEqual({
			customType: CONSULTANT_CONTEXT_ENTRY,
			data: { client: "lumen-health" },
		});
		expect(ctx.notify).toHaveBeenCalledWith(expect.stringContaining("Cleared opportunity helios-oms"), "info");
		expect(ctx.setStatus).toHaveBeenLastCalledWith(CONSULTANT_STATUS_KEY, "client lumen-health · opp -");
	});

	it("clears context and injects nothing on the next turn", async () => {
		const root = workspace(true);
		const installed = install();
		const ctx = commandContext(root, true);
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "client helios-grid", ctx);
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "clear", ctx);
		expect(installed.entries.at(-1)).toEqual({ customType: CONSULTANT_CONTEXT_ENTRY, data: {} });
		expect(ctx.setStatus).toHaveBeenLastCalledWith(CONSULTANT_STATUS_KEY, CONSULTANT_CONTEXT_EMPTY_STATUS);
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "clear", ctx);
		expect(installed.entries).toHaveLength(2);
		expect(ctx.notify).toHaveBeenCalledWith("No active client or opportunity.", "info");

		const event: ConsultantBeforeAgentEvent = { type: "before_agent_start", systemPromptOptions: { sections: {} } };
		await requireHook(installed.hooks.before_agent_start, "before_agent_start")(event, eventContext(root, [], false));
		expect(event.systemPromptOptions.sections[CONSULTANT_CONTEXT_SECTION]).toBeUndefined();
	});

	it("restores the latest valid entry on session start and again when the tree moves", async () => {
		const root = workspace(true);
		const installed = install();
		const branch = [
			{ type: "custom", customType: "consultant-status", data: { loaded: true } },
			{ type: "custom", customType: CONSULTANT_CONTEXT_ENTRY, data: { client: "lumen-health" } },
			{
				type: "custom",
				customType: CONSULTANT_CONTEXT_ENTRY,
				data: { client: "helios-grid", opportunity: "helios-oms" },
			},
			{ type: "custom", customType: CONSULTANT_CONTEXT_ENTRY, data: { client: "Nope" } },
			{ type: "custom", customType: CONSULTANT_CONTEXT_ENTRY, data: { extra: true } },
			{ type: "message" },
		];
		const started = eventContext(root, branch, true);
		for (const reason of ["startup", "reload", "resume", "fork"]) {
			await requireHook(installed.hooks.session_start, "session_start")({ type: "session_start", reason }, started);
		}
		expect(started.setStatus).toHaveBeenLastCalledWith(CONSULTANT_STATUS_KEY, "client helios-grid · opp helios-oms");

		const event: ConsultantBeforeAgentEvent = { type: "before_agent_start", systemPromptOptions: { sections: {} } };
		await requireHook(installed.hooks.before_agent_start, "before_agent_start")(
			event,
			eventContext(root, branch, false),
		);
		expect(event.systemPromptOptions.sections[CONSULTANT_CONTEXT_SECTION]).toContain(
			"Outage management modernization",
		);

		const moved = eventContext(root, branch.slice(0, 2), true);
		await requireHook(installed.hooks.session_tree, "session_tree")({ type: "session_tree" }, moved);
		expect(moved.setStatus).toHaveBeenCalledWith(CONSULTANT_STATUS_KEY, "client lumen-health · opp -");
		const afterMove: ConsultantBeforeAgentEvent = {
			type: "before_agent_start",
			systemPromptOptions: { sections: {} },
		};
		await requireHook(installed.hooks.before_agent_start, "before_agent_start")(
			afterMove,
			eventContext(root, [], false),
		);
		expect(afterMove.systemPromptOptions.sections[CONSULTANT_CONTEXT_SECTION]).toContain("Lumen Health");
		expect(afterMove.systemPromptOptions.sections[CONSULTANT_CONTEXT_SECTION]).not.toContain("Opportunity:");
	});

	it("updates the status bar when a UI is available and stays silent without one", async () => {
		const root = workspace(true);
		const installed = install();
		const headless = commandContext(root, false);
		await requireHook(installed.hooks.session_start, "session_start")(
			{ type: "session_start", reason: "startup" },
			eventContext(root, [], false),
		);
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "opp helios-oms", headless);
		expect(headless.setStatus).not.toHaveBeenCalled();
		expect(headless.notify).not.toHaveBeenCalled();
		expect(installed.entries.at(-1)?.data).toEqual({ client: "helios-grid", opportunity: "helios-oms" });

		const visible = commandContext(root, true);
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "", visible);
		expect(visible.setStatus).toHaveBeenCalledWith(CONSULTANT_STATUS_KEY, "client helios-grid · opp helios-oms");
		expect(visible.notify).toHaveBeenCalledWith(
			expect.stringContaining("2 clients, 2 opportunities, 1 proposals"),
			"info",
		);
	});

	it("re-reads edited files on the next turn and bounds the injected block", async () => {
		const root = workspace(true);
		const installed = install();
		const ctx = commandContext(root, false);
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "opp helios-oms", ctx);
		const first: ConsultantBeforeAgentEvent = { type: "before_agent_start", systemPromptOptions: { sections: {} } };
		await requireHook(installed.hooks.before_agent_start, "before_agent_start")(first, eventContext(root, [], false));
		const firstText = first.systemPromptOptions.sections[CONSULTANT_CONTEXT_SECTION];
		expect(firstText).toContain("Client: Helios Grid (helios-grid)");
		expect(firstText).toContain("- paperProcess: missing");
		expect(firstText?.includes("[truncated]")).toBe(false);

		const file = join(root, "clients", "helios-grid.md");
		const parsed = parseClient(readFileSync(file, "utf8"));
		if (!parsed.ok) throw new Error(parsed.issues.map((issue) => issue.message).join("; "));
		parsed.value.name = "Helios Renamed";
		writeFileSync(file, serializeClient(parsed.value));
		const second: ConsultantBeforeAgentEvent = { type: "before_agent_start", systemPromptOptions: { sections: {} } };
		await requireHook(installed.hooks.before_agent_start, "before_agent_start")(
			second,
			eventContext(root, [], false),
		);
		const secondText = second.systemPromptOptions.sections[CONSULTANT_CONTEXT_SECTION];
		expect(secondText).toContain("Client: Helios Renamed (helios-grid)");
		expect(secondText).not.toContain("Client: Helios Grid");

		parsed.value.accountContext = "A".repeat(20_000);
		writeFileSync(file, serializeClient(parsed.value));
		const bounded: ConsultantBeforeAgentEvent = { type: "before_agent_start", systemPromptOptions: { sections: {} } };
		await requireHook(installed.hooks.before_agent_start, "before_agent_start")(
			bounded,
			eventContext(root, [], false),
		);
		const boundedText = bounded.systemPromptOptions.sections[CONSULTANT_CONTEXT_SECTION] ?? "";
		expect(boundedText.length).toBeLessThanOrEqual(TURN_CONTEXT_CHAR_LIMIT);
		expect(boundedText.endsWith("[truncated]")).toBe(true);
	});

	it("reports missing, deleted, and malformed files without throwing", async () => {
		const root = workspace(true);
		const installed = install();
		const ctx = commandContext(root, true);
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "client ../secret", ctx);
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "opp missing-opp", ctx);
		writeFileSync(join(root, "clients", "bad-client.md"), "---\nkind: client\nid: bad-client\n---\n");
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "client bad-client", ctx);
		expect(installed.entries).toEqual([]);
		expect(ctx.notify).toHaveBeenCalledWith(expect.stringContaining("must be a lowercase slug"), "warning");
		expect(ctx.notify).toHaveBeenCalledWith(
			expect.stringContaining("Could not select opportunity missing-opp"),
			"warning",
		);
		expect(ctx.notify).toHaveBeenCalledWith(expect.stringContaining("Could not select client bad-client"), "warning");

		const orphan: OpportunityDocument = {
			kind: "opportunity",
			id: "orphan-deal",
			title: "Orphan",
			clientId: "missing-client",
			stage: "qualifying",
			body: { preamble: "", sections: [] },
		};
		writeFileSync(join(root, "opportunities", "orphan-deal.md"), serializeOpportunity(orphan));
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "opp orphan-deal", ctx);
		expect(installed.entries.at(-1)?.data).toEqual({ opportunity: "orphan-deal" });
		expect(ctx.notify).toHaveBeenCalledWith(
			expect.stringContaining("Linked client missing-client was not selected"),
			"warning",
		);
		expect(ctx.setStatus).toHaveBeenLastCalledWith(CONSULTANT_STATUS_KEY, "client - · opp orphan-deal !");

		await command(installed, CONSULTANT_CONTEXT_COMMAND, "opp helios-oms", ctx);
		unlinkSync(join(root, "opportunities", "helios-oms.md"));
		unlinkSync(join(root, "clients", "helios-grid.md"));
		await expect(command(installed, CONSULTANT_CONTEXT_COMMAND, "", ctx)).resolves.toBeUndefined();
		expect(ctx.setStatus).toHaveBeenLastCalledWith(CONSULTANT_STATUS_KEY, "client helios-grid · opp helios-oms !");
		expect(ctx.notify).toHaveBeenCalledWith(expect.stringContaining("file not found"), "warning");
		const event: ConsultantBeforeAgentEvent = { type: "before_agent_start", systemPromptOptions: { sections: {} } };
		await requireHook(installed.hooks.before_agent_start, "before_agent_start")(event, eventContext(root, [], true));
		expect(event.systemPromptOptions.sections[CONSULTANT_CONTEXT_SECTION]).toContain("file not found");

		rmSync(join(root, "clients"), { recursive: true, force: true });
		writeFileSync(join(root, "clients"), "not a directory\n");
		await expect(command(installed, CONSULTANT_CONTEXT_COMMAND, "client helios-grid", ctx)).resolves.toBeUndefined();
		const context = installed.commands.get(CONSULTANT_CONTEXT_COMMAND);
		expect(await context?.getArgumentCompletions?.("client ")).toBeNull();
	});

	it("initializes a workspace from /workspace and does not overwrite a seeded file", async () => {
		const root = workspace(false);
		const installed = install();
		const ctx = commandContext(root, true);
		await command(installed, CONSULTANT_WORKSPACE_COMMAND, "init", ctx);
		expect(ctx.notify).toHaveBeenCalledWith(expect.stringContaining("Workspace already present."), "info");
		await command(installed, CONSULTANT_WORKSPACE_COMMAND, "init --seed", ctx);
		expect(readFileSync(join(root, "opportunities", "helios-oms.md"), "utf8")).toContain("id: helios-oms");
		const target = join(root, "clients", "helios-grid.md");
		const edited = `${readFileSync(target, "utf8")}\nEdited by hand.\n`;
		writeFileSync(target, edited);
		await command(installed, CONSULTANT_WORKSPACE_COMMAND, "init --seed", ctx);
		expect(readFileSync(target, "utf8")).toBe(edited);
		expect(ctx.notify).toHaveBeenCalledWith(expect.stringContaining("skipped"), "info");
		await command(installed, CONSULTANT_WORKSPACE_COMMAND, "init --force", ctx);
		expect(ctx.notify).toHaveBeenCalledWith("Usage: /workspace init [--seed]", "warning");
		await command(installed, CONSULTANT_CONTEXT_COMMAND, "opp helios-oms", ctx);
		expect(installed.entries.at(-1)?.data).toEqual({ client: "helios-grid", opportunity: "helios-oms" });
	});
});
