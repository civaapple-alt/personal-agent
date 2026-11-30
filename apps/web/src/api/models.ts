import type { ModelPickerChoices } from "@pa/contracts/board-model-pool";
import type { ModelSelection, PiModelCatalog } from "@pa/contracts/model-selection";
import { requestJson } from "./client.ts";

export type { ModelPickerChoice, ModelPickerChoices } from "@pa/contracts/board-model-pool";
export type { ModelSelection };

export interface ModelCatalogDto extends PiModelCatalog {
	platformDefault: ModelSelection | null;
	/** Non-empty pool ⇒ pickers may only offer these exact entries (`filterActive`). */
	choices?: ModelPickerChoices;
}

export function fetchModels(signal?: AbortSignal): Promise<ModelCatalogDto> {
	return requestJson("/api/models", { signal });
}

export async function fetchModelDefault(provider: string, model: string, signal: AbortSignal) {
	const query = new URLSearchParams({ provider, model });
	const response = await requestJson<Pick<ModelCatalogDto, "defaultModel">>(`/api/models?${query}`, { signal });
	return response.defaultModel;
}
