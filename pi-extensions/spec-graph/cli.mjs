#!/usr/bin/env node
import { statSync } from "node:fs";
import { parseArgs } from "node:util";
import { searchSpecs, sliceGraph, SpecIndex, validateSpecs } from "./core/index.ts";

const usage = `Usage: node pi-extensions/spec-graph/cli.mjs <search|show|graph|validate> [argument] [options]
  --root DIR       workspace root (default: current directory)
  --json           machine-readable JSON
  --limit N        search results, 1-50 (default: 10)
  --mode MODE      graph: subtree, ancestors, neighbors (default: subtree)
  --depth N        graph depth, 1-10 (default: 2)
  --help           show this help`;

let json = process.argv.slice(2).includes("--json");
try {
	const { values, positionals } = parseArgs({
		args: process.argv.slice(2), allowPositionals: true, strict: true,
		options: { root: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean" }, limit: { type: "string" }, mode: { type: "string" }, depth: { type: "string" } },
	});
	json = values.json ?? false;
	if (values.help) {
		process.stdout.write(`${usage}\n`);
	} else {
		const [command, argument, ...extra] = positionals;
		if (!command || !["search", "show", "graph", "validate"].includes(command) || extra.length || ((command === "search" || command === "show") && !argument?.trim()) || (command === "validate" && argument)) throw new Error("Invalid command or arguments");
		if ((values.limit !== undefined && command !== "search") || ((values.mode !== undefined || values.depth !== undefined) && command !== "graph")) throw new Error("Option does not apply to command");
		const number = (value, fallback, max) => {
			if (value === undefined) return fallback;
			if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw new Error(`Expected integer between 1 and ${max}`);
			return Number(value);
		};
		const limit = number(values.limit, 10, 50);
		const depth = number(values.depth, 2, 10);
		const mode = values.mode ?? "subtree";
		if (!["subtree", "ancestors", "neighbors"].includes(mode)) throw new Error("Invalid graph mode");
		const root = values.root ?? process.cwd();
		if (!statSync(root).isDirectory()) throw new Error(`Not a directory: ${root}`);
		const graph = new SpecIndex(root).getGraph();
		let result;
		let lines;
		if (command === "search") {
			const hits = searchSpecs(graph, { query: argument, limit });
			result = { results: hits };
			lines = hits.map((hit) => `${hit.specId} ${hit.path}:${hit.startLine} ${hit.heading}\n  ${hit.snippet}`);
		} else if (command === "show") {
			const node = graph.byId.get(argument);
			if (!node) throw new Error(`Spec not found: ${argument}`);
			const { content, body, ...metadata } = node;
			result = metadata;
			lines = [`${node.id} ${node.path}\n${node.title}\nparent: ${node.parent ?? "-"}\ndepends-on: ${node["depends-on"].join(", ") || "-"}\nreferences: ${node.references.join(", ") || "-"}\nimplements: ${node.implements.join(", ") || "-"}`];
		} else if (command === "graph") {
			const slice = sliceGraph(graph, { id: argument, mode, depth });
			const nodes = slice.nodes.slice(0, 200);
			const ids = new Set(nodes.map((node) => node.id));
			const edges = slice.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)).slice(0, 500);
			result = { ...slice, nodes, edges, truncated: nodes.length < slice.nodes.length || edges.length < slice.edges.length };
			lines = [...nodes.map((node) => `${node.depth} ${node.id} ${node.path}`), ...edges.map((edge) => `${edge.from} --${edge.kind}--> ${edge.to}`), ...(result.truncated ? ["[truncated]"] : [])];
		} else {
			const validation = validateSpecs(graph);
			result = validation;
			lines = [`${validation.ok ? "OK" : "INVALID"}: ${validation.nodeCount} nodes`, ...validation.issues.map((issue) => issue.message)];
			if (!validation.ok) process.exitCode = 1;
		}
		process.stdout.write(json ? `${JSON.stringify(result)}\n` : `${lines.join("\n") || "No results"}\n`);
	}
} catch (error) {
	const message = error instanceof Error ? error.message : String(error);
	process.stderr.write(json ? `${JSON.stringify({ error: message })}\n` : `Error: ${message}\n${usage}\n`);
	process.exitCode = 2;
}
