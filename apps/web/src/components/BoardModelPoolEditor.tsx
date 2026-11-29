/** Superadmin 「Board 常用模型池」 editor: allowed selections plus Builder/Verifier defaults (P-0919 S3). */

import {
	dedupeBoardModelEntries,
	findBoardModelEntry,
	formatBoardModelEntry,
	isSameBoardModelEntry,
} from "@pa/contracts/board-model-pool";
import type { BoardModelPoolEntry, BoardModelPoolSettings } from "@pa/contracts/organization";
import type { ModelCatalogDto } from "../api/models.ts";
import { Badge, Banner, Button, EmptyState, Select } from "../primitives/index.ts";
import { cn } from "../utils/cn.ts";

export interface BoardModelPoolEditorProps {
	value: BoardModelPoolSettings;
	onChange: (next: BoardModelPoolSettings) => void;
	/** Current Pi catalogue; the pool is chosen from it, never from a hardcoded model list. */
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

export function BoardModelPoolEditor({
	value,
	onChange,
	catalog,
	catalogError,
	onReloadCatalog,
	disabled,
}: BoardModelPoolEditorProps) {
	const providers = [...new Set((catalog?.models ?? []).map((model) => model.provider))];
	const toggleEntry = (entry: BoardModelPoolEntry) => {
		const models = value.models.some((existing) => isSameBoardModelEntry(existing, entry))
			? value.models.filter((existing) => !isSameBoardModelEntry(existing, entry))
			: dedupeBoardModelEntries([...value.models, entry]);
		// Dropping an entry also clears a default that pointed at it.
		const keepDefault = (current: BoardModelPoolEntry | null) =>
			current && models.some((existing) => isSameBoardModelEntry(existing, current)) ? current : null;
		onChange({
			...value,
			models,
			builderDefault: keepDefault(value.builderDefault),
			verifierDefault: keepDefault(value.verifierDefault),
		});
	};
	const selectDefault = (role: "builderDefault" | "verifierDefault", key: string) => {
		onChange({ ...value, [role]: key ? (value.models.find((entry) => entryKey(entry) === key) ?? null) : null });
	};

	return (
		<div className="flex flex-col gap-2.5">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<h3 className="m-0 text-sm font-semibold text-ink">Board 常用模型池</h3>
				<label className="flex items-center gap-2 text-xs text-ink-secondary">
					<input
						type="checkbox"
						className="accent-accent cursor-pointer"
						checked={value.enabled}
						disabled={disabled}
						onChange={(event) => onChange({ ...value, enabled: event.target.checked })}
					/>
					启用 Board 自动配模
				</label>
			</div>
			<p className="m-0 text-xs text-ink-muted">
				模型列表来自「当前 Pi 可用模型」，不代表订阅状态或额度；停用后 Board 派发保持原有继承行为。
			</p>
			{catalogError ? (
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
			) : (
				<div className="flex flex-col gap-2">
					{providers.length === 0 ? (
						<EmptyState compact title="当前 Pi 未提供可用模型。" />
					) : (
						providers.map((provider) => (
							<div key={provider} className="flex flex-col gap-1">
								<span className="text-micro font-semibold tracking-wider text-ink-muted">{provider}</span>
								<div className="flex flex-wrap gap-1">
									{(catalog?.models ?? [])
										.filter((model) => model.provider === provider)
										.flatMap((model) => {
											const levels =
												model.thinkingLevels.length > 0
													? model.thinkingLevels.filter((level) => level !== "off")
													: [undefined];
											return levels.map((level) => {
												const entry: BoardModelPoolEntry = {
													provider,
													model: model.model,
													...(level ? { thinkingLevel: level } : {}),
												};
												const active = value.models.some((existing) =>
													isSameBoardModelEntry(existing, entry),
												);
												return (
													<button
														key={entryKey(entry)}
														type="button"
														aria-pressed={active}
														disabled={disabled}
														onClick={() => toggleEntry(entry)}
														className={cn(
															"px-2 py-0.5 rounded-pill text-micro border transition-colors cursor-pointer",
															active
																? "border-accent bg-accent-soft text-accent font-semibold"
																: "border-line bg-stage text-ink-secondary font-medium hover:border-line-strong hover:text-ink",
														)}
													>
														{model.model}
														{level ? ` · ${level}` : ""}
													</button>
												);
											});
										})}
								</div>
							</div>
						))
					)}
				</div>
			)}
			{value.models.length === 0 ? (
				<p className="m-0 text-xs text-ink-muted">尚未选择任何组合；启用自动配模前请至少添加一个模型。</p>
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
								{available ? (
									<Badge tone="success" size="xs">
										当前可用
									</Badge>
								) : (
									<Badge tone="warn" size="xs" title="当前 Pi 目录中已找不到该模型或思考等级">
										当前不可用
									</Badge>
								)}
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
			{value.enabled && !value.builderDefault && value.models.length > 0 && (
				<p className="m-0 text-xs text-warn-text">
					启用后未配置 Builder 默认模型时，未指定模型的 Builder 派发会被拒绝。
				</p>
			)}
		</div>
	);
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
		builderDefault: saved.builderDefault
			? (findBoardModelEntry({ ...saved, models: saved.models ?? [] }, saved.builderDefault) ?? saved.builderDefault)
			: null,
		verifierDefault: saved.verifierDefault
			? (findBoardModelEntry({ ...saved, models: saved.models ?? [] }, saved.verifierDefault) ??
				saved.verifierDefault)
			: null,
	};
}
