import type { ProjectMemberDto, ProjectMemberRole } from "@pa/contracts";
import { type Dispatch, type SetStateAction, useState } from "react";
import { inviteProjectMember } from "../api/unified.ts";

/** `+ Invite` modal state and submit for a Project's collaborator list. */
export function useProjectInvite(
	projectId: string | null,
	setProjectMembers: Dispatch<SetStateAction<ProjectMemberDto[]>>,
	onNotice?: (message: string) => void,
) {
	const [open, setOpen] = useState(false);
	const [userId, setUserId] = useState("");
	const [role, setRole] = useState<ProjectMemberRole>("member");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const submit = async () => {
		if (!projectId || !userId.trim() || busy) return;
		setBusy(true);
		setError(null);
		try {
			const res = await inviteProjectMember(projectId, userId.trim(), role);
			setProjectMembers((prev) => {
				const filtered = prev.filter((m) => m.userId !== res.member.userId);
				return [...filtered, res.member];
			});
			setUserId("");
			setOpen(false);
			onNotice?.(`已邀请 ${res.member.userId}（${res.member.role}）加入 Project`);
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	return { open, setOpen, userId, setUserId, role, setRole, busy, error, submit };
}
