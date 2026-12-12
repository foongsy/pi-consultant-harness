/**
 * `/opp new` and `/opp qualify`.
 * A new opportunity is linked to a client and starts with every MEDDPICC element unknown.
 * Qualify scores gaps and, when asked, writes element updates without touching the body.
 */

import {
	completeLabeled,
	completeValues,
	completionTokens,
	parseFlagTokens,
	repeatedFlag,
	singleFlag,
	splitLimit,
	tokenizeCommand,
} from "./args.ts";
import type { ActiveContextState, ContextCompletion } from "./context.ts";
import { writeRecordFile } from "./document.ts";
import { isDateTime, isSlug } from "./fields.ts";
import { loadClientFile, loadMessage, loadOpportunityFile } from "./load.ts";
import { parseMarkdownBody } from "./markdown.ts";
import {
	formatOpportunityValue,
	MEDDPICC_ELEMENTS,
	MEDDPICC_STATUSES,
	type MeddpiccElement,
	type MeddpiccStatus,
	OPPORTUNITY_STAGES,
	type OpportunityDocument,
	type OpportunityStage,
	withMeddpiccField,
} from "./opportunity.ts";
import type { CommandOutcome } from "./outcome.ts";
import { applyMeddpiccUpdates, type MeddpiccFieldPatch, meddpiccDiscoveryQuestion, scoreMeddpicc } from "./qualify.ts";

/** Help text for `/opp` with no arguments, and for an invalid invocation. */
export const OPP_COMMAND_USAGE = [
	"Usage:",
	"  /opp new <slug> [--title <text>] [--client <slug>] [--stage <stage>] [--value <number>]",
	"      [--currency <ISO>] [--close <date>] [--activate] [--force]",
	"  /opp qualify [<slug>] [--set <element>|<status>|<score>|<evidence>] [--gap <element>|<text>]",
	`Stages: ${OPPORTUNITY_STAGES.join(", ")}.`,
	`MEDDPICC elements: ${MEDDPICC_ELEMENTS.join(", ")}.`,
	"Coaching: /meddpicc-qualify or /skill:meddpicc-qualify.",
].join("\n");

const NEW_FLAGS = {
	valued: ["title", "client", "stage", "value", "currency", "close"],
	boolean: ["activate", "force"],
};
const QUALIFY_FLAGS = { valued: ["set", "gap"], boolean: [] };
const FREE_TEXT = new Set(["--title", "--value", "--currency", "--close"]);

const OPP_SUBCOMMANDS: readonly ContextCompletion[] = [
	{ value: "new ", label: "new", description: "Create an opportunity" },
	{ value: "qualify ", label: "qualify", description: "Score MEDDPICC and list gaps" },
];

const NEW_FLAG_COMPLETIONS: readonly ContextCompletion[] = [
	{ value: "--title ", label: "--title", description: "Opportunity title" },
	{ value: "--client ", label: "--client", description: "Linked client slug" },
	{ value: "--stage ", label: "--stage", description: "Pipeline stage" },
	{ value: "--value ", label: "--value", description: "Estimated value" },
	{ value: "--currency ", label: "--currency", description: "ISO currency code" },
	{ value: "--close ", label: "--close", description: "Target close date" },
	{ value: "--activate", label: "--activate", description: "Set the new opportunity as active" },
	{ value: "--force", label: "--force", description: "Replace an existing opportunity file" },
];

const QUALIFY_FLAG_COMPLETIONS: readonly ContextCompletion[] = [
	{ value: "--set ", label: "--set", description: "element|status|score|evidence" },
	{ value: "--gap ", label: "--gap", description: "element|gap text" },
];

/** Run `/opp`. `state` supplies the active client and opportunity when a slug is omitted. */
export function runOpportunityCommand(root: string, state: ActiveContextState, args: string): CommandOutcome {
	const tokens = tokenizeCommand(args);
	if (!tokens.ok) return invalid(tokens.message);
	const subcommand = tokens.tokens[0];
	if (subcommand === undefined) return { kind: "show", message: OPP_COMMAND_USAGE, level: "info" };
	const rest = tokens.tokens.slice(1);
	switch (subcommand) {
		case "new":
			return runNew(root, state, rest);
		case "qualify":
			return runQualify(root, state, rest);
		default:
			return invalid(OPP_COMMAND_USAGE);
	}
}

