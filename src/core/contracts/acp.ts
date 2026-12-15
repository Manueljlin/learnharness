import { ANTIGRAVITY_PROVIDER } from "./antigravity.ts";

/** Providers whose conversations run through a native ACP agent rather than
 * Pi's own loop. Client-safe: no runtime adapter code is imported here. */
export const ACP_PROVIDERS: readonly string[] = [ANTIGRAVITY_PROVIDER];

export function isAcpProvider(provider: string | undefined | null): boolean {
	return typeof provider === "string" && ACP_PROVIDERS.includes(provider);
}
