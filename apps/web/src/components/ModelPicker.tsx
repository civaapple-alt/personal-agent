import type { ModelPickerChoice } from "@pa/contracts/board-model-pool";
import {
	allowsUnspecifiedThinkingLevel,
	defaultThinkingLevelForChoice,
	isMissingRequiredThinkingLevel,
} from "@pa/contracts/board-model-pool";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { fetchModelDefault, fetchModels, type ModelCatalogDto, type ModelSelection } from "../api/models.ts";
import { Button, FieldGroup, Select } from "../primitives/index.ts";
import { ModelCatalogChoices } from "./ModelCatalogChoices.tsx";
import { ModelPopover } from "./ModelPopover.tsx";

interface CatalogState {
	catalog: ModelCatalogDto | null;
	error: string | null;
	reload: () => void;
}

const ModelCatalogContext = createContext<CatalogState>({
	catalog: null,
	error: null,
	reload: () => {},
});

export function ModelCatalogProvider({ children }: { children: ReactNode }) {
	const [catalog, setCatalog] = useState<ModelCatalogDto | null>(null);
	const [error, setError] = useState<string | null>(null);
	const request = useRef<AbortController | null>(null);
	const reload = useCallback(() => {
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		void fetchModels(controller.signal).then(
			(result) => {
				if (controller.signal.aborted) return;
				setCatalog(result);
				setError(null);
			},
			(err: unknown) => {
				if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
			},
		);
	}, []);
	useEffect(() => {
		reload();
		return () => request.current?.abort();
	}, [reload]);

	const state = useMemo(() => ({ catalog, error, reload }), [catalog, error, reload]);
	return <ModelCatalogContext value={state}>{children}</ModelCatalogContext>;
}

export function useModelCatalog() {
	return useContext(ModelCatalogContext);
}

function useEffectiveModel(selection?: ModelSelection | null) {
	const { catalog } = useModelCatalog();
	const [resolved, setResolved] = useState<ModelSelection | null>(null);
	const provider = selection?.provider;
	const model = selection?.model;
	const thinkingLevel = selection?.thinkingLevel;
	const matchesPiDefault = catalog?.defaultModel?.provider === provider && catalog?.defaultModel?.model === model;
	useEffect(() => {
		if (!provider || !model || thinkingLevel || matchesPiDefault) return;
		const controller = new AbortController();
		void fetchModelDefault(provider, model, controller.signal).then(
			(result) => {
				if (!controller.signal.aborted) setResolved(result);
			},
			() => {},
		);
		return () => controller.abort();
	}, [provider, model, thinkingLevel, matchesPiDefault]);
	if (!selection || thinkingLevel) return selection;
	if (matchesPiDefault) return catalog?.defaultModel ?? selection;
	return resolved?.provider === provider && resolved?.model === model ? resolved : selection;
}

function modelLabel(model: ModelSelection) {
	return `${model.provider} / ${model.model}${model.thinkingLevel ? ` · ${model.thinkingLevel}` : ""}`;
}

interface ModelPickerProps {
	value: ModelSelection | null;
	onChange: (value: ModelSelection | null) => void;
	inheritLabel: string;
	inheritModel?: ModelSelection | null;
	disabled?: boolean;
}

function inheritedLabel(label: string, inherited?: ModelSelection | null) {
	return inherited ? `${label} · ${modelLabel(inherited)}` : label;
}

export function ModelPicker(props: ModelPickerProps) {
	const { value, inheritLabel, inheritModel, disabled } = props;
	const effective = useEffectiveModel(value ?? inheritModel);
	const label = value ? modelLabel(effective ?? value) : inheritedLabel(inheritLabel, effective ?? inheritModel);
	return (
		<div className="grid gap-1.5 min-w-0">
			<span className="text-xs font-medium text-ink-secondary">供应商与模型</span>
			<ModelPopover
				label={label}
				panelLabel="供应商与模型"
				accessibleLabel={`供应商与模型 · ${label}`}
				buttonClassName="w-full min-h-9 px-3 py-1.5 text-sm bg-stage text-ink border border-line rounded-sm hover:border-line-strong"
				disabled={disabled}
			>
				{() => <ModelPickerPanel {...props} />}
			</ModelPopover>
		</div>
	);
}

