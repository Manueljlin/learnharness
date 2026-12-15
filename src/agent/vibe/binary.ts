import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

type BinaryLookup = {
	env: Record<string, string | undefined>;
	platform: NodeJS.Platform;
	homeDir: string;
	isExecutable: (path: string) => boolean;
};

/** `vibe-acp` from PATH, then the install locations of `uv tool install` and pipx. Direct spawn, no shell. */
export function resolveVibeBinary({ env, platform, homeDir, isExecutable }: BinaryLookup): string | null {
	const paths = platform === "win32" ? path.win32 : path.posix;
	const name = platform === "win32" ? "vibe-acp.exe" : "vibe-acp";
	const knownDirs = [paths.join(homeDir, ".local", "bin"), ...(platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin", paths.join(homeDir, ".nix-profile", "bin")])];
	for (const dir of [...(env.PATH ?? "").split(paths.delimiter).filter(Boolean), ...knownDirs]) {
		const candidate = paths.resolve(dir, name);
		if (isExecutable(candidate)) return candidate;
	}
	return null;
}

function isExecutableFile(filePath: string): boolean {
	try {
		fs.accessSync(filePath, fs.constants.X_OK);
		return fs.statSync(filePath).isFile();
	} catch {
		return false;
	}
}

export function getVibeBinary(): string | null {
	return resolveVibeBinary({ env: process.env, platform: process.platform, homeDir: os.homedir(), isExecutable: isExecutableFile });
}
