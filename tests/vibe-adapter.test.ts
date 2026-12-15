import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { isLearnHarnessPermissionRequest } from "../src/agent/acp/acp-agent.ts";
import { applyAcpConfigOptions } from "../src/agent/acp/model-selection.ts";
import { acpAdapterFor } from "../src/agent/acp/registry.ts";
import { vibeAdapter } from "../src/agent/vibe/adapter.ts";
import { resolveVibeBinary } from "../src/agent/vibe/binary.ts";
import { assertVibeRuntime, inspectVibeInstallation, parseVibeVersionOutput } from "../src/agent/vibe/installation.ts";
import { ensureVibeProfile, VIBE_PROFILE } from "../src/agent/vibe/profile.ts";
import { acpContractFor, isAcpProvider } from "../src/core/contracts/acp.ts";
import { VIBE_ACP_CONTRACT } from "../src/core/contracts/vibe.ts";

test("Mistral Vibe is a registered ACP provider with fixed saved values", () => {
	assert.equal(isAcpProvider("mistral-vibe"), true);
	assert.equal(acpAdapterFor("mistral-vibe"), vibeAdapter);
	assert.equal(acpContractFor("mistral-vibe"), VIBE_ACP_CONTRACT);
	assert.equal(VIBE_ACP_CONTRACT.api, "mistral-vibe-acp");
	assert.equal(VIBE_ACP_CONTRACT.poseErrorId("m1"), "vibe-unsynchronized-m1");
	assert.equal(vibeAdapter.scratchPrefix, "lh-vibe-acp-");
	assert.equal(vibeAdapter.toolCallIdPrefix, "vibe_");
	assert.equal(vibeAdapter.systemPromptDelivery, "prompt");
	assert.equal(vibeAdapter.permissionModeValue, "ask");
	assert.deepEqual(vibeAdapter.sessionConfigOptions, { agent: "learnharness" });
	assert.equal(vibeAdapter.sessionMeta({ systemPrompt: "Tutor", mcpServerName: "learnharness" }), undefined);
});

test("Vibe permission identity comes from _meta.tool_name, via the observed tool_call when the request has only an id", () => {
	// Shapes observed from vibe-acp 3.2.3.
	const tools = [{ name: "ask_user_question" }];
	const observed = { toolCallId: "effect-1", title: "mcp_learnharness.ask_user_question", _meta: { tool_name: "mcp_learnharness.ask_user_question", effect_kind: "tool" }, sessionUpdate: "tool_call" };
	assert.equal(isLearnHarnessPermissionRequest(vibeAdapter, { toolCall: { toolCallId: "effect-1" } }, tools, observed), true);
	assert.equal(isLearnHarnessPermissionRequest(vibeAdapter, { toolCall: { toolCallId: "effect-2" } }, tools, observed), false, "observed update must be for the same id");
	assert.equal(isLearnHarnessPermissionRequest(vibeAdapter, { toolCall: { toolCallId: "effect-1" } }, tools), false);
	assert.equal(isLearnHarnessPermissionRequest(vibeAdapter, { toolCall: { _meta: { tool_name: "mcp_learnharness.ask_user_question" } } }, tools), true);
	assert.equal(isLearnHarnessPermissionRequest(vibeAdapter, { toolCall: { toolCallId: "effect-3" } }, tools, { ...observed, toolCallId: "effect-3", _meta: { tool_name: "bash" } }), false);
	assert.equal(isLearnHarnessPermissionRequest(vibeAdapter, { toolCall: { title: "mcp_learnharness.ask_user_question" } }, tools), false);
});

test("Vibe runtime identity and version checks", async () => {
	assert.doesNotThrow(() => assertVibeRuntime({ protocolVersion: 1, agentInfo: { name: "@mistralai/mistral-vibe", version: "3.2.3" } }));
	assert.throws(() => assertVibeRuntime({ protocolVersion: 1, agentInfo: { name: "@mistralai/mistral-vibe", version: "3.2.2" } }), /requires vibe-acp v3.2.3/);
	assert.throws(() => assertVibeRuntime({ protocolVersion: 1, agentInfo: { name: "other", version: "9.0.0" } }), /did not identify/);
	assert.equal(parseVibeVersionOutput("vibe-acp 3.2.3\n"), "3.2.3");
	assert.equal(parseVibeVersionOutput("3.2.3"), undefined);
	assert.deepEqual(await inspectVibeInstallation(() => "/bin/vibe-acp", async () => "vibe-acp 3.3.0\n"), { version: "3.3.0", minimumVersion: "3.2.3", state: "meets-minimum" });
	assert.equal((await inspectVibeInstallation(() => "/bin/vibe-acp", async () => "vibe-acp 3.1.0\n")).state, "update-required");
	assert.equal((await inspectVibeInstallation(() => null)).state, "not-found");
	assert.equal(resolveVibeBinary({ env: { PATH: "/a:/b" }, platform: "linux", homeDir: "/home/u", isExecutable: p => p === "/b/vibe-acp" }), "/b/vibe-acp");
	assert.equal(resolveVibeBinary({ env: {}, platform: "linux", homeDir: "/home/u", isExecutable: p => p === "/home/u/.local/bin/vibe-acp" }), "/home/u/.local/bin/vibe-acp");
});

test("the agent profile is written when missing or ours, never over a user's file", async () => {
	const dir = await mkdtemp(join(tmpdir(), "lh-vibe-profile-test-"));
	try {
		const path = join(dir, "agents", "learnharness.toml");
		await ensureVibeProfile(path);
		assert.equal(await readFile(path, "utf8"), VIBE_PROFILE);
		assert.match(VIBE_PROFILE, /^enabled_tools = \["learnharness_\*"\]$/m);
		await writeFile(path, `${VIBE_PROFILE.split("\n")[0]}\nold = true\n`);
		await ensureVibeProfile(path);
		assert.equal(await readFile(path, "utf8"), VIBE_PROFILE);
		await mkdir(join(dir, "agents"), { recursive: true });
		await writeFile(path, "display_name = \"Mine\"\n");
		await assert.rejects(ensureVibeProfile(path), /not managed by LearnHarness/);
		assert.equal(await readFile(path, "utf8"), "display_name = \"Mine\"\n");
	} finally { await rm(dir, { recursive: true, force: true }); }
});

test("required config options are selected and confirmed before the model", async () => {
	const agentOption = (current: string) => ({ configOptions: [{ id: "agent", type: "select", currentValue: current, options: [{ value: "default", name: "Default" }, { value: "learnharness", name: "LearnHarness" }] }] });
	const calls: unknown[] = [];
	const client = { request: async <T,>(method: string, params?: Record<string, unknown>) => { calls.push({ method, params }); return agentOption(String(params?.value)) as T; } };
	const labels = vibeAdapter.labels;
	const result = await applyAcpConfigOptions(labels, client, { sessionId: "s", ...agentOption("default") }, { agent: "learnharness" });
	assert.deepEqual(calls, [{ method: "session/set_config_option", params: { sessionId: "s", configId: "agent", value: "learnharness" } }]);
	assert.equal((result as { sessionId: string }).sessionId, "s");
	await assert.rejects(applyAcpConfigOptions(labels, client, { sessionId: "s", configOptions: [] }, { agent: "learnharness" }), /Mistral Vibe did not offer agent "learnharness"/);
	const unconfirmed = { request: async <T,>() => agentOption("default") as T };
	await assert.rejects(applyAcpConfigOptions(labels, unconfirmed, { sessionId: "s", ...agentOption("default") }, { agent: "learnharness" }), /did not confirm/);
});
