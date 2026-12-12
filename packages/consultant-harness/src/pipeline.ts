/**
 * `/pipeline` lists every opportunity with client, stage, value, MEDDPICC readiness, gaps, and next actions.
 * A file that does not parse is reported and skipped.
 */

import { tokenizeCommand } from "./args.ts";
import { formatActionItem, openActionItems } from "./client.ts";
import { loadClientFile, loadOpportunities } from "./load.ts";
import { formatOpportunityValue, type OpportunityDocument } from "./opportunity.ts";
import type { CommandOutcome } from "./outcome.ts";
import { formatMeddpiccGaps, formatMeddpiccReadiness, meddpiccDiscoveryQuestion, scoreMeddpicc } from "./qualify.ts";

/** Help text when `/pipeline` is given arguments. */
export const PIPELINE_COMMAND_USAGE = "Usage: /pipeline";

/** Run `/pipeline`. Arguments are rejected. */
export function runPipelineCommand(root: string, args: string): CommandOutcome {
	const tokens = tokenizeCommand(args);
	if (!tokens.ok) return { kind: "show", message: `${tokens.message}\n${PIPELINE_COMMAND_USAGE}`, level: "warning" };
	if (tokens.tokens.length > 0) return { kind: "show", message: PIPELINE_COMMAND_USAGE, level: "warning" };
	return { kind: "show", message: renderPipeline(root), level: "info" };
}

/** The overview text. Empty and unreadable workspaces still return a message. */
export function renderPipeline(root: string): string {
	const loaded = loadOpportunities(root);
	const lines: string[] = [];
	if (loaded.records.length === 0 && loaded.problems.length === 0) {
		return "No opportunities in opportunities/.\n/opp new <slug> --client <slug> creates one.";
	}
	if (loaded.records.length === 0) lines.push("No readable opportunities.");
	for (const record of loaded.records) {
		if (lines.length > 0) lines.push("");
		lines.push(renderOne(root, record));
	}
	if (loaded.problems.length > 0) {
		lines.push("", "Unreadable:");
		for (const problem of loaded.problems) lines.push(`- ${problem}`);
	}
	return lines.join("\n");
}

function renderOne(root: string, document: OpportunityDocument): string {
	const client = loadClientFile(root, document.clientId);
	const clientLabel =
		client.kind === "ok" ? `${document.clientId} (${client.document.name})` : `${document.clientId} (unreadable)`;
	const report = scoreMeddpicc(document.meddpicc);
	const open = client.kind === "ok" ? openActionItems(client.document).slice(0, 2) : [];
	const gap = report.gaps[0];
	const next =
		open.length > 0
			? open.map((item) => formatActionItem(item)).join("; ")
			: gap
				? meddpiccDiscoveryQuestion(gap.element, gap.reason)
				: "none";
	return [
		document.id,
		`  Client: ${clientLabel}`,
		`  Stage: ${document.stage}`,
		`  Value: ${formatOpportunityValue(document)}`,
		`  Close: ${document.targetClose ?? "-"}`,
		`  MEDDPICC: ${formatMeddpiccReadiness(report)}`,
		`  Gaps: ${formatMeddpiccGaps(report.gaps)}`,
		`  Next: ${next}`,
	].join("\n");
}
