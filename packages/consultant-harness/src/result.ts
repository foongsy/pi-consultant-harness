/** A single schema or frontmatter problem. `path` is a dotted field path such as `stakeholders[0].influence`. */
export interface FieldIssue {
	path: string;
	message: string;
}

/** Success or a list of field issues. Parsers do not throw for bad user files. */
export type Result<T> = { ok: true; value: T } | { ok: false; issues: FieldIssue[] };

/** Append one issue. */
export function pushIssue(issues: FieldIssue[], path: string, message: string): void {
	issues.push({ path, message });
}
