import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import packageMetadata from "../../../package.json" with { type: "json" };
import { AcpClient } from "./acp-client.ts";
import type { AcpAgentAdapter } from "./adapter.ts";
import { acpSessionId, type AcpSelectionClient } from "./model-selection.ts";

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
