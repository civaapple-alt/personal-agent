import type { TaskRunArtifactDto } from "@pa/contracts";
import type { SpaceDocumentMetaDto } from "@pa/contracts/space";
import { CompactAge } from "../../primitives/index.ts";
import { fileArtifactView, isSpaceArtifact, isWorkspaceFileArtifact, spaceArtifactView } from "./run-artifact-view.ts";

interface RunArtifactChipsProps {
	artifacts: readonly TaskRunArtifactDto[];
	spaceDocs: readonly SpaceDocumentMetaDto[];
	onOpenSpaceDoc: (artifact: TaskRunArtifactDto) => void;
}

/** Space documents as owner | title chips. Workspace files sit on their own line. */
export function RunArtifactChips({ artifacts, spaceDocs, onOpenSpaceDoc }: RunArtifactChipsProps) {
	const files = artifacts.filter(isWorkspaceFileArtifact);
	const rest = artifacts.filter((artifact) => !isWorkspaceFileArtifact(artifact));
	return (
		<div className="flex flex-col gap-1.5">
			{rest.length > 0 && (
				<div className="flex items-center gap-1.5 flex-wrap">
					{rest.map((artifact, idx) => {
						const key = `${idx}:${artifact.kind}:${artifact.label}`;
						if (artifact.kind === "url" && artifact.url) {
							return (
								<a
									key={key}
									href={artifact.url}
									target="_blank"
									rel="noopener noreferrer"
									className="inline-flex max-w-full items-center rounded-pill border border-line bg-stage px-2 py-0.5 text-micro text-accent hover:border-accent-border no-underline"
								>
									<span className="truncate">{artifact.label}</span>
								</a>
							);
						}
						if (isSpaceArtifact(artifact)) {
							const view = spaceArtifactView(artifact, spaceDocs);
							const tip = [view.owner, view.revision != null ? `修订 v${view.revision}` : "", view.path]
								.filter(Boolean)
								.join(" · ");
							return (
								<button
									key={key}
									type="button"
									title={tip}
									className="inline-flex max-w-full items-stretch overflow-hidden rounded-pill border border-accent-border bg-accent-soft text-micro cursor-pointer hover:bg-hover"
									onClick={() => onOpenSpaceDoc(artifact)}
								>
									{view.owner && (
										<span className="shrink-0 border-r border-accent-border bg-stage px-2 py-0.5 text-ink-secondary">
											{view.owner}
										</span>
									)}
									<span className="min-w-0 truncate px-2 py-0.5 text-accent">{view.title}</span>
									{view.updatedAt && (
										<CompactAge
											iso={view.updatedAt}
											suffix="前"
											className="shrink-0 self-center pr-2 text-ink-muted"
										/>
									)}
								</button>
							);
						}
						return (
							<span
								key={key}
								title={artifact.path ?? artifact.label}
								className="inline-flex max-w-full items-center rounded-pill border border-line bg-stage px-2 py-0.5 text-micro text-ink-secondary"
							>
								<span className="truncate">{artifact.label}</span>
							</span>
						);
					})}
				</div>
			)}
			{files.length > 0 && (
				<div className="flex flex-col gap-0.5">
					<span className="text-micro text-ink-muted">仓库文件</span>
					{files.map((artifact, idx) => {
						const view = fileArtifactView(artifact);
						return (
							<span
								key={`${idx}:${view.path}`}
								title={view.detail ? `${view.detail}\n${view.path}` : view.path}
								className="truncate font-mono text-micro text-ink-secondary"
							>
								{view.name}
							</span>
						);
					})}
				</div>
			)}
		</div>
	);
}
