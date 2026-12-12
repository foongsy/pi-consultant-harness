/**
 * `/proposal draft`, `/proposal review`, and `/proposal export`.
 * Slugs fall back to the active client and opportunity. An existing proposal is kept unless `--force` is set.
 */

import {
	completeLabeled,
	completeValues,
	completionTokens,
	mergeCompletions,
	parseFlagTokens,
	singleFlag,
	tokenizeCommand,
} from "./args.ts";
import type { ClientDocument } from "./client.ts";
import type { ActiveContextState, ContextCompletion } from "./context.ts";
import { listRecordFiles, writeRecordFile } from "./document.ts";
import { isSlug } from "./fields.ts";
import { loadClientFile, loadMessage, loadOpportunityFile, loadProposalFile } from "./load.ts";
import { findSection } from "./markdown.ts";
import type { OpportunityDocument } from "./opportunity.ts";
import type { CommandOutcome } from "./outcome.ts";
import { PROPOSAL_REVIEW_SECTION, type ProposalDocument } from "./proposal.ts";
import { buildProposalDocument } from "./proposal-draft.ts";
import { type ProposalExportFormat, writeProposalExport } from "./proposal-export.ts";
import { formatProposalReview, reviewProposal, withProposalReview } from "./proposal-review.ts";

/** Help text for `/proposal` with no arguments, and for an invalid invocation. */
export const PROPOSAL_COMMAND_USAGE = [
	"Usage:",
	"  /proposal draft [<slug>] [--title <text>] [--client <slug>] [--opp <slug>]",
	"      [--version <text>] [--prepared-by <text>] [--force]",
	"  /proposal review [<slug>] [--client <slug>] [--opp <slug>] [--write]",
	"  /proposal export [<slug>] [--client <slug>] [--opp <slug>]",
	"      [--format md|html|both] [--out <path>] [--include-review]",
	"Draft and review default to the active client and opportunity. An existing proposal is kept unless --force is set.",
	"Export writes clean Markdown, standalone HTML, or both. The default format is md. Review notes are omitted unless --include-review is set.",
	"Coaching: /proposal-draft, /proposal-review, /skill:proposal-draft, /skill:proposal-review.",
].join("\n");

const DRAFT_FLAGS = { valued: ["title", "client", "opp", "version", "prepared-by"], boolean: ["force"] };
const REVIEW_FLAGS = { valued: ["client", "opp"], boolean: ["write"] };
const EXPORT_FLAGS = { valued: ["client", "opp", "format", "out"], boolean: ["include-review"] };
const FREE_TEXT = new Set(["--title", "--version", "--prepared-by", "--out"]);

const PROPOSAL_SUBCOMMANDS: readonly ContextCompletion[] = [
	{ value: "draft ", label: "draft", description: "Write a proposal from the client and opportunity" },
	{ value: "review ", label: "review", description: "Red-team a proposal" },
	{ value: "export ", label: "export", description: "Export Markdown and standalone HTML" },
];

const DRAFT_FLAG_COMPLETIONS: readonly ContextCompletion[] = [
	{ value: "--title ", label: "--title", description: "Proposal title" },
	{ value: "--client ", label: "--client", description: "Linked client slug" },
	{ value: "--opp ", label: "--opp", description: "Linked opportunity slug" },
	{ value: "--version ", label: "--version", description: "Proposal version" },
	{ value: "--prepared-by ", label: "--prepared-by", description: "Author shown in frontmatter" },
	{ value: "--force", label: "--force", description: "Replace the six sections of an existing proposal" },
];

const REVIEW_FLAG_COMPLETIONS: readonly ContextCompletion[] = [
	{ value: "--client ", label: "--client", description: "Client slug when the proposal slug is omitted" },
	{ value: "--opp ", label: "--opp", description: "Opportunity slug when the proposal slug is omitted" },
	{ value: "--write", label: "--write", description: "Store findings in Review & Red Team" },
];

