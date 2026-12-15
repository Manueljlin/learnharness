import type { ChildProcessWithoutNullStreams } from "node:child_process";

export type RunAcpBinaryOptions = { cwd: string; env: NodeJS.ProcessEnv };
export type RunAcpBinary = (args: string[], options: RunAcpBinaryOptions) => ChildProcessWithoutNullStreams | null;

/** Names used in host-generated error text. */
export interface AcpLabels {
	/** The agent's product name, e.g. "Antigravity". */
	agent: string;
	/** How the running ACP process is referred to, e.g. "agy acp". */
	process: string;
}

/** Everything the shared ACP runtime needs to know about one native agent.
 * The runtime owns the protocol, session synchronization and the loopback
 * MCP server; an adapter supplies only what differs between agents. */
export interface AcpAgentAdapter {
	/** Pi provider id whose models run through this adapter. */
	readonly provider: string;
	readonly labels: AcpLabels;
	/** Error text when the agent's binary cannot be launched. */
	readonly notInstalledMessage: string;
	/** Prefix of the per-owner scratch working directory. The resulting path is
	 * bound into saved resume fingerprints, so it must never change for an
	 * adapter that already has saved sessions. */
	readonly scratchPrefix: string;
	/** Prefix for host-minted tool call ids, which are saved in chat history. */
	readonly toolCallIdPrefix: string;
	/** Arguments for an ordinary native session. */
	readonly sessionArgs: readonly string[];
	/** Arguments for prompt-free model catalog discovery. */
	readonly catalogArgs: readonly string[];
	/** How the host's system prompt reaches the agent: through `sessionMeta`, or
	 * as a marked first prompt block on a new session and whenever it changes. */
	readonly systemPromptDelivery: "meta" | "prompt";
	/** Session config options (id → value) that must be selected right after a
	 * session opens, before the model. Each must be offered, or setup fails. */
	readonly sessionConfigOptions?: Readonly<Record<string, string>>;
	/** Permission mode value the runtime selects when the agent offers a mode option. */
	readonly permissionModeValue: string;
	/** Fresh opt-in and installation check for launching the native CLI. */
	runtimeAllowed(): boolean;
	/** Launch the agent's own binary. Returns null if it is not installed. */
	spawn: RunAcpBinary;
	/** Environment for catalog discovery processes. */
	catalogEnv(): NodeJS.ProcessEnv;
	/** Verify the process that answered `initialize`; throw if it is not the expected agent. */
	assertRuntime(initialized: unknown): void;
	/** Vendor `_meta` for `session/new` and `session/resume`, or undefined for none. */
	sessionMeta(input: { systemPrompt: string; mcpServerName?: string }): Record<string, unknown> | undefined;
	/** Name under which the agent exposes a LearnHarness MCP tool. */
	qualifiedToolName(tool: string): string;
	/** The tool identity the agent reports in a tool call or permission request, if any. */
	toolCallName(toolCall: unknown): string | undefined;
	/** Whether a permission request's tool call is exactly one of the registered
	 * qualified LearnHarness tools. Display titles alone never qualify.
	 * `observed` is the latest `tool_call`/`tool_call_update` this session sent
	 * with the same toolCallId, for agents whose requests carry only the id. */
	permitsToolCall(toolCall: unknown, qualifiedNames: readonly string[], observed?: Record<string, unknown>): boolean;
}
