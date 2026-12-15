import { mkdirSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CONSULTANT_EXTENSION_NAME, createConsultantExtension } from "@earendil-works/pi-consultant-harness";
import {
	type AgentSession,
	type CreateAgentSessionOptions,
	createAgentSession,
	DefaultResourceLoader,
	SessionManager,
} from "@earendil-works/pi-coding-agent";

/** Proof that this process created a fork SDK session and loaded the consultant layer. */
export interface HostSessionReport {
	sessionCreated: true;
	sdk: {
		packageName: "@earendil-works/pi-coding-agent";
		resolved: string;
		packageRoot: string;
	};
	consultant: {
		extension: string;
		loaded: true;
		commands: string[];
	};
	model?: { provider: string; id: string };
	modelFallbackMessage?: string;
}

/** Optional model override. The running host leaves this unset and uses Pi's usual resolution. */
export interface HostSessionOptions {
	model?: CreateAgentSessionOptions["model"];
	modelRuntime?: CreateAgentSessionOptions["modelRuntime"];
}

/** Create an in-memory Pi session from this repo's SDK and load `builtin:consultant` on it. */
export async function createHostSession(
	workspace: string,
	options?: HostSessionOptions,
): Promise<{
	session: AgentSession;
	report: HostSessionReport;
}> {
	const agentDir = join(workspace, ".consultant-ui", "agent");
	mkdirSync(agentDir, { recursive: true });
	const resourceLoader = new DefaultResourceLoader({
		cwd: workspace,
		agentDir,
		extensionFactories: [
			{
				name: CONSULTANT_EXTENSION_NAME,
				factory: createConsultantExtension(),
				builtin: true,
			},
		],
	});
	await resourceLoader.reload();
	const { session, extensionsResult, modelFallbackMessage } = await createAgentSession({
		cwd: workspace,
		agentDir,
		resourceLoader,
		sessionManager: SessionManager.inMemory(workspace),
		noTools: "all",
		...(options?.model !== undefined ? { model: options.model } : {}),
		...(options?.modelRuntime !== undefined ? { modelRuntime: options.modelRuntime } : {}),
	});
	try {
		await session.bindExtensions({ mode: "rpc" });
	} catch (error) {
		session.dispose();
		throw error;
	}

	const extension = `builtin:${CONSULTANT_EXTENSION_NAME}`;
	const consultant = extensionsResult.extensions.find((item) => item.path === extension);
	if (!consultant) {
		const details = extensionsResult.errors.map((item) => `${item.path}: ${item.error}`).join("\n");
		session.dispose();
		throw new Error(details.length > 0 ? details : `Consultant extension ${extension} did not load.`);
	}

	const model = configuredModel(session.model);
	return {
		session,
		report: {
			sessionCreated: true,
			sdk: sdkLocation(),
			consultant: {
				extension,
				loaded: true,
				commands: [...consultant.commands.keys()].sort(),
			},
			...(model !== undefined ? { model } : {}),
			...(modelFallbackMessage !== undefined ? { modelFallbackMessage } : {}),
		},
	};
}

/**
 * The agent uses a placeholder `unknown/unknown` model when none was selected.
 * That is not a model the pane can call.
 */
function configuredModel(
	model: { provider: string; id: string } | undefined,
): { provider: string; id: string } | undefined {
	if (model === undefined || (model.provider === "unknown" && model.id === "unknown")) return undefined;
	return { provider: model.provider, id: model.id };
}

/** Where this process loaded `@earendil-works/pi-coding-agent` from. `packageRoot` is the repo package. */
function sdkLocation(): HostSessionReport["sdk"] {
	const resolved = import.meta.resolve("@earendil-works/pi-coding-agent");
	const path = fileURLToPath(resolved);
	const packageDir = `${sep}packages${sep}coding-agent`;
	const inPackage = path.indexOf(packageDir);
	if (inPackage !== -1) {
		return {
			packageName: "@earendil-works/pi-coding-agent",
			resolved,
			packageRoot: path.slice(0, inPackage + packageDir.length),
		};
	}
	const linked = `${sep}node_modules${sep}@earendil-works${sep}pi-coding-agent`;
	const linkAt = path.indexOf(linked);
	const packageRoot =
		linkAt === -1 ? path : realpathSync(path.slice(0, linkAt + linked.length));
	return {
		packageName: "@earendil-works/pi-coding-agent",
		resolved,
		packageRoot,
	};
}
