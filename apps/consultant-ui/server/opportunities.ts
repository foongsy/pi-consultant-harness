/**
 * Opportunity, MEDDPICC, and pipeline requests.
 * Writes go through `runOpportunityCommand` in the consultant harness. The pipeline
 * view is `runPipelineCommand`. This module does not import the coding agent and
 * does not call a model.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	type CommandOutcome,
	formatOpportunityValue,
	MEDDPICC_ELEMENTS,
	MEDDPICC_STATUSES,
	type MeddpiccElement,
	type MeddpiccReadiness,
	type MeddpiccStatus,
	meddpiccDiscoveryQuestion,
	meddpiccElementLabel,
	meddpiccField,
	type OpportunityDocument,
	type OpportunityStage,
	readRecordFile,
	recordRelativePath,
	runOpportunityCommand,
	runPipelineCommand,
	scoreMeddpicc,
} from "@earendil-works/pi-consultant-harness";

/** One MEDDPICC element as the qualification screen shows it. */
export interface QualificationElementView {
	element: MeddpiccElement;
	label: string;
	status: MeddpiccStatus | "absent";
	score: number;
	evidence: string;
	gaps: string[];
	reason?: "absent" | "missing" | "weak" | "unknown";
	question?: string;
}

/** Scores, readiness, and the eight elements for one opportunity. */
export interface QualificationView {
	id: string;
	title: string;
	clientId: string;
	stage: OpportunityStage;
	value: string;
	close: string;
	total: number;
	maximum: number;
	percent: number;
	readiness: MeddpiccReadiness;
	elements: QualificationElementView[];
}

/** JSON response for an opportunity or pipeline route. `modelCalled` is false because the harness writes the file. */
export interface OpportunityApiResponse {
	ok: boolean;
	level: "info" | "warning" | "error";
	message: string;
	path?: string;
	markdown?: string;
	qualification?: QualificationView;
	pipeline?: string;
	through: "harness";
	modelCalled: false;
}

/** A matched opportunity or pipeline route, or a path this module does not own. */
export type OpportunityDispatch =
	| { kind: "unmatched" }
	| { kind: "response"; status: number; body: OpportunityApiResponse };

interface CreateInput {
	slug: string;
	title?: string;
	client: string;
	stage?: string;
	value?: string;
	currency?: string;
	close?: string;
}

interface ElementInput {
	element: MeddpiccElement;
	status?: MeddpiccStatus;
	score?: number;
	evidence?: string;
	evidenceSet: boolean;
	gaps?: string[];
}

interface QualifyInput {
	elements: ElementInput[];
}

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const OPP_PATH = /^\/api\/opportunities\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/(qualify))?$/;

/** Run an opportunity or pipeline API call against `root`, or report that the path is not one of those routes. */
export function dispatchOpportunityRequest(
	root: string,
	method: string,
	path: string,
	body: unknown,
): OpportunityDispatch {
	if (method === "GET" && path === "/api/pipeline") return showPipeline(root);
	if (method === "POST" && path === "/api/opportunities") {
		const parsed = parseCreate(body);
		if (!parsed.ok) return failure(parsed.message);
		return createOpportunity(root, parsed.value);
	}
	if (path === "/api/opportunities") return failure("Pass an opportunity slug.");
	if (!path.startsWith("/api/opportunities/")) return { kind: "unmatched" };
	const match = OPP_PATH.exec(path);
	if (!match) return failure("Opportunity slug must be lowercase letters, numbers, and single hyphens.");
	const slug = match[1] ?? "";
	if (slug.length > 80) return failure("Opportunity slug must be at most 80 characters.");
	const action = match[2];
	if (method === "GET" && action === undefined) return readOpportunity(root, slug);
	if (method === "POST" && action === "qualify") {
		const parsed = parseQualify(body);
		if (!parsed.ok) return failure(parsed.message);
		return qualifyOpportunity(root, slug, parsed.value);
	}
	return { kind: "unmatched" };
}

function createOpportunity(root: string, input: CreateInput): OpportunityDispatch {
	const args = ["new", quoteArg(input.slug), "--client", quoteArg(input.client)];
	pushFlag(args, "title", input.title);
	pushFlag(args, "stage", input.stage);
	pushFlag(args, "value", input.value);
	pushFlag(args, "currency", input.currency);
	pushFlag(args, "close", input.close);
	return finish(root, input.slug, runOpportunityCommand(root, {}, args.join(" ")), []);
}

function qualifyOpportunity(root: string, slug: string, input: QualifyInput): OpportunityDispatch {
	const args = ["qualify", quoteArg(slug)];
	const warnings: string[] = [];
	for (const element of input.elements) {
		if (element.status !== undefined || element.score !== undefined || element.evidenceSet) {
			args.push("--set", quoteArg(setFlag(element)));
		}
		if (element.gaps === undefined) continue;
		if (element.gaps.length === 0) {
			warnings.push(`${element.element} gaps were left in place. /opp qualify cannot clear a gap list.`);
			continue;
		}
		for (const gap of element.gaps) args.push("--gap", quoteArg(`${element.element}|${gap}`));
	}
	const outcome = runOpportunityCommand(root, {}, args.join(" "));
	return finish(root, slug, outcome, commandSucceeded(outcome) ? warnings : []);
}

