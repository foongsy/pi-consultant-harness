import { spawn } from "node:child_process";
import { createServer, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import { createHostSession, type HostSessionReport } from "./session.ts";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.env.PORT ?? "5180");
const host = "127.0.0.1";
const workspace = process.env.CONSULTANT_WORKSPACE ?? process.cwd();

const { session, report } = await createHostSession(workspace);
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
	const path = request.url?.split("?")[0] ?? "/";
	if (path === "/api/session") {
		sendJson(response, report);
		return;
	}
	vite.middlewares(request, response, () => {
		response.statusCode = 404;
		response.end("Not found");
	});
});

server.listen(port, host, () => {
	const url = `http://${host}:${port}/`;
	console.log(`consultant-ui listening on ${url}`);
	openBrowser(url);
});

function sendJson(response: ServerResponse, body: HostSessionReport): void {
	response.statusCode = 200;
	response.setHeader("content-type", "application/json; charset=utf-8");
	response.end(JSON.stringify(body));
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
