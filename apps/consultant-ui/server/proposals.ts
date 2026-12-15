/**
 * Proposal draft, review, and export requests.
 * Draft calls `buildProposalDocument`, review calls `reviewProposal`, and export calls
 * `writeProposalExport`. This module does not import the coding agent and does not call a model.
 * An existing proposal is kept unless `force` is set, matching `/proposal draft` without `--force`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	buildProposalDocument,
	type ClientDocument,
	findSection,
	formatProposalReview,
	listMissingProposalSections,
	listRecordFiles,
	type OpportunityDocument,
	type ProposalDocument,
	type ProposalFinding,
	PROPOSAL_REVIEW_SECTION,
	PROPOSAL_SECTIONS,
	type ProposalReview,
	readRecordFile,
	recordRelativePath,
	reviewProposal,
	withProposalReview,
	writeProposalExport,
	writeRecordFile,
} from "@earendil-works/pi-consultant-harness";

/** One of the six sections, and whether the file contains it. */
export interface ProposalSectionStatus {
	title: string;
	present: boolean;
}

/** Proposal fields the screen shows after a draft, review, or export. */
export interface ProposalView {
	id: string;
	title: string;
	clientId: string;
	opportunityId: string;
	status: string;
	version: string;
	preparedBy?: string;
	updatedAt?: string;
	requiredSections: ProposalSectionStatus[];
}

/** A proposal or opportunity row for the screen's pickers. */
export interface ProposalListItem {
	slug: string;
	title: string;
	clientId: string;
	opportunityId: string;
}

/** An opportunity row so the screen can draft from a selected record. */
export interface OpportunityListItem {
	slug: string;
	title: string;
	clientId: string;
}

/** One written export file. `text` is the Markdown or HTML the harness wrote. */
export interface ProposalExportFile {
	path: string;
	text: string;
}

/** JSON response for a proposal route. `modelCalled` is false because the harness does the work. */
export interface ProposalApiResponse {
	ok: boolean;
	level: "info" | "warning" | "error";
	message: string;
	path?: string;
	markdown?: string;
	proposal?: ProposalView;
	review?: string;
	findings?: ProposalFinding[];
	counts?: ProposalReview["counts"];
	exports?: ProposalExportFile[];
	proposals?: ProposalListItem[];
	opportunities?: OpportunityListItem[];
	through: "harness";
	modelCalled: false;
}

/** A matched proposal route, or a path this module does not own. */
export type ProposalDispatch = { kind: "unmatched" } | { kind: "response"; status: number; body: ProposalApiResponse };

interface DraftInput {
	client: string;
	opportunity: string;
	slug?: string;
	title?: string;
	version?: string;
	preparedBy?: string;
	force: boolean;
}

interface ExportInput {
	format: "md" | "html" | "both";
	includeReview: boolean;
	out?: string;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

type ExistingProposal =
	| { ok: true; document?: ProposalDocument }
	| { ok: false; message: string };

const PROPOSAL_PATH = /^\/api\/proposals\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/(review|export))?$/;

/** Run a proposal API call against `root`, or report that the path is not a proposal route. */
export function dispatchProposalRequest(
	root: string,
	method: string,
	path: string,
	body: unknown,
): ProposalDispatch {
	if (method === "GET" && path === "/api/proposals") return listWorkspace(root);
	if (method === "POST" && path === "/api/proposals") {
		const parsed = parseDraft(body);
		if (!parsed.ok) return failure(parsed.message);
		return draftProposal(root, parsed.value);
	}
	if (!path.startsWith("/api/proposals/")) return { kind: "unmatched" };
	const match = PROPOSAL_PATH.exec(path);
	if (!match) return failure("Proposal slug must be lowercase letters, numbers, and single hyphens.");
	const slug = match[1] ?? "";
	if (slug.length > 80) return failure("Proposal slug must be at most 80 characters.");
	const action = match[2];
	if (method === "GET" && action === undefined) return readProposal(root, slug);
	if (method === "POST" && action === "review") {
		const parsed = parseReview(body);
		if (!parsed.ok) return failure(parsed.message);
		return reviewProposalFile(root, slug, parsed.value.write);
	}
	if (method === "POST" && action === "export") {
		const parsed = parseExport(body);
		if (!parsed.ok) return failure(parsed.message);
		return exportProposal(root, slug, parsed.value);
	}
	return { kind: "unmatched" };
}

