/**
 * Preloaded consultant harness.
 *
 * Active client and opportunity slugs are a custom session entry. `session_start` restores
 * them for startup, reload, new, resume, and fork: Pi tears the extension down and emits
 * `session_start` on the replacement session, whose `getBranch()` is the active path.
 * `session_tree` restores them too, because tree navigation keeps this instance and only
 * moves the leaf. `before_agent_start` injects one system-prompt section per run. Pi
 * replaces that section on the next run, and the `context` hook would repeat the work on
 * every provider call inside the run, including tool continuations.
 */

import { completeClientArguments, runClientCommand } from "./client-command.ts";
import {
	type ActiveContextState,
	CONSULTANT_CONTEXT_ENTRY,
	type ContextChange,
	type ContextCompletion,
	clearContext,
	completeContextArguments,
	completeWorkspaceArguments,
	contextEntryData,
	contextFromEntries,
	contextStatusText,
	contextWarnings,
	formatContextView,
	parseContextCommand,
	parseWorkspaceCommand,
	renderActiveContext,
	selectClient,
	selectOpportunity,
	workspaceSlugs,
} from "./context.ts";
import { completeOpportunityArguments, runOpportunityCommand } from "./opportunity-command.ts";
import type { CommandOutcome } from "./outcome.ts";
import { runPipelineCommand } from "./pipeline.ts";
import { completeProposalArguments, runProposalCommand } from "./proposal-command.ts";
import { consultantResources } from "./resources.ts";
import { CONSULTANT_CONTEXT_SECTION } from "./turn-context.ts";
import { type ScaffoldReport, scaffoldWorkspace } from "./workspace.ts";

/** Built-in extension name. The CLI loads it as `builtin:consultant`. */
export const CONSULTANT_EXTENSION_NAME = "consultant";

/** Slash command that proves the harness loaded. Invoked as `/consultant-status`. */
export const CONSULTANT_STATUS_COMMAND = "consultant-status";

/** Slash command that shows or sets the active client and opportunity. Invoked as `/context`. */
export const CONSULTANT_CONTEXT_COMMAND = "context";

/** Slash command that creates the local workspace. Invoked as `/workspace`. */
export const CONSULTANT_WORKSPACE_COMMAND = "workspace";

/** Slash command for client records. Invoked as `/client`. */
export const CONSULTANT_CLIENT_COMMAND = "client";

/** Slash command for opportunities. Invoked as `/opp`. */
export const CONSULTANT_OPP_COMMAND = "opp";

/** Slash command for the opportunity overview. Invoked as `/pipeline`. */
export const CONSULTANT_PIPELINE_COMMAND = "pipeline";

/** Slash command for proposals. Invoked as `/proposal`. */
export const CONSULTANT_PROPOSAL_COMMAND = "proposal";

/** Footer status key set when a dialog-capable UI is available. */
export const CONSULTANT_STATUS_KEY = "consultant";

/** Footer status text set when a dialog-capable UI is available. */
export const CONSULTANT_STATUS_TEXT = "consultant harness";

/** Notification shown with the status when a dialog-capable UI is available. */
export const CONSULTANT_STATUS_MESSAGE = "Consultant harness is loaded.";

/**
 * Custom session entry written by `/consultant-status`.
 * Custom entries are kept in the session and are not sent to the model.
 */
export const CONSULTANT_STATUS_ENTRY = "consultant-status";

/** UI methods this harness calls. Both are no-ops in print and JSON mode; callers still guard `hasUI`. */
export interface ConsultantUi {
	notify(message: string, type?: "info" | "warning" | "error"): void;
	setStatus(key: string, text: string | undefined): void;
}

/**
 * The command context fields this harness reads.
 * `mode` is a string so a new host mode does not break the structural match with `ExtensionMode`.
 */
export interface ConsultantCommandContext {
	hasUI: boolean;
	mode: string;
	cwd: string;
	ui: ConsultantUi;
}

