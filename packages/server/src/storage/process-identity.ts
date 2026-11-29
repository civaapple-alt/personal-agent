import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** Returns an OS process start token, or null when the host cannot read it safely. */
export function readProcessStartToken(pid: number): string | null {
	if (!Number.isSafeInteger(pid) || pid <= 0) return null;
	try {
		switch (process.platform) {
			case "linux": {
				const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
				const commandEnd = stat.lastIndexOf(")");
				if (commandEnd < 0) return null;
				const fields = stat
					.slice(commandEnd + 2)
					.trim()
					.split(/\s+/);
				const startTicks = fields[19];
				if (!startTicks) return null;
				const bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
				return bootId ? `linux:${bootId}:${startTicks}` : null;
			}
			case "darwin": {
				const startTime = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
					encoding: "utf8",
					env: { ...process.env, LC_ALL: "C" },
					timeout: 1500,
				}).trim();
				return startTime ? `darwin:${startTime}` : null;
			}
			case "win32": {
				const ticks = execFileSync(
					"powershell.exe",
					[
						"-NoProfile",
						"-NonInteractive",
						"-Command",
						`(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`,
					],
					{ encoding: "utf8", timeout: 1500 },
				).trim();
				return /^\d+$/.test(ticks) ? `windows:${ticks}` : null;
			}
			default:
				return null;
		}
	} catch {
		return null;
	}
}
