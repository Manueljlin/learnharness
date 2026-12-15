import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { basename, dirname } from "node:path";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import test from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";

import { createAcpFrontendAgent, isLearnHarnessPermissionRequest } from "../src/agent/acp/acp-agent.ts";
import type { AcpAgentAdapter, RunAcpBinary } from "../src/agent/acp/adapter.ts";
import { acpAdapterFor } from "../src/agent/acp/registry.ts";
import { antigravityAdapter } from "../src/agent/antigravity/adapter.ts";
import { rejectAntigravityStream } from "../src/agent/antigravity/provider.ts";
import { ACP_PROVIDERS, acpContractFor, acpContractForModelKey, acpSideContinuationContract, isAcpModelKey, isAcpProvider } from "../src/core/contracts/acp.ts";
import { ANTIGRAVITY_ACP_CONTRACT } from "../src/core/contracts/antigravity.ts";
import { nativePoseBlocked, type LhMessage } from "../src/core/native-messages.ts";

const FAKE_PROVIDER = "fake-acp";
const model: Model<Api> = {
	id: "fake-model", name: "Fake model", api: "fake-acp", provider: FAKE_PROVIDER, baseUrl: "",
	input: ["text"], reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000, maxTokens: 100,
};

function fakeAdapter(overrides: Partial<AcpAgentAdapter> = {}): AcpAgentAdapter {
	return {
		provider: FAKE_PROVIDER,
		labels: { agent: "FakeAgent", process: "fake-agent acp" },
		notInstalledMessage: "fake-agent is not installed",
		scratchPrefix: "lh-fake-acp-",
		toolCallIdPrefix: "fake_",
		sessionArgs: ["serve", "--fake"],
		catalogArgs: ["serve", "--catalog"],
		permissionModeValue: "ask",
		systemPromptDelivery: "meta",
		runtimeAllowed: () => true,
		spawn: () => { throw new Error("tests inject runAcp"); },
		catalogEnv: () => ({ ...process.env }),
		assertRuntime: () => {},
		sessionMeta: ({ systemPrompt }) => systemPrompt ? { fake: { instructions: systemPrompt } } : undefined,
		qualifiedToolName: (tool) => `lh_${tool}`,
		toolCallName: (toolCall) => {
			const meta = (toolCall as { _meta?: { tool_name?: unknown } } | undefined)?._meta;
			return typeof meta?.tool_name === "string" ? meta.tool_name : undefined;
		},
		permitsToolCall(toolCall, names) {
			const name = this.toolCallName(toolCall);
			return name !== undefined && names.includes(name);
		},
		...overrides,
	};
}

type Request = { id?: number; method: string; params?: Record<string, unknown> };

/** A minimal ACP agent process: answers setup, then lets the test handle prompts. */
function fakeProcess(onPrompt: (respond: (result: unknown) => void, update: (update: unknown) => void) => void) {
	const observed: Request[] = [];
	const spawns: { args: string[]; cwd: string }[] = [];
	const run: RunAcpBinary = (args, options) => {
		spawns.push({ args, cwd: options.cwd });
		const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
		const rl = createInterface({ input: stdin, crlfDelay: Infinity });
		const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr, exitCode: null, signalCode: null, kill: () => {
			child.exitCode = 0 as never;
			rl.close(); stdout.end(); stderr.end(); child.emit("close", 0, null); return true;
		} });
		const send = (message: unknown) => { if (!stdout.writableEnded) stdout.write(`${JSON.stringify(message)}\n`); };
		rl.on("line", line => {
			const message = JSON.parse(line) as Request;
			observed.push(message);
			const respond = (result: unknown) => send({ jsonrpc: "2.0", id: message.id, result });
			const update = (update: unknown) => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "fake-session", update } });
			if (message.method === "initialize") respond({ protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true }, sessionCapabilities: { resume: {}, close: {} } } });
			else if (message.method === "session/new") respond({ sessionId: "fake-session", configOptions: [{ id: "model", type: "select", currentValue: model.id, options: [{ value: model.id, name: model.name }] }] });
			else if (message.method === "session/close") respond({});
			else if (message.method === "session/prompt") onPrompt(respond, update);
		});
		return child as unknown as ChildProcessWithoutNullStreams;
	};
	return { run, observed, spawns };
}

function frontend(adapter: AcpAgentAdapter, run: RunAcpBinary, systemPrompt = "Tutor") {
	return createAcpFrontendAgent(new Agent({ initialState: { model, systemPrompt, thinkingLevel: "off" }, streamFn: rejectAntigravityStream }), { adapter, runAcp: run, requireVisibleReply: true });
}

