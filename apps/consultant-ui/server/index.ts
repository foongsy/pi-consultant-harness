import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import {
	createAssistantHost,
	type AssistantContextResult,
	parseAssistantPrompt,
	parseAssistantSelection,
} from "./assistant.ts";
import { type ClientApiResponse, dispatchClientRequest } from "./clients.ts";
import { encodeAssistantSse } from "./events.ts";
import { dispatchOpportunityRequest, type OpportunityApiResponse } from "./opportunities.ts";
import { dispatchProposalRequest, type ProposalApiResponse } from "./proposals.ts";
import { createHostSession, type HostSessionReport } from "./session.ts";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.env.PORT ?? "5180");
const host = "127.0.0.1";
const workspace = process.env.CONSULTANT_WORKSPACE ?? process.cwd();

const { session, report } = await createHostSession(workspace);
const assistant = createAssistantHost(session);
console.log(`session created from ${report.sdk.resolved}`);
console.log(`sdk package root ${report.sdk.packageRoot}`);
console.log(`consultant layer ${report.consultant.extension} loaded`);
console.log(`commands: ${report.consultant.commands.join(", ")}`);

const vite = await createViteServer({
	root: appRoot,
	configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
	server: { middlewareMode: true },
	appType: "spa",
});

const server = createServer((request, response) => {
	void route(request, response).catch((error: unknown) => {
		if (response.headersSent) return;
		const message = error instanceof Error ? error.message : "The request could not be read.";
		sendJson(response, { ok: false, level: "warning", message, through: "harness", modelCalled: false }, 400);
	});
});

async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
	const path = request.url?.split("?")[0] ?? "/";
	if (path === "/api/session" && request.method === "GET") {
		sendJson(response, report);
		return;
	}
	if (path === "/api/assistant/context" && request.method === "GET") {
		const body = await assistant.run(() => Promise.resolve(assistant.readContext()));
		sendJson(response, body, body.ok ? 200 : 400);
		return;
	}
	if (path === "/api/assistant/context" && request.method === "POST") {
		// `destroyed` is true after the body is consumed, including a request the client
		// did not cancel. `aborted` is the client disconnect.
		const clientGone = watchClientAbort(request);
		const selection = parseAssistantSelection(await readJsonBody(request));
		const body = await assistant.run(() =>
			clientGone() ? Promise.resolve(assistant.readContext()) : assistant.syncContext(selection),
		);
		if (!clientGone()) sendJson(response, body, body.ok ? 200 : 400);
		return;
	}
	if (path === "/api/assistant" && request.method === "POST") {
		const prompt = parseAssistantPrompt(await readJsonBody(request));
		await streamAssistant(request, response, prompt.text, prompt.selection);
		return;
	}
	if (path.startsWith("/api/clients")) {
		const body = request.method === "GET" || request.method === "HEAD" ? undefined : await readJsonBody(request);
		const result = dispatchClientRequest(workspace, request.method ?? "GET", path, body);
		if (result.kind === "unmatched") {
			response.statusCode = 404;
			response.end("Not found");
			return;
		}
		sendJson(response, result.body, result.status);
		return;
	}
	if (path.startsWith("/api/opportunities") || path === "/api/pipeline") {
		const body = request.method === "GET" || request.method === "HEAD" ? undefined : await readJsonBody(request);
		const result = dispatchOpportunityRequest(workspace, request.method ?? "GET", path, body);
		if (result.kind === "unmatched") {
			response.statusCode = 404;
			response.end("Not found");
			return;
		}
		sendJson(response, result.body, result.status);
		return;
	}
	if (path.startsWith("/api/proposals")) {
		const body = request.method === "GET" || request.method === "HEAD" ? undefined : await readJsonBody(request);
		const result = dispatchProposalRequest(workspace, request.method ?? "GET", path, body);
		if (result.kind === "unmatched") {
			response.statusCode = 404;
			response.end("Not found");
			return;
		}
		sendJson(response, result.body, result.status);
		return;
	}
	vite.middlewares(request, response, () => {
		response.statusCode = 404;
		response.end("Not found");
	});
}

server.listen(port, host, () => {
	const url = `http://${host}:${port}/`;
	console.log(`consultant-ui listening on ${url}`);
	openBrowser(url);
});

async function streamAssistant(
	request: IncomingMessage,
	response: ServerResponse,
	text: string,
	selection: ReturnType<typeof parseAssistantSelection>,
): Promise<void> {
	const controller = new AbortController();
	let finished = false;
	response.on("close", () => {
		if (!finished) controller.abort();
	});
	await assistant.run(async () => {
		const context = await assistant.syncContext(selection);
		if (context.kind === "rejected") {
			finished = true;
			sendJson(response, context, 400);
			return;
		}
		response.writeHead(200, {
			"content-type": "text/event-stream; charset=utf-8",
			"cache-control": "no-cache, no-transform",
		});
		response.flushHeaders();
		await assistant.streamReply(
			text,
			(event) => {
				if (!response.writableEnded) response.write(encodeAssistantSse(event));
			},
			controller.signal,
		);
		finished = true;
		if (!response.writableEnded) response.end();
	});
}

function watchClientAbort(request: IncomingMessage): () => boolean {
	let aborted = false;
	request.on("aborted", () => {
		aborted = true;
	});
	return () => aborted;
}

function sendJson(
	response: ServerResponse,
	body: HostSessionReport | ClientApiResponse | OpportunityApiResponse | ProposalApiResponse | AssistantContextResult,
	status = 200,
): void {
	response.statusCode = status;
	response.setHeader("content-type", "application/json; charset=utf-8");
	response.end(JSON.stringify(body));
}

function readJsonBody(request: IncomingMessage): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let size = 0;
		request.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > 1_000_000) {
				reject(new Error("Request body is too large."));
				request.destroy();
				return;
			}
			chunks.push(chunk);
		});
		request.on("end", () => {
			const text = Buffer.concat(chunks).toString("utf8");
			if (text.trim().length === 0) {
				resolve(undefined);
				return;
			}
			try {
				const parsed: unknown = JSON.parse(text);
				resolve(parsed);
			} catch {
				reject(new Error("Request body is not JSON."));
			}
		});
		request.on("error", reject);
	});
}

function openBrowser(url: string): void {
	if (process.env.CONSULTANT_UI_NO_OPEN === "1") return;
	const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
	const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
	const child = spawn(command, args, { stdio: "ignore", detached: true });
	child.on("error", () => {
		console.log(`Open ${url}`);
	});
	child.unref();
}

function shutdown(): void {
	session.dispose();
	void vite.close();
	server.close();
	process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
