/** Superadmin 常用模型池 editor: add models on demand, keep defaults and availability visible (P-0919 S3R). */

import { dedupeBoardModelEntries, formatBoardModelEntry, isSameBoardModelEntry } from "@pa/contracts/board-model-pool";
import type { ModelSelection } from "@pa/contracts/model-selection";
import type { BoardModelPoolEntry, BoardModelPoolSettings } from "@pa/contracts/organization";
import type { ModelCatalogDto } from "../api/models.ts";
import { Badge, Banner, Button, EmptyState, Select } from "../primitives/index.ts";
import { ModelCatalogChoices } from "./ModelCatalogChoices.tsx";
import { ModelPopover } from "./ModelPopover.tsx";

export interface BoardModelPoolEditorProps {
	value: BoardModelPoolSettings;
	onChange: (next: BoardModelPoolSettings) => void;
	/** Full current Pi catalogue: the pool is *added to* from here, never pre-filled with a matrix. */
	catalog: ModelCatalogDto | null;
	catalogError: string | null;
	onReloadCatalog: () => void;
	disabled: boolean;
}

function entryKey(entry: BoardModelPoolEntry): string {
	return `${entry.provider}::${entry.model}::${entry.thinkingLevel ?? ""}`;
}

function catalogHasEntry(catalog: ModelCatalogDto | null, entry: BoardModelPoolEntry): boolean {
	const model = catalog?.models.find((item) => item.provider === entry.provider && item.model === entry.model);
	if (!model) return false;
	return entry.thinkingLevel === undefined || model.thinkingLevels.includes(entry.thinkingLevel);
}

/** Empty pool used when an older settings record has no pool yet. */
export const EMPTY_BOARD_MODEL_POOL: BoardModelPoolSettings = {
	enabled: false,
	models: [],
	builderDefault: null,
	verifierDefault: null,
};

/** Reads the saved pool, tolerating settings records written before the pool existed. */
export function readSavedBoardModelPool(settings: {
	boardModelPool?: BoardModelPoolSettings | null;
}): BoardModelPoolSettings {
	const saved = settings.boardModelPool;
	if (!saved) return EMPTY_BOARD_MODEL_POOL;
	return {
		enabled: saved.enabled === true,
		models: dedupeBoardModelEntries(saved.models ?? []),
		builderDefault: saved.builderDefault ?? null,
		verifierDefault: saved.verifierDefault ?? null,
	};
}