function ModelPickerPanel({ value, onChange, inheritLabel, inheritModel, disabled }: ModelPickerProps) {
	const { catalog, error, reload } = useModelCatalog();
	const levelSelectId = useId();
	// A non-empty pool narrows every picker; the full catalogue is only for the admin add flow.
	const choices = catalog?.choices;
	const options: ModelPickerChoice[] = choices?.models ?? catalog?.models ?? [];
	const filterActive = choices?.filterActive === true;
	const selected = value
		? options.find((option) => option.provider === value.provider && option.model === value.model)
		: undefined;
	const levels = selected?.thinkingLevels ?? [];
	const effective = useEffectiveModel(value ?? inheritModel);
	const inherited = inheritModel
		? `${inheritLabel} · ${modelLabel(value ? inheritModel : (effective ?? inheritModel))}`
		: inheritLabel;
	const allowUnspecified = allowsUnspecifiedThinkingLevel(selected, filterActive);
	// A legacy value without a level on an explicit-only model must not look as if a level were selected.
	const missingRequiredLevel = isMissingRequiredThinkingLevel({
		choice: selected,
		filterActive,
		thinkingLevel: value?.thinkingLevel,
	});
	const applyModel = (selection: typeof value) => {
		if (!selection) {
			onChange(null);
			return;
		}
		// Explicit-only pool models must not stay level-less: preselect their first allowed level.
		const choice = options.find(
			(option) => option.provider === selection.provider && option.model === selection.model,
		);
		const fallback = defaultThinkingLevelForChoice(choice, filterActive);
		onChange(fallback ? { ...selection, thinkingLevel: fallback } : selection);
	};
	return (
		<div className="grid gap-2 min-w-0">
			<ModelCatalogChoices
				models={options}
				value={value}
				inheritLabel={inherited}
				disabled={disabled}
				onChange={applyModel}
			/>
			{value && (
				<FieldGroup label="思考等级" htmlFor={levelSelectId}>
					<Select
						id={levelSelectId}
						size="sm"
						value={value.thinkingLevel ?? ""}
						disabled={disabled || !selected}
						onChange={(event) =>
							onChange({ ...value, thinkingLevel: levels.find((level) => level === event.currentTarget.value) })
						}
					>
						{allowUnspecified && (
							<option value="">
								由 Pi 决定
								{!value.thinkingLevel && effective?.thinkingLevel ? ` · ${effective.thinkingLevel}` : ""}
							</option>
						)}
						{missingRequiredLevel && (
							<option value="" disabled>
								未指定（当前组合不在常用池）
							</option>
						)}
						{value.thinkingLevel && !levels.includes(value.thinkingLevel) && (
							<option value={value.thinkingLevel}>{value.thinkingLevel}（当前不可用）</option>
						)}
						{levels.map((level) => (
							<option key={level} value={level}>
								{level}
							</option>
						))}
					</Select>
				</FieldGroup>
			)}
			{filterActive && (
				<p className="m-0 text-micro text-ink-muted">
					仅可从此处的常用模型池选择；管理员可在平台设置的常用模型池中调整范围。
				</p>
			)}
			{filterActive && value && !selected && (
				<p className="m-0 text-micro text-warn-text">
					当前选择 {modelLabel(value)} 当前不在常用池，重新保存前请改选池内模型。
				</p>
			)}
			{error && (
				<div className="flex flex-wrap items-center gap-2 text-xs text-danger-text">
					<output>{error}</output>
					<Button variant="secondary" size="xs" className="rounded-pill" onClick={reload}>
						重新读取
					</Button>
				</div>
			)}
			{catalog && !options.length && (
				<p className="m-0 text-xs text-ink-muted leading-normal">在运行工作台的系统账号下登录 Pi，添加可用模型。</p>
			)}
		</div>
	);
}

export function MatterModelControl({
	label = "主责模型",
	value,
	roleModel,
	leadKnown,
	disabled,
	immediate = false,
	onSave,
}: {
	label?: "主责模型" | "架构师模型";
	value: ModelSelection | null;
	roleModel: ModelSelection | null;
	leadKnown: boolean;
	disabled: boolean;
	immediate?: boolean;
	onSave: (value: ModelSelection | null) => void | Promise<void>;
}) {
	const { catalog, reload } = useModelCatalog();
	const [draft, setDraft] = useState<ModelSelection | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const inherited = leadKnown
		? (roleModel ?? catalog?.platformDefault ?? catalog?.defaultModel)
		: (catalog?.platformDefault ?? catalog?.defaultModel);
	const effective = useEffectiveModel(value ?? inherited);
	const buttonLabel = value
		? `${label} · ${modelLabel(effective ?? value)}`
		: effective
			? `${label} · ${leadKnown ? modelLabel(effective) : `默认 (${modelLabel(effective)})`}`
			: `选择${label}`;

	const save = async (close: () => void) => {
		setSaving(true);
		setError(null);
		try {
			await onSave(draft);
			close();
		} catch (error) {
			setError(error instanceof Error ? error.message : String(error));
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="min-w-0 max-w-[min(38ch,42vw)]">
			<ModelPopover
				label={buttonLabel}
				panelLabel={label}
				buttonClassName="max-w-full h-8 px-2.5 text-xs bg-stage text-ink-secondary border border-line rounded-pill hover:bg-hover hover:border-line-strong hover:text-ink"
				align="end"
				disabled={disabled}
				closeDisabled={saving}
				onOpen={() => {
					reload();
					setDraft(value);
					setError(null);
				}}
			>
				{(close) => (
					<>
						<ModelPickerPanel
							value={immediate ? value : draft}
							onChange={immediate ? (selection) => void onSave(selection) : setDraft}
							inheritLabel={leadKnown ? "按岗位配置" : "按自动匹配的岗位配置"}
							inheritModel={inherited}
							disabled={saving}
						/>
						{error && (
							<p className="m-0 text-xs text-danger-text leading-normal" role="alert">
								{error}
							</p>
						)}
						{!immediate && (
							<div className="flex justify-end">
								<Button
									variant="primary"
									size="xs"
									className="rounded-pill"
									disabled={saving || disabled}
									onClick={() => void save(close)}
								>
									{saving ? "保存中…" : "应用"}
								</Button>
							</div>
						)}
					</>
				)}
			</ModelPopover>
		</div>
	);
}
