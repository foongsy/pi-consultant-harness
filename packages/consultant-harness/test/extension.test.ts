import { describe, expect, it, vi } from "vitest";
import {
	CONSULTANT_CLIENT_COMMAND,
	CONSULTANT_CONTEXT_COMMAND,
	CONSULTANT_OPP_COMMAND,
	CONSULTANT_PIPELINE_COMMAND,
	CONSULTANT_PROPOSAL_COMMAND,
	CONSULTANT_STATUS_COMMAND,
	CONSULTANT_STATUS_ENTRY,
	CONSULTANT_STATUS_KEY,
	CONSULTANT_STATUS_MESSAGE,
	CONSULTANT_STATUS_TEXT,
	CONSULTANT_WORKSPACE_COMMAND,
	type ConsultantCommandContext,
	type ConsultantExtensionApi,
	createConsultantExtension,
} from "../src/index.ts";

const modes = ["print", "json", "rpc", "tui"] as const;

function register(): {
	handler: (args: string, ctx: ConsultantCommandContext) => Promise<void>;
	entries: Array<{ customType: string; data?: unknown }>;
} {
	const entries: Array<{ customType: string; data?: unknown }> = [];
	let handler: ((args: string, ctx: ConsultantCommandContext) => Promise<void>) | undefined;
	const pi: ConsultantExtensionApi = {
		registerCommand(name, options) {
			if (name === CONSULTANT_STATUS_COMMAND) handler = options.handler;
		},
		appendEntry(customType, data) {
			entries.push({ customType, data });
		},
		on() {
			return () => {};
		},
	};
	createConsultantExtension()(pi);
	if (!handler) throw new Error("consultant-status was not registered");
	return { handler, entries };
}

describe("consultant harness smoke command", () => {
	it("registers /consultant-status", () => {
		const entries: string[] = [];
		const pi: ConsultantExtensionApi = {
			registerCommand(name) {
				entries.push(name);
			},
			appendEntry() {},
			on() {
				return () => {};
			},
		};
		createConsultantExtension()(pi);
		expect(entries).toEqual([
			CONSULTANT_STATUS_COMMAND,
			CONSULTANT_CONTEXT_COMMAND,
			CONSULTANT_WORKSPACE_COMMAND,
			CONSULTANT_CLIENT_COMMAND,
			CONSULTANT_OPP_COMMAND,
			CONSULTANT_PIPELINE_COMMAND,
			CONSULTANT_PROPOSAL_COMMAND,
		]);
	});

	it.each(modes)("records a session entry in %s mode and skips UI when hasUI is false", async (mode) => {
		const { handler, entries } = register();
		const ctx: ConsultantCommandContext = {
			hasUI: false,
			mode,
			cwd: "/tmp/consultant-status",
			ui: {
				notify() {
					throw new Error("notify must not run without a UI");
				},
				setStatus() {
					throw new Error("setStatus must not run without a UI");
				},
			},
		};

		await handler("", ctx);

		expect(entries).toEqual([{ customType: CONSULTANT_STATUS_ENTRY, data: { loaded: true, mode } }]);
	});

	it.each(modes)("sets status and notifies in %s mode when hasUI is true", async (mode) => {
		const { handler, entries } = register();
		const notify = vi.fn();
		const setStatus = vi.fn();
		const ctx: ConsultantCommandContext = {
			hasUI: true,
			mode,
			cwd: "/tmp/consultant-status",
			ui: { notify, setStatus },
		};

		await handler("", ctx);

		expect(entries).toEqual([{ customType: CONSULTANT_STATUS_ENTRY, data: { loaded: true, mode } }]);
		expect(setStatus).toHaveBeenCalledWith(CONSULTANT_STATUS_KEY, CONSULTANT_STATUS_TEXT);
		expect(notify).toHaveBeenCalledWith(CONSULTANT_STATUS_MESSAGE, "info");
	});
});
