import { cn } from "../../utils/cn.ts";
import { formatByteSize, type parseMessageFiles, type parseMessageImages } from "../../utils.ts";
import type { PreviewableTextAttachment } from "./ComposerDock.tsx";

const FILE_CHIP_BASE_CLASSES =
	"inline-flex items-center gap-2 max-w-[min(320px,100%)] px-2.5 py-1.5 rounded-md border bg-stage text-ink text-xs text-left cursor-pointer transition-colors hover:bg-hover min-w-0";

export function UserAttachments(p: {
	msgId: string;
	images: ReturnType<typeof parseMessageImages>;
	files: ReturnType<typeof parseMessageFiles>;
	onOpenLightbox: (img: { src: string; alt: string }) => void;
	onPreviewFile: (file: PreviewableTextAttachment) => void;
}) {
	const imgCls =
		p.images.length === 1
			? "block w-auto h-auto max-w-[min(300px,100%)] max-h-[220px] object-contain"
			: "block size-[112px] object-cover";
	return (
		<>
			{p.images.length > 0 && (
				<div className="flex flex-wrap gap-2">
					{p.images.map((img, idx) =>
						img.url ? (
							<button
								key={img.url}
								type="button"
								className="p-0 border border-line rounded-lg overflow-hidden bg-stage cursor-zoom-in block"
								title={img.name ?? "点击查看大图"}
								onClick={() => p.onOpenLightbox({ src: img.url!, alt: img.name ?? `附件图片 ${idx + 1}` })}
							>
								<img
									src={img.url}
									alt={img.name ?? `附件图片 ${idx + 1}`}
									width={112}
									height={112}
									loading="lazy"
									className={imgCls}
								/>
							</button>
						) : (
							<span key={`${p.msgId}-missing-${img.name ?? img.mimeType}`} className="text-xs text-ink-muted">
								[图片：{img.name ?? `附件 ${idx + 1}`}]
							</span>
						),
					)}
				</div>
			)}
			{p.files.length > 0 && (
				<div className="flex flex-wrap gap-1.5 max-w-full min-w-0">
					{p.files.map((file, idx) => {
						const isPasted = file.kind === "pasted_text";
						const meta = [
							file.sizeBytes !== undefined ? formatByteSize(file.sizeBytes) : "",
							file.charCount !== undefined ? `${file.charCount} 字` : "",
							file.previewText ?? "",
						]
							.filter(Boolean)
							.join(" · ");
						return (
							<button
								key={`${p.msgId}-file-${file.url ?? file.name}-${idx}`}
								type="button"
								className={cn(
									FILE_CHIP_BASE_CLASSES,
									isPasted ? "border-dashed border-accent-border" : "border-line hover:border-line-strong",
								)}
								title="点击查看附件内容"
								onClick={() =>
									p.onPreviewFile({
										kind: isPasted ? "pasted_text" : "file",
										name: file.name,
										url: file.url,
										content: file.url ? undefined : file.previewText,
										lineCount: file.lineCount,
										charCount: file.charCount,
										sizeBytes: file.sizeBytes,
									})
								}
							>
								<span className="shrink-0 text-sm leading-none" aria-hidden="true">
									{isPasted ? "¶" : "📄"}
								</span>
								<span className="flex flex-col gap-px min-w-0 overflow-hidden">
									<strong className="font-semibold truncate">
										{isPasted ? `粘贴文本${file.lineCount ? ` · ${file.lineCount} 行` : ""}` : file.name}
									</strong>
									<small className="text-ink-muted text-micro tabular-nums truncate">{meta}</small>
								</span>
							</button>
						);
					})}
				</div>
			)}
		</>
	);
}
