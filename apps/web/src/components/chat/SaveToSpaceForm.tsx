import type { SpaceDto } from "../../api/space.ts";
import { Button, Input, Select } from "../../primitives/index.ts";

const SPACE_KIND_LABELS: Record<string, string> = { user: "个人", org: "组织", workspace: "仓库", member: "角色" };

export function SaveToSpaceForm(p: {
	draft: { messageId: string; spaceId: string; title: string };
	spaces: SpaceDto[];
	saving: boolean;
	saveBlocked: boolean;
	onChange: (next: { spaceId?: string; title?: string }) => void;
	onSubmit: () => void;
	onCancel: () => void;
}) {
	return (
		<form
			className="flex flex-wrap items-center gap-1.5 w-full p-2 border border-line rounded-md bg-surface"
			onSubmit={(e) => {
				e.preventDefault();
				p.onSubmit();
			}}
		>
			<Select
				size="sm"
				className="max-w-[210px]"
				aria-label="选择目标资料空间"
				value={p.draft.spaceId}
				disabled={p.saving}
				onChange={(e) => p.onChange({ spaceId: e.target.value })}
			>
				{p.spaces.map((space) => (
					<option key={space.id} value={space.id}>
						[{SPACE_KIND_LABELS[space.kind] ?? "自定义"}] {space.name}
					</option>
				))}
			</Select>
			<Input
				type="text"
				size="sm"
				className="flex-1 min-w-[140px]"
				aria-label="资料标题"
				placeholder="资料标题"
				value={p.draft.title}
				disabled={p.saving}
				onChange={(e) => p.onChange({ title: e.target.value })}
			/>
			<Button
				type="submit"
				variant="primary"
				size="xs"
				className="rounded-pill"
				disabled={p.saveBlocked || !p.draft.spaceId}
			>
				{p.saving ? "正在保存…" : "确认保存"}
			</Button>
			<Button variant="inline" size="xs" disabled={p.saving} onClick={p.onCancel}>
				取消
			</Button>
		</form>
	);
}
