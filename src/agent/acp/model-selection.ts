import { clampThinkingLevel } from "@earendil-works/pi-ai";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { AcpRequestOptions } from "./acp-client.ts";
import type { AcpAgentAdapter, AcpLabels } from "./adapter.ts";

export interface AcpOffer { id: string; name: string }
export interface AcpSelect {
	configId?: string;
	currentValue?: string;
	values: AcpOffer[];
}

export interface AcpSelectionClient {
	request<T = unknown>(method: string, params?: Record<string, unknown>, options?: AcpRequestOptions): Promise<T>;
}

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function nonempty(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value : undefined;
}

/** ACP select options can contain groups. IDs remain exactly as advertised. */
function selectValues(value: unknown): AcpOffer[] {
	const seen = new Set<string>();
	const values: AcpOffer[] = [];
	function visit(entries: unknown, depth: number) {
		if (!Array.isArray(entries) || depth > 8) return;
		for (const raw of entries) {
			const entry = record(raw);
			if (!entry) continue;
			const id = nonempty(entry.value);
			if (id && !seen.has(id)) {
				seen.add(id);
				values.push({ id, name: nonempty(entry.name) ?? id });
			} else if (!id) visit(entry.options, depth + 1);
		}
	}
	visit(value, 0);
	return values;
}

function configSelect(session: unknown, predicate: (option: Record<string, unknown>) => boolean): AcpSelect | undefined {
	const options = record(session)?.configOptions;
	if (!Array.isArray(options)) return;
	for (const raw of options) {
		const option = record(raw);
		if (!option || option.type !== "select" || !predicate(option)) continue;
		const configId = nonempty(option.id);
		if (configId) return { configId, currentValue: nonempty(option.currentValue), values: selectValues(option.options) };
	}
}

export function acpModelOption(session: unknown): AcpSelect | undefined {
	const config = configSelect(session, (option) => option.id === "model")
		?? configSelect(session, (option) => option.category === "model");
	if (config) return config;
	// Compatibility with ACP's older model selector. Never infer model IDs.
	const models = record(record(session)?.models);
	if (!models || !Array.isArray(models.availableModels)) return;
	return {
		currentValue: nonempty(models.currentModelId),
		values: selectValues(models.availableModels.map((raw) => ({ value: record(raw)?.modelId, name: record(raw)?.name }))),
	};
}

export function acpEffortOption(session: unknown): AcpSelect | undefined {
	return configSelect(session, (option) => ["effort", "reasoning_effort", "thought_level", "thinking"].includes(String(option.id))
		|| ["thought_level", "thinking"].includes(String(option.category)));
}

const THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** Only use tiers we can identify in an actual offered value. Unknown tiers
 * remain the CLI's choice; do not fabricate a value or suffix. */
export function effortLevelMap(option: AcpSelect | undefined): Record<ThinkingLevel, string | null> {
	const map = Object.fromEntries(THINKING_LEVELS.map((level) => [level, null])) as Record<ThinkingLevel, string | null>;
	for (const value of option?.values ?? []) {
		const level = THINKING_LEVELS.find((level) => level === value.id.toLowerCase());
		if (level && (map[level] === null || value.id === option?.currentValue)) map[level] = value.id;
	}
	return map;
}

export function acpSessionId(labels: AcpLabels, session: unknown): string {
	const id = nonempty(record(session)?.sessionId);
	if (!id) throw new Error(`${labels.agent} did not create an ACP session.`);
	return id;
}

/** Shared by discovery and runtime. Verify the model change before trusting
 * its effort choices (those in session/new describe the initial model only). */
