import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { LhMessage } from "./native-messages.ts";
import { isAcpProvider } from "./contracts/acp.ts";

/** ACP prompt usage totals accumulate across internal model/tool steps.
 * Only the separately reported used context can measure occupancy. */
export function antigravityContextUsed(message: AssistantMessage & Pick<LhMessage, "cliContextUsed">): number | null {
	const used = message.cliContextUsed;
	return isAcpProvider(message.provider) && typeof used === "number" && Number.isSafeInteger(used) && used > 0 ? used : null;
}

/** Latest completed conversation measurement, never a request-size estimate.
 * Ordered compaction markers invalidate every earlier reading. Live callers
 * must exclude assistant slots that have not received message_end.
 * Reasoning is already inside output; totalTokens is deliberately not used.
 * `useAntigravityOccupancy` selects native ACP occupancy reports: a provider
 * id uses only that provider's reports; `true` accepts any ACP provider.
 */
export function measuredContextTokens(
	messages: readonly LhMessage[],
	incompleteIds: ReadonlySet<string> = new Set(),
	useAntigravityOccupancy: boolean | string = false,
): number | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i]!;
		if (message.role === "custom" && message.customType === "compaction") return null;
		if (message.role !== "assistant" || incompleteIds.has(message.id)) continue;
		const assistant = message as AssistantMessage;
		if (!["stop", "length", "toolUse"].includes(assistant.stopReason)) continue;
		if (isAcpProvider(assistant.provider) && (useAntigravityOccupancy === true || useAntigravityOccupancy === assistant.provider)) {
			const used = antigravityContextUsed(message as AssistantMessage & Pick<LhMessage, "cliContextUsed">);
			if (used !== null) return used;
			continue;
		}
		const usage = assistant.usage;
		if (!usage) continue;
		const buckets = [usage.input, usage.output, usage.cacheRead, usage.cacheWrite];
		if (buckets.some((value) => !Number.isFinite(value) || value < 0)) continue;
		const tokens = buckets.reduce((sum, value) => sum + value, 0);
		if (tokens > 0) return tokens;
	}
	return null;
}
