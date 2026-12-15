import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import packageMetadata from "../../../package.json" with { type: "json" };
import { AcpClient } from "./acp-client.ts";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { AcpAgentAdapter, AcpLabels } from "./adapter.ts";
import { acpEffortOption, acpModelOption, acpSessionId, setAdvertisedModel, type AcpOffer, type AcpSelect, type AcpSelectionClient } from "./model-selection.ts";

export type RunCatalogCli = (binary: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcessWithoutNullStreams;
export const runCatalogCli: RunCatalogCli = (binary, args, options) => spawn(binary, args, {
	...options, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
});

export type CatalogAgent = Pick<AcpAgentAdapter, "labels" | "catalogArgs" | "catalogEnv" | "assertRuntime">;

export interface ProbeAcpModelsOptions<T> {
	run: RunCatalogCli;
	/** Prefix of the disposable scratch working directory. */
	scratchPrefix: string;
	/** Read the agent's model offers from the scratch session. */
	survey: (client: AcpSelectionClient, session: unknown, imageInput: boolean, signal?: AbortSignal) => Promise<T>;
	/** Error thrown when the metadata process cannot be confirmed stopped. */
	retirementError: () => Error;
	signal?: AbortSignal;
}

/** Use the user's installed, unmodified CLI and its native sign-in. No
 * authenticate, session/prompt, MCP tools, or credential-file inspection. */
export async function probeAcpModels<T>(agent: CatalogAgent, binary: string, options: ProbeAcpModelsOptions<T>): Promise<T> {
	const { run, signal } = options;
	const cwd = await mkdtemp(join(tmpdir(), options.scratchPrefix));
	let client: AcpClient | undefined;
	try {
		signal?.throwIfAborted();
		const child = run(binary, [...agent.catalogArgs], { cwd, env: agent.catalogEnv() });
		// Group ownership follows only our own detached spawn, not an injected
		// runner. Retire its worker(s), not just the ACP supervisor.
		client = new AcpClient(child, agent.labels, () => false, run === runCatalogCli);
		const initialized = await client.request<{ agentCapabilities?: { promptCapabilities?: { image?: boolean }; sessionCapabilities?: { close?: unknown } } }>("initialize", {
			protocolVersion: 1,
			clientCapabilities: {},
			clientInfo: { name: packageMetadata.name, version: packageMetadata.version },
		}, { timeoutMs: 90_000, signal });
		agent.assertRuntime(initialized);
		const session = await client.request("session/new", { cwd, mcpServers: [] }, { timeoutMs: 90_000, signal });
		const models = await options.survey(client, session, initialized.agentCapabilities?.promptCapabilities?.image === true, signal);
		signal?.throwIfAborted();
		const close = initialized.agentCapabilities?.sessionCapabilities?.close;
		if (close && typeof close === "object" && !Array.isArray(close)) await client.closeSession(acpSessionId(agent.labels, session));
		signal?.throwIfAborted();
		return models;
	} finally {
		// Failure to establish retirement invalidates the discovered offers.
		// Do not remove the scratch cwd while an owned writer may remain.
		if (client && !await client.closeAndWait()) throw options.retirementError();
		await rm(cwd, { recursive: true, force: true }).catch(() => {});
	}
}

/** Ask for per-model effort choices only. These RPCs never request inference.
 * The initial model's choices must not leak onto the rest of the catalog. */
export async function surveyAcpModels(labels: AcpLabels, client: AcpSelectionClient, session: unknown, toModel: (offer: AcpOffer, effort: AcpSelect | undefined) => Model<Api>, budgetMs = 15_000, signal?: AbortSignal): Promise<Model<Api>[]> {
	acpSessionId(labels, session);
	const modelOption = acpModelOption(session);
	if (!modelOption?.values.length) throw new Error(`${labels.agent} did not advertise any models.`);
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
				selected = await setAdvertisedModel(labels, client, selected, model.id, { timeoutMs: remaining, signal });
				efforts.set(model.id, acpEffortOption(selected));
			} catch {
				// A failed switch may have changed the session already. Stop rather
				// than infer the next model's currently active effort selector.
				break;
			}
		}
	}
	return modelOption.values.map((model) => toModel(model, efforts.get(model.id)));
}