/** Completions for `/opp`: subcommands, then opportunity slugs, client slugs, stages, and flags. */
export function completeOpportunityArguments(
	prefix: string,
	slugs: { clients: readonly string[]; opportunities: readonly string[] },
): ContextCompletion[] | null {
	const { committed, partial } = completionTokens(prefix);
	if (committed.length === 0) return completeLabeled(committed, partial, OPP_SUBCOMMANDS);
	const action = committed[0];
	if (action !== "new" && action !== "qualify") return null;
	const last = committed[committed.length - 1];
	if (last === "--client") return completeValues(committed, partial, slugs.clients);
	if (last === "--stage") return completeValues(committed, partial, OPPORTUNITY_STAGES);
	if (last === "--set" || last === "--gap") {
		if (partial.includes("|")) return null;
		return completeValues(
			committed,
			partial,
			MEDDPICC_ELEMENTS.map((element) => `${element}|`),
		);
	}
	if (last !== undefined && FREE_TEXT.has(last)) return null;
	const flags = action === "new" ? NEW_FLAG_COMPLETIONS : QUALIFY_FLAG_COMPLETIONS;
	if (partial.startsWith("-")) return completeLabeled(committed, partial, flags);
	if (action === "new") return committed.length >= 2 ? completeLabeled(committed, partial, flags) : null;
	if (committed.length === 1) {
		return partial.length === 0
			? mergeOpportunity(committed, partial, slugs.opportunities, flags)
			: completeValues(committed, partial, slugs.opportunities);
	}
	return partial.length === 0 ? completeLabeled(committed, partial, flags) : null;
}

function mergeOpportunity(
	committed: readonly string[],
	partial: string,
	opportunities: readonly string[],
	flags: readonly ContextCompletion[],
): ContextCompletion[] | null {
	const slugs = completeValues(committed, partial, opportunities);
	const flagItems = completeLabeled(committed, partial, flags);
	const items = [...(slugs ?? []), ...(flagItems ?? [])];
	return items.length > 0 ? items : null;
}

function runNew(root: string, state: ActiveContextState, tokens: readonly string[]): CommandOutcome {
	const parsed = parseFlagTokens(tokens, NEW_FLAGS);
	if (!parsed.ok) return invalid(parsed.message);
	const flags = parsed.flags;
	if (flags.positionals.length !== 1) return invalid(OPP_COMMAND_USAGE);
	const slug = flags.positionals[0] ?? "";
	if (!isSlug(slug)) return warn(`${slug} must be a lowercase slug.`);
	const title = singleFlag(flags, "title");
	if (!title.ok) return warn(title.message);
	const clientFlag = singleFlag(flags, "client");
	if (!clientFlag.ok) return warn(clientFlag.message);
	const clientSlug = clientFlag.value ?? state.client;
	if (clientSlug === undefined)
		return warn("No active client. Pass --client <slug>, or set one with /context client <slug>.");
	if (!isSlug(clientSlug)) return warn(`${clientSlug} must be a lowercase slug.`);
	const client = loadClientFile(root, clientSlug);
	if (client.kind !== "ok") return warn(`Could not link client ${clientSlug}. ${loadMessage(client)}`);
	const stageFlag = singleFlag(flags, "stage");
	if (!stageFlag.ok) return warn(stageFlag.message);
	const stage = parseStage(stageFlag.value);
	if (!stage.ok) return warn(stage.message);
	const valueFlag = singleFlag(flags, "value");
	if (!valueFlag.ok) return warn(valueFlag.message);
	const estimatedValue = parseValue(valueFlag.value);
	if (!estimatedValue.ok) return warn(estimatedValue.message);
	const currencyFlag = singleFlag(flags, "currency");
	if (!currencyFlag.ok) return warn(currencyFlag.message);
	const currency = parseCurrency(currencyFlag.value);
	if (!currency.ok) return warn(currency.message);
	const closeFlag = singleFlag(flags, "close");
	if (!closeFlag.ok) return warn(closeFlag.message);
	if (closeFlag.value !== undefined && !isDateTime(closeFlag.value)) {
		return warn("--close must be an ISO date (YYYY-MM-DD) or date-time.");
	}
	const document: OpportunityDocument = {
		kind: "opportunity",
		id: slug,
		title: title.value ?? nameFromSlug(slug),
		clientId: clientSlug,
		stage: stage.stage,
		meddpicc: blankAssessment(),
		source: { type: "manual", ref: "command:/opp new" },
		body: parseMarkdownBody(
			`# ${title.value ?? nameFromSlug(slug)}\n\n## Qualification notes\n\nMEDDPICC elements start unknown. /opp qualify scores gaps and lists a discovery question for each.\n`,
		),
	};
	if (estimatedValue.value !== undefined) document.estimatedValue = estimatedValue.value;
	if (currency.value !== undefined) document.currency = currency.value;
	if (closeFlag.value !== undefined) document.targetClose = closeFlag.value;
	const written = writeRecordFile(root, document, flags.booleans.has("force") ? { overwrite: true } : undefined);
	if (!written.ok) return writeError(written, `opportunities/${slug}.md already exists. Pass --force to replace it.`);
	const message = `${written.created ? "Created" : "Replaced"} ${written.path}.`;
	if (flags.booleans.has("activate")) return { kind: "select-opportunity", slug, message };
	return info(message);
}

