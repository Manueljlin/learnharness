import type { Api, Model } from "@earendil-works/pi-ai";
import { probeAcpModels, runCatalogCli, type RunCatalogCli } from "../acp/catalog.ts";
import { antigravityAdapter } from "./adapter.ts";
import { ANTIGRAVITY_API, ANTIGRAVITY_PROVIDER } from "./constants.ts";
import { acpEffortOption, acpModelOption, acpSessionId, effortLevelMap, setAdvertisedModel, type AcpOffer, type AcpSelect, type AcpSelectionClient } from "../acp/model-selection.ts";

const CATALOG_KEY = Symbol.for("lh.antigravity.models");
const ADMISSION_KEY = Symbol.for("lh.antigravity.runtime-admission");
const catalogGlobal = globalThis as typeof globalThis & {
	[CATALOG_KEY]?: readonly Model<Api>[];
	[ADMISSION_KEY]?: () => boolean;
};

/** Server-composed fresh opt-in and installation check. Unconfigured agent
 * contexts cannot launch the native CLI, even given catalog metadata. */
export function setAntigravityRuntimeAdmission(provider: () => boolean): void {
	catalogGlobal[ADMISSION_KEY] = provider;
}
export function antigravityRuntimeAllowed(): boolean {
	return catalogGlobal[ADMISSION_KEY]?.() === true;
}

/** One in-memory catalog shared by picker and engine across Next route modules. */
export function antigravityModels(): readonly Model<Api>[] {
	return catalogGlobal[CATALOG_KEY] ?? [];
}
export function antigravityModel(id: string): Model<Api> | undefined {
	return antigravityModels().find((model) => model.id === id);
}
export function setAntigravityModels(models: readonly Model<Api>[]): void {
	catalogGlobal[CATALOG_KEY] = models;
}

export function modelFromAntigravityOffer(offer: AcpOffer, effort?: AcpSelect, imageInput = true): Model<Api> {
	const thinkingLevelMap = effortLevelMap(effort);
	return {
		id: offer.id,
		name: offer.name,
		api: ANTIGRAVITY_API,
		provider: ANTIGRAVITY_PROVIDER,
		baseUrl: "",
		input: imageInput ? ["text", "image"] : ["text"],
		reasoning: Object.entries(thinkingLevelMap).some(([level, value]) => level !== "off" && value !== null),
		thinkingLevelMap,
		// Pi requires these placeholders. Client/catalog accounting reports
		// unknown pricing and context limits; the CLI owns actual routing.
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 1_048_576,
		maxTokens: 65_536,
	};
}

/** Ask for per-model effort choices only. These RPCs never request inference.
 * The initial model's choices must not leak onto the rest of the catalog. */
export async function surveyAntigravityModels(client: AcpSelectionClient, session: unknown, imageInput: boolean, budgetMs = 15_000, signal?: AbortSignal): Promise<Model<Api>[]> {
	acpSessionId(antigravityAdapter.labels, session);
	const modelOption = acpModelOption(session);
	if (!modelOption?.values.length) throw new Error("Antigravity did not advertise any models.");
	const efforts = new Map<string, AcpSelect | undefined>();
	if (modelOption.currentValue) efforts.set(modelOption.currentValue, acpEffortOption(session));
	const deadline = Date.now() + budgetMs;
	let selected = session;
	if (modelOption.configId) {
		for (const model of modelOption.values) {
			if (efforts.has(model.id)) continue;
			const remaining = deadline - Date.now();
			if (remaining <= 0 || signal?.aborted) break;
			try {
				selected = await setAdvertisedModel(antigravityAdapter.labels, client, selected, model.id, { timeoutMs: remaining, signal });
				efforts.set(model.id, acpEffortOption(selected));
			} catch {
				// A failed switch may have changed the session already. Stop rather
				// than infer the next model's currently active effort selector.
				break;
			}
		}
	}
	return modelOption.values.map((model) => modelFromAntigravityOffer(model, efforts.get(model.id), imageInput));
}

export type { RunCatalogCli } from "../acp/catalog.ts";

export class AntigravityCatalogRetirementError extends Error {
	constructor() { super("Could not confirm that the Antigravity metadata process stopped."); }
}

/** Use the user's installed, unmodified CLI and its native sign-in. No
 * authenticate, session/prompt, MCP tools, or credential-file inspection. */
export function probeAntigravityModels(binary: string, run: RunCatalogCli = runCatalogCli, signal?: AbortSignal): Promise<Model<Api>[]> {
	return probeAcpModels(antigravityAdapter, binary, {
		run,
		scratchPrefix: "lh-agy-catalog-",
		survey: (client, session, imageInput, surveySignal) => surveyAntigravityModels(client, session, imageInput, 15_000, surveySignal),
		retirementError: () => new AntigravityCatalogRetirementError(),
		signal,
	});
}
