import { Agent, type AgentOptions } from "@earendil-works/pi-agent-core";
import { createAcpFrontendAgent, type AcpFrontendOptions } from "./acp/acp-agent.ts";
import { isAcpProvider } from "../core/contracts/acp.ts";

/** Construct the runtime before binding application observers or queue owners.
 * The same public Pi Agent hooks (request preparation, tool policies, turn
 * completion) apply to the native ACP frontend at observable boundaries.
 * All other providers retain Pi's own loop and subscription semantics. */
export function createAppAgent(options: AgentOptions, acpOptions?: AcpFrontendOptions): Agent {
	const base = new Agent(options);
	return isAcpProvider(base.state.model.provider)
		? createAcpFrontendAgent(base, acpOptions)
		: base;
}