/** Fields read from session and turn events. `getBranch()` is the active path, root to leaf. */
export interface ConsultantExtensionContext {
	hasUI: boolean;
	cwd: string;
	ui: ConsultantUi;
	sessionManager: {
		getBranch(): readonly {
			type: string;
			customType?: string;
			data?: unknown;
		}[];
	};
}

/** `session_start` carries a reason string. Switch and fork arrive as a new start, not a separate event. */
export interface ConsultantSessionStartEvent {
	type: "session_start";
	reason: string;
}

/** `session_tree` means the leaf moved and this same extension instance must re-read the branch. */
export interface ConsultantSessionTreeEvent {
	type: "session_tree";
}

/** The prompt section map for one run. Assigning `consultant_context` injects the turn block. */
export interface ConsultantBeforeAgentEvent {
	type: "before_agent_start";
	systemPromptOptions: {
		sections: Record<string, string>;
	};
}

/** `resources_discover` asks for skill and prompt directories. `reason` is startup or reload. */
export interface ConsultantResourcesDiscoverEvent {
	type: "resources_discover";
	cwd: string;
	reason: string;
}

/** Paths Pi loads from disk. Both are directories. */
export interface ConsultantResourcesDiscoverResult {
	skillPaths?: string[];
	promptPaths?: string[];
}

/** The extension API methods this harness calls. */
export interface ConsultantExtensionApi {
	registerCommand(
		name: string,
		options: {
			description?: string;
			getArgumentCompletions?: (
				argumentPrefix: string,
			) => ContextCompletion[] | null | Promise<ContextCompletion[] | null>;
			handler: (args: string, ctx: ConsultantCommandContext) => Promise<void>;
		},
	): void;
	appendEntry(customType: string, data?: unknown): void;
	on(
		event: "session_start",
		handler: (event: ConsultantSessionStartEvent, ctx: ConsultantExtensionContext) => Promise<void> | void,
	): () => void;
	on(
		event: "session_tree",
		handler: (event: ConsultantSessionTreeEvent, ctx: ConsultantExtensionContext) => Promise<void> | void,
	): () => void;
	on(
		event: "before_agent_start",
		handler: (event: ConsultantBeforeAgentEvent, ctx: ConsultantExtensionContext) => Promise<void> | void,
	): () => void;
	on(
		event: "resources_discover",
		handler: (
			event: ConsultantResourcesDiscoverEvent,
			ctx: ConsultantExtensionContext,
		) => ConsultantResourcesDiscoverResult | Promise<ConsultantResourcesDiscoverResult | undefined> | undefined,
	): () => void;
}

