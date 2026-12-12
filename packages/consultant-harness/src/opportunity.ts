/**
 * Opportunity records linked to a client, with consulting-adapted MEDDPICC.
 * An element that is absent, unknown, missing, or weak is a qualification gap.
 */

import {
	expectMapping,
	extraEntries,
	hasKey,
	optionalDateTime,
	optionalNumber,
	optionalString,
	optionalStringList,
	requiredEnum,
	requiredSlug,
	requiredString,
} from "./fields.ts";
import { composeMarkdown, type MarkdownBody, parseMarkdownBody, serializeMarkdownBody } from "./markdown.ts";
import { readFrontmatter } from "./read.ts";
import type { FieldIssue, Result } from "./result.ts";
import { pushIssue } from "./result.ts";
import { parseSource, type SourceMeta, sourceNode } from "./source.ts";
import { addExtra, addNode, addNumber, addString, stringListNode } from "./write.ts";
import { mappingValue, stringifyYaml, type YamlEntry, type YamlNode } from "./yaml.ts";

/** Pipeline stage for a consulting opportunity. */
export const OPPORTUNITY_STAGES = [
	"qualifying",
	"discovery",
	"proposal",
	"negotiation",
	"verbal",
	"won",
	"lost",
	"paused",
] as const;

/** MEDDPICC elements adapted for a consulting pursuit. */
export const MEDDPICC_ELEMENTS = [
	"metrics",
	"economicBuyer",
	"decisionCriteria",
	"decisionProcess",
	"paperProcess",
	"identifyPain",
	"champion",
	"competition",
] as const;

/** How well an element is evidenced. `partial` and `strong` are not gaps. */
export const MEDDPICC_STATUSES = ["unknown", "missing", "weak", "partial", "strong"] as const;

/** Opportunity stage. */
export type OpportunityStage = (typeof OPPORTUNITY_STAGES)[number];

/** One MEDDPICC element name. */
export type MeddpiccElement = (typeof MEDDPICC_ELEMENTS)[number];

/** Evidence status of one element. */
export type MeddpiccStatus = (typeof MEDDPICC_STATUSES)[number];

/** Status, score, evidence, and identified gaps for one element. */
export interface MeddpiccField {
	status: MeddpiccStatus;
	score?: number;
	evidence?: string;
	gaps?: string[];
	extra?: YamlEntry[];
}

/** The elements present on an opportunity. Missing keys were not assessed. */
export interface MeddpiccAssessment {
	metrics?: MeddpiccField;
	economicBuyer?: MeddpiccField;
	decisionCriteria?: MeddpiccField;
	decisionProcess?: MeddpiccField;
	paperProcess?: MeddpiccField;
	identifyPain?: MeddpiccField;
	champion?: MeddpiccField;
	competition?: MeddpiccField;
	extra?: YamlEntry[];
}

/** Why an element is not yet a reliable qualification signal. */
export interface MeddpiccGap {
	element: MeddpiccElement;
	reason: "absent" | "missing" | "weak" | "unknown";
}

/** An opportunity stored as Markdown with YAML frontmatter. */
export interface OpportunityDocument {
	kind: "opportunity";
	id: string;
	title: string;
	clientId: string;
	stage: OpportunityStage;
	estimatedValue?: number;
	currency?: string;
	targetClose?: string;
	meddpicc?: MeddpiccAssessment;
	source?: SourceMeta;
	extra?: YamlEntry[];
	body: MarkdownBody;
}

const OPPORTUNITY_KEYS = [
	"kind",
	"id",
	"title",
	"clientId",
	"stage",
	"estimatedValue",
	"currency",
	"targetClose",
	"meddpicc",
	"source",
];

const FIELD_KEYS = ["status", "score", "evidence", "gaps"];