function draftProposal(root: string, input: DraftInput): ProposalDispatch {
	const opportunity = readOpportunityDocument(root, input.opportunity);
	if (!opportunity.ok) return failure(opportunity.message);
	if (input.client !== opportunity.value.clientId) {
		return failure(
			`--client ${input.client} does not match opportunity ${opportunity.value.id}, which is linked to ${opportunity.value.clientId}.`,
		);
	}
	const client = readClientDocument(root, opportunity.value.clientId);
	if (!client.ok) return failure(client.message);
	const chosen = chooseProposalId(root, input.slug, opportunity.value.id);
	if (!chosen.ok) return failure(chosen.message);
	const existing = loadExistingProposal(root, chosen.value, input.force);
	if (!existing.ok) return failure(existing.message);
	// `/proposal draft` keeps the file unless --force is set. `force` is that flag.
	if (existing.document && !input.force) {
		return failure(`proposals/${chosen.value}.md already exists. Pass --force to refresh its six sections.`);
	}
	const title =
		input.title ?? existing.document?.title ?? `${client.value.name}: ${opportunity.value.title}`;
	if (title.trim().length === 0) return failure("--title needs a value.");
	const version = input.version ?? existing.document?.version ?? "0.1";
	const hadReview =
		existing.document !== undefined &&
		findSection(existing.document.body, PROPOSAL_REVIEW_SECTION) !== undefined;
	const document = buildProposalDocument({
		id: chosen.value,
		title,
		version,
		updatedAt: new Date().toISOString().slice(0, 10),
		...(input.preparedBy !== undefined ? { preparedBy: input.preparedBy } : {}),
		client: client.value,
		opportunity: opportunity.value,
		...(existing.document ? { existing: existing.document } : {}),
	});
	const written = writeRecordFile(root, document, input.force ? { overwrite: true } : undefined);
	if (!written.ok) {
		if (written.issues.some((issue) => issue.message === "file already exists")) {
			return failure(`proposals/${chosen.value}.md already exists. Pass --force to refresh its six sections.`);
		}
		return failure(issueMessage(written.issues, "Could not write the proposal."), "error");
	}
	const lines = [`${written.created ? "Created" : "Replaced"} ${written.path}.`];
	if (!written.created && hadReview) {
		lines.push(`${PROPOSAL_REVIEW_SECTION} was left in place. Run /proposal review --write to refresh it.`);
	}
	return respond(loadedBody(root, chosen.value, lines.join("\n")));
}

function reviewProposalFile(root: string, slug: string, write: boolean): ProposalDispatch {
	const loaded = loadProposalForAction(root, slug);
	if (!loaded.ok) return failure(loaded.message);
	const client = readClientDocument(root, loaded.value.clientId);
	const opportunity = readOpportunityDocument(root, loaded.value.opportunityId);
	const reviewed = reviewProposal({
		proposal: loaded.value,
		...(client.ok ? { client: client.value } : { clientProblem: client.message }),
		...(opportunity.ok ? { opportunity: opportunity.value } : { opportunityProblem: opportunity.message }),
	});
	const report = formatProposalReview(loaded.value, reviewed);
	if (!write) {
		const body = loadedBody(root, slug, report);
		body.review = report;
		body.findings = reviewed.findings;
		body.counts = reviewed.counts;
		return respond(body);
	}
	const written = writeRecordFile(root, withProposalReview(loaded.value, reviewed), { overwrite: true });
	if (!written.ok) return failure(issueMessage(written.issues, `Could not update ${slug}.`), "error");
	const body = loadedBody(root, slug, `${report}\n\nWrote ${written.path} (${PROPOSAL_REVIEW_SECTION}).`);
	body.review = report;
	body.findings = reviewed.findings;
	body.counts = reviewed.counts;
	return respond(body);
}

