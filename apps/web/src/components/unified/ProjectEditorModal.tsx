import type { ProjectDto } from "@pa/contracts";
import type { WorkspaceDto } from "../../api.ts";
import { Banner, Button, FieldGroup, Input, ModalDialog } from "../../primitives/index.ts";

export interface ProjectEditorDraft {
	name: string;
	groupName: string;
	workspaceIds: string[];
}

interface ProjectEditorModalProps {
	mode: "create" | "edit";
	open: boolean;
	busy: boolean;
	draft: ProjectEditorDraft;
	workspaces: WorkspaceDto[];
	error: string | null;
	project?: ProjectDto | null;
	onChangeDraft: (patch: Partial<ProjectEditorDraft>) => void;
	onClose: () => void;
	onSubmit: () => void;
}

/** Create or edit a Project: name, optional group, and multi-select of registered workspaces. */
export function ProjectEditorModal({
	mode,
	open,
	busy,
	draft,
	workspaces,
	error,
	project,
	onChangeDraft,
	onClose,
	onSubmit,
}: ProjectEditorModalProps) {
	const title = mode === "create" ? "创建 Project" : "编辑 Project";
	const subtitle =
		mode === "create"
			? "设置名称，并可选绑定已登记的代码工作区。"
			: `更新 ${project?.name ?? "Project"} 的名称与工作区绑定。`;

	const toggleWorkspace = (workspaceId: string) => {
		const selected = new Set(draft.workspaceIds);
		if (selected.has(workspaceId)) selected.delete(workspaceId);
		else selected.add(workspaceId);
		onChangeDraft({ workspaceIds: Array.from(selected) });
	};

	return (
		<ModalDialog
			open={open}
			title={title}
			subtitle={subtitle}
			size="sm"
			closeDisabled={busy}
			onClose={() => !busy && onClose()}
			footer={
				<>
					<Button variant="secondary" size="sm" disabled={busy} onClick={onClose}>
						取消
					</Button>
					<Button variant="primary" size="sm" disabled={busy || !draft.name.trim()} onClick={onSubmit}>
						{busy ? (mode === "create" ? "创建中…" : "保存中…") : mode === "create" ? "创建" : "保存"}
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-3">
				<FieldGroup label="名称" htmlFor="project-editor-name">
					<Input
						id="project-editor-name"
						aria-label="Project 名称"
						placeholder="例如 Alpha 协同"
						value={draft.name}
						disabled={busy}
						onChange={(e) => onChangeDraft({ name: e.target.value })}
						onKeyDown={(e) => {
							if (e.key === "Enter" && draft.name.trim()) onSubmit();
						}}
					/>
				</FieldGroup>
				<FieldGroup label="分组（可选）" htmlFor="project-editor-group" hint="侧栏按分组折叠展示">
					<Input
						id="project-editor-group"
						aria-label="Project 分组（可选）"
						placeholder="例如 产品线 A"
						value={draft.groupName}
						disabled={busy}
						onChange={(e) => onChangeDraft({ groupName: e.target.value })}
					/>
				</FieldGroup>
				<FieldGroup
					label="绑定工作区"
					htmlFor="project-editor-workspaces"
					hint={
						workspaces.length === 0
							? "暂无已登记仓库。可先在「工作区」登记，或稍后编辑绑定。"
							: "可多选；首个选中项会同步到 Main 对话工作区锚点。"
					}
				>
					{workspaces.length === 0 ? (
						<p id="project-editor-workspaces" className="m-0 text-xs text-ink-muted">
							没有可选工作区
						</p>
					) : (
						<ul
							id="project-editor-workspaces"
							aria-label="可选工作区"
							className="m-0 list-none flex flex-col gap-1 max-h-48 overflow-y-auto border border-line rounded-md p-2"
						>
							{workspaces.map((ws) => {
								const checked = draft.workspaceIds.includes(ws.id);
								return (
									<li key={ws.id}>
										<label className="flex items-start gap-2 text-xs text-ink cursor-pointer rounded-sm px-1.5 py-1 hover:bg-hover/60">
											<input
												type="checkbox"
												className="mt-0.5"
												checked={checked}
												disabled={busy}
												onChange={() => toggleWorkspace(ws.id)}
											/>
											<span className="min-w-0 flex flex-col gap-0.5">
												<span className="font-medium truncate">{ws.name}</span>
												<span className="text-micro text-ink-muted truncate" title={ws.repoPath}>
													{ws.repoPath}
												</span>
											</span>
										</label>
									</li>
								);
							})}
						</ul>
					)}
				</FieldGroup>
				{error && <Banner tone="danger">{error}</Banner>}
			</div>
		</ModalDialog>
	);
}