/** Parse an opportunity markdown file. */
export function parseOpportunity(markdown: string): Result<OpportunityDocument> {
	const read = readFrontmatter(markdown);
	if (!read.ok) return read;
	const issues: FieldIssue[] = [];
	const entries = read.value.entries;
	const kind = requiredString(entries, "kind", "kind", issues);
	if (kind !== undefined && kind !== "opportunity") pushIssue(issues, "kind", "expected opportunity");
	const id = requiredSlug(entries, "id", "id", issues);
	const title = requiredString(entries, "title", "title", issues);
	const clientId = requiredSlug(entries, "clientId", "clientId", issues);
	const stage = requiredEnum(entries, "stage", "stage", OPPORTUNITY_STAGES, issues);
	const estimatedValue = readValue(entries, issues);
	const currency = readCurrency(entries, issues);
	const targetClose = optionalDateTime(entries, "targetClose", "targetClose", issues);
	const meddpicc = parseMeddpicc(entries, issues);
	const source = parseSource(entries, "source", issues);
	const extra = extraEntries(entries, OPPORTUNITY_KEYS);
	if (issues.length > 0 || id === undefined || title === undefined || clientId === undefined || stage === undefined) {
		return { ok: false, issues };
	}
	const document: OpportunityDocument = {
		kind: "opportunity",
		id,
		title,
		clientId,
		stage,
		body: parseMarkdownBody(read.value.body),
	};
	if (estimatedValue !== undefined) document.estimatedValue = estimatedValue;
	if (currency !== undefined) document.currency = currency;
	if (targetClose !== undefined) document.targetClose = targetClose;
	if (meddpicc !== undefined) document.meddpicc = meddpicc;
	if (source !== undefined) document.source = source;
	if (extra.length > 0) document.extra = extra;
	return { ok: true, value: document };
}

/** Serialize an opportunity. Absent MEDDPICC elements stay absent. */
export function serializeOpportunity(document: OpportunityDocument): string {
	const entries: YamlEntry[] = [];
	addString(entries, "kind", "opportunity");
	addString(entries, "id", document.id);
	addString(entries, "title", document.title);
	addString(entries, "clientId", document.clientId);
	addString(entries, "stage", document.stage);
	addNumber(entries, "estimatedValue", document.estimatedValue);
	addString(entries, "currency", document.currency);
	addString(entries, "targetClose", document.targetClose);
	if (document.meddpicc) addNode(entries, "meddpicc", meddpiccNode(document.meddpicc));
	addNode(entries, "source", sourceNode(document.source));
	addExtra(entries, document.extra, OPPORTUNITY_KEYS);
	return composeMarkdown(stringifyYaml({ kind: "mapping", entries }), serializeMarkdownBody(document.body));
}

/** Elements that are absent or not yet strong enough to trust. */
export function listMeddpiccGaps(assessment: MeddpiccAssessment | undefined): MeddpiccGap[] {
	const gaps: MeddpiccGap[] = [];
	for (const element of MEDDPICC_ELEMENTS) {
		const field = meddpiccField(assessment, element);
		if (field === undefined) {
			gaps.push({ element, reason: "absent" });
			continue;
		}
		if (field.status === "strong" || field.status === "partial") continue;
		gaps.push({ element, reason: field.status });
	}
	return gaps;
}

/** Copy `assessment` with one element set to `field`. Other elements stay as they were. */
export function withMeddpiccField(
	assessment: MeddpiccAssessment | undefined,
	element: MeddpiccElement,
	field: MeddpiccField,
): MeddpiccAssessment {
	const next: MeddpiccAssessment = {};
	for (const name of MEDDPICC_ELEMENTS) {
		const current = name === element ? field : meddpiccField(assessment, name);
		if (current) assignField(next, name, current);
	}
	if (assessment?.extra && assessment.extra.length > 0) next.extra = assessment.extra;
	return next;
}

/** `USD 1800000`, a bare number, a currency code, or `-` when neither is set. */
export function formatOpportunityValue(document: OpportunityDocument): string {
	if (document.estimatedValue === undefined) return document.currency ?? "-";
	if (document.currency === undefined) return String(document.estimatedValue);
	return `${document.currency} ${document.estimatedValue}`;
}

/** The field for one element, if it was assessed. */
export function meddpiccField(
	assessment: MeddpiccAssessment | undefined,
	element: MeddpiccElement,
): MeddpiccField | undefined {
	if (assessment === undefined) return undefined;
	switch (element) {
		case "metrics":
			return assessment.metrics;
		case "economicBuyer":
			return assessment.economicBuyer;
		case "decisionCriteria":
			return assessment.decisionCriteria;
		case "decisionProcess":
			return assessment.decisionProcess;
		case "paperProcess":
			return assessment.paperProcess;
		case "identifyPain":
			return assessment.identifyPain;
		case "champion":
			return assessment.champion;
		case "competition":
			return assessment.competition;
	}
}

function readValue(entries: readonly YamlEntry[], issues: FieldIssue[]): number | undefined {
	const value = optionalNumber(entries, "estimatedValue", "estimatedValue", issues);
	if (value === undefined) return undefined;
	if (value < 0) {
		pushIssue(issues, "estimatedValue", "expected a non-negative number");
		return undefined;
	}
	return value;
}

