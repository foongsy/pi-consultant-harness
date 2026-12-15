import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vitest/config";
import baseConfig from "../../vitest.base.ts";

const codingAgentIndex = fileURLToPath(new URL("../../packages/coding-agent/src/index.ts", import.meta.url));
const consultantHarnessIndex = fileURLToPath(new URL("../../packages/consultant-harness/src/index.ts", import.meta.url));

export default mergeConfig(
	baseConfig,
	defineConfig({
		test: {
			environment: "node",
			include: ["server/**/*.test.ts"],
			testTimeout: 30000,
			env: { PI_OFFLINE: "1", PI_SKIP_VERSION_CHECK: "1" },
		},
		resolve: {
			alias: [
				{ find: /^@earendil-works\/pi-coding-agent$/, replacement: codingAgentIndex },
				{ find: /^@earendil-works\/pi-consultant-harness$/, replacement: consultantHarnessIndex },
			],
			conditions: ["source"],
		},
		ssr: { resolve: { conditions: ["source"] } },
	}),
);