function runQualify(root: string, state: ActiveContextState, tokens: readonly string[]): CommandOutcome {
	const parsed = parseFlagTokens(tokens, QUALIFY_FLAGS);
	if (!parsed.ok) return invalid(parsed.message);
	const flags = parsed.flags;
	const sets = repeatedFlag(flags, "set");
	const gaps = repeatedFlag(flags, "gap");
	const structured = sets.length > 0 || gaps.length > 0;
	if (!structured) {
		const only = flags.positionals.length === 1 ? flags.positionals[0] : undefined;
		if (flags.positionals.length > 1 || (only !== undefined && !isSlug(only))) {
			return info(
				[
					"Unstructured qualification notes were not written.",
					"Use /meddpicc-qualify or /skill:meddpicc-qualify, then update fields with /opp qualify --set and --gap.",
					"",
					"Notes:",
					flags.positionals.join(" "),
				].join("\n"),
			);
		}
	}
	if (flags.positionals.length > 1) return invalid(OPP_COMMAND_USAGE);
	const positional = flags.positionals[0];
	if (positional !== undefined && !isSlug(positional)) return warn(`${positional} must be a lowercase slug.`);
	const slug = positional ?? state.opportunity;
	if (slug === undefined) {
		return warn("No active opportunity. Pass a slug, or set one with /context opp <slug>.");
	}
	const loaded = loadOpportunityFile(root, slug);
	if (loaded.kind !== "ok") return warn(`Could not qualify opportunity ${slug}. ${loadMessage(loaded)}`);
	const patches: MeddpiccFieldPatch[] = [];
	for (const value of sets) {
		const patch = parseSet(value);
		if (!patch.ok) return warn(patch.message);
		patches.push(patch.patch);
	}
	for (const value of gaps) {
		const patch = parseGap(value);
		if (!patch.ok) return warn(patch.message);
		patches.push(patch.patch);
	}
	let document = loaded.document;
	let updated: string[] = [];
	if (patches.length > 0) {
		const applied = applyMeddpiccUpdates(document.meddpicc, patches);
		if (!applied.ok) return warn(applied.message);
		document = { ...document, meddpicc: applied.assessment };
		const written = writeRecordFile(root, document, { overwrite: true });
		if (!written.ok) return writeError(written, `Could not update ${document.id}.`);
		updated = applied.elements;
	}
	const report = scoreMeddpicc(document.meddpicc);
	return info(renderQualify(document, report, updated));
}

function renderQualify(
	document: OpportunityDocument,
	report: ReturnType<typeof scoreMeddpicc>,
	updated: readonly string[],
): string {
	const lines = [
		`Opportunity: ${document.id} (${document.title})`,
		`Client: ${document.clientId}`,
		`Stage: ${document.stage}`,
		`Value: ${formatOpportunityValue(document)}`,
		`Close: ${document.targetClose ?? "-"}`,
		`Score: ${report.total}/${report.maximum} (${report.percent}%)`,
		`Readiness: ${report.readiness}`,
		"Gaps:",
	];
	if (report.gaps.length === 0) lines.push("none");
	for (const gap of report.gaps) {
		lines.push(`- ${gap.element} (${gap.reason}): ${meddpiccDiscoveryQuestion(gap.element, gap.reason)}`);
	}
	if (updated.length > 0) lines.push("", `Updated: ${updated.join(", ")}.`);
	return lines.join("\n");
}

