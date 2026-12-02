import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const rootDir = process.cwd();
const outDir = resolve(rootDir, "apps/cli/dist");
await mkdir(outDir, { recursive: true });

await build({
	entryPoints: [resolve(rootDir, "apps/cli/src/main.ts")],
	outfile: join(outDir, "main.js"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: ["node22"],
	sourcemap: true,
	packages: "bundle",
});

console.log("Built Personal Agent CLI host into apps/cli/dist/main.js");
