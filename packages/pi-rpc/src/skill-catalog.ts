import { tmpdir } from "node:os";
import type { PiNativeSkillDto } from "@pa/contracts/skill-trust";
import { PiRpcWorker } from "./pi-rpc-worker.ts";

export interface PiNativeCommandDto {
	name: string;
	description: string;
	source: string;
	scope: string;
	origin: string;
	filePath: string | null;
}

/** Query Pi natively via RPC `get_commands` for all slash commands (skills, extensions, prompts) discovered by Pi. */
export async function readPiDiscoveredCommands(options?: {
	cwd?: string;
	inheritLocalPiResources?: boolean;
	extraExtensions?: string[];
	extraSkillPaths?: string[];
	commandTimeoutMs?: number;
	approveProjectResources?: boolean;
}): Promise<PiNativeCommandDto[]> {
	const inheritLocal = options?.inheritLocalPiResources !== false;
	const worker = new PiRpcWorker({
		cwd: options?.cwd ?? tmpdir(),
		noSession: true,
		commandTimeoutMs: options?.commandTimeoutMs ?? 5_000,
		args: [
			"--offline",
			...(options?.approveProjectResources ? ["--approve"] : ["--no-approve"]),
			"--no-tools",
			"--no-context-files",
			...(inheritLocal ? [] : ["--no-extensions", "--no-skills", "--no-prompt-templates"]),
			...(options?.extraExtensions ?? []).flatMap((entry) => ["--extension", entry]),
			...(options?.extraSkillPaths ?? []).flatMap((path) => ["--skill", path]),
		],
	});
	try {
		await worker.start();
		const commands = await worker.getCommands();
		return commands
			.map((cmd) => ({
				name: cmd.name,
				description: cmd.description?.trim() ?? "",
				source: cmd.source ?? cmd.sourceInfo?.source ?? "local",
				scope: cmd.sourceInfo?.scope ?? "user",
				origin: cmd.sourceInfo?.origin ?? "top-level",
				filePath: cmd.sourceInfo?.path ?? null,
			}))
			.sort((a, b) => a.name.localeCompare(b.name));
	} finally {
		await worker.stop();
	}
}

/** Query Pi natively via RPC `get_commands` for all Skills discovered by Pi itself (zero model calls, zero host FS scanning). */
export async function readPiDiscoveredSkills(options?: {
	cwd?: string;
	inheritLocalPiResources?: boolean;
	extraExtensions?: string[];
	extraSkillPaths?: string[];
	commandTimeoutMs?: number;
	approveProjectResources?: boolean;
}): Promise<PiNativeSkillDto[]> {
	const commands = await readPiDiscoveredCommands(options);
	return commands
		.filter((cmd) => cmd.source === "skill")
		.map((cmd) => ({
			name: cmd.name.startsWith("skill:") ? cmd.name.slice("skill:".length) : cmd.name,
			description: cmd.description,
			source: cmd.source,
			scope: cmd.scope,
			origin: cmd.origin,
			filePath: cmd.filePath,
		}))
		.sort((a, b) => a.name.localeCompare(b.name));
}