/** Build the consultant extension factory. The host registers it as a built-in. */
export function createConsultantExtension(): (pi: ConsultantExtensionApi) => void {
	return (pi) => {
		let workspaceRoot: string | undefined;
		let state: ActiveContextState = {};

		const restore = (ctx: ConsultantExtensionContext): void => {
			workspaceRoot = ctx.cwd;
			state = contextFromEntries(ctx.sessionManager.getBranch());
			publish(ctx, state);
			if (!ctx.hasUI) return;
			for (const warning of contextWarnings(ctx.cwd, state)) ctx.ui.notify(warning, "warning");
		};

		pi.on("session_start", (_event, ctx) => {
			restore(ctx);
		});
		pi.on("session_tree", (_event, ctx) => {
			restore(ctx);
		});
		pi.on("before_agent_start", (event, ctx) => {
			workspaceRoot = ctx.cwd;
			const text = renderActiveContext(ctx.cwd, state);
			if (text === undefined) return;
			event.systemPromptOptions.sections[CONSULTANT_CONTEXT_SECTION] = text;
		});
		pi.on("resources_discover", () => {
			const resources = consultantResources();
			return { skillPaths: resources.skillPaths, promptPaths: resources.promptPaths };
		});

		pi.registerCommand(CONSULTANT_STATUS_COMMAND, {
			description: "Show whether the consultant harness is loaded",
			handler: async (_args, ctx) => {
				pi.appendEntry(CONSULTANT_STATUS_ENTRY, { loaded: true, mode: ctx.mode });
				if (!ctx.hasUI) return;
				ctx.ui.setStatus(CONSULTANT_STATUS_KEY, CONSULTANT_STATUS_TEXT);
				ctx.ui.notify(CONSULTANT_STATUS_MESSAGE, "info");
			},
		});

		pi.registerCommand(CONSULTANT_CONTEXT_COMMAND, {
			description: "Show or set the active client and opportunity",
			getArgumentCompletions: (prefix) => {
				const slugs =
					workspaceRoot === undefined ? { clients: [], opportunities: [] } : workspaceSlugs(workspaceRoot);
				return completeContextArguments(prefix, slugs);
			},
			handler: async (args, ctx) => {
				workspaceRoot = ctx.cwd;
				const command = parseContextCommand(args);
				switch (command.kind) {
					case "invalid":
						tell(ctx, command.message, "warning");
						return;
					case "view": {
						const view = formatContextView(ctx.cwd, state);
						publish(ctx, state);
						tell(ctx, view.text, view.warning ? "warning" : "info");
						return;
					}
					case "clear":
						apply(pi, ctx, clearContext(state), (next) => {
							state = next;
						});
						return;
					case "client": {
						const result = selectClient(ctx.cwd, state, command.slug);
						if (result.kind === "rejected") {
							tell(ctx, result.message, "warning");
							return;
						}
						apply(pi, ctx, result.change, (next) => {
							state = next;
						});
						return;
					}
					case "opportunity": {
						const result = selectOpportunity(ctx.cwd, state, command.slug);
						if (result.kind === "rejected") {
							tell(ctx, result.message, "warning");
							return;
						}
						apply(pi, ctx, result.change, (next) => {
							state = next;
						});
						return;
					}
				}
			},
		});

		pi.registerCommand(CONSULTANT_WORKSPACE_COMMAND, {
			description: "Create the consultant workspace, optionally with the seed dataset",
			getArgumentCompletions: (prefix) => completeWorkspaceArguments(prefix),
			handler: async (args, ctx) => {
				workspaceRoot = ctx.cwd;
				const command = parseWorkspaceCommand(args);
				switch (command.kind) {
					case "invalid":
						tell(ctx, command.message, "warning");
						return;
					case "status": {
						const view = formatContextView(ctx.cwd, state);
						tell(ctx, view.text, view.warning ? "warning" : "info");
						return;
					}
					case "init":
						try {
							const report = scaffoldWorkspace(ctx.cwd, command.seed ? { seed: true } : undefined);
							const failed = report.failed.length > 0;
							tell(ctx, formatScaffold(report), failed ? "warning" : "info");
						} catch (error) {
							tell(ctx, error instanceof Error ? error.message : "Could not create the workspace.", "error");
						}
						return;
				}
			},
		});

		pi.registerCommand(CONSULTANT_CLIENT_COMMAND, {
			description: "Create a client, log a meeting, or print a pre-meeting brief",
			getArgumentCompletions: (prefix) => {
				const slugs = workspaceRoot === undefined ? [] : workspaceSlugs(workspaceRoot).clients;
				return completeClientArguments(prefix, slugs);
			},
			handler: async (args, ctx) => {
				workspaceRoot = ctx.cwd;
				present(pi, ctx, state, runClientCommand(ctx.cwd, state, args), (next) => {
					state = next;
				});
			},
		});

		pi.registerCommand(CONSULTANT_OPP_COMMAND, {
			description: "Create an opportunity or score it with MEDDPICC",
			getArgumentCompletions: (prefix) => {
				const slugs =
					workspaceRoot === undefined ? { clients: [], opportunities: [] } : workspaceSlugs(workspaceRoot);
				return completeOpportunityArguments(prefix, slugs);
			},
			handler: async (args, ctx) => {
				workspaceRoot = ctx.cwd;
				present(pi, ctx, state, runOpportunityCommand(ctx.cwd, state, args), (next) => {
					state = next;
				});
			},
		});

		pi.registerCommand(CONSULTANT_PIPELINE_COMMAND, {
			description: "Show opportunities, MEDDPICC readiness, gaps, and next actions",
			handler: async (args, ctx) => {
				workspaceRoot = ctx.cwd;
				present(pi, ctx, state, runPipelineCommand(ctx.cwd, args), (next) => {
					state = next;
				});
			},
		});

		pi.registerCommand(CONSULTANT_PROPOSAL_COMMAND, {
			description: "Draft, red-team, or export a proposal",
			getArgumentCompletions: (prefix) => {
				const slugs =
					workspaceRoot === undefined
						? { clients: [], opportunities: [], proposals: [] }
						: workspaceSlugs(workspaceRoot);
				return completeProposalArguments(prefix, slugs);
			},
			handler: async (args, ctx) => {
				workspaceRoot = ctx.cwd;
				present(pi, ctx, state, runProposalCommand(ctx.cwd, state, args), (next) => {
					state = next;
				});
			},
		});
	};
}

