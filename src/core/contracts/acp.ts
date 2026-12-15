import type { AcpProviderContract } from "./acp-provider.ts";
import { ANTIGRAVITY_ACP_CONTRACT } from "./antigravity.ts";
import { VIBE_ACP_CONTRACT } from "./vibe.ts";

export type { AcpProviderContract } from "./acp-provider.ts";

/** Providers whose conversations run through a native ACP agent rather than
 * Pi's own loop. Client-safe: no runtime adapter code is imported here. */
const ACP_CONTRACTS: readonly AcpProviderContract[] = [ANTIGRAVITY_ACP_CONTRACT, VIBE_ACP_CONTRACT];

export const ACP_PROVIDERS: readonly string[] = ACP_CONTRACTS.map(contract => contract.provider);

export function acpContractFor(provider: string | undefined | null): AcpProviderContract | undefined {
	return ACP_CONTRACTS.find(contract => contract.provider === provider);
}

export function isAcpProvider(provider: string | undefined | null): boolean {
	return acpContractFor(provider) !== undefined;
}

/** The ACP provider of a "provider:model" selection key, if it is one. */
export function acpContractForModelKey(key: string | undefined | null): AcpProviderContract | undefined {
	if (typeof key !== "string") return undefined;
	const colon = key.indexOf(":");
	return colon > 0 ? acpContractFor(key.slice(0, colon)) : undefined;
}

export function isAcpModelKey(key: string | undefined | null): boolean {
	return acpContractForModelKey(key) !== undefined;
}

/** The ACP provider whose saved side-thread error this is, if any. */
export function acpSideContinuationContract(error: string | undefined): AcpProviderContract | undefined {
	return error === undefined ? undefined : ACP_CONTRACTS.find(contract => contract.sideContinuationErrors.includes(error));
}
