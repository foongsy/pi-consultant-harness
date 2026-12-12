import { describe, expect, it } from "vitest";
import { parseYaml, stringifyYaml, type YamlNode } from "../src/yaml.ts";

function roundTrip(source: string): YamlNode {
	const parsed = parseYaml(source);
	expect(parsed.ok).toBe(true);
	if (!parsed.ok) throw new Error("unreachable");
	const again = parseYaml(stringifyYaml(parsed.value));
	expect(again).toEqual(parsed);
	return parsed.value;
}

describe("yaml subset", () => {
	it("parses an empty document as an empty mapping", () => {
		expect(parseYaml("")).toEqual({ ok: true, value: { kind: "mapping", entries: [] } });
		expect(parseYaml("# only a comment\n")).toEqual({ ok: true, value: { kind: "mapping", entries: [] } });
	});

	it("round-trips mappings, sequences, scalars, and unknown keys", () => {
		const value = roundTrip(`
kind: client
id: acme
count: 2
price: 1.5
open: true
closed: false
empty: null
website: https://acme.example
title: "Q3: Renewal"
note: 'it''s fine'
tags: [alpha, "beta", 3]
owner: {}
stakeholders:
  - name: Ada
    role: CTO
    email: ada@acme.example
  - name: Ben
    role: CFO
`);
		expect(value.kind).toBe("mapping");
	});

	it("keeps literal and folded block scalars", () => {
		const literal = roundTrip("notes: |\n  one\n  two\n");
		expect(literal).toMatchObject({
			kind: "mapping",
			entries: [{ key: "notes", value: { kind: "string", value: "one\ntwo\n" } }],
		});
		const stripped = roundTrip("notes: |-\n  one\n  two\n");
		expect(stripped).toMatchObject({
			entries: [{ value: { kind: "string", value: "one\ntwo" } }],
		});
		const folded = roundTrip("notes: >\n  hello\n  world\n\n  next\n");
		expect(folded).toMatchObject({
			entries: [{ value: { kind: "string", value: "hello world\n\nnext\n" } }],
		});
	});

	it("rejects malformed documents", () => {
		expect(parseYaml("\tkey: value\n").ok).toBe(false);
		expect(parseYaml('key: "unterminated\n').ok).toBe(false);
		expect(parseYaml("id: a\nid: b\n").ok).toBe(false);
		expect(parseYaml("owner: {name: Ada}\n").ok).toBe(false);
		expect(parseYaml("items: [a, [b]]\n").ok).toBe(false);
		const duplicate = parseYaml("id: a\nid: b\n");
		expect(duplicate.ok).toBe(false);
		if (!duplicate.ok) expect(duplicate.issues[0]?.message).toContain("duplicate key id");
	});
});