function exportProposal(root: string, slug: string, input: ExportInput): ProposalDispatch {
	const loaded = loadProposalForAction(root, slug);
	if (!loaded.ok) return failure(loaded.message);
	const written = writeProposalExport(
		root,
		loaded.value,
		input.format,
		input.includeReview ? "internal" : "client",
		input.out,
	);
	if (!written.ok) return failure(written.message);
	const files: ProposalExportFile[] = [];
	for (const path of written.paths) files.push({ path, text: readFileSync(path, "utf8") });
	const body = loadedBody(
		root,
		slug,
		[`Exported ${loaded.value.id}.`, ...written.paths.map((path) => `- ${path}`)].join("\n"),
	);
	body.exports = files;
	return respond(body);
}

function readProposal(root: string, slug: string): ProposalDispatch {
	const loaded = loadProposalForAction(root, slug);
	if (!loaded.ok) return failure(loaded.message);
	const relative = recordRelativePath("proposal", slug);
	return respond(loadedBody(root, slug, relative === undefined ? `Read ${slug}.` : `Read ${relative}.`));
}

function listWorkspace(root: string): ProposalDispatch {
	const proposals: ProposalListItem[] = [];
	for (const path of listRecordFiles(root, "proposal")) {
		const record = readRecordFile(root, path);
		if (!record.ok || record.value.kind !== "proposal") continue;
		proposals.push({
			slug: record.value.id,
			title: record.value.title,
			clientId: record.value.clientId,
			opportunityId: record.value.opportunityId,
		});
	}
	const opportunities: OpportunityListItem[] = [];
	for (const path of listRecordFiles(root, "opportunity")) {
		const record = readRecordFile(root, path);
		if (!record.ok || record.value.kind !== "opportunity") continue;
		opportunities.push({ slug: record.value.id, title: record.value.title, clientId: record.value.clientId });
	}
	return respond({
		ok: true,
		level: "info",
		message: proposals.length === 0 ? "No proposals." : `Listed ${proposals.length} proposals.`,
		proposals,
		opportunities,
		through: "harness",
		modelCalled: false,
	});
}

function chooseProposalId(
	root: string,
	slug: string | undefined,
	opportunityId: string,
): Parsed<string> {
	if (slug !== undefined) {
		if (recordRelativePath("proposal", slug) === undefined) {
			return { ok: false, message: `${slug} must be a lowercase slug.` };
		}
		return { ok: true, value: slug };
	}
	const linked = proposalsFor(root, opportunityId);
	if (linked.length === 1 && linked[0]) return { ok: true, value: linked[0].id };
	if (linked.length > 1) {
		return {
			ok: false,
			message: `More than one proposal for ${opportunityId}: ${linked.map((item) => item.id).join(", ")}. Pass a proposal slug.`,
		};
	}
	const id = `${opportunityId}-proposal`;
	if (recordRelativePath("proposal", id) === undefined) {
		return { ok: false, message: `Pass a proposal slug. ${id} is not a valid slug.` };
	}
	return { ok: true, value: id };
}

function proposalsFor(root: string, opportunityId: string): ProposalDocument[] {
	const documents: ProposalDocument[] = [];
	let paths: string[];
	try {
		paths = listRecordFiles(root, "proposal");
	} catch {
		return documents;
	}
	for (const path of paths) {
		const record = readRecordFile(root, path);
		if (!record.ok || record.value.kind !== "proposal") continue;
		if (record.value.opportunityId !== opportunityId) continue;
		documents.push(record.value);
	}
	return documents;
}

