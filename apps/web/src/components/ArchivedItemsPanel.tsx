import type { ChatDto, ProjectDto } from "@pa/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchChats, fetchProjects, updateChat, updateProject } from "../api/unified.ts";
import { Banner, Button, Card, EmptyState } from "../primitives/index.ts";

interface ArchivedItemsPanelProps {
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
	onRestored?: () => void;
}

/** Settings panel: restore archived Projects and personal chats. */
export function ArchivedItemsPanel({ onNotice, onError, onRestored }: ArchivedItemsPanelProps) {
	const [projects, setProjects] = useState<ProjectDto[]>([]);
	const [chats, setChats] = useState<ChatDto[]>([]);
	const [loading, setLoading] = useState(true);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const reload = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [projRes, chatRes] = await Promise.all([fetchProjects(), fetchChats()]);
			setProjects(projRes.projects);
			setChats(chatRes.chats);
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			setError(message);
			onError?.(message);
		} finally {
			setLoading(false);
		}
	}, [onError]);

	useEffect(() => {
		void reload();
	}, [reload]);

	const archivedProjects = useMemo(() => projects.filter((project) => project.status === "archived"), [projects]);
	const archivedPersonalChats = useMemo(
		() => chats.filter((chat) => chat.projectId === null && chat.status === "archived"),
		[chats],
	);

	const restoreProject = async (project: ProjectDto) => {
		if (busyId) return;
		setBusyId(project.id);
		try {
			await updateProject(project.id, { status: "open" });
			onNotice?.(`已恢复 Project「${project.name}」`);
			await reload();
			onRestored?.();
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			setError(message);
			onError?.(message);
		} finally {
			setBusyId(null);
		}
	};

	const restoreChat = async (chat: ChatDto) => {
		if (busyId) return;
		setBusyId(chat.id);
		try {
			await updateChat(chat.id, { status: "open" });
			onNotice?.(`已恢复对话「${chat.title || "未命名对话"}」`);
			await reload();
			onRestored?.();
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			setError(message);
			onError?.(message);
		} finally {
			setBusyId(null);
		}
	};

	if (loading) {
		return (
			<Card padding="md">
				<p className="m-0 text-xs text-ink-muted">正在加载已归档项…</p>
			</Card>
		);
	}

	return (
		<div className="flex flex-col gap-4">
			{error && <Banner tone="danger">{error}</Banner>}

			<section className="flex flex-col gap-2" aria-label="已归档 Projects">
				<div className="flex items-center justify-between gap-2">
					<h3 className="m-0 text-sm font-semibold text-ink">已归档 Projects</h3>
					<span className="text-micro text-ink-muted">{archivedProjects.length}</span>
				</div>
				{archivedProjects.length === 0 ? (
					<EmptyState title="暂无已归档 Project" description="侧栏归档后会出现在这里，可一键恢复。" />
				) : (
					<ul className="m-0 p-0 list-none flex flex-col gap-1.5">
						{archivedProjects.map((project) => (
							<li
								key={project.id}
								className="flex items-center justify-between gap-2 border border-line rounded-md px-3 py-2 bg-stage"
							>
								<span className="min-w-0 truncate text-xs text-ink font-medium">{project.name}</span>
								<Button
									size="xs"
									variant="secondary"
									disabled={busyId === project.id}
									onClick={() => void restoreProject(project)}
								>
									{busyId === project.id ? "恢复中…" : "恢复"}
								</Button>
							</li>
						))}
					</ul>
				)}
			</section>

			<section className="flex flex-col gap-2" aria-label="已归档个人对话">
				<div className="flex items-center justify-between gap-2">
					<h3 className="m-0 text-sm font-semibold text-ink">已归档个人对话</h3>
					<span className="text-micro text-ink-muted">{archivedPersonalChats.length}</span>
				</div>
				{archivedPersonalChats.length === 0 ? (
					<EmptyState title="暂无已归档个人对话" description="Repositories 下归档的轻量对话会出现在这里。" />
				) : (
					<ul className="m-0 p-0 list-none flex flex-col gap-1.5">
						{archivedPersonalChats.map((chat) => (
							<li
								key={chat.id}
								className="flex items-center justify-between gap-2 border border-line rounded-md px-3 py-2 bg-stage"
							>
								<span className="min-w-0 truncate text-xs text-ink font-medium">
									{chat.title || "未命名对话"}
								</span>
								<Button
									size="xs"
									variant="secondary"
									disabled={busyId === chat.id}
									onClick={() => void restoreChat(chat)}
								>
									{busyId === chat.id ? "恢复中…" : "恢复"}
								</Button>
							</li>
						))}
					</ul>
				)}
			</section>
		</div>
	);
}
