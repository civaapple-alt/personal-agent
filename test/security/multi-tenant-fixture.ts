import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join, resolve } from "node:path";

export function extractSessionCookie(res: Response): string {
	const raw = res.headers.get("set-cookie") ?? "";
	const match = raw.match(/pa_session=([^;]+)/);
	assert.ok(match?.[1], `Expected pa_session cookie in headers, got: ${raw}`);
	return `pa_session=${match[1]}`;
}

export async function startBareGitHttpServer(
	rootDir: string,
): Promise<{ cloneUrl: string; close: () => Promise<void> }> {
	const workSrc = join(rootDir, "git-src");
	const bareDir = join(rootDir, "sample.git");
	mkdirSync(workSrc, { recursive: true });
	execFileSync("git", ["init", "-b", "main", workSrc], { stdio: "ignore" });
	execFileSync("git", ["config", "user.name", "Test User"], { cwd: workSrc, stdio: "ignore" });
	execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: workSrc, stdio: "ignore" });
	writeFileSync(join(workSrc, "README.md"), "# Sample Multi-Team Repo\n");
	execFileSync("git", ["add", "README.md"], { cwd: workSrc, stdio: "ignore" });
	execFileSync("git", ["commit", "-m", "init"], { cwd: workSrc, stdio: "ignore" });
	execFileSync("git", ["clone", "--bare", workSrc, bareDir], { stdio: "ignore" });
	execFileSync("git", ["update-server-info"], { cwd: bareDir, stdio: "ignore" });

	const httpServer = http.createServer((req, res) => {
		const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
		const cleanRel = urlPath.replace(/^\/sample\.git\/?/, "");
		const target = resolve(bareDir, cleanRel);
		if (!target.startsWith(bareDir) || !existsSync(target) || statSync(target).isDirectory()) {
			res.writeHead(404);
			res.end("Not found");
			return;
		}
		res.writeHead(200);
		res.end(readFileSync(target));
	});
	await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
	const addr = httpServer.address();
	assert.ok(addr && typeof addr === "object");
	return {
		cloneUrl: `http://127.0.0.1:${addr.port}/sample.git`,
		close: () => new Promise<void>((resolveClose) => httpServer.close(() => resolveClose())),
	};
}
