import { getVibeBinary } from "../agent/vibe/binary.ts";
import { VibeCatalogRetirementError, vibeModels, probeVibeModels, setVibeModels, setVibeRuntimeAdmission } from "../agent/vibe/catalog.ts";
import { inspectVibeInstallation } from "../agent/vibe/installation.ts";
import { ensureVibeProfile } from "../agent/vibe/profile.ts";
import { VIBE_MINIMUM_VERSION, type VibeStatus } from "../core/contracts/vibe.ts";
import { settingsStore } from "../store/settings.ts";
import { initAuthEnv } from "./keys.ts";

/** Fresh admission state, not a process-wide cache. */
export function vibeEnabled(): boolean {
	return settingsStore.readSettings()?.vibe?.enabled === true;
}

interface CatalogCache {
	binary: string | null;
	status?: VibeStatus;
	checkedAt: number;
	inflight?: Promise<VibeStatus>;
	controller?: AbortController;
}
const STATE_KEY = Symbol.for("lh.vibe.catalog-state");
const stateGlobal = globalThis as typeof globalThis & { [STATE_KEY]?: CatalogCache };
function clearCache(): void {
	stateGlobal[STATE_KEY]?.controller?.abort();
	delete stateGlobal[STATE_KEY];
	setVibeModels([]);
}

/** Explicit opt-in, supported installation and discovered metadata, not
 * proof of quota, inference success or native tool confinement. */
export function vibeAvailable(): boolean {
	const cache = stateGlobal[STATE_KEY];
	return vibeEnabled() && !!cache?.binary && cache.binary === getVibeBinary()
		&& cache.status?.state === "meets-minimum" && cache.status.minimumVersion === VIBE_MINIMUM_VERSION && vibeModels().length > 0;
}
setVibeRuntimeAdmission(vibeAvailable);

/** Cold start only. Clients may request the dedicated status route without
 * delaying or repeatedly probing through the shared catalog GET. */
export function vibeDiscoveryNeeded(): boolean {
	if (!vibeEnabled()) return false;
	const binary = getVibeBinary();
	const cache = stateGlobal[STATE_KEY];
	return !!binary && (cache?.binary !== binary || !cache.status || cache.status.minimumVersion !== VIBE_MINIMUM_VERSION);
}

export function vibeCatalogError(): string | undefined {
	if (!vibeEnabled()) return undefined;
	const status = stateGlobal[STATE_KEY]?.status;
	return status?.catalogError;
}

const SUCCESS_TTL_MS = 5 * 60_000;
const FAILURE_TTL_MS = 15_000;
const DISCOVERY_ERROR = "Could not discover Mistral Vibe models. Check that vibe is signed in (run `vibe --setup`), then try again.";

/** Only an enabled provider can initiate discovery. Keep credentials and
 * metadata in their owning CLI; this process caches only the advertised
 * model list and a sanitized installation/discovery status. */
export async function refreshVibeCatalog({ force = false }: { force?: boolean } = {}): Promise<VibeStatus> {
	const base = { minimumVersion: VIBE_MINIMUM_VERSION, version: null };
	if (!vibeEnabled()) {
		clearCache();
		return { ...base, state: "version-unchecked" };
	}
	const binary = getVibeBinary();
	if (!binary) {
		clearCache();
		return { ...base, state: "not-found" };
	}
	let cache = stateGlobal[STATE_KEY];
	if (!cache || cache.binary !== binary) {
		clearCache();
		cache = { binary, checkedAt: 0 };
		stateGlobal[STATE_KEY] = cache;
	}
	if (cache.inflight) return cache.inflight;
	if (!force && cache.status?.minimumVersion === VIBE_MINIMUM_VERSION && Date.now() - cache.checkedAt < (cache.status.modelCount ? SUCCESS_TTL_MS : FAILURE_TTL_MS)) return cache.status;
	const target = cache;
	const controller = new AbortController();
	target.controller = controller;
	target.inflight = (async (): Promise<VibeStatus> => {
		initAuthEnv();
		let status = await inspectVibeInstallation(() => binary);
		let models: Awaited<ReturnType<typeof probeVibeModels>> = [];
		if (status.state === "meets-minimum" && !controller.signal.aborted) {
			// Sessions select this profile; without it they refuse to start.
			try { await ensureVibeProfile(); }
			catch (error) { status = { ...status, profileError: error instanceof Error ? error.message : String(error) }; }
		}
		if (status.state === "meets-minimum" && !status.profileError && !controller.signal.aborted) {
			try {
				models = await probeVibeModels(binary, undefined, controller.signal);
				if (!models.length) throw new Error("No models");
				status = { ...status, modelCount: models.length };
			} catch (error) {
				status = { ...status, catalogError: error instanceof VibeCatalogRetirementError ? error.message : DISCOVERY_ERROR };
			}
		}
		// A disabled or changed installation must not publish a late result.
		if (stateGlobal[STATE_KEY] === target) {
			if (!vibeEnabled() || binary !== getVibeBinary()) clearCache();
			else {
				setVibeModels(models);
				target.status = status;
				target.checkedAt = Date.now();
			}
		}
		return status;
	})().finally(() => {
		delete target.inflight;
		delete target.controller;
	});
	return target.inflight;
}