test("the shared runtime launches and configures the session through the adapter", { timeout: 5000 }, async () => {
	const adapter = fakeAdapter();
	const fixture = fakeProcess((respond, update) => {
		update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hello back" } });
		respond({ stopReason: "end_turn" });
	});
	const wrapped = frontend(adapter, fixture.run);
	await wrapped.prompt("hello");

	assert.equal(fixture.spawns.length, 1);
	assert.deepEqual(fixture.spawns[0]!.args, ["serve", "--fake"]);
	assert.equal(dirname(fixture.spawns[0]!.cwd), tmpdir());
	assert.match(basename(fixture.spawns[0]!.cwd), /^lh-fake-acp-[a-f0-9]{64}$/);
	const setup = fixture.observed.find(request => request.method === "session/new")?.params;
	assert.deepEqual(setup?._meta, { fake: { instructions: "Tutor" } });
	const reply = wrapped.state.messages.at(-1);
	assert.ok(reply?.role === "assistant");
	assert.equal(reply.stopReason, "stop");
});

test("an adapter without session metadata sends no _meta", { timeout: 5000 }, async () => {
	const fixture = fakeProcess((respond, update) => {
		update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } });
		respond({ stopReason: "end_turn" });
	});
	await frontend(fakeAdapter({ sessionMeta: () => undefined }), fixture.run).prompt("hello");
	const setup = fixture.observed.find(request => request.method === "session/new")?.params;
	assert.ok(setup);
	assert.equal(Object.hasOwn(setup, "_meta"), false);
});

test("host error text names the adapter's agent", { timeout: 5000 }, async () => {
	const fixture = fakeProcess(respond => respond({ stopReason: "end_turn" }));
	const wrapped = frontend(fakeAdapter(), fixture.run);
	await wrapped.prompt("please reply");
	const reply = wrapped.state.messages.at(-1);
	assert.ok(reply?.role === "assistant");
	assert.equal(reply.stopReason, "error");
	assert.equal(reply.errorMessage, "FakeAgent ended the turn without a reply or question");
});

test("permission identity is read through the adapter", () => {
	const adapter = fakeAdapter();
	const tools = [{ name: "ask_user_question" }];
	assert.equal(isLearnHarnessPermissionRequest(adapter, { toolCall: { _meta: { tool_name: "lh_ask_user_question" } } }, tools), true);
	assert.equal(isLearnHarnessPermissionRequest(adapter, { toolCall: { _meta: { tool_name: "lh_probe" } } }, tools), false);
	// Antigravity's identity field means nothing to this adapter.
	assert.equal(isLearnHarnessPermissionRequest(adapter, { toolCall: { name: "lh_ask_user_question" } }, tools), false);
	assert.equal(isLearnHarnessPermissionRequest(adapter, {}, tools), false);
});

test("Antigravity adapter keeps the values bound into saved sessions and history", () => {
	// The scratch path is part of every saved resume fingerprint, and minted
	// tool call ids are saved in chat history. Changing either breaks saved chats.
	assert.equal(antigravityAdapter.scratchPrefix, "lh-agy-acp-");
	assert.equal(antigravityAdapter.toolCallIdPrefix, "agy_");
	assert.deepEqual(antigravityAdapter.sessionArgs, ["acp", "--stdio", "--include-default-customizations=false", "--sandbox", "--process-per-session"]);
	assert.deepEqual(antigravityAdapter.labels, { agent: "Antigravity", process: "agy acp" });
	assert.equal(antigravityAdapter.sessionMeta({ systemPrompt: "" }), undefined);
	assert.deepEqual(antigravityAdapter.sessionMeta({ systemPrompt: "Tutor", mcpServerName: "learnharness" }), { antigravity: { systemPrompt: { append: "Tutor" }, eagerMcpServers: ["learnharness"] } });
	assert.equal(antigravityAdapter.qualifiedToolName("probe"), "mcp_learnharness_probe");
});

test("the client-safe ACP provider list matches the registered adapters", () => {
	assert.deepEqual(ACP_PROVIDERS, ["antigravity", "mistral-vibe"]);
	for (const provider of ACP_PROVIDERS) assert.equal(acpAdapterFor(provider)?.provider, provider);
	assert.equal(isAcpProvider("antigravity"), true);
	assert.equal(isAcpProvider("claude-code"), false);
	assert.equal(isAcpProvider(undefined), false);
	assert.equal(acpAdapterFor("claude-code"), undefined);
});

