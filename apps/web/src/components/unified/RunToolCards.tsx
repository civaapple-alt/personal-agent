import type { TaskRunToolCard } from "@pa/contracts";
import { useEffect, useId, useState } from "react";

function Diagram({ source }: { source: string }) {
	const id = useId().replace(/[^a-zA-Z0-9]/g, "");
	const [svg, setSvg] = useState("");
	const [error, setError] = useState(false);
	useEffect(() => {
		let active = true;
		void import("mermaid")
			.then(async ({ default: mermaid }) => {
				mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
				const result = await mermaid.render(`pa${id}`, source);
				if (active) setSvg(result.svg);
			})
			.catch(() => {
				if (active) setError(true);
			});
		return () => {
			active = false;
		};
	}, [id, source]);
	if (error) return <pre className="whitespace-pre-wrap">{source}</pre>;
	return svg ? (
		<div className="overflow-auto" dangerouslySetInnerHTML={{ __html: svg }} />
	) : (
		<span>正在渲染图表…</span>
	);
}

export function RunToolCards({
	cards,
	canExecute,
	onUseSuggestion,
}: {
	cards: TaskRunToolCard[];
	canExecute: boolean;
	onUseSuggestion: (value: string) => void;
}) {
	return (
		<>
			{cards.map((card) => {
				if (card.toolName === "web_search") {
					const links = Array.isArray(card.args.links) ? card.args.links : [];
					return (
						<section key={card.toolCallId} aria-label="网页检索结果">
							<strong>网页检索{card.args.failed === true ? "失败" : ""}</strong>
							{links.map((link, index) => {
								if (
									!link ||
									typeof link !== "object" ||
									!("title" in link) ||
									!("url" in link) ||
									typeof link.title !== "string" ||
									typeof link.url !== "string" ||
									!/^https?:\/\//.test(link.url)
								)
									return null;
								return (
									<div key={index}>
										<a
											href={link.url}
											target="_blank"
											rel="noopener noreferrer"
											className="text-accent underline"
										>
											{link.title}
										</a>
									</div>
								);
							})}
						</section>
					);
				}
				if (card.toolName === "suggest_next_steps") {
					const suggestions = Array.isArray(card.args.suggestions) ? card.args.suggestions : [];
					return (
						<section key={card.toolCallId} aria-label="后续建议" className="flex flex-wrap gap-2">
							{suggestions.map((item, index) => {
								if (
									!item ||
									typeof item !== "object" ||
									!("label" in item) ||
									!("prompt" in item) ||
									typeof item.label !== "string" ||
									typeof item.prompt !== "string"
								)
									return null;
								const prompt = item.prompt;
								return (
									<button
										key={`${index}-${prompt}`}
										type="button"
										disabled={!canExecute}
										className="rounded-sm border border-line px-2 py-1 text-xs text-accent"
										onClick={() => onUseSuggestion(prompt)}
									>
										{item.label}
									</button>
								);
							})}
						</section>
					);
				}
				const args = card.args;
				if (args.type === "diagram" && typeof args.mermaid === "string")
					return (
						<section key={card.toolCallId} aria-label="可视化图表">
							<Diagram source={args.mermaid} />
						</section>
					);
				if (args.type === "comparison" && Array.isArray(args.options))
					return (
						<section key={card.toolCallId} aria-label="方案对比" className="grid gap-2 sm:grid-cols-2">
							{args.options.map((entry: unknown, index: number) => {
								if (!entry || typeof entry !== "object" || !("name" in entry) || typeof entry.name !== "string")
									return null;
								const item = entry as Record<string, unknown>;
								return (
									<div key={index} className="rounded-sm border border-line p-2">
										<strong>{entry.name}</strong>
										{item.recommended === true && " · 推荐"}
										{typeof item.description === "string" && <p>{item.description}</p>}
										{["pros", "cons"].map((kind) =>
											Array.isArray(item[kind]) ? (
												<ul key={kind}>
													{(item[kind] as unknown[])
														.filter((v): v is string => typeof v === "string")
														.map((v) => (
															<li key={v}>
																{kind === "pros" ? "+ " : "− "}
																{v}
															</li>
														))}
												</ul>
											) : null,
										)}
										{typeof item.mermaid === "string" && <Diagram source={item.mermaid} />}
									</div>
								);
							})}
						</section>
					);
				return null;
			})}
		</>
	);
}
