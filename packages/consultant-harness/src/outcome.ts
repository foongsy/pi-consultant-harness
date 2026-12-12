/**
 * What a consultant slash command asks the extension to show or select.
 * Selection goes through the active-context rules so the session entry and status bar stay in sync.
 */

/** A message, or a request to select a client or opportunity that was just written. */
export type CommandOutcome =
	| { kind: "show"; message: string; level: "info" | "warning" | "error" }
	| { kind: "select-client"; slug: string; message: string }
	| { kind: "select-opportunity"; slug: string; message: string };