function loadExistingProposal(root: string, id: string, force: boolean): ExistingProposal {
	const relative = recordRelativePath("proposal", id);
	if (relative === undefined) return { ok: false, message: `${id} must be a lowercase slug.` };
	const record = readRecordFile(root, relative);
	if (record.ok) {
		if (record.value.kind !== "proposal") return { ok: false, message: `${relative} is not a proposal.` };
		return { ok: true, document: record.value };
	}
	if (record.issues.some((issue) => issue.message === "file not found")) return { ok: true };
	if (!force) {
		return {
			ok: false,
			message: `Could not read proposals/${id}.md. ${issueMessage(record.issues, relative)} Pass --force to replace it.`,
		};
	}
	return { ok: true };
}

function loadProposalForAction(root: string, slug: string): Parsed<ProposalDocument> {
	const relative = recordRelativePath("proposal", slug);
	if (relative === undefined) return { ok: false, message: `${slug} must be a lowercase slug.` };
	const record = readRecordFile(root, relative);
	if (!record.ok) {
		if (record.issues.some((issue) => issue.message === "file not found")) {
			return { ok: false, message: `No proposal ${slug}. /proposal draft creates one.` };
		}
		return { ok: false, message: `Could not read proposal ${slug}. ${issueMessage(record.issues, relative)}` };
	}
	if (record.value.kind !== "proposal") return { ok: false, message: `${relative} is not a proposal.` };
	return { ok: true, value: record.value };
}

function loadedBody(root: string, slug: string, message: string): ProposalApiResponse {
	const body: ProposalApiResponse = {
		ok: true,
		level: "info",
		message,
		through: "harness",
		modelCalled: false,
	};
	const relative = recordRelativePath("proposal", slug);
	if (relative === undefined) return body;
	const markdown = readMarkdown(root, relative);
	if (markdown !== undefined) {
		body.path = relative;
		body.markdown = markdown;
	}
	const record = readRecordFile(root, relative);
	if (record.ok && record.value.kind === "proposal") body.proposal = proposalView(record.value);
	return body;
}

function proposalView(document: ProposalDocument): ProposalView {
	const missing = listMissingProposalSections(document.body);
	const view: ProposalView = {
		id: document.id,
		title: document.title,
		clientId: document.clientId,
		opportunityId: document.opportunityId,
		status: document.status,
		version: document.version,
		requiredSections: PROPOSAL_SECTIONS.map((title) => ({
			title,
			present: !missing.includes(title),
		})),
	};
	if (document.preparedBy !== undefined) view.preparedBy = document.preparedBy;
	if (document.updatedAt !== undefined) view.updatedAt = document.updatedAt;
	return view;
}

function readClientDocument(root: string, slug: string): Parsed<ClientDocument> {
	const relative = recordRelativePath("client", slug);
	if (relative === undefined) return { ok: false, message: `${slug} must be a lowercase slug.` };
	const record = readRecordFile(root, relative);
	if (!record.ok) return { ok: false, message: `Could not read client ${slug}. ${issueMessage(record.issues, relative)}` };
	if (record.value.kind !== "client") return { ok: false, message: `${relative} is not a client.` };
	return { ok: true, value: record.value };
}

function readOpportunityDocument(root: string, slug: string): Parsed<OpportunityDocument> {
	const relative = recordRelativePath("opportunity", slug);
	if (relative === undefined) return { ok: false, message: `${slug} must be a lowercase slug.` };
	const record = readRecordFile(root, relative);
	if (!record.ok) {
		return { ok: false, message: `Could not read opportunity ${slug}. ${issueMessage(record.issues, relative)}` };
	}
	if (record.value.kind !== "opportunity") return { ok: false, message: `${relative} is not an opportunity.` };
	return { ok: true, value: record.value };
}

function respond(body: ProposalApiResponse, status = 200): ProposalDispatch {
	return { kind: "response", status, body };
}

function failure(message: string, level: "warning" | "error" = "warning"): ProposalDispatch {
	return {
		kind: "response",
		status: 400,
		body: { ok: false, level, message, through: "harness", modelCalled: false },
	};
}

function readMarkdown(root: string, relative: string): string | undefined {
	try {
		return readFileSync(join(root, relative), "utf8");
	} catch {
		return undefined;
	}
}

