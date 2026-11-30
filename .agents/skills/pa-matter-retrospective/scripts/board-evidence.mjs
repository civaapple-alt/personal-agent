/** Collect authorized HTTP evidence without inventing round attribution. */
export async function collectBoardEvidence(baseUrl, matterId, token, fetchJson, postNumbers = []) {
	const root = `${baseUrl}/api/matters/${encodeURIComponent(matterId)}`;
	const get = (path) => fetchJson(`${root}${path}`, token);
	const failure = (r) => `HTTP ${r.status || r.error || "unknown"}`;
	const board = { status: "complete", members: [], posts: [], latestPostNo: null, mode: null, error: null };
	let after = 0;
	for (let i = 0; i < 100; i++) {
		const r = await get(`/board?order=asc&limit=500&afterPostNo=${after}`);
		if (!r.ok || !Array.isArray(r.body?.posts)) { board.status = "incomplete"; board.error = failure(r); break; }
		board.members = r.body.members ?? [];
		board.mode = r.body.collaborationMode ?? null;
		board.latestPostNo = r.body.latestPostNo ?? null;
		const page = r.body.posts;
		board.posts.push(...page);
		if (page.length < 500) break;
		const next = page.at(-1)?.postNo;
		if (!Number.isSafeInteger(next) || next <= after) { board.status = "incomplete"; board.error = "invalid board pagination"; break; }
		after = next;
		if (i === 99) { board.status = "incomplete"; board.error = "board page limit reached"; }
	}
	const events = { status: "complete", items: [], total: null, nextCursor: null, hasMore: false, error: null };
	let cursor = null;
	const seen = new Set();
	for (let i = 0; i < 100; i++) {
		const q = new URLSearchParams({ order: "asc", limit: "200" });
		if (cursor) q.set("cursor", cursor);
		const r = await get(`/events?${q}`);
		if (!r.ok || !Array.isArray(r.body?.events)) { events.status = "incomplete"; events.error = failure(r); break; }
		events.items.push(...r.body.events);
		events.total = r.body.total ?? null;
		events.hasMore = Boolean(r.body.hasMore);
		events.nextCursor = r.body.nextCursor ?? null;
		if (!events.hasMore) break;
		if (!events.nextCursor || seen.has(events.nextCursor)) { events.status = "incomplete"; events.error = "invalid event cursor"; break; }
		seen.add(events.nextCursor);
		cursor = events.nextCursor;
		if (i === 99) { events.status = "incomplete"; events.error = "event page limit reached"; }
	}
	const modelResult = await get("/model-runs?limit=200");
	const modelRuns = modelResult.ok && Array.isArray(modelResult.body?.runs)
		? { status: modelResult.body.truncated ? "incomplete" : "complete", ...modelResult.body }
		: { status: "unavailable", error: failure(modelResult) };
	const posts = [];
	for (const no of postNumbers) {
		const r = await get(`/board/posts/${no}`);
		posts.push(r.ok && r.body?.post ? { postNo: no, post: r.body.post } : { postNo: no, error: failure(r) });
	}
	return { board, events, modelRuns, posts };
}
