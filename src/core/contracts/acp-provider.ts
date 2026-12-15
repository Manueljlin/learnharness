/** Client-safe facts about one native ACP provider. Text and ids here are
 * written into saved chats, so a provider's values must never change once
 * it has shipped. */
export interface AcpProviderContract {
	readonly provider: string;
	/** Pi API id on this provider's assistant messages. */
	readonly api: string;
	/** Product name shown to learners. */
	readonly label: string;
	/** Terminal error saved for a posed question or problem whose native continuation is not synchronized. */
	readonly poseUnsynchronized: string;
	/** Every pose terminal error this provider has saved, current and historical. */
	readonly poseErrorMessages: readonly string[];
	/** Id of the terminal error message saved for a posing assistant message. */
	poseErrorId(messageId: string): string;
	/** Error saved when a successful turn's native continuation is not synchronized. */
	readonly continuationUnsynchronized: string;
	/** Saved side-thread errors meaning the native continuation is unavailable. */
	readonly sideContinuationErrors: readonly string[];
}
