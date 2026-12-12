/**
 * Consultant harness: the preloaded `/consultant-status` extension, plus the local
 * workspace of clients, opportunities, and proposals.
 */

export type {
	ActionItem,
	ActionItemStatus,
	ClientDocument,
	Influence,
	MeetingKind,
	MeetingLog,
	Stakeholder,
	Stance,
} from "./client.ts";
export {
	ACTION_ITEM_STATUSES,
	INFLUENCE_LEVELS,
	MEETING_KINDS,
	parseClient,
	STANCES,
	serializeClient,
} from "./client.ts";
export type { ActiveContextState, ContextCommand, ContextCompletion, WorkspaceCommand } from "./context.ts";
export {
	CONSULTANT_CONTEXT_EMPTY_STATUS,
	CONSULTANT_CONTEXT_ENTRY,
	contextFromEntries,
	contextStatusText,
	renderActiveContext,
} from "./context.ts";
export type { RecordKind, WorkspaceRecord, WriteOptions, WriteResult } from "./document.ts";
export {
	listRecordFiles,
	mapRecord,
	parseRecord,
	RECORD_DIRECTORIES,
	readRecordFile,
	recordRelativePath,
	serializeRecord,
	writeRecordFile,
} from "./document.ts";
export type {
	ConsultantBeforeAgentEvent,
	ConsultantCommandContext,
	ConsultantExtensionApi,
	ConsultantExtensionContext,
	ConsultantSessionStartEvent,
	ConsultantSessionTreeEvent,
} from "./extension.ts";
export {
	CONSULTANT_CONTEXT_COMMAND,
	CONSULTANT_EXTENSION_NAME,
	CONSULTANT_STATUS_COMMAND,
	CONSULTANT_STATUS_ENTRY,
	CONSULTANT_STATUS_KEY,
	CONSULTANT_STATUS_MESSAGE,
	CONSULTANT_STATUS_TEXT,
	CONSULTANT_WORKSPACE_COMMAND,
	createConsultantExtension,
} from "./extension.ts";
export type { MarkdownBody, MarkdownSection } from "./markdown.ts";
export {
	composeMarkdown,
	findSection,
	parseMarkdownBody,
	serializeMarkdownBody,
	splitFrontmatter,
	upsertSection,
} from "./markdown.ts";
export type {
	MeddpiccAssessment,
	MeddpiccElement,
	MeddpiccField,
	MeddpiccGap,
	MeddpiccStatus,
	OpportunityDocument,
	OpportunityStage,
} from "./opportunity.ts";
export {
	listMeddpiccGaps,
	MEDDPICC_ELEMENTS,
	MEDDPICC_STATUSES,
	meddpiccField,
	OPPORTUNITY_STAGES,
	parseOpportunity,
	serializeOpportunity,
} from "./opportunity.ts";
export type { ProposalDocument, ProposalSectionTitle, ProposalStatus } from "./proposal.ts";
export {
	listMissingProposalSections,
	PROPOSAL_REVIEW_SECTION,
	PROPOSAL_SECTIONS,
	PROPOSAL_STATUSES,
	parseProposal,
	proposalReviewNotes,
	serializeProposal,
} from "./proposal.ts";
export type { FieldIssue, Result } from "./result.ts";
export type { SeedFile } from "./seed.ts";
export { listSeedFiles, readSeedFile } from "./seed.ts";
export type { SourceMeta } from "./source.ts";
export type { ContextRecord } from "./turn-context.ts";
export { CONSULTANT_CONTEXT_SECTION, renderTurnContext, TURN_CONTEXT_CHAR_LIMIT } from "./turn-context.ts";
export type { ScaffoldOptions, ScaffoldReport, WorkspaceDirectory } from "./workspace.ts";
export { loadSeedDataset, scaffoldWorkspace, WORKSPACE_DIRECTORIES } from "./workspace.ts";
export type { YamlEntry, YamlNode } from "./yaml.ts";
export { parseYaml, stringifyYaml } from "./yaml.ts";
