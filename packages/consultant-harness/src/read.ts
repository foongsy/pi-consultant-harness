/** Shared frontmatter read for the three record parsers. */

import { splitFrontmatter } from "./markdown.ts";
import type { Result } from "./result.ts";
import { parseYaml, type YamlEntry } from "./yaml.ts";

/** Frontmatter mapping plus the markdown body that follows it. */
export function readFrontmatter(markdown: string): Result<{ entries: YamlEntry[]; body: string }> {
	const split = splitFrontmatter(markdown);
	if (!split.ok) return split;
	if (split.value.yaml === undefined) {
		return { ok: false, issues: [{ path: "frontmatter", message: "missing frontmatter" }] };
	}
	const yaml = parseYaml(split.value.yaml);
	if (!yaml.ok) return yaml;
	if (yaml.value.kind !== "mapping") {
		return { ok: false, issues: [{ path: "frontmatter", message: "frontmatter must be a mapping" }] };
	}
	return { ok: true, value: { entries: yaml.value.entries, body: split.value.body } };
}