const EXPORT_FLAG_COMPLETIONS: readonly ContextCompletion[] = [
	{ value: "--client ", label: "--client", description: "Client slug when the proposal slug is omitted" },
	{ value: "--opp ", label: "--opp", description: "Opportunity slug when the proposal slug is omitted" },
	{ value: "--format ", label: "--format", description: "md, html, or both" },
	{ value: "--out ", label: "--out", description: "Output file or directory" },
	{ value: "--include-review", label: "--include-review", description: "Keep Review & Red Team in the export" },
];

const DRAFT_COACHING = [
	"Unstructured proposal notes were not written.",
	"Use /proposal-draft or /skill:proposal-draft, then write the file with /proposal draft.",
].join("\n");

const REVIEW_COACHING = [
	"Unstructured review notes were not written.",
	"Use /proposal-review or /skill:proposal-review, then record findings with /proposal review --write.",
].join("\n");

/** Run `/proposal`. `state` supplies the active client and opportunity when a slug is omitted. */
export function runProposalCommand(root: string, state: ActiveContextState, args: string): CommandOutcome {
	const tokens = tokenizeCommand(args);
	if (!tokens.ok) return invalid(tokens.message);
	const subcommand = tokens.tokens[0];
	if (subcommand === undefined) return { kind: "show", message: PROPOSAL_COMMAND_USAGE, level: "info" };
	const rest = tokens.tokens.slice(1);
	switch (subcommand) {
		case "draft":
			return runDraft(root, state, rest);
		case "review":
			return runReview(root, state, rest);
		case "export":
			return runExport(root, state, rest);
		default:
			return invalid(PROPOSAL_COMMAND_USAGE);
	}
}

/** Completions for `/proposal`: subcommands, then proposal and opportunity slugs, client slugs, and flags. */
export function completeProposalArguments(
	prefix: string,
	slugs: { clients: readonly string[]; opportunities: readonly string[]; proposals: readonly string[] },
): ContextCompletion[] | null {
	const { committed, partial } = completionTokens(prefix);
	if (committed.length === 0) return completeLabeled(committed, partial, PROPOSAL_SUBCOMMANDS);
	const action = committed[0];
	if (action !== "draft" && action !== "review" && action !== "export") return null;
	const last = committed[committed.length - 1];
	if (last === "--client") return completeValues(committed, partial, slugs.clients);
	if (last === "--opp") return completeValues(committed, partial, slugs.opportunities);
	if (last === "--format") return completeValues(committed, partial, ["md", "html", "both"]);
	if (last !== undefined && FREE_TEXT.has(last)) return null;
	const flags =
		action === "draft"
			? DRAFT_FLAG_COMPLETIONS
			: action === "review"
				? REVIEW_FLAG_COMPLETIONS
				: EXPORT_FLAG_COMPLETIONS;
	if (partial.startsWith("-")) return completeLabeled(committed, partial, flags);
	if (committed.length === 1) {
		const choices = slugCompletions(slugs.proposals, slugs.opportunities);
		if (partial.length === 0)
			return mergeCompletions([
				completeLabeled(committed, partial, choices),
				completeLabeled(committed, partial, flags),
			]);
		return completeLabeled(committed, partial, choices);
	}
	return partial.length === 0 ? completeLabeled(committed, partial, flags) : null;
}

function slugCompletions(proposals: readonly string[], opportunities: readonly string[]): ContextCompletion[] {
	const seen = new Set<string>();
	const items: ContextCompletion[] = [];
	for (const id of proposals) {
		seen.add(id);
		items.push({ value: id, label: id, description: "Proposal" });
	}
	for (const id of opportunities) {
		if (seen.has(id)) continue;
		items.push({ value: id, label: id, description: "Opportunity" });
	}
	return items;
}