export function BoardModelPoolEditor({
	value,
	onChange,
	catalog,
	catalogError,
	onReloadCatalog,
	disabled,
}: BoardModelPoolEditorProps) {
	const addEntry = (selection: ModelSelection | null) => {
		if (!selection) return;
		const entry: BoardModelPoolEntry = {
			provider: selection.provider,
			model: selection.model,
			...(selection.thinkingLevel ? { thinkingLevel: selection.thinkingLevel } : {}),
		};
		if (value.models.some((existing) => isSameBoardModelEntry(existing, entry))) return;
		onChange({ ...value, models: dedupeBoardModelEntries([...value.models, entry]) });
	};
	const removeEntry = (entry: BoardModelPoolEntry) => {
		const models = value.models.filter((existing) => !isSameBoardModelEntry(existing, entry));
		const keep = (current: BoardModelPoolEntry | null) =>
			current && models.some((existing) => isSameBoardModelEntry(existing, current)) ? current : null;
		onChange({
			...value,
			models,
			builderDefault: keep(value.builderDefault),
			verifierDefault: keep(value.verifierDefault),
		});
	};
	const selectDefault = (role: "builderDefault" | "verifierDefault", key: string) => {
		onChange({ ...value, [role]: key ? (value.models.find((entry) => entryKey(entry) === key) ?? null) : null });
	};
	const filterActive = value.models.length > 0;

	return (
		<div className="flex flex-col gap-2.5">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<h3 className="m-0 text-sm font-semibold text-ink">常用模型池</h3>
				<label className="flex items-center gap-2 text-xs text-ink-secondary">
					<input
						type="checkbox"
						className="accent-accent cursor-pointer"
						checked={value.enabled}
						disabled={disabled || !filterActive}
						onChange={(event) => onChange({ ...value, enabled: event.target.checked })}
					/>
					启用 Board 自动配模
				</label>
			</div>
			<p className="m-0 text-xs text-ink-muted">
				模型来自「当前 Pi 可用模型」，不代表订阅状态或额度。池非空时，全局默认、组织角色、事项主责与 Board
				成员都只能从这里选择；池为空时各入口保持完整 Pi 目录。「启用 Board 自动配模」只控制 创建 Builder/Verifier
				时是否自动填入角色默认模型。
			</p>
			{catalogError && (
				<Banner
					tone="danger"
					actions={
						<Button variant="inline" size="xs" onClick={onReloadCatalog}>
							重新读取
						</Button>
					}
				>
					读取当前 Pi 可用模型失败：{catalogError}
				</Banner>
			)}
			<div className="flex items-center gap-2 flex-wrap">
				<ModelPopover
					label="添加模型"
					panelLabel="从当前 Pi 可用模型添加"
					buttonClassName="min-h-8 px-3 py-1 text-xs bg-stage text-ink border border-line rounded-sm hover:border-line-strong"
					disabled={disabled}
				>
					{(close) => (
						<div className="grid gap-2">
							<ModelCatalogChoices
								models={catalog?.models ?? []}
								value={null}
								inheritLabel="不设置"
								disabled={disabled}
								onChange={(selection) => {
									addEntry(selection);
									close();
								}}
							/>
							<p className="m-0 text-micro text-ink-muted">
								这里显示完整目录；加入常用池后才会出现在其他模型选择器中。
							</p>
						</div>
					)}
				</ModelPopover>
				<span className="text-micro text-ink-muted">
					{filterActive
						? `已选 ${value.models.length} 个组合，其他入口只显示这些组合`
						: "池为空，其他入口显示完整 Pi 目录"}
				</span>
			</div>
			{value.models.length === 0 ? (
				<EmptyState compact title="常用模型池为空。" description="点击「添加模型」从当前 Pi 目录中选择。" />
			) : (
				<ul className="list-none m-0 p-0 flex flex-col gap-1" aria-label="已选常用模型">
					{value.models.map((entry) => {
						const available = catalogHasEntry(catalog, entry);
						return (
							<li
								key={entryKey(entry)}
								className="flex items-center justify-between gap-2 px-2 py-1 rounded-sm border border-line bg-surface"
							>
								<span className="font-mono text-xs text-ink truncate">{formatBoardModelEntry(entry)}</span>
								<span className="flex items-center gap-1.5 shrink-0">
									{available ? (
										<Badge tone="success" size="xs">
											当前可用
										</Badge>
									) : (
										<Badge tone="warn" size="xs" title="当前 Pi 目录中已找不到该模型或思考等级">
											当前不可用
										</Badge>
									)}
									<Button variant="inline" size="xs" disabled={disabled} onClick={() => removeEntry(entry)}>
										移除
									</Button>
								</span>
							</li>
						);
					})}
				</ul>
			)}
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
				{(["builderDefault", "verifierDefault"] as const).map((role) => (
					<div key={role} className="flex flex-col gap-1 text-xs text-ink-secondary">
						<span>{role === "builderDefault" ? "Builder 默认" : "Verifier 默认"}</span>
						<Select
							size="sm"
							aria-label={role === "builderDefault" ? "Builder 默认模型" : "Verifier 默认模型"}
							value={value[role] ? entryKey(value[role]) : ""}
							disabled={disabled || value.models.length === 0}
							onChange={(event) => selectDefault(role, event.target.value)}
						>
							<option value="">未配置（启用后派发该角色会失败）</option>
							{value.models.map((entry) => (
								<option key={entryKey(entry)} value={entryKey(entry)}>
									{formatBoardModelEntry(entry)}
								</option>
							))}
						</Select>
					</div>
				))}
			</div>
			{filterActive && value.enabled && !value.builderDefault && (
				<p className="m-0 text-xs text-warn-text">
					启用后未配置 Builder 默认模型时，未指定模型的 Builder 派发会被拒绝。
				</p>
			)}
		</div>
	);
}
