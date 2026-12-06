import { useEffect, useState } from "react";
import { formatCompactAge } from "../utils/formatters.ts";

interface CompactAgeProps {
	/** ISO timestamp the age is measured from. */
	iso: string;
	/** Appended after the age except for 「刚刚」, e.g. 「前」. */
	suffix?: string;
	className?: string;
}

/** Leaf `<time>` that owns a 1-minute tick so ages stay fresh without re-rendering its parent list. */
export function CompactAge({ iso, suffix = "", className }: CompactAgeProps) {
	const [now, setNow] = useState(() => Date.now());

	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);

	const age = formatCompactAge(iso, now);
	if (!age) return null;
	return (
		<time dateTime={iso} title={new Date(iso).toLocaleString("zh-CN")} className={className}>
			{age === "刚刚" ? age : `${age}${suffix}`}
		</time>
	);
}
