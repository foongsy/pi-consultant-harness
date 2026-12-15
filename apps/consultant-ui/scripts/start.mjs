import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hydrateModelCatalogBytes } from "../../../scripts/update-model-catalog-pin.mjs";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(appRoot, "../..");
const manifest = resolve(repoRoot, "packages/ai/src/providers/data/.manifest.json");

if (!existsSync(manifest)) {
	const pinPath = resolve(repoRoot, "nix/model-catalog.json");
	const revision = JSON.parse(readFileSync(pinPath, "utf8")).revision;
	console.log(`Hydrating pinned Pi model catalog ${revision}.`);
	const response = await fetch(`https://pi.dev/api/models/revisions/${revision}?types=chat,image,classifier`);
	if (!response.ok) {
		console.error(`Pinned model catalog ${revision} is unavailable: HTTP ${response.status}`);
		process.exit(1);
	}
	hydrateModelCatalogBytes(repoRoot, Buffer.from(await response.arrayBuffer()));
}

const child = spawn(
	process.execPath,
	[
		"--disable-warning=ExperimentalWarning",
		"--import",
		resolve(repoRoot, "packages/coding-agent/src/experimental/source-resolver.ts"),
		resolve(appRoot, "server/index.ts"),
	],
	{
		cwd: appRoot,
		stdio: "inherit",
		env: {
			...process.env,
			PI_OFFLINE: process.env.PI_OFFLINE ?? "1",
			PI_SKIP_VERSION_CHECK: process.env.PI_SKIP_VERSION_CHECK ?? "1",
		},
	},
);

for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, () => {
		child.kill(signal);
	});
}

child.on("exit", (code, signal) => {
	if (signal) {
		process.kill(process.pid, signal);
		return;
	}
	process.exit(code ?? 1);
});
