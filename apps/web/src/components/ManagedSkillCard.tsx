import { type ManagedSkillEntryDto, SKILL_TRUST_LEVEL_LABELS, type SkillTrustLevel } from "@pa/contracts/skill-trust";
import { Badge, Button, Card } from "../primitives/index.ts";
import { TRUST_BADGE_TONES } from "./skillsTrustUtils.ts";

interface ManagedSkillCardProps {
	skill: ManagedSkillEntryDto;
	busy: boolean;
	onOpenPreview: (skill: ManagedSkillEntryDto) => void;
	onSetTrust: (skill: ManagedSkillEntryDto, trustLevel: SkillTrustLevel) => void;
}

/** One PA-managed skill card in the list, with trust policy actions. */
export function ManagedSkillCard({ skill, busy, onOpenPreview, onSetTrust }: ManagedSkillCardProps) {
	return (
		<Card padding="sm" className="flex flex-col gap-1.5">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2 flex-wrap min-w-0">
					<strong className="text-sm font-semibold text-ink">{skill.name}</strong>
					<Badge tone="neutral">{skill.scopeLabel}</Badge>
					<Badge tone={TRUST_BADGE_TONES[skill.trustLevel]} dot>
						{SKILL_TRUST_LEVEL_LABELS[skill.trustLevel]}
					</Badge>
				</div>
				<span className="text-micro text-ink-muted">
					{skill.runCount > 0 ? `已执行 ${skill.runCount} 次` : "尚未触发脚本"}
				</span>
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
					{skill.canManage && skill.trustLevel !== "autonomous" && (
						<Button variant="primary" size="xs" disabled={busy} onClick={() => onSetTrust(skill, "autonomous")}>
							升级为自主执行
						</Button>
					)}
					{skill.canManage && skill.trustLevel !== "confirm" && (
						<Button variant="secondary" size="xs" disabled={busy} onClick={() => onSetTrust(skill, "confirm")}>
							设为执行前确认
						</Button>
					)}
					{skill.canManage && skill.trustLevel !== "disabled" && (
						<Button variant="inline" size="xs" disabled={busy} onClick={() => onSetTrust(skill, "disabled")}>
							停用脚本
						</Button>
					)}
				</div>
			</div>
		</Card>
	);
}