test("Antigravity's saved strings and ids are unchanged, so existing chats are still recognized", () => {
	// Copied from the pre-refactor source. These values are stored in chats.
	assert.equal(ANTIGRAVITY_ACP_CONTRACT.api, "antigravity-acp");
	assert.equal(ANTIGRAVITY_ACP_CONTRACT.label, "Antigravity");
	assert.equal(ANTIGRAVITY_ACP_CONTRACT.poseUnsynchronized, "This Antigravity question or problem is saved, but its native continuation is not synchronized. It cannot be answered in this session.");
	assert.deepEqual(ANTIGRAVITY_ACP_CONTRACT.poseErrorMessages, ["This Antigravity question or problem is saved, but its native continuation is not synchronized. It cannot be answered in this session.", "Antigravity model metadata is not available yet. Refresh the model catalog and reload this session to check whether the saved question or problem can be resumed."]);
	assert.equal(ANTIGRAVITY_ACP_CONTRACT.poseErrorId("m1"), "agy-unsynchronized-m1");
	assert.equal(ANTIGRAVITY_ACP_CONTRACT.continuationUnsynchronized, "Antigravity finished, but its native continuation is not synchronized. It cannot be safely resumed.");
	assert.deepEqual(ANTIGRAVITY_ACP_CONTRACT.sideContinuationErrors, ["This Antigravity side answer is saved, but its native continuation is not synchronized. This thread cannot be continued with Antigravity.", "Antigravity model metadata is not available yet. Refresh the model catalog and reload this side conversation to check whether it can be resumed."]);
	assert.equal(antigravityAdapter.labels.agent, ANTIGRAVITY_ACP_CONTRACT.label);
});

test("contract lookups resolve providers, model keys and saved side errors", () => {
	assert.equal(acpContractFor("antigravity"), ANTIGRAVITY_ACP_CONTRACT);
	assert.equal(acpContractFor("openai"), undefined);
	assert.equal(acpContractForModelKey("antigravity:gemini-4-neon"), ANTIGRAVITY_ACP_CONTRACT);
	assert.equal(isAcpModelKey("antigravity:gemini-4-neon"), true);
	assert.equal(isAcpModelKey("claude-code:opus"), false);
	assert.equal(isAcpModelKey("antigravity"), false);
	assert.equal(isAcpModelKey(undefined), false);
	for (const error of ANTIGRAVITY_ACP_CONTRACT.sideContinuationErrors) assert.equal(acpSideContinuationContract(error), ANTIGRAVITY_ACP_CONTRACT);
	assert.equal(acpSideContinuationContract("Some other failure"), undefined);
	assert.equal(acpSideContinuationContract(undefined), undefined);
});

test("a pose error only blocks the same provider's pose", () => {
	const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
	const assistant = (id: string, provider: string, extra: object = {}) => ({ id, role: "assistant", content: [], api: "x", provider, model: "m", usage, stopReason: "toolUse", timestamp: 0, ...extra }) as unknown as LhMessage;
	const pose = assistant("p1", "antigravity");
	const error = assistant(ANTIGRAVITY_ACP_CONTRACT.poseErrorId("p1"), "antigravity", { stopReason: "error", errorMessage: ANTIGRAVITY_ACP_CONTRACT.poseUnsynchronized });
	assert.equal(nativePoseBlocked(pose, [error]), true);
	assert.equal(nativePoseBlocked(pose, [{ ...error, provider: "openai" } as LhMessage]), false);
	assert.equal(nativePoseBlocked(pose, [{ ...error, errorMessage: "unrelated" } as LhMessage]), false);
	assert.equal(nativePoseBlocked(assistant("p1", "openai"), [error]), false);
});

test("prompt delivery sends the system prompt as a marked first block, not session _meta", { timeout: 5000 }, async () => {
	const seen: string[] = [];
	const adapter = fakeAdapter({ systemPromptDelivery: "prompt", sessionMeta: ({ systemPrompt }) => { seen.push(systemPrompt); return undefined; } });
	const fixture = fakeProcess((respond, update) => {
		update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } });
		respond({ stopReason: "end_turn" });
	});
	await frontend(adapter, fixture.run, "Be a tutor").prompt("hello");
	assert.deepEqual(seen, [""]);
	const blocks = fixture.observed.find(request => request.method === "session/prompt")?.params?.prompt as Array<{ type: string; text?: string }>;
	assert.equal(blocks[0]?.text, "<learnharness-instructions>\nBe a tutor\n</learnharness-instructions>");
	assert.ok(blocks.slice(1).some(block => block.text?.includes("hello")));
});
