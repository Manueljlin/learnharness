import { ACP_PROVIDERS } from "../../core/contracts/acp.ts";
import { antigravityAdapter } from "../antigravity/adapter.ts";
import { vibeAdapter } from "../vibe/adapter.ts";
import type { AcpAgentAdapter } from "./adapter.ts";

const ADAPTERS: readonly AcpAgentAdapter[] = [antigravityAdapter, vibeAdapter];

export function acpAdapterFor(provider: string | undefined | null): AcpAgentAdapter | undefined {
	return ADAPTERS.find(adapter => adapter.provider === provider);
}

// The client-safe provider list and the server adapters must agree.
for (const provider of ACP_PROVIDERS) if (!acpAdapterFor(provider)) throw new Error(`No ACP adapter registered for ${provider}`);
for (const adapter of ADAPTERS) if (!ACP_PROVIDERS.includes(adapter.provider)) throw new Error(`ACP adapter ${adapter.provider} is missing from ACP_PROVIDERS`);
