import { spawn } from "node:child_process";

import { externalCliEnv } from "../../core/auth-env.ts";
import type { AcpAgentAdapter } from "../acp/adapter.ts";
import { ACP_MCP_SERVER_NAME } from "../acp/mcp-server.ts";
import { getAntigravityBinary } from "./binary.ts";
import { antigravityRuntimeAllowed } from "./catalog.ts";
import { ANTIGRAVITY_ACP_CONTRACT } from "../../core/contracts/antigravity.ts";
import { ANTIGRAVITY_PROVIDER, AntigravityError } from "./constants.ts";
import { assertAntigravityRuntime } from "./installation.ts";

const RUNTIME_UNAVAILABLE = "Antigravity is not enabled or the native model catalog is unavailable";

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export const antigravityAdapter: AcpAgentAdapter = {
	provider: ANTIGRAVITY_PROVIDER,
	labels: { agent: ANTIGRAVITY_ACP_CONTRACT.label, process: "agy acp" },
	notInstalledMessage: AntigravityError.NotInstalled,
	// Bound into saved resume fingerprints and saved tool call ids. Never change.
	scratchPrefix: "lh-agy-acp-",
	toolCallIdPrefix: "agy_",
	sessionArgs: ["acp", "--stdio", "--include-default-customizations=false", "--sandbox", "--process-per-session"],
	catalogArgs: ["acp", "--stdio", "--include-default-customizations=false", "--sandbox"],
	permissionModeValue: "default",
	systemPromptDelivery: "meta",
	runtimeAllowed: () => antigravityRuntimeAllowed(),
	spawn(args, options) {
		if (!antigravityRuntimeAllowed()) throw new Error(RUNTIME_UNAVAILABLE);
		const binary = getAntigravityBinary();
		// On POSIX the owned group includes AGY's per-session worker. Never send
		// group signals to an injected runner or an arbitrary existing process.
		return binary ? spawn(binary, args, { cwd: options.cwd, env: { ...options.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true" }, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], windowsHide: true }) : null;
	},
	catalogEnv: () => ({ ...externalCliEnv(), AGY_CLI_DISABLE_AUTO_UPDATE: "true" }),
	assertRuntime: assertAntigravityRuntime,
	sessionMeta({ systemPrompt, mcpServerName }) {
		// AGY defaults to lazy MCP discovery; request only our configured
		// server eagerly on both new and resume, not global eager loading.
		if (!systemPrompt && !mcpServerName) return undefined;
		return { antigravity: { ...(systemPrompt ? { systemPrompt: { append: systemPrompt } } : {}), ...(mcpServerName ? { eagerMcpServers: [mcpServerName] } : {}) } };
	},
	qualifiedToolName: (tool) => `mcp_${ACP_MCP_SERVER_NAME}_${tool}`,
	toolCallName(toolCall) {
		const name = record(toolCall)?.name;
		return typeof name === "string" ? name : undefined;
	},
	permitsToolCall(toolCall, names) {
		// A display title is not an identity. Native AGY may omit the name;
		// such a permission request cannot be safely approved by this host.
		const name = record(toolCall)?.name;
		if (typeof name !== "string" || !names.includes(name)) return false;
		// The observed native "Run <exact name>" title cannot authorize a
		// call, but an explicit conflicting registered identity is a refusal.
		const title = record(toolCall)?.title;
		return !names.some(other => other !== name && title === `Run ${other}`);
	},
};
