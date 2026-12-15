import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { externalCliEnv } from "../../core/auth-env.ts";
import { parseAntigravityVersion as parseSemver } from "../../core/antigravity-version.ts";
import { VIBE_MINIMUM_VERSION, type VibeStatus } from "../../core/contracts/vibe.ts";
import { getVibeBinary } from "./binary.ts";

export type ReadVibeVersion = (binary: string) => Promise<string>;

/** No shell, auth command, model call, or credential-file inspection. */
export const readVibeVersion: ReadVibeVersion = (binary) => new Promise((resolve, reject) => {
	execFile(binary, ["--version"], { cwd: tmpdir(), env: externalCliEnv(), windowsHide: true, timeout: 5_000, killSignal: "SIGKILL", maxBuffer: 4_096 },
		(error, stdout) => (error ? reject(error) : resolve(stdout)));
});

function meetsMinimum({ parts, prerelease }: NonNullable<ReturnType<typeof parseSemver>>): boolean {
	const minimum = VIBE_MINIMUM_VERSION.split(".").map(Number);
	const differing = parts.findIndex((part, index) => part !== minimum[index]);
	return differing === -1 ? !prerelease : parts[differing]! > minimum[differing]!;
}

/** `vibe-acp --version` prints `vibe-acp <semver>`. */
export function parseVibeVersionOutput(output: string): string | undefined {
	const match = /^vibe-acp (\S+)$/.exec(output.trim());
	return match && parseSemver(match[1]) ? match[1] : undefined;
}

/** Verify the process that actually answered ACP before creating a session. */
export function assertVibeRuntime(initialized: unknown): void {
	const info = initialized as { protocolVersion?: unknown; agentInfo?: { name?: unknown; version?: unknown } } | null;
	if (info?.protocolVersion !== 1 || info.agentInfo?.name !== "@mistralai/mistral-vibe") {
		throw new Error("The installed vibe-acp did not identify as the Mistral Vibe ACP server.");
	}
	const version = parseSemver(info.agentInfo.version);
	if (!version || !meetsMinimum(version)) throw new Error(`Mistral Vibe ACP requires vibe-acp v${VIBE_MINIMUM_VERSION} or later.`);
}

export async function inspectVibeInstallation(findBinary: () => string | null = getVibeBinary, readVersion: ReadVibeVersion = readVibeVersion): Promise<VibeStatus> {
	const base = { version: null, minimumVersion: VIBE_MINIMUM_VERSION };
	const binary = findBinary();
	if (!binary) return { ...base, state: "not-found" };
	try {
		const version = parseVibeVersionOutput(await readVersion(binary));
		if (!version) return { ...base, state: "version-unchecked" };
		return { ...base, version, state: meetsMinimum(parseSemver(version)!) ? "meets-minimum" : "update-required" };
	} catch {
		return { ...base, state: "version-unchecked" };
	}
}
