import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHostSession } from "./session.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("fork SDK session", () => {
	it("creates a session from this repo and loads the consultant commands", async () => {
		const root = mkdtempSync(join(tmpdir(), "consultant-ui-session-"));
		roots.push(root);
		const { session, report } = await createHostSession(root);
		try {
			expect(report.sessionCreated).toBe(true);
			expect(report.sdk.packageName).toBe("@earendil-works/pi-coding-agent");
			expect(report.sdk.packageRoot.endsWith(`${join("packages", "coding-agent")}`)).toBe(true);
			expect(report.consultant.extension).toBe("builtin:consultant");
			expect(report.consultant.loaded).toBe(true);
			expect(report.consultant.commands).toEqual(
				expect.arrayContaining(["consultant-status", "pipeline", "proposal", "client", "opp", "context", "workspace"]),
			);
			expect(session.sessionFile).toBeUndefined();
		} finally {
			session.dispose();
		}
	});
});
