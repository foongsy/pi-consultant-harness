import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import {
	CONSULTANT_EXTENSION_NAME,
	CONSULTANT_STATUS_COMMAND,
	CONSULTANT_STATUS_ENTRY,
	CONSULTANT_STATUS_KEY,
	CONSULTANT_STATUS_MESSAGE,
	CONSULTANT_STATUS_TEXT,
} from "@earendil-works/pi-consultant-harness";
import { describe, expect, it, vi } from "vitest";
import type { ExtensionMode, InlineExtension } from "../src/core/extensions/types.ts";
import { DefaultResourceLoader } from "../src/core/resource-loader.ts";
import { builtInExtensions } from "../src/extensions/index.ts";
import { createHarness, createTestUiContext, getAssistantTexts } from "./suite/harness.ts";

function consultantExtension(): InlineExtension {
	const extension = builtInExtensions.find(
		(candidate) => typeof candidate !== "function" && candidate.name === CONSULTANT_EXTENSION_NAME,
	);
	if (extension === undefined || typeof extension === "function") {
		throw new Error(`built-in extension ${CONSULTANT_EXTENSION_NAME} is not registered`);
	}
	return extension;
}

const modeCases: Array<{ mode: ExtensionMode; hasUI: boolean }> = [
	{ mode: "print", hasUI: false },
	{ mode: "json", hasUI: false },
	{ mode: "rpc", hasUI: true },
	{ mode: "tui", hasUI: true },
];

describe("preloaded consultant harness", () => {
	it("loads with the other built-ins and registers /consultant-status", async () => {
		const tempDir = join(tmpdir(), `consultant-harness-${Date.now()}-${Math.random().toString(36).slice(2)}`);
		const cwd = join(tempDir, "project");
		const agentDir = join(tempDir, "agent");
		mkdirSync(cwd, { recursive: true });
		mkdirSync(agentDir, { recursive: true });
		try {
			const loader = new DefaultResourceLoader({
				cwd,
				agentDir,
				extensionFactories: builtInExtensions,
				noSkills: true,
				noPromptTemplates: true,
				noThemes: true,
				noContextFiles: true,
			});
			await loader.reload();

			const expected = builtInExtensions.flatMap((extension) =>
				typeof extension === "function" ? [] : [`builtin:${extension.name}`],
			);
			expect(loader.getExtensions().errors).toEqual([]);
			expect(
				loader
					.getExtensions()
					.extensions.map((extension) => extension.path)
					.sort(),
			).toEqual(expected.sort());
			const loaded = loader
				.getExtensions()
				.extensions.find((extension) => extension.path === `builtin:${CONSULTANT_EXTENSION_NAME}`);
			expect(loaded?.commands.get(CONSULTANT_STATUS_COMMAND)?.description).toBe(
				"Show whether the consultant harness is loaded",
			);
		} finally {
			rmSync(tempDir, { recursive: true, force: true });
		}
	});

	it.each(modeCases)("runs /consultant-status in $mode (hasUI=$hasUI)", async ({ mode, hasUI }) => {
		const harness = await createHarness({ extensionFactories: [consultantExtension()] });
		const notify = vi.fn();
		const setStatus = vi.fn();
		const errors: string[] = [];
		try {
			harness.setResponses([fauxAssistantMessage("model-should-not-run")]);
			await harness.session.bindExtensions({
				mode,
				...(hasUI ? { uiContext: createTestUiContext({ notify, setStatus }) } : {}),
				onError: (error) => {
					errors.push(`${error.extensionPath}: ${error.error}`);
				},
			});

			await harness.session.prompt(`/${CONSULTANT_STATUS_COMMAND}`);

			const recorded = harness.sessionManager.getEntries().flatMap((entry) => {
				if (entry.type !== "custom" || entry.customType !== CONSULTANT_STATUS_ENTRY) return [];
				return [entry.data];
			});
			expect(errors).toEqual([]);
			expect(getAssistantTexts(harness)).toEqual([]);
			expect(recorded).toEqual([{ loaded: true, mode }]);
			if (hasUI) {
				expect(setStatus).toHaveBeenCalledWith(CONSULTANT_STATUS_KEY, CONSULTANT_STATUS_TEXT);
				expect(notify).toHaveBeenCalledWith(CONSULTANT_STATUS_MESSAGE, "info");
			} else {
				expect(setStatus).not.toHaveBeenCalled();
				expect(notify).not.toHaveBeenCalled();
			}
		} finally {
			harness.cleanup();
		}
	});
});
