import { useEffect, useRef, useState } from "react";
import { writeTextToClipboard } from "../clipboard.ts";

export function useCopyFeedback(resetMs = 1800) {
	const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
	const resetTimerRef = useRef<number | null>(null);

	useEffect(
		() => () => {
			if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
		},
		[],
	);

	const copyMessage = async (messageId: string, content: string) => {
		const ok = await writeTextToClipboard(content);
		if (!ok) return;
		setCopiedMessageId(messageId);
		if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
		resetTimerRef.current = window.setTimeout(() => {
			setCopiedMessageId((prev) => (prev === messageId ? null : prev));
			resetTimerRef.current = null;
		}, resetMs);
	};

	return { copiedMessageId, copyMessage };
}
