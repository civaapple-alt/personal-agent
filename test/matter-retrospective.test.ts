import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import test from "node:test";

const script = resolve(".agents/skills/pa-matter-retrospective/scripts/inspect-matter.mjs");

async function run(base: string, args: string[] = []) {
	return await new Promise<{ code: number | null; out: string; err: string }>((done, reject) => {
		const child = spawn(process.execPath, [script, "mat_test", "--base-url", base, "--json", ...args], {
			env: { PATH: process.env.PATH, PA_DB_PATH: "/nonexistent/retrospective-test.db" },
		});
		let out = "";
		let err = "";
		child.stdout.on("data", (chunk) => {
			out += chunk;
		});
		child.stderr.on("data", (chunk) => {
			err += chunk;
		});
		child.on("error", reject);
		child.on("close", (code) => done({ code, out, err }));
	});
}

test("retrospective paginates evidence and preserves unattributed records", async () => {
	const server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://localhost");
		res.setHeader("content-type", "application/json");
		if (url.pathname === "/api/runtime") return res.end("{}");
		if (url.pathname === "/api/matters/mat_test")
			return res.end(
				JSON.stringify({
					matter: { id: "mat_test", title: "fixture" },
					userMessages: [
						{ id: "u1", senderType: "user", content: "first" },
						{ id: "u2", senderType: "user", content: "second" },
						{ id: "a1", senderType: "assistant", content: "unknown" },
						{ id: "a2", senderType: "assistant", content: "matched", metadata: { sourceUserMessageId: "u1" } },
					],
					internalCollabMessages: [{ id: "c1", content: "unassigned" }],
					noticeMessages: [{ id: "n1", content: "unassigned" }],
				}),
			);
		if (url.pathname.endsWith("/board"))
			return res.end(JSON.stringify({ members: [], posts: [{ postNo: 1, summary: "post" }], latestPostNo: 1 }));
		if (url.pathname.endsWith("/events"))
			return res.end(
				JSON.stringify(
					url.searchParams.has("cursor")
						? { events: [{ id: "e2" }], total: 2, hasMore: false, nextCursor: null }
						: { events: [{ id: "e1" }], total: 2, hasMore: true, nextCursor: "cursor-1" },
				),
			);
		if (url.pathname.endsWith("/model-runs"))
			return res.end(JSON.stringify({ runs: [], scanned: 200, truncated: true }));
		if (url.pathname.endsWith("/board/posts/1"))
			return res.end(JSON.stringify({ post: { postNo: 1, content: "body" } }));
		res.statusCode = 404;
		res.end("{}");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	try {
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		const result = await run(`http://127.0.0.1:${address.port}`, ["--post", "1"]);
		assert.equal(result.code, 0, result.err);
		const report = JSON.parse(result.out);
		assert.equal(report.sourceInfo.dbPath, null);
		assert.deepEqual(
			report.boardEvidence.events.items.map((event: { id: string }) => event.id),
			["e1", "e2"],
		);
		assert.equal(report.boardEvidence.modelRuns.status, "incomplete");
		assert.equal(report.boardEvidence.posts[0].post.content, "body");
		assert.equal(report.timeline.turns[0].replies[0].id, "a2");
		assert.equal(report.timeline.turns[1].replies.length, 0);
		assert.equal(report.timeline.orphanReplies[0].id, "a1");
		assert.equal(report.timeline.orphanCollab[0].id, "c1");
		assert.equal(report.timeline.orphanNotices[0].id, "n1");
	} finally {
		await new Promise<void>((done, reject) => server.close((err) => (err ? reject(err) : done())));
	}
});

test("authentication failure never falls back to local data", async () => {
	const server = createServer((_req, res) => {
		res.statusCode = 403;
		res.end("{}");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	try {
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		const result = await run(`http://127.0.0.1:${address.port}`, ["--local-db"]);
		assert.notEqual(result.code, 0);
		assert.match(result.err, /403/);
		assert.doesNotMatch(result.err, /SQLite database not found/);
	} finally {
		await new Promise<void>((done, reject) => server.close((err) => (err ? reject(err) : done())));
	}
});

test("partial evidence is reported when pagination fails", async () => {
	const server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://localhost");
		res.setHeader("content-type", "application/json");
		if (url.pathname === "/api/runtime") return res.end("{}");
		if (url.pathname === "/api/matters/mat_test") return res.end(JSON.stringify({ matter: { id: "mat_test" } }));
		if (url.pathname.endsWith("/board")) {
			const after = Number(url.searchParams.get("afterPostNo"));
			return res.end(
				JSON.stringify({
					members: [],
					posts: after ? [{ postNo: 501 }] : Array.from({ length: 500 }, (_, i) => ({ postNo: i + 1 })),
				}),
			);
		}
		if (url.pathname.endsWith("/events")) {
			if (url.searchParams.has("cursor")) {
				res.statusCode = 503;
				return res.end("{}");
			}
			return res.end(JSON.stringify({ events: [{ id: "e1" }], total: 2, hasMore: true, nextCursor: "next" }));
		}
		if (url.pathname.endsWith("/model-runs")) return res.end(JSON.stringify({ runs: [], truncated: false }));
		res.statusCode = 404;
		return res.end("{}");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	try {
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		const result = await run(`http://127.0.0.1:${address.port}`);
		assert.equal(result.code, 0, result.err);
		const report = JSON.parse(result.out);
		assert.equal(report.boardEvidence.board.posts.length, 501);
		assert.equal(report.boardEvidence.board.status, "complete");
		assert.equal(report.boardEvidence.events.status, "incomplete");
		assert.equal(report.boardEvidence.events.items.length, 1);
		assert.equal(report.boardEvidence.events.error, "HTTP 503");
	} finally {
		await new Promise<void>((done, reject) => server.close((err) => (err ? reject(err) : done())));
	}
});