function issueMessage(issues: readonly { path: string; message: string }[], fallback: string): string {
	if (issues.length === 0) return fallback;
	return issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n");
}

function parseDraft(body: unknown): Parsed<DraftInput> {
	const record = asRecord(body);
	if (!record.ok) return record;
	const client = requiredString(record.value, "client");
	if (!client.ok) return client;
	const opportunity = requiredString(record.value, "opportunity");
	if (!opportunity.ok) return opportunity;
	const slug = optionalString(record.value, "slug");
	if (!slug.ok) return slug;
	const title = optionalString(record.value, "title");
	if (!title.ok) return title;
	const version = optionalString(record.value, "version");
	if (!version.ok) return version;
	const preparedBy = optionalString(record.value, "preparedBy");
	if (!preparedBy.ok) return preparedBy;
	const force = optionalBoolean(record.value, "force");
	if (!force.ok) return force;
	return {
		ok: true,
		value: {
			client: client.value,
			opportunity: opportunity.value,
			force: force.value,
			...(slug.value !== undefined ? { slug: slug.value } : {}),
			...(title.value !== undefined ? { title: title.value } : {}),
			...(version.value !== undefined ? { version: version.value } : {}),
			...(preparedBy.value !== undefined ? { preparedBy: preparedBy.value } : {}),
		},
	};
}

function parseReview(body: unknown): Parsed<{ write: boolean }> {
	if (body === undefined) return { ok: true, value: { write: false } };
	const record = asRecord(body);
	if (!record.ok) return record;
	const write = optionalBoolean(record.value, "write");
	if (!write.ok) return write;
	return { ok: true, value: { write: write.value } };
}

function parseExport(body: unknown): Parsed<ExportInput> {
	if (body === undefined) return { ok: true, value: { format: "md", includeReview: false } };
	const record = asRecord(body);
	if (!record.ok) return record;
	const format = parseFormat(record.value.format);
	if (!format.ok) return format;
	const includeReview = optionalBoolean(record.value, "includeReview");
	if (!includeReview.ok) return includeReview;
	const out = optionalString(record.value, "out");
	if (!out.ok) return out;
	return {
		ok: true,
		value: {
			format: format.value,
			includeReview: includeReview.value,
			...(out.value !== undefined ? { out: out.value } : {}),
		},
	};
}

function parseFormat(value: unknown): Parsed<"md" | "html" | "both"> {
	if (value === undefined || value === "") return { ok: true, value: "md" };
	if (value === "md" || value === "html" || value === "both") return { ok: true, value };
	return { ok: false, message: "--format must be md, html, or both." };
}

function asRecord(value: unknown): Parsed<Record<string, unknown>> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return { ok: false, message: "Request body must be an object." };
	}
	// Wire JSON is an untrusted object. TypeScript does not narrow that to a string-keyed record.
	return { ok: true, value: value as Record<string, unknown> };
}

function requiredString(record: Record<string, unknown>, key: string): Parsed<string> {
	const parsed = optionalString(record, key);
	if (!parsed.ok) return parsed;
	if (parsed.value === undefined) return { ok: false, message: `${key} is required.` };
	return { ok: true, value: parsed.value };
}

function optionalString(record: Record<string, unknown>, key: string): Parsed<string | undefined> {
	const value = record[key];
	if (value === undefined) return { ok: true, value: undefined };
	if (typeof value !== "string") return { ok: false, message: `${key} must be a string.` };
	const trimmed = value.trim();
	return { ok: true, value: trimmed.length === 0 ? undefined : trimmed };
}

function optionalBoolean(record: Record<string, unknown>, key: string): Parsed<boolean> {
	if (!Object.hasOwn(record, key)) return { ok: true, value: false };
	const value = record[key];
	if (value === undefined) return { ok: true, value: false };
	if (typeof value !== "boolean") return { ok: false, message: `${key} must be a boolean.` };
	return { ok: true, value };
}
