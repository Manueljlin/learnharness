import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const VIBE_PROFILE_NAME = "learnharness";
const MARKER = "# Managed by LearnHarness. Edits are overwritten; delete this line to keep your own version.";

/** Vibe agent profile used for every LearnHarness session: only LearnHarness's
 * own MCP tools are enabled, so Vibe's built-in tools are unavailable. */
export const VIBE_PROFILE = `${MARKER}
display_name = "LearnHarness"
description = "Tutoring sessions run by LearnHarness. Only LearnHarness tools are enabled."
enabled_tools = ["learnharness_*"]
`;

export function vibeHome(env: NodeJS.ProcessEnv = process.env): string {
	return env.VIBE_HOME || join(/* turbopackIgnore: true */ homedir(), ".vibe");
}

export function vibeProfilePath(env: NodeJS.ProcessEnv = process.env): string {
	return join(/* turbopackIgnore: true */ vibeHome(env), "agents", `${VIBE_PROFILE_NAME}.toml`);
}

/** Write the profile if it is missing or still ours. A file without our marker
 * line belongs to the user and is never overwritten. */
export async function ensureVibeProfile(path = vibeProfilePath()): Promise<void> {
	let existing: string | undefined;
	try { existing = await readFile(/* turbopackIgnore: true */ path, "utf8"); }
	catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
	if (existing === VIBE_PROFILE) return;
	if (existing !== undefined && !existing.startsWith(`${MARKER}\n`)) throw new Error(`${path} exists and is not managed by LearnHarness. Rename or remove it so LearnHarness can install its own profile.`);
	await mkdir(/* turbopackIgnore: true */ dirname(path), { recursive: true });
	await writeFile(/* turbopackIgnore: true */ path, VIBE_PROFILE, { mode: 0o644 });
}
