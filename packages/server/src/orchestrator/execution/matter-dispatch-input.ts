import type { ImageContent } from "../../rpc/types.ts";
import type { DispatchMatterInput, PromptFileAttachment, PromptImageAttachment } from "../types.ts";

export interface MatterDispatchInputPreparation {
	images: PromptImageAttachment[];
	rpcImages: ImageContent[];
	imageMetadataRefs: Array<{ url?: string; mimeType: string; name: string }>;
	files: PromptFileAttachment[];
	fileMetadataRefs: Array<{
		url?: string;
		kind: "file" | "pasted_text";
		name: string;
		mimeType: string;
		sizeBytes: number;
		lineCount: number;
		charCount: number;
		previewText?: string;
	}>;
	fileSummaries: string[];
	fallbackTitle: string;
}

export function prepareMatterDispatchInput(input: DispatchMatterInput): MatterDispatchInputPreparation {
	const images = (input.images ?? []).filter(
		(item) =>
			item &&
			item.type === "image" &&
			typeof item.data === "string" &&
			item.data.length > 0 &&
			typeof item.mimeType === "string" &&
			item.mimeType.length > 0,
	);
	const rpcImages: ImageContent[] = images.map(({ data, mimeType }) => ({ type: "image", data, mimeType }));
	const imageMetadataRefs = images.map((item, idx) => ({
		...(item.url ? { url: item.url } : {}),
		mimeType: item.mimeType,
		name: item.name || `image-${idx + 1}`,
	}));
	const files = (input.files ?? []).filter(
		(item) => item && item.type === "file" && typeof item.content === "string" && item.content.length > 0,
	);
	const fileMetadataRefs = files.map((item) => ({
		...(item.url ? { url: item.url } : {}),
		kind: item.kind,
		name: item.name,
		mimeType: item.mimeType,
		sizeBytes: item.sizeBytes,
		lineCount: item.lineCount,
		charCount: item.charCount,
		...(item.previewText ? { previewText: item.previewText } : {}),
	}));
	const fileSummaries = files.map((item) => `${item.name} (${item.lineCount} lines)`);
	const trimmedPrompt = input.prompt.trim();
	const fallbackTitle = trimmedPrompt
		? trimmedPrompt.slice(0, 60)
		: files.length > 0
			? files.length === 1
				? files[0]?.kind === "pasted_text"
					? `粘贴文本（${files[0].lineCount} 行）`
					: `文件：${files[0]?.name ?? "附件"}`.slice(0, 60)
				: `上传了 ${files.length} 个文件`
			: images.length === 1
				? `图片：${images[0]?.name ?? "上传图片"}`.slice(0, 60)
				: images.length > 1
					? `上传了 ${images.length} 张图片`
					: "新事项";

	return {
		images,
		rpcImages,
		imageMetadataRefs,
		files,
		fileMetadataRefs,
		fileSummaries,
		fallbackTitle,
	};
}
