import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const appRoot = fileURLToPath(new URL(".", import.meta.url));
const srcRoot = fileURLToPath(new URL("./src", import.meta.url));
const reactPackage = fileURLToPath(new URL("./node_modules/react", import.meta.url));
const reactDomPackage = fileURLToPath(new URL("./node_modules/react-dom", import.meta.url));

export default defineConfig({
	plugins: [react(), tailwindcss()],
	resolve: {
		// assistant-ui is prebundled from the repo root, which has another React.
		// One copy has to own the hooks or the pane renders nothing.
		dedupe: ["react", "react-dom"],
		alias: [
			{ find: /^@\//, replacement: `${srcRoot}/` },
			{ find: /^react$/, replacement: reactPackage },
			{ find: /^react\/(.*)$/, replacement: `${reactPackage}/$1` },
			{ find: /^react-dom$/, replacement: reactDomPackage },
			{ find: /^react-dom\/(.*)$/, replacement: `${reactDomPackage}/$1` },
		],
	},
	root: appRoot,
});