function runDraft(root: string, state: ActiveContextState, tokens: readonly string[]): CommandOutcome {
	const parsed = parseFlagTokens(tokens, DRAFT_FLAGS);
	if (!parsed.ok) return invalid(parsed.message);
	const flags = parsed.flags;
	const structured = flags.booleans.size > 0 || flags.values.size > 0;
	const positional = flags.positionals[0];
	if (!structured && (flags.positionals.length > 1 || (positional !== undefined && !isSlug(positional)))) {
		return info(`${DRAFT_COACHING}\n\nNotes:\n${flags.positionals.join(" ")}`);
	}
	if (flags.positionals.length > 1) return invalid(PROPOSAL_COMMAND_USAGE);
	if (positional !== undefined && !isSlug(positional)) return warn(`${positional} must be a lowercase slug.`);
	const titleFlag = singleFlag(flags, "title");
	if (!titleFlag.ok) return warn(titleFlag.message);
	const clientFlag = singleFlag(flags, "client");
	if (!clientFlag.ok) return warn(clientFlag.message);
	const oppFlag = singleFlag(flags, "opp");
	if (!oppFlag.ok) return warn(oppFlag.message);
	const versionFlag = singleFlag(flags, "version");
	if (!versionFlag.ok) return warn(versionFlag.message);
	const authorFlag = singleFlag(flags, "prepared-by");
	if (!authorFlag.ok) return warn(authorFlag.message);
	if (clientFlag.value !== undefined && !isSlug(clientFlag.value))
		return warn(`${clientFlag.value} must be a lowercase slug.`);
	if (oppFlag.value !== undefined && !isSlug(oppFlag.value)) return warn(`${oppFlag.value} must be a lowercase slug.`);
	if (versionFlag.value !== undefined && versionFlag.value.trim().length === 0)
		return warn("--version needs a value.");
	const force = flags.booleans.has("force");
	const resolved = resolveDraft(root, state, positional, clientFlag.value, oppFlag.value, force);
	if (!resolved.ok) return warn(resolved.message);
	if (resolved.existing && !force) {
		return warn(`proposals/${resolved.proposalId}.md already exists. Pass --force to refresh its six sections.`);
	}
	const title =
		titleFlag.value?.trim() || resolved.existing?.title || `${resolved.client.name}: ${resolved.opportunity.title}`;
	if (title.trim().length === 0) return warn("--title needs a value.");
	const version = versionFlag.value?.trim() || resolved.existing?.version || "0.1";
	const preparedBy = authorFlag.value?.trim();
	const hadReview =
		resolved.existing !== undefined && findSection(resolved.existing.body, PROPOSAL_REVIEW_SECTION) !== undefined;
	const document = buildProposalDocument({
		id: resolved.proposalId,
		title,
		version,
		updatedAt: new Date().toISOString().slice(0, 10),
		...(preparedBy !== undefined && preparedBy.length > 0 ? { preparedBy } : {}),
		client: resolved.client,
		opportunity: resolved.opportunity,
		...(resolved.existing ? { existing: resolved.existing } : {}),
	});
	const written = writeRecordFile(root, document, force ? { overwrite: true } : undefined);
	if (!written.ok)
		return writeError(
			written,
			`proposals/${resolved.proposalId}.md already exists. Pass --force to refresh its six sections.`,
		);
	const lines = [`${written.created ? "Created" : "Replaced"} ${written.path}.`];
	if (resolved.note) lines.push(resolved.note);
	if (!written.created && hadReview) {
		lines.push("Review & Red Team was left in place. Run /proposal review --write to refresh it.");
	}
	return info(lines.join("\n"));
}

function runReview(root: string, state: ActiveContextState, tokens: readonly string[]): CommandOutcome {
	const parsed = parseFlagTokens(tokens, REVIEW_FLAGS);
	if (!parsed.ok) return invalid(parsed.message);
	const flags = parsed.flags;
	const structured = flags.booleans.size > 0 || flags.values.size > 0;
	const positional = flags.positionals[0];
	if (!structured && (flags.positionals.length > 1 || (positional !== undefined && !isSlug(positional)))) {
		return info(`${REVIEW_COACHING}\n\nNotes:\n${flags.positionals.join(" ")}`);
	}
	if (flags.positionals.length > 1) return invalid(PROPOSAL_COMMAND_USAGE);
	const clientFlag = singleFlag(flags, "client");
	if (!clientFlag.ok) return warn(clientFlag.message);
	const oppFlag = singleFlag(flags, "opp");
	if (!oppFlag.ok) return warn(oppFlag.message);
	const selected = selectProposal(root, state, positional, clientFlag.value, oppFlag.value);
	if (!selected.ok) return warn(selected.message);
	const reviewed = reviewLoaded(root, selected.document);
	const report = formatProposalReview(selected.document, reviewed);
	if (!flags.booleans.has("write")) return info(report);
	const written = writeRecordFile(root, withProposalReview(selected.document, reviewed), { overwrite: true });
	if (!written.ok) return writeError(written, `Could not update ${selected.document.id}.`);
	return info(`${report}\n\nWrote ${written.path} (${PROPOSAL_REVIEW_SECTION}).`);
}

