import type { AcpProviderContract } from "./acp-provider.ts";

export const VIBE_PROVIDER = "mistral-vibe";
/** Pi API id saved on Mistral Vibe assistant messages. */
export const VIBE_API = "mistral-vibe-acp";
// Oldest vibe-acp verified with LearnHarness's ACP runtime.
export const VIBE_MINIMUM_VERSION = "3.2.3";

/** Installation/version and optional metadata discovery. Never a quota,
 * billing, or successful-inference verdict. */
export interface VibeStatus {
	state: "not-found" | "meets-minimum" | "update-required" | "version-unchecked";
	version: string | null;
	minimumVersion: string;
	modelCount?: number;
	catalogError?: string;
	/** Problem installing the LearnHarness agent profile, if any. */
	profileError?: string;
}

/** Mistral Vibe's client-safe ACP facts. Every string and id here is saved in
 * chats; changing one stops old records from being recognized. */
export const VIBE_ACP_CONTRACT: AcpProviderContract = {
	provider: VIBE_PROVIDER,
	api: VIBE_API,
	label: "Mistral Vibe",
	poseUnsynchronized: "This Mistral Vibe question or problem is saved, but its native continuation is not synchronized. It cannot be answered in this session.",
	poseErrorMessages: ["This Mistral Vibe question or problem is saved, but its native continuation is not synchronized. It cannot be answered in this session."],
	poseErrorId: (messageId) => `vibe-unsynchronized-${messageId}`,
	continuationUnsynchronized: "Mistral Vibe finished, but its native continuation is not synchronized. It cannot be safely resumed.",
	sideContinuationErrors: ["This Mistral Vibe side answer is saved, but its native continuation is not synchronized. This thread cannot be continued with Mistral Vibe."],
};