function parseSet(value: string): { ok: true; patch: MeddpiccFieldPatch } | { ok: false; message: string } {
	const parts = splitLimit(value, "|", 4);
	const element = asElement(parts[0]?.trim() ?? "");
	if (!element) return { ok: false, message: `Unknown MEDDPICC element ${parts[0] ?? ""}.` };
	const patch: MeddpiccFieldPatch = { element, evidenceSet: false };
	const statusText = parts[1]?.trim() ?? "";
	if (statusText.length > 0) {
		const status = asStatus(statusText);
		if (!status) return { ok: false, message: `${element} status must be one of ${MEDDPICC_STATUSES.join(", ")}.` };
		patch.status = status;
	}
	const scoreText = parts.length >= 3 ? (parts[2]?.trim() ?? "") : "";
	if (scoreText.length > 0) {
		if (!/^[0-5]$/.test(scoreText)) return { ok: false, message: `${element} score must be an integer from 0 to 5.` };
		patch.score = Number(scoreText);
	}
	if (parts.length >= 4) {
		patch.evidenceSet = true;
		const evidence = parts[3] ?? "";
		if (evidence.length > 0) patch.evidence = evidence;
	}
	if (patch.status === undefined && patch.score === undefined && !patch.evidenceSet) {
		return { ok: false, message: `--set ${element} needs a status, score, or evidence.` };
	}
	return { ok: true, patch };
}

function parseGap(value: string): { ok: true; patch: MeddpiccFieldPatch } | { ok: false; message: string } {
	const parts = splitLimit(value, "|", 2);
	const element = asElement(parts[0]?.trim() ?? "");
	if (!element) return { ok: false, message: `Unknown MEDDPICC element ${parts[0] ?? ""}.` };
	const text = (parts[1] ?? "").trim();
	if (text.length === 0) return { ok: false, message: `--gap ${element} needs text.` };
	return { ok: true, patch: { element, evidenceSet: false, gaps: [text] } };
}

function parseStage(value: string | undefined): { ok: true; stage: OpportunityStage } | { ok: false; message: string } {
	const stage = value ?? "qualifying";
	for (const candidate of OPPORTUNITY_STAGES) {
		if (candidate === stage) return { ok: true, stage: candidate };
	}
	return { ok: false, message: `--stage must be one of ${OPPORTUNITY_STAGES.join(", ")}.` };
}

function parseValue(value: string | undefined): { ok: true; value?: number } | { ok: false; message: string } {
	if (value === undefined) return { ok: true };
	if (!/^\d+(\.\d+)?$/.test(value)) return { ok: false, message: "--value must be a non-negative number." };
	const number = Number(value);
	if (!Number.isFinite(number)) return { ok: false, message: "--value must be a non-negative number." };
	return { ok: true, value: number };
}

function parseCurrency(value: string | undefined): { ok: true; value?: string } | { ok: false; message: string } {
	if (value === undefined) return { ok: true };
	if (!/^[A-Z]{3}$/.test(value)) return { ok: false, message: "--currency must be a 3-letter ISO currency code." };
	return { ok: true, value };
}

function blankAssessment(): OpportunityDocument["meddpicc"] {
	let assessment: OpportunityDocument["meddpicc"];
	for (const element of MEDDPICC_ELEMENTS) {
		assessment = withMeddpiccField(assessment, element, { status: "unknown", score: 0 });
	}
	return assessment;
}

function asElement(value: string): MeddpiccElement | undefined {
	for (const element of MEDDPICC_ELEMENTS) if (element === value) return element;
	return undefined;
}

function asStatus(value: string): MeddpiccStatus | undefined {
	for (const status of MEDDPICC_STATUSES) if (status === value) return status;
	return undefined;
}

function nameFromSlug(slug: string): string {
	return slug
		.split("-")
		.map((part) => (part.length === 0 ? part : `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`))
		.join(" ");
}

function invalid(message: string): CommandOutcome {
	if (message === OPP_COMMAND_USAGE) return { kind: "show", message, level: "warning" };
	return { kind: "show", message: `${message}\n${OPP_COMMAND_USAGE}`, level: "warning" };
}

function warn(message: string): CommandOutcome {
	return { kind: "show", message, level: "warning" };
}

function info(message: string): CommandOutcome {
	return { kind: "show", message, level: "info" };
}

function writeError(
	result: { ok: false; issues: Array<{ path: string; message: string }> },
	existsMessage: string,
): CommandOutcome {
	if (result.issues.some((issue) => issue.message === "file already exists")) return warn(existsMessage);
	return {
		kind: "show",
		message: result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"),
		level: "error",
	};
}