function runExport(root: string, state: ActiveContextState, tokens: readonly string[]): CommandOutcome {
	const parsed = parseFlagTokens(tokens, EXPORT_FLAGS);
	if (!parsed.ok) return invalid(parsed.message);
	const flags = parsed.flags;
	if (flags.positionals.length > 1) return invalid(PROPOSAL_COMMAND_USAGE);
	const positional = flags.positionals[0];
	if (positional !== undefined && !isSlug(positional)) return warn(`${positional} must be a lowercase slug.`);
	const clientFlag = singleFlag(flags, "client");
	if (!clientFlag.ok) return warn(clientFlag.message);
	const oppFlag = singleFlag(flags, "opp");
	if (!oppFlag.ok) return warn(oppFlag.message);
	const formatFlag = singleFlag(flags, "format");
	if (!formatFlag.ok) return warn(formatFlag.message);
	const outFlag = singleFlag(flags, "out");
	if (!outFlag.ok) return warn(outFlag.message);
	const format = parseFormat(formatFlag.value);
	if (!format.ok) return warn(format.message);
	const selected = selectProposal(root, state, positional, clientFlag.value, oppFlag.value);
	if (!selected.ok) return warn(selected.message);
	const written = writeProposalExport(
		root,
		selected.document,
		format.format,
		flags.booleans.has("include-review") ? "internal" : "client",
		outFlag.value,
	);
	if (!written.ok) return warn(written.message);
	return info([`Exported ${selected.document.id}.`, ...written.paths.map((path) => `- ${path}`)].join("\n"));
}

interface DraftResolution {
	proposalId: string;
	client: ClientDocument;
	opportunity: OpportunityDocument;
	existing?: ProposalDocument;
	note?: string;
}

function resolveDraft(
	root: string,
	state: ActiveContextState,
	positional: string | undefined,
	clientFlag: string | undefined,
	oppFlag: string | undefined,
	force: boolean,
): ({ ok: true } & DraftResolution) | { ok: false; message: string } {
	const classified = positional === undefined ? undefined : classifySlug(root, positional);
	const existingProposal = classified === "proposal" ? loadProposalFile(root, positional ?? "") : undefined;
	const opportunitySlug =
		oppFlag ??
		(classified === "opportunity" ? positional : undefined) ??
		state.opportunity ??
		(existingProposal && existingProposal.kind === "ok" ? existingProposal.document.opportunityId : undefined);
	if (opportunitySlug === undefined) {
		return { ok: false, message: "No active opportunity. Pass --opp <slug>, or set one with /context opp <slug>." };
	}
	if (!isSlug(opportunitySlug)) return { ok: false, message: `${opportunitySlug} must be a lowercase slug.` };
	const opportunity = loadOpportunityFile(root, opportunitySlug);
	if (opportunity.kind !== "ok") {
		return { ok: false, message: `Could not read opportunity ${opportunitySlug}. ${loadMessage(opportunity)}` };
	}
	if (clientFlag !== undefined && clientFlag !== opportunity.document.clientId) {
		return {
			ok: false,
			message: `--client ${clientFlag} does not match opportunity ${opportunity.document.id}, which is linked to ${opportunity.document.clientId}.`,
		};
	}
	const client = loadClientFile(root, opportunity.document.clientId);
	if (client.kind !== "ok") {
		return { ok: false, message: `Could not read client ${opportunity.document.clientId}. ${loadMessage(client)}` };
	}
	const proposalId = chooseProposalId(root, positional, classified, opportunity.document.id);
	if (!proposalId.ok) return proposalId;
	let existing: ProposalDocument | undefined;
	if (classified === "proposal" && positional === proposalId.id) {
		const kept = keepExisting(existingProposal, proposalId.id, force);
		if (!kept.ok) return kept;
		existing = kept.document;
	} else {
		const loaded = loadProposalFile(root, proposalId.id);
		const kept = keepExisting(loaded, proposalId.id, force);
		if (!kept.ok) return kept;
		existing = kept.document;
	}
	const note =
		state.client !== undefined && clientFlag === undefined && state.client !== client.document.id
			? `Active client ${state.client} does not match ${client.document.id}. The proposal uses the opportunity's client.`
			: undefined;
	return {
		ok: true,
		proposalId: proposalId.id,
		client: client.document,
		opportunity: opportunity.document,
		...(existing ? { existing } : {}),
		...(note ? { note } : {}),
	};
}

