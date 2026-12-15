import { spawn } from "node:child_process";

import { externalCliEnv } from "../../core/auth-env.ts";
import { VIBE_ACP_CONTRACT, VIBE_PROVIDER } from "../../core/contracts/vibe.ts";
import type { AcpAgentAdapter } from "../acp/adapter.ts";
import { ACP_MCP_SERVER_NAME } from "../acp/mcp-server.ts";
import { getVibeBinary } from "./binary.ts";
import { vibeRuntimeAllowed } from "./catalog.ts";
import { assertVibeRuntime } from "./installation.ts";
import { VIBE_PROFILE_NAME } from "./profile.ts";

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export const vibeAdapter: AcpAgentAdapter = {
	provider: VIBE_PROVIDER,
	labels: { agent: VIBE_ACP_CONTRACT.label, process: "vibe-acp" },
	notInstalledMessage: "vibe-acp is not installed or could not be found on PATH",
	// Bound into saved resume fingerprints and saved tool call ids. Never change.
	scratchPrefix: "lh-vibe-acp-",
	toolCallIdPrefix: "vibe_",
	sessionArgs: [],
	catalogArgs: [],
	// Vibe has no ACP system-prompt channel.
	systemPromptDelivery: "prompt",
	// The LearnHarness profile enables only LearnHarness MCP tools.
	sessionConfigOptions: { agent: VIBE_PROFILE_NAME },
	// Vibe's approval policies: ask, accept-edits, smart-approve, auto-approve.
	// "ask" routes every remaining tool call through the host's permission check.
	permissionModeValue: "ask",
	runtimeAllowed: () => vibeRuntimeAllowed(),
	spawn(args, options) {
		if (!vibeRuntimeAllowed()) throw new Error("Mistral Vibe is not enabled or the native model catalog is unavailable");
		const binary = getVibeBinary();
		return binary ? spawn(binary, args, { cwd: options.cwd, env: options.env, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], windowsHide: true }) : null;
	},
	catalogEnv: () => externalCliEnv(),
	assertRuntime: assertVibeRuntime,
	sessionMeta: () => undefined,
	// Observed on vibe-acp 3.2.3: session MCP tools are `mcp_<server>.<tool>`.
	qualifiedToolName: (tool) => `mcp_${ACP_MCP_SERVER_NAME}.${tool}`,
	// Vibe reports the tool identity in the tool call's `_meta.tool_name`.
	toolCallName(toolCall) {
		const name = record(record(toolCall)?._meta)?.tool_name;
		return typeof name === "string" ? name : undefined;
	},
	permitsToolCall(toolCall, names, observed) {
		// Vibe's permission request carries only the toolCallId; the identity is
		// in the tool_call update it sent for the same id just before.
		const id = record(toolCall)?.toolCallId;
		const name = vibeAdapter.toolCallName(toolCall) ?? (typeof id === "string" && observed?.toolCallId === id ? vibeAdapter.toolCallName(observed) : undefined);
		return name !== undefined && names.includes(name);
	},
};
