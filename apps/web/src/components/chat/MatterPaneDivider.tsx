import { type RefObject, useCallback, useEffect, useState } from "react";
import { readStoredSetting, writeStoredSetting } from "../../utils/storage.ts";

const WIDTH_KEY = "pa.matter-side-pane-width";
const DEFAULT_WIDTH = 520;
const MIN_WIDTH = 320;
const MIN_CHAT_WIDTH = 380;

export function useMatterPaneWidth(stageRef: RefObject<HTMLDivElement | null>) {
	const [available, setAvailable] = useState(0);
	const [width, setWidth] = useState(() => {
		const saved = Number(readStoredSetting(WIDTH_KEY));
		return Number.isFinite(saved) && saved >= MIN_WIDTH ? saved : DEFAULT_WIDTH;
	});
	useEffect(() => {
		const stage = stageRef.current;
		if (!stage) return;
		const update = () => setAvailable(stage.getBoundingClientRect().width);
		update();
		const observer = new ResizeObserver(update);
		observer.observe(stage);
		return () => observer.disconnect();
	}, [stageRef]);
	const changeWidth = useCallback(
		(value: number) => {
			const available = stageRef.current?.getBoundingClientRect().width ?? window.innerWidth;
			const next = Math.round(
				Math.max(MIN_WIDTH, Math.min(value, Math.max(MIN_WIDTH, available - MIN_CHAT_WIDTH - 8))),
			);
			setWidth(next);
			writeStoredSetting(WIDTH_KEY, String(next));
		},
		[stageRef],
	);
	return { width, changeWidth, resizable: available >= MIN_WIDTH + MIN_CHAT_WIDTH + 8 && window.innerWidth > 960 };
}

export function MatterPaneDivider({
	stageRef,
	width,
	onChange,
}: {
	stageRef: RefObject<HTMLDivElement | null>;
	width: number;
	onChange: (width: number) => void;
}) {
	const fromPointer = (clientX: number) => {
		const bounds = stageRef.current?.getBoundingClientRect();
		if (bounds) onChange(bounds.right - clientX);
	};
	const maxWidth = Math.max(
		MIN_WIDTH,
		(stageRef.current?.getBoundingClientRect().width ?? width) - MIN_CHAT_WIDTH - 8,
	);
	return (
		<hr
			aria-label="调整右侧面板宽度"
			aria-orientation="vertical"
			aria-valuemin={MIN_WIDTH}
			aria-valuemax={Math.round(maxWidth)}
			aria-valuenow={Math.min(width, maxWidth)}
			tabIndex={0}
			className="m-0 h-full w-full border-0 cursor-col-resize bg-line-subtle hover:bg-accent focus-visible:bg-accent focus-visible:outline focus-visible:outline-accent"
			onPointerDown={(event) => {
				if (event.button !== 0) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				fromPointer(event.clientX);
			}}
			onPointerMove={(event) => {
				if (event.currentTarget.hasPointerCapture(event.pointerId)) fromPointer(event.clientX);
			}}
			onKeyDown={(event) => {
				if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
					event.preventDefault();
					onChange(width + (event.key === "ArrowLeft" ? 24 : -24));
				}
			}}
		/>
	);
}
