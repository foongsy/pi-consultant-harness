import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dispatchClientRequest } from "./clients.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(): string {
	const root = mkdtempSync(join(tmpdir(), "consultant-ui-client-"));
	roots.push(root);
	return root;
}

const createBody = {
	slug: "northwind",
	name: "Northwind Transit",
	industry: "Transit",
	website: "https://northwind.example",
	context: "Regional rail operator",
	stakeholders: [
		{
			name: "Mina Cho",
			role: "COO",
			influence: "high",
			stance: "champion",
			notes: "Owns the operating case",
		},
	],
};

describe("client routes", () => {
	it("creates a client, logs a discovery note, and generates a brief without a model", () => {
		const root = workspace();
		const created = dispatchClientRequest(root, "POST", "/api/clients", createBody);
		expect(created.kind).toBe("response");
		if (created.kind !== "response") return;
		expect(created.status).toBe(200);
		expect(created.body.ok).toBe(true);
		expect(created.body.through).toBe("harness");
		expect(created.body.modelCalled).toBe(false);
		expect(created.body.path).toBe("clients/northwind.md");
		expect(created.body.markdown).toContain("name: Mina Cho");
		expect(created.body.markdown).toContain("command:/client new");

		const logged = dispatchClientRequest(root, "POST", "/api/clients/northwind/log", {
			at: "2026-05-04T15:00:00Z",
			title: "Discovery call",
			kind: "call",
			attendees: ["Mina Cho"],
			notes: "Crew rostering still takes a weekend after each timetable change.",
			actions: [
				{
					text: "Send the rostering baseline",
					owner: "Mina Cho",
					due: "2026-05-11",
					status: "open",
				},
			],
		});
		expect(logged.kind).toBe("response");
		if (logged.kind !== "response") return;
		expect(logged.body.modelCalled).toBe(false);
		expect(logged.body.markdown).toContain("title: Discovery call");
		expect(logged.body.markdown).toContain("text: Send the rostering baseline");
		expect(logged.body.markdown).toContain("status: open");

		const brief = dispatchClientRequest(root, "POST", "/api/clients/northwind/brief", {});
		expect(brief.kind).toBe("response");
		if (brief.kind !== "response") return;
		expect(brief.body.modelCalled).toBe(false);
		expect(brief.body.brief).toContain("Brief: Northwind Transit (northwind)");
		expect(brief.body.brief).toContain("Mina Cho, COO (high, champion)");
		expect(brief.body.brief).toContain("Send the rostering baseline");

		const file = readFileSync(join(root, "clients", "northwind.md"), "utf8");
		expect(file).toBe(logged.body.markdown);
	});

	it("rejects a second create and a stakeholder field that contains a pipe", () => {
		const root = workspace();
		dispatchClientRequest(root, "POST", "/api/clients", createBody);
		const again = dispatchClientRequest(root, "POST", "/api/clients", createBody);
		expect(again.kind).toBe("response");
		if (again.kind !== "response") return;
		expect(again.status).toBe(400);
		expect(again.body.ok).toBe(false);
		expect(again.body.modelCalled).toBe(false);
		expect(again.body.markdown).toBeUndefined();

		const piped = dispatchClientRequest(root, "POST", "/api/clients", {
			slug: "other",
			stakeholders: [{ name: "A|B", role: "COO" }],
		});
		expect(piped.kind).toBe("response");
		if (piped.kind !== "response") return;
		expect(piped.body.ok).toBe(false);
		expect(existsSync(join(root, "clients", "other.md"))).toBe(false);
	});

	it("lists clients without calling a model", () => {
		const root = workspace();
		const empty = dispatchClientRequest(root, "GET", "/api/clients", undefined);
		expect(empty.kind).toBe("response");
		if (empty.kind !== "response") return;
		expect(empty.body.modelCalled).toBe(false);
		expect(empty.body.clients).toEqual([]);

		dispatchClientRequest(root, "POST", "/api/clients", createBody);
		const listed = dispatchClientRequest(root, "GET", "/api/clients", undefined);
		expect(listed.kind).toBe("response");
		if (listed.kind !== "response") return;
		expect(listed.body.through).toBe("harness");
		expect(listed.body.modelCalled).toBe(false);
		expect(listed.body.clients).toEqual([{ slug: "northwind", name: "Northwind Transit" }]);
	});

	it("keeps the client writer off the coding agent", () => {
		const clients = readFileSync(new URL("./clients.ts", import.meta.url), "utf8");
		expect(clients.includes("@earendil-works/pi-coding-agent")).toBe(false);
		expect(clients.includes(".prompt(")).toBe(false);
		expect(clients.includes("runClientCommand")).toBe(true);
		const server = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
		const route = server.slice(server.indexOf('path.startsWith("/api/clients")'), server.indexOf("vite.middlewares"));
		expect(route.includes("dispatchClientRequest")).toBe(true);
		expect(route.includes("session.")).toBe(false);
	});
});
