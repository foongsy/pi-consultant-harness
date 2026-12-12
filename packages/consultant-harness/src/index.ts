/**
 * Preloaded consultant harness. This file is the smoke-test extension only:
 * CRM, qualification, and proposals are later tasks.
 */

/** Built-in extension name. The CLI loads it as `builtin:consultant`. */
export const CONSULTANT_EXTENSION_NAME = "consultant";

/** Slash command that proves the harness loaded. Invoked as `/consultant-status`. */
export const CONSULTANT_STATUS_COMMAND = "consultant-status";

/** Footer status key set when a dialog-capable UI is available. */
export const CONSULTANT_STATUS_KEY = "consultant";

/** Footer status text set when a dialog-capable UI is available. */
export const CONSULTANT_STATUS_TEXT = "consultant harness";

/** Notification shown with the status when a dialog-capable UI is available. */
export const CONSULTANT_STATUS_MESSAGE = "Consultant harness is loaded.";

/**
 * Custom session entry written by `/consultant-status`.
 * Custom entries are kept in the session and are not sent to the model.
 */
export const CONSULTANT_STATUS_ENTRY = "consultant-status";

/**
 * The command context fields this harness reads.
 * `mode` is a string so a new host mode does not break the structural match with `ExtensionMode`.
 */
export interface ConsultantCommandContext {
	hasUI: boolean;
	mode: string;
	ui: {
		notify(message: string, type?: "info" | "warning" | "error"): void;
		setStatus(key: string, text: string | undefined): void;
	};
}

/** The extension API methods this harness calls. */
export interface ConsultantExtensionApi {
	registerCommand(
		name: string,
		options: {
			description?: string;
			handler: (args: string, ctx: ConsultantCommandContext) => Promise<void>;
		},
	): void;
	appendEntry(customType: string, data?: unknown): void;
}

/** Build the consultant extension factory. The host registers it as a built-in. */
export function createConsultantExtension(): (pi: ConsultantExtensionApi) => void {
	return (pi) => {
		pi.registerCommand(CONSULTANT_STATUS_COMMAND, {
			description: "Show whether the consultant harness is loaded",
			handler: async (_args, ctx) => {
				pi.appendEntry(CONSULTANT_STATUS_ENTRY, { loaded: true, mode: ctx.mode });
				if (!ctx.hasUI) return;
				ctx.ui.setStatus(CONSULTANT_STATUS_KEY, CONSULTANT_STATUS_TEXT);
				ctx.ui.notify(CONSULTANT_STATUS_MESSAGE, "info");
			},
		});
	};
}
