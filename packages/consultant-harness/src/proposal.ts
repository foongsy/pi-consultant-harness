/**
 * Proposal records linked to a client and an opportunity.
 * The six consulting sections and red-team notes live in the markdown body so edits stay in prose.
 */

import {
	extraEntries,
	optionalDateTime,
	optionalString,
	requiredEnum,
	requiredSlug,
	requiredString,
} from "./fields.ts";
import {
	composeMarkdown,
	findSection,
	type MarkdownBody,
	parseMarkdownBody,
	serializeMarkdownBody,
} from "./markdown.ts";
import { readFrontmatter } from "./read.ts";
import type { FieldIssue, Result } from "./result.ts";
import { pushIssue } from "./result.ts";
import { parseSource, type SourceMeta, sourceNode } from "./source.ts";
import { addExtra, addNode, addString } from "./write.ts";
import { stringifyYaml, type YamlEntry } from "./yaml.ts";

/** Where a proposal is in review. */
export const PROPOSAL_STATUSES = [
	"draft",
	"internal-review",
	"client-review",
	"accepted",
	"declined",
	"superseded",
] as const;

/** Section titles a consulting proposal is expected to carry. Missing ones are gaps, not parse errors. */
export const PROPOSAL_SECTIONS = [
	"Executive Summary",
	"Problem & Objectives",
	"Proposed Approach",
	"Scope & Deliverables",
	"Timeline",
	"Assumptions & Risks",
] as const;

/** Body section that holds review and red-team notes. */
export const PROPOSAL_REVIEW_SECTION = "Review & Red Team";

/** Proposal status. */
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/** One of the canonical proposal sections. */
export type ProposalSectionTitle = (typeof PROPOSAL_SECTIONS)[number];

/** A proposal stored as Markdown with YAML frontmatter. */
export interface ProposalDocument {
	kind: "proposal";
	id: string;
	title: string;
	clientId: string;
	opportunityId: string;
	status: ProposalStatus;
	version: string;
	preparedBy?: string;
	updatedAt?: string;
	source?: SourceMeta;
	extra?: YamlEntry[];
	body: MarkdownBody;
}

const PROPOSAL_KEYS = [
	"kind",
	"id",
	"title",
	"clientId",
	"opportunityId",
	"status",
	"version",
	"preparedBy",
	"updatedAt",
	"source",
];

/** Parse a proposal markdown file. Section prose is not required for the file to be valid. */
export function parseProposal(markdown: string): Result<ProposalDocument> {
	const read = readFrontmatter(markdown);
	if (!read.ok) return read;
	const issues: FieldIssue[] = [];
	const entries = read.value.entries;
	const kind = requiredString(entries, "kind", "kind", issues);
	if (kind !== undefined && kind !== "proposal") pushIssue(issues, "kind", "expected proposal");
	const id = requiredSlug(entries, "id", "id", issues);
	const title = requiredString(entries, "title", "title", issues);
	const clientId = requiredSlug(entries, "clientId", "clientId", issues);
	const opportunityId = requiredSlug(entries, "opportunityId", "opportunityId", issues);
	const status = requiredEnum(entries, "status", "status", PROPOSAL_STATUSES, issues);
	const version = requiredString(entries, "version", "version", issues);
	const preparedBy = optionalString(entries, "preparedBy", "preparedBy", issues);
	const updatedAt = optionalDateTime(entries, "updatedAt", "updatedAt", issues);
	const source = parseSource(entries, "source", issues);
	const extra = extraEntries(entries, PROPOSAL_KEYS);
	if (
		issues.length > 0 ||
		id === undefined ||
		title === undefined ||
		clientId === undefined ||
		opportunityId === undefined ||
		status === undefined ||
		version === undefined
	) {
		return { ok: false, issues };
	}
	const document: ProposalDocument = {
		kind: "proposal",
		id,
		title,
		clientId,
		opportunityId,
		status,
		version,
		body: parseMarkdownBody(read.value.body),
	};
	if (preparedBy !== undefined) document.preparedBy = preparedBy;
	if (updatedAt !== undefined) document.updatedAt = updatedAt;
	if (source !== undefined) document.source = source;
	if (extra.length > 0) document.extra = extra;
	return { ok: true, value: document };
}

/** Serialize a proposal. Body sections, including extras, are written back unchanged. */
export function serializeProposal(document: ProposalDocument): string {
	const entries: YamlEntry[] = [];
	addString(entries, "kind", "proposal");
	addString(entries, "id", document.id);
	addString(entries, "title", document.title);
	addString(entries, "clientId", document.clientId);
	addString(entries, "opportunityId", document.opportunityId);
	addString(entries, "status", document.status);
	addString(entries, "version", document.version);
	addString(entries, "preparedBy", document.preparedBy);
	addString(entries, "updatedAt", document.updatedAt);
	addNode(entries, "source", sourceNode(document.source));
	addExtra(entries, document.extra, PROPOSAL_KEYS);
	return composeMarkdown(stringifyYaml({ kind: "mapping", entries }), serializeMarkdownBody(document.body));
}

/** Canonical section titles that the body does not yet contain. */
export function listMissingProposalSections(body: MarkdownBody): ProposalSectionTitle[] {
	const missing: ProposalSectionTitle[] = [];
	for (const title of PROPOSAL_SECTIONS) {
		if (!findSection(body, title)) missing.push(title);
	}
	return missing;
}

/** Raw body of the review section, when it has non-whitespace text. */
export function proposalReviewNotes(body: MarkdownBody): string | undefined {
	const section = findSection(body, PROPOSAL_REVIEW_SECTION);
	if (!section) return undefined;
	if (section.body.trim().length === 0) return undefined;
	return section.body;
}