function showPipeline(root: string): OpportunityDispatch {
	const outcome = runPipelineCommand(root, "");
	const level = outcomeLevel(outcome);
	return {
		kind: "response",
		status: level === "info" ? 200 : 400,
		body: {
			ok: level === "info",
			level,
			message: outcome.message,
			pipeline: outcome.message,
			through: "harness",
			modelCalled: false,
		},
	};
}

function readOpportunity(root: string, slug: string): OpportunityDispatch {
	const relative = recordRelativePath("opportunity", slug);
	if (relative === undefined) return failure(`${slug} must be a lowercase slug.`);
	const record = readRecordFile(root, relative);
	if (!record.ok) return failure(issueMessage(record.issues, `Could not read ${relative}.`));
	if (record.value.kind !== "opportunity") return failure(`${relative} is not an opportunity.`);
	const markdown = readMarkdown(root, relative);
	const body: OpportunityApiResponse = {
		ok: true,
		level: "info",
		message: `Read ${relative}.`,
		path: relative,
		qualification: qualificationView(record.value),
		through: "harness",
		modelCalled: false,
	};
	if (markdown !== undefined) body.markdown = markdown;
	return { kind: "response", status: 200, body };
}

function finish(
	root: string,
	slug: string,
	outcome: CommandOutcome,
	warnings: readonly string[],
): OpportunityDispatch {
	const ok = commandSucceeded(outcome);
	const relative = recordRelativePath("opportunity", slug);
	const markdown = ok && relative !== undefined ? readMarkdown(root, relative) : undefined;
	const record = relative !== undefined && markdown !== undefined ? readRecordFile(root, relative) : undefined;
	const body: OpportunityApiResponse = {
		ok,
		level: outcomeLevel(outcome),
		message: warnings.length === 0 ? outcome.message : `${outcome.message}\n${warnings.join("\n")}`,
		through: "harness",
		modelCalled: false,
	};
	if (relative !== undefined && markdown !== undefined) {
		body.path = relative;
		body.markdown = markdown;
	}
	if (record !== undefined && record.ok && record.value.kind === "opportunity") {
		body.qualification = qualificationView(record.value);
	}
	return { kind: "response", status: ok ? 200 : 400, body };
}

function qualificationView(document: OpportunityDocument): QualificationView {
	const report = scoreMeddpicc(document.meddpicc);
	const elements: QualificationElementView[] = [];
	for (const scored of report.elements) {
		const field = meddpiccField(document.meddpicc, scored.element);
		const element: QualificationElementView = {
			element: scored.element,
			label: meddpiccElementLabel(scored.element),
			status: scored.status,
			score: scored.score,
			evidence: field?.evidence ?? "",
			gaps: field?.gaps ? [...field.gaps] : [],
		};
		for (const gap of report.gaps) {
			if (gap.element !== scored.element) continue;
			element.reason = gap.reason;
			element.question = meddpiccDiscoveryQuestion(gap.element, gap.reason);
			break;
		}
		elements.push(element);
	}
	return {
		id: document.id,
		title: document.title,
		clientId: document.clientId,
		stage: document.stage,
		value: formatOpportunityValue(document),
		close: document.targetClose ?? "",
		total: report.total,
		maximum: report.maximum,
		percent: report.percent,
		readiness: report.readiness,
		elements,
	};
}

function setFlag(element: ElementInput): string {
	const status = element.status ?? "";
	const score = element.score === undefined ? "" : String(element.score);
	if (!element.evidenceSet) return [element.element, status, score].join("|");
	return [element.element, status, score, element.evidence ?? ""].join("|");
}

function commandSucceeded(outcome: CommandOutcome): boolean {
	switch (outcome.kind) {
		case "show":
			return outcome.level === "info";
		case "select-client":
		case "select-opportunity":
			return true;
	}
}