function keepExisting(
	loaded: ReturnType<typeof loadProposalFile> | undefined,
	id: string,
	force: boolean,
): { ok: true; document?: ProposalDocument } | { ok: false; message: string } {
	if (loaded === undefined || loaded.kind === "missing") return { ok: true };
	if (loaded.kind === "ok") return { ok: true, document: loaded.document };
	if (!force) {
		return {
			ok: false,
			message: `Could not read proposals/${id}.md. ${loadMessage(loaded)} Pass --force to replace it.`,
		};
	}
	return { ok: true };
}

function chooseProposalId(
	root: string,
	positional: string | undefined,
	classified: "proposal" | "opportunity" | "new" | undefined,
	opportunityId: string,
): { ok: true; id: string } | { ok: false; message: string } {
	if (positional !== undefined && classified !== "opportunity") return { ok: true, id: positional };
	const linked = proposalsFor(root, opportunityId, undefined);
	if (linked.length === 1) {
		const only = linked[0];
		if (only) return { ok: true, id: only.id };
	}
	if (linked.length > 1) {
		return {
			ok: false,
			message: `More than one proposal for ${opportunityId}: ${linked.map((item) => item.id).join(", ")}. Pass a proposal slug.`,
		};
	}
	const id = `${opportunityId}-proposal`;
	if (!isSlug(id)) return { ok: false, message: `Pass a proposal slug. ${id} is not a valid slug.` };
	return { ok: true, id };
}

function selectProposal(
	root: string,
	state: ActiveContextState,
	positional: string | undefined,
	clientFlag: string | undefined,
	oppFlag: string | undefined,
): { ok: true; document: ProposalDocument } | { ok: false; message: string } {
	if (clientFlag !== undefined && !isSlug(clientFlag))
		return { ok: false, message: `${clientFlag} must be a lowercase slug.` };
	if (oppFlag !== undefined && !isSlug(oppFlag)) return { ok: false, message: `${oppFlag} must be a lowercase slug.` };
	if (positional !== undefined) {
		const classified = classifySlug(root, positional);
		if (classified === "proposal") {
			const loaded = loadProposalFile(root, positional);
			if (loaded.kind !== "ok")
				return { ok: false, message: `Could not read proposal ${positional}. ${loadMessage(loaded)}` };
			return matchFilters(loaded.document, clientFlag, oppFlag);
		}
		if (classified === "opportunity") return oneProposal(root, positional, clientFlag, `opportunity ${positional}`);
		return { ok: false, message: `No proposal ${positional}. /proposal draft creates one.` };
	}
	const opportunitySlug = oppFlag ?? state.opportunity;
	if (opportunitySlug !== undefined)
		return oneProposal(root, opportunitySlug, clientFlag, `opportunity ${opportunitySlug}`);
	const clientSlug = clientFlag ?? state.client;
	if (clientSlug !== undefined) {
		const linked = proposalsFor(root, undefined, clientSlug);
		return exactlyOne(linked, `client ${clientSlug}`);
	}
	return {
		ok: false,
		message: "No active opportunity or proposal. Pass a slug, or set one with /context opp <slug>.",
	};
}

