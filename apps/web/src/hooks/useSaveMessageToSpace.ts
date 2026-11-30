import { useState } from "react";
import { createSpaceDocument, listSpaces, type SpaceDto } from "../api/space.ts";
import type { MatterDetailPayload } from "../api.ts";
import type { ChatSpaceDocumentItem } from "../components/chat/SpaceDocumentCard.tsx";
import { stripMarkdownFormatting } from "../utils.ts";

export interface SaveMessageDraft {
	messageId: string;
	spaceId: string;
	title: string;
}

export function useSaveMessageToSpace(matterDetail: MatterDetailPayload | null, onNotice?: (message: string) => void) {
	const [writableSpaces, setWritableSpaces] = useState<SpaceDto[] | null>(null);
	const [savedDocsByMsg, setSavedDocsByMsg] = useState<Record<string, ChatSpaceDocumentItem>>({});
	const [saveDraft, setSaveDraft] = useState<SaveMessageDraft | null>(null);
	const [spaceSaveError, setSpaceSaveError] = useState<{ id: string; message: string } | null>(null);
	const [savingSpaceMessage, setSavingSpaceMessage] = useState<string | null>(null);

	const targetSpaces = writableSpaces?.length
		? writableSpaces
		: matterDetail?.defaultSpace
			? [matterDetail.defaultSpace]
			: [];

	function openSaveDraft(messageId: string, content: string) {
		const rawLine = content.split("\n").find((line) => line.trim()) ?? "";
		const cleanedTitle =
			stripMarkdownFormatting(rawLine)
				.replace(/^#+\s*/, "")
				.trim()
				.slice(0, 60) || "对话记录";
		const defaultSpaceId = matterDetail?.defaultSpace?.id ?? writableSpaces?.[0]?.id ?? "";
		setSpaceSaveError(null);
		setSaveDraft({ messageId, spaceId: defaultSpaceId, title: cleanedTitle });
		if (writableSpaces === null) {
			void listSpaces()
				.then(({ spaces }) => {
					const editable = spaces.filter((space) => space.canWrite !== false);
					setWritableSpaces(editable);
					setSaveDraft((prev) => {
						if (!prev || prev.messageId !== messageId) return prev;
						if (prev.spaceId && editable.some((space) => space.id === prev.spaceId)) return prev;
						return { ...prev, spaceId: editable[0]?.id ?? prev.spaceId };
					});
				})
				.catch(() => {
					setWritableSpaces([]);
				});
		}
	}

	async function confirmSaveMessage(matterId: string, id: string, content: string) {
		if (!saveDraft || saveDraft.messageId !== id) return;
		const targetSpaceId = saveDraft.spaceId || matterDetail?.defaultSpace?.id;
		if (!targetSpaceId) {
			setSpaceSaveError({ id, message: "未找到可写入的目标资料空间" });
			return;
		}
		setSavingSpaceMessage(id);
		setSpaceSaveError(null);
		try {
			const title = saveDraft.title.trim().slice(0, 120) || "对话记录";
			const result = await createSpaceDocument(targetSpaceId, {
				matterId,
				sourceMessageId: id,
				title,
				content,
			});
			const matchedSpace =
				writableSpaces?.find((space) => space.id === targetSpaceId) ??
				(matterDetail?.defaultSpace?.id === targetSpaceId ? matterDetail.defaultSpace : undefined);
			setSavedDocsByMsg((prev) => ({
				...prev,
				[id]: {
					id: result.document.id,
					spaceId: result.document.spaceId,
					spaceName: matchedSpace?.name,
					title: result.document.title,
					docType: result.document.docType,
					revision: result.document.revision,
					headCommit: result.document.headCommit,
				},
			}));
			setSaveDraft(null);
			onNotice?.(`已保存到「${matchedSpace?.name ?? "资料空间"}」`);
		} catch (error) {
			setSpaceSaveError({ id, message: error instanceof Error ? error.message : String(error) });
		} finally {
			setSavingSpaceMessage(null);
		}
	}

	return {
		savedDocsByMsg,
		saveDraft,
		setSaveDraft,
		spaceSaveError,
		setSpaceSaveError,
		savingSpaceMessage,
		targetSpaces,
		openSaveDraft,
		confirmSaveMessage,
	};
}
