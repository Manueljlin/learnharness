import type { Api, Model } from "@earendil-works/pi-ai";
import { probeAcpModels, runCatalogCli, surveyAcpModels, type RunCatalogCli } from "../acp/catalog.ts";
import { effortLevelMap, type AcpOffer, type AcpSelect } from "../acp/model-selection.ts";
import { VIBE_API, VIBE_PROVIDER } from "../../core/contracts/vibe.ts";
import { vibeAdapter } from "./adapter.ts";

const CATALOG_KEY = Symbol.for("lh.vibe.models");
const ADMISSION_KEY = Symbol.for("lh.vibe.runtime-admission");
const catalogGlobal = globalThis as typeof globalThis & { [CATALOG_KEY]?: readonly Model<Api>[]; [ADMISSION_KEY]?: () => boolean };

/** Server-composed fresh opt-in and installation check. */
export function setVibeRuntimeAdmission(provider: () => boolean): void { catalogGlobal[ADMISSION_KEY] = provider; }
export function vibeRuntimeAllowed(): boolean { return catalogGlobal[ADMISSION_KEY]?.() === true; }

/** One in-memory catalog shared by picker and engine across Next route modules. */
export function vibeModels(): readonly Model<Api>[] { return catalogGlobal[CATALOG_KEY] ?? []; }
export function vibeModel(id: string): Model<Api> | undefined { return vibeModels().find((model) => model.id === id); }
export function setVibeModels(models: readonly Model<Api>[]): void { catalogGlobal[CATALOG_KEY] = models; }

export function modelFromVibeOffer(offer: AcpOffer, effort?: AcpSelect, imageInput = true): Model<Api> {
	const thinkingLevelMap = effortLevelMap(effort);
	return {
		id: offer.id, name: offer.name, api: VIBE_API, provider: VIBE_PROVIDER, baseUrl: "",
		input: imageInput ? ["text", "image"] : ["text"],
		reasoning: Object.entries(thinkingLevelMap).some(([level, value]) => level !== "off" && value !== null),
		thinkingLevelMap,
		// Pi placeholders; the CLI owns routing and billing.
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 32_768,
	};
}

export class VibeCatalogRetirementError extends Error {
	constructor() { super("Could not confirm that the Mistral Vibe metadata process stopped."); }
}

export function probeVibeModels(binary: string, run: RunCatalogCli = runCatalogCli, signal?: AbortSignal): Promise<Model<Api>[]> {
	return probeAcpModels(vibeAdapter, binary, {
		run,
		scratchPrefix: "lh-vibe-catalog-",
		survey: (client, session, imageInput, surveySignal) => surveyAcpModels(vibeAdapter.labels, client, session, (offer, effort) => modelFromVibeOffer(offer, effort, imageInput), 15_000, surveySignal),
		retirementError: () => new VibeCatalogRetirementError(),
		signal,
	});
}