function oneProposal(
	root: string,
	opportunityId: string,
	clientId: string | undefined,
	label: string,
): { ok: true; document: ProposalDocument } | { ok: false; message: string } {
	const linked = proposalsFor(root, opportunityId, undefined);
	const filtered = clientId === undefined ? linked : linked.filter((item) => item.clientId === clientId);
	if (clientId !== undefined && linked.length > 0 && filtered.length === 0) {
		return { ok: false, message: `No proposal for ${label} is linked to client ${clientId}.` };
	}
	return exactlyOne(filtered, label);
}

function exactlyOne(
	linked: readonly ProposalDocument[],
	label: string,
): { ok: true; document: ProposalDocument } | { ok: false; message: string } {
	const only = linked[0];
	if (linked.length === 1 && only) return { ok: true, document: only };
	if (linked.length === 0) return { ok: false, message: `No proposal for ${label}. /proposal draft creates one.` };
	return {
		ok: false,
		message: `More than one proposal for ${label}: ${linked.map((item) => item.id).join(", ")}. Pass a proposal slug.`,
	};
}

function matchFilters(
	document: ProposalDocument,
	clientFlag: string | undefined,
	oppFlag: string | undefined,
): { ok: true; document: ProposalDocument } | { ok: false; message: string } {
	if (oppFlag !== undefined && document.opportunityId !== oppFlag) {
		return {
			ok: false,
			message: `Proposal ${document.id} is linked to opportunity ${document.opportunityId}, not ${oppFlag}.`,
		};
	}
	if (clientFlag !== undefined && document.clientId !== clientFlag) {
		return {
			ok: false,
			message: `Proposal ${document.id} is linked to client ${document.clientId}, not ${clientFlag}.`,
		};
	}
	return { ok: true, document };
}

function reviewLoaded(root: string, proposal: ProposalDocument): ReturnType<typeof reviewProposal> {
	const client = loadClientFile(root, proposal.clientId);
	const opportunity = loadOpportunityFile(root, proposal.opportunityId);
	return reviewProposal({
		proposal,
		...(client.kind === "ok" ? { client: client.document } : { clientProblem: loadMessage(client) }),
		...(opportunity.kind === "ok"
			? { opportunity: opportunity.document }
			: { opportunityProblem: loadMessage(opportunity) }),
	});
}

function proposalsFor(
	root: string,
	opportunityId: string | undefined,
	clientId: string | undefined,
): ProposalDocument[] {
	const documents: ProposalDocument[] = [];
	let paths: string[];
	try {
		paths = listRecordFiles(root, "proposal");
	} catch {
		return documents;
	}
	for (const path of paths) {
		const name = path.slice(path.lastIndexOf("/") + 1);
		if (!name.endsWith(".md")) continue;
		const slug = name.slice(0, -".md".length);
		const loaded = loadProposalFile(root, slug);
		if (loaded.kind !== "ok") continue;
		if (opportunityId !== undefined && loaded.document.opportunityId !== opportunityId) continue;
		if (clientId !== undefined && loaded.document.clientId !== clientId) continue;
		documents.push(loaded.document);
	}
	return documents;
}

function classifySlug(root: string, slug: string): "proposal" | "opportunity" | "new" {
	const proposal = loadProposalFile(root, slug);
	if (proposal.kind !== "missing") return "proposal";
	const opportunity = loadOpportunityFile(root, slug);
	if (opportunity.kind === "ok") return "opportunity";
	return "new";
}

function parseFormat(
	value: string | undefined,
): { ok: true; format: ProposalExportFormat } | { ok: false; message: string } {
	const format = value ?? "md";
	if (format === "md" || format === "html" || format === "both") return { ok: true, format };
	return { ok: false, message: "--format must be md, html, or both." };
}

function invalid(message: string): CommandOutcome {
	if (message === PROPOSAL_COMMAND_USAGE) return { kind: "show", message, level: "warning" };
	return { kind: "show", message: `${message}\n${PROPOSAL_COMMAND_USAGE}`, level: "warning" };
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