export async function setAdvertisedModel(labels: AcpLabels, client: AcpSelectionClient, session: unknown, modelId: string, options?: AcpRequestOptions): Promise<unknown> {
	const selector = acpModelOption(session);
	if (!selector?.values.some((model) => model.id === modelId)) throw new Error(`The selected model is not advertised by ${labels.agent}. Refresh the model catalog.`);
	if (selector.currentValue === modelId) return session;
	const sessionId = acpSessionId(labels, session);
	if (!selector.configId) {
		await client.request("session/set_model", { sessionId, modelId }, options);
		// Legacy method returns no updated effort options. The previous model's
		// options are not applicable to this one.
		return undefined;
	}
	const result = await client.request("session/set_config_option", { sessionId, configId: selector.configId, value: modelId }, options);
	if (acpModelOption(result)?.currentValue !== modelId) throw new Error(`${labels.agent} did not confirm the selected model.`);
	return { ...record(result), sessionId };
}

async function ensurePermissionMode(agent: AcpModelSelectionAgent, client: AcpSelectionClient, session: unknown, sessionId: string, options?: AcpRequestOptions): Promise<unknown> {
	const { labels, permissionModeValue: value } = agent;
	const mode = configSelect(session, (option) => option.id === "mode" || option.category === "mode");
	if (!mode?.configId || mode.currentValue === value) return session;
	if (!mode.values.some((offer) => offer.id === value)) throw new Error(`${labels.agent} did not offer its ${value} permission mode.`);
	const result = await client.request("session/set_config_option", { sessionId, configId: mode.configId, value }, options);
	if (configSelect(result, (option) => option.id === mode.configId)?.currentValue !== value) throw new Error(`${labels.agent} did not confirm its ${value} permission mode.`);
	return result;
}

export type AcpModelSelectionAgent = Pick<AcpAgentAdapter, "labels" | "permissionModeValue">;

export async function selectAcpModel(agent: AcpModelSelectionAgent, client: AcpSelectionClient, session: unknown, modelId: string, thinkingLevel?: ThinkingLevel, options?: AcpRequestOptions): Promise<void> {
	const sessionId = acpSessionId(agent.labels, session);
	const selected = await setAdvertisedModel(agent.labels, client, session, modelId, options);
	const permitted = await ensurePermissionMode(agent, client, selected ?? session, sessionId, options);
	// Legacy model switching does not report the new model's effort choices.
	const effort = selected === undefined ? undefined : acpEffortOption(permitted);
	if (!effort?.configId) return;
	const thinkingLevelMap = effortLevelMap(effort);
	// No recognized levels means no meaningful override. Pi forwards off as
	// undefined for simple streams; if off is not offered, keep the CLI default.
	if (!Object.values(thinkingLevelMap).some((value) => value !== null)) return;
	const requested = thinkingLevel ?? "off";
	if (requested === "off" && !thinkingLevelMap.off) return;
	const level = clampThinkingLevel({ reasoning: true, thinkingLevelMap } as Parameters<typeof clampThinkingLevel>[0], requested);
	const value = thinkingLevelMap[level];
	if (!value || value === effort.currentValue) return;
	const result = await client.request("session/set_config_option", { sessionId, configId: effort.configId, value }, options);
	if (acpEffortOption(result)?.currentValue !== value) throw new Error(`${agent.labels.agent} did not confirm the selected thinking level.`);
}

/** Select each required config value and confirm it. Returns the session state
 * after the last change, keeping the session id. */
export async function applyAcpConfigOptions(labels: AcpLabels, client: AcpSelectionClient, session: unknown, required: Readonly<Record<string, string>>, options?: AcpRequestOptions): Promise<unknown> {
	const sessionId = acpSessionId(labels, session);
	let current = session;
	for (const [configId, value] of Object.entries(required)) {
		const option = configSelect(current, (candidate) => candidate.id === configId);
		if (!option?.values.some((offer) => offer.id === value)) throw new Error(`${labels.agent} did not offer ${configId} "${value}".`);
		if (option.currentValue === value) continue;
		const result = await client.request("session/set_config_option", { sessionId, configId, value }, options);
		if (configSelect(result, (candidate) => candidate.id === configId)?.currentValue !== value) throw new Error(`${labels.agent} did not confirm ${configId} "${value}".`);
		current = { ...record(result), sessionId };
	}
	return current;
}