function present(
	pi: ConsultantExtensionApi,
	ctx: ConsultantCommandContext,
	state: ActiveContextState,
	outcome: CommandOutcome,
	assign: (state: ActiveContextState) => void,
): void {
	switch (outcome.kind) {
		case "show":
			publish(ctx, state);
			tell(ctx, outcome.message, outcome.level);
			return;
		case "select-client":
		case "select-opportunity": {
			const result =
				outcome.kind === "select-client"
					? selectClient(ctx.cwd, state, outcome.slug)
					: selectOpportunity(ctx.cwd, state, outcome.slug);
			if (result.kind === "rejected") {
				publish(ctx, state);
				tell(ctx, `${outcome.message}\n${result.message}`, "warning");
				return;
			}
			const info = [outcome.message, result.change.info].filter((line) => line.length > 0).join("\n");
			apply(pi, ctx, { ...result.change, info }, assign);
			return;
		}
	}
}

function apply(
	pi: ConsultantExtensionApi,
	ctx: ConsultantCommandContext,
	change: ContextChange,
	assign: (state: ActiveContextState) => void,
): void {
	assign(change.state);
	if (change.persist) pi.appendEntry(CONSULTANT_CONTEXT_ENTRY, contextEntryData(change.state));
	publish(ctx, change.state);
	const text = [change.info, ...change.warnings].filter((line) => line.length > 0).join("\n");
	tell(ctx, text, change.warnings.length > 0 ? "warning" : "info");
}

function publish(ctx: { hasUI: boolean; cwd: string; ui: ConsultantUi }, state: ActiveContextState): void {
	if (!ctx.hasUI) return;
	ctx.ui.setStatus(CONSULTANT_STATUS_KEY, contextStatusText(state, contextWarnings(ctx.cwd, state).length > 0));
}

function tell(ctx: { hasUI: boolean; ui: ConsultantUi }, message: string, type: "info" | "warning" | "error"): void {
	if (!ctx.hasUI || message.length === 0) return;
	ctx.ui.notify(message, type);
}

function formatScaffold(report: ScaffoldReport): string {
	const lines = [
		`Created ${report.created.length}, skipped ${report.skipped.length}, failed ${report.failed.length}.`,
	];
	if (report.created.length > 0) lines.push(`Created: ${report.created.join(", ")}`);
	if (report.created.length === 0 && report.failed.length === 0) lines.push("Workspace already present.");
	for (const failure of report.failed) lines.push(`${failure.path}: ${failure.message}`);
	return lines.join("\n");
}
