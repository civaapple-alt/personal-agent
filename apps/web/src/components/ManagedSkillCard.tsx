import type { ManagedSkillEntryDto } from "@pa/contracts/skill-trust";
import { Badge, Button, Card } from "../primitives/index.ts";

interface ManagedSkillCardProps {
	skill: ManagedSkillEntryDto;
	onOpenPreview: (skill: ManagedSkillEntryDto) => void;
}

/** One scoped Skill card in the list. */
export function ManagedSkillCard({ skill, onOpenPreview }: ManagedSkillCardProps) {
	return (
		<Card padding="sm" className="flex flex-col gap-1.5">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2 flex-wrap min-w-0">
					<strong className="text-sm font-semibold text-ink">{skill.name}</strong>
					<Badge tone="neutral">{skill.scopeLabel}</Badge>
				</div>
			</div>
			<p className="m-0 text-xs text-ink-secondary line-clamp-2 leading-normal">{skill.description}</p>
			{skill.scripts.length > 0 && (
				<div className="flex items-center gap-1.5 flex-wrap">
					{skill.scripts.map((script) => (
						<Badge key={script} tone="accent">
							{script}
						</Badge>
					))}
				</div>
			)}
			<div className="flex items-center justify-between gap-3 mt-0.5 flex-wrap">
				<span className="flex-1 min-w-0 font-mono text-micro text-ink-muted truncate" title={skill.filePath}>
					{skill.filePath}
				</span>
				<div className="flex items-center gap-1.5 shrink-0 flex-wrap">
					<Button variant="secondary" size="xs" onClick={() => onOpenPreview(skill)}>
						{skill.scripts.length > 0 ? `查看内容 (${skill.scripts.length + 1})` : "查看 SKILL.md"}
					</Button>
				</div>
			</div>
		</Card>
	);
}