function outcomeLevel(outcome: CommandOutcome): "info" | "warning" | "error" {
	switch (outcome.kind) {
		case "show":
			return outcome.level;
		case "select-client":
		case "select-opportunity":
			return "info";
	}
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

function failure(message: string): OpportunityDispatch {
	return {
		kind: "response",
		status: 400,
		body: { ok: false, level: "warning", message, through: "harness", modelCalled: false },
	};
}

function parseCreate(body: unknown): Parsed<CreateInput> {
	const record = asRecord(body);
	if (!record.ok) return record;
	const slug = requiredString(record.value, "slug");
	if (!slug.ok) return slug;
	const client = requiredString(record.value, "client");
	if (!client.ok) return client;
	const title = optionalString(record.value, "title");
	if (!title.ok) return title;
	const stage = optionalString(record.value, "stage");
	if (!stage.ok) return stage;
	const value = optionalValue(record.value);
	if (!value.ok) return value;
	const currency = optionalString(record.value, "currency");
	if (!currency.ok) return currency;
	const close = optionalString(record.value, "close");
	if (!close.ok) return close;
	return {
		ok: true,
		value: {
			slug: slug.value,
			client: client.value,
			...(title.value !== undefined ? { title: title.value } : {}),
			...(stage.value !== undefined ? { stage: stage.value } : {}),
			...(value.value !== undefined ? { value: value.value } : {}),
			...(currency.value !== undefined ? { currency: currency.value } : {}),
			...(close.value !== undefined ? { close: close.value } : {}),
		},
	};
}

function parseQualify(body: unknown): Parsed<QualifyInput> {
	if (body === undefined) return { ok: true, value: { elements: [] } };
	const record = asRecord(body);
	if (!record.ok) return record;
	if (record.value.elements === undefined) return { ok: true, value: { elements: [] } };
	if (!Array.isArray(record.value.elements)) return { ok: false, message: "elements must be a list." };
	const elements: ElementInput[] = [];
	const seen = new Set<MeddpiccElement>();
	for (const entry of record.value.elements) {
		const parsed = parseElement(entry);
		if (!parsed.ok) return parsed;
		if (seen.has(parsed.value.element)) {
			return { ok: false, message: `${parsed.value.element} was set more than once.` };
		}
		seen.add(parsed.value.element);
		elements.push(parsed.value);
	}
	return { ok: true, value: { elements } };
}

function parseElement(entry: unknown): Parsed<ElementInput> {
	const record = asRecord(entry);
	if (!record.ok) return { ok: false, message: "Each MEDDPICC element must be an object." };
	const name = requiredString(record.value, "element");
	if (!name.ok) return name;
	const element = asElement(name.value);
	if (!element) return { ok: false, message: `Unknown MEDDPICC element ${name.value}.` };
	const status = optionalEnum(record.value.status, "status", MEDDPICC_STATUSES);
	if (!status.ok) return status;
	const score = optionalScore(record.value.score);
	if (!score.ok) return score;
	const evidence = optionalEvidence(record.value);
	if (!evidence.ok) return evidence;
	const gaps = optionalGaps(record.value);
	if (!gaps.ok) return gaps;
	if (status.value === undefined && score.value === undefined && !evidence.value.set && gaps.value === undefined) {
		return { ok: false, message: `${element} needs a status, score, evidence, or gaps.` };
	}
	return {
		ok: true,
		value: {
			element,
			evidenceSet: evidence.value.set,
			...(status.value !== undefined ? { status: status.value } : {}),
			...(score.value !== undefined ? { score: score.value } : {}),
			...(evidence.value.text !== undefined ? { evidence: evidence.value.text } : {}),
			...(gaps.value !== undefined ? { gaps: gaps.value } : {}),
		},
	};
}

function optionalEvidence(record: Record<string, unknown>): Parsed<{ set: boolean; text?: string }> {
	if (!Object.hasOwn(record, "evidence")) return { ok: true, value: { set: false } };
	const evidence = record.evidence;
	if (typeof evidence !== "string") return { ok: false, message: "evidence must be a string." };
	return { ok: true, value: { set: true, text: evidence.trim() } };
}

function optionalGaps(record: Record<string, unknown>): Parsed<string[] | undefined> {
	if (!Object.hasOwn(record, "gaps")) return { ok: true, value: undefined };
	const gaps = record.gaps;
	if (!Array.isArray(gaps)) return { ok: false, message: "gaps must be a list." };
	const texts: string[] = [];
	for (const gap of gaps) {
		if (typeof gap !== "string") return { ok: false, message: "gaps must be strings." };
		const trimmed = gap.trim();
		if (trimmed.length > 0) texts.push(trimmed);
	}
	return { ok: true, value: texts };
}

function optionalScore(value: unknown): Parsed<number | undefined> {
	if (value === undefined) return { ok: true, value: undefined };
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 5) {
		return { ok: false, message: "score must be an integer from 0 to 5." };
	}
	return { ok: true, value };
}

function optionalValue(record: Record<string, unknown>): Parsed<string | undefined> {
	const value = record.value;
	if (value === undefined || value === "") return { ok: true, value: undefined };
	if (typeof value === "number") {
		if (!Number.isFinite(value) || value < 0) return { ok: false, message: "value must be a non-negative number." };
		return { ok: true, value: String(value) };
	}
	if (typeof value !== "string") return { ok: false, message: "value must be a number." };
	const trimmed = value.trim();
	return { ok: true, value: trimmed.length === 0 ? undefined : trimmed };
}

function asElement(value: string): MeddpiccElement | undefined {
	for (const element of MEDDPICC_ELEMENTS) if (element === value) return element;
	return undefined;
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

function optionalEnum<T extends string>(value: unknown, label: string, allowed: readonly T[]): Parsed<T | undefined> {
	if (value === undefined || value === "") return { ok: true, value: undefined };
	if (typeof value !== "string") return { ok: false, message: `${label} must be a string.` };
	for (const item of allowed) {
		if (item === value) return { ok: true, value: item };
	}
	return { ok: false, message: `${label} must be one of ${allowed.join(", ")}.` };
}

function pushFlag(args: string[], name: string, value: string | undefined): void {
	if (value === undefined) return;
	args.push(`--${name}`, quoteArg(value));
}

function quoteArg(value: string): string {
	return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}
