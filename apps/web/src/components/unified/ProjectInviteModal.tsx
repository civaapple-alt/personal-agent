import type { ProjectMemberRole } from "@pa/contracts";
import { Banner, Button, FieldGroup, Input, ModalDialog, Select } from "../../primitives/index.ts";

interface ProjectInviteModalProps {
	open: boolean;
	busy: boolean;
	userId: string;
	role: ProjectMemberRole;
	error: string | null;
	onChangeUserId: (value: string) => void;
	onChangeRole: (role: ProjectMemberRole) => void;
	onClose: () => void;
	onSubmit: () => void;
}

export function ProjectInviteModal({
	open,
	busy,
	userId,
	role,
	error,
	onChangeUserId,
	onChangeRole,
	onClose,
	onSubmit,
}: ProjectInviteModalProps) {
	return (
		<ModalDialog
			open={open}
			title="邀请协作者加入 Project"
			subtitle="协作者将共享该 Project 的主对话、任务动态与关联资料空间。"
			size="sm"
			closeDisabled={busy}
			onClose={() => !busy && onClose()}
			footer={
				<>
					<Button variant="secondary" size="sm" disabled={busy} onClick={onClose}>
						取消
					</Button>
					<Button variant="primary" size="sm" disabled={busy || !userId.trim()} onClick={onSubmit}>
						{busy ? "邀请中…" : "确认邀请"}
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-3">
				<FieldGroup label="用户 ID" htmlFor="project-invite-user-id">
					<Input
						id="project-invite-user-id"
						placeholder="输入目标 userId，例如 user-bob"
						value={userId}
						disabled={busy}
						onChange={(e) => onChangeUserId(e.target.value)}
					/>
				</FieldGroup>
				<FieldGroup label="协作角色" htmlFor="project-invite-role">
					<Select
						id="project-invite-role"
						value={role}
						disabled={busy}
						onChange={(e) => onChangeRole(e.target.value as ProjectMemberRole)}
					>
						<option value="member">Member（可发消息与执行）</option>
						<option value="viewer">Viewer（仅观察）</option>
						<option value="owner">Owner（负责人）</option>
					</Select>
				</FieldGroup>
				{error && <Banner tone="danger">{error}</Banner>}
			</div>
		</ModalDialog>
	);
}