function readCurrency(entries: readonly YamlEntry[], issues: FieldIssue[]): string | undefined {
	const currency = optionalString(entries, "currency", "currency", issues);
	if (currency === undefined) return undefined;
	if (!/^[A-Z]{3}$/.test(currency)) {
		pushIssue(issues, "currency", "expected a 3-letter ISO currency code");
		return undefined;
	}
	return currency;
}

function parseMeddpicc(entries: readonly YamlEntry[], issues: FieldIssue[]): MeddpiccAssessment | undefined {
	if (!hasKey(entries, "meddpicc")) return undefined;
	const node = mappingValue(entries, "meddpicc");
	if (node?.kind === "null") {
		pushIssue(issues, "meddpicc", "expected a mapping");
		return undefined;
	}
	const fieldEntries = expectMapping(node, "meddpicc", issues);
	if (!fieldEntries) return undefined;
	const assessment: MeddpiccAssessment = {};
	for (const entry of fieldEntries) {
		const element = asElement(entry.key);
		if (!element) continue;
		const field = parseField(entry.value, `meddpicc.${element}`, issues);
		if (field) assignField(assessment, element, field);
	}
	const extra = extraEntries(fieldEntries, MEDDPICC_ELEMENTS);
	if (extra.length > 0) assessment.extra = extra;
	return assessment;
}

function parseField(node: YamlNode, path: string, issues: FieldIssue[]): MeddpiccField | undefined {
	const entries = expectMapping(node, path, issues);
	if (!entries) return undefined;
	const before = issues.length;
	const status = requiredEnum(entries, "status", `${path}.status`, MEDDPICC_STATUSES, issues);
	const score = readScore(entries, `${path}.score`, issues);
	const evidence = optionalString(entries, "evidence", `${path}.evidence`, issues);
	const gaps = optionalStringList(entries, "gaps", `${path}.gaps`, issues);
	if (issues.length !== before || status === undefined) return undefined;
	const field: MeddpiccField = { status };
	if (score !== undefined) field.score = score;
	if (evidence !== undefined) field.evidence = evidence;
	if (gaps !== undefined) field.gaps = gaps;
	const extra = extraEntries(entries, FIELD_KEYS);
	if (extra.length > 0) field.extra = extra;
	return field;
}

function readScore(entries: readonly YamlEntry[], path: string, issues: FieldIssue[]): number | undefined {
	const score = optionalNumber(entries, "score", path, issues);
	if (score === undefined) return undefined;
	if (!Number.isInteger(score) || score < 0 || score > 5) {
		pushIssue(issues, path, "expected an integer from 0 to 5");
		return undefined;
	}
	return score;
}

function asElement(key: string): MeddpiccElement | undefined {
	for (const element of MEDDPICC_ELEMENTS) {
		if (element === key) return element;
	}
	return undefined;
}

function assignField(assessment: MeddpiccAssessment, element: MeddpiccElement, field: MeddpiccField): void {
	switch (element) {
		case "metrics":
			assessment.metrics = field;
			return;
		case "economicBuyer":
			assessment.economicBuyer = field;
			return;
		case "decisionCriteria":
			assessment.decisionCriteria = field;
			return;
		case "decisionProcess":
			assessment.decisionProcess = field;
			return;
		case "paperProcess":
			assessment.paperProcess = field;
			return;
		case "identifyPain":
			assessment.identifyPain = field;
			return;
		case "champion":
			assessment.champion = field;
			return;
		case "competition":
			assessment.competition = field;
			return;
	}
}

function meddpiccNode(assessment: MeddpiccAssessment): YamlNode {
	const entries: YamlEntry[] = [];
	for (const element of MEDDPICC_ELEMENTS) {
		const field = meddpiccField(assessment, element);
		if (field) addNode(entries, element, fieldNode(field));
	}
	addExtra(entries, assessment.extra, MEDDPICC_ELEMENTS);
	return { kind: "mapping", entries };
}

function fieldNode(field: MeddpiccField): YamlNode {
	const entries: YamlEntry[] = [];
	addString(entries, "status", field.status);
	addNumber(entries, "score", field.score);
	addString(entries, "evidence", field.evidence);
	if (field.gaps) addNode(entries, "gaps", stringListNode(field.gaps));
	addExtra(entries, field.extra, FIELD_KEYS);
	return { kind: "mapping", entries };
}
