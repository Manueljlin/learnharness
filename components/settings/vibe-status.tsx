"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { VIBE_MINIMUM_VERSION, type VibeStatus, type UserSettings } from "@/src/core";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";
import { checkVibeStatus } from "@/components/model-catalog";
import { Button } from "@/components/ui/button";
import { Toggle } from "./controls";

export function vibeStatusLabel(status: VibeStatus | null): string {
	switch (status?.state) {
		case "not-found": return "Not found";
		case "meets-minimum": return `Version ${status.version} · ${status.modelCount === undefined ? "meets minimum" : `${status.modelCount} ${status.modelCount === 1 ? "model" : "models"} discovered`}`;
		case "update-required": return `Version ${status.version} · update required`;
		default: return "Version could not be checked";
	}
}

export function VibeInstallationStatus() {
	const [enabled, setEnabled] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [status, setStatus] = useState<VibeStatus | null>(null);
	const [busy, setBusy] = useState(false);
	const request = useRef<AbortController | null>(null);
	const settingsRead = useRef<AbortController | null>(null);
	const settingsWrite = useRef<AbortController | null>(null);

	const read = useCallback(async () => {
		settingsRead.current?.abort();
		const controller = new AbortController();
		settingsRead.current = controller;
		setLoaded(false);
		try {
			const response = await fetch("/api/settings", { cache: "no-store", signal: controller.signal });
			if (!response.ok) throw new Error("settings unavailable");
			const body = await response.json() as { settings: UserSettings | null };
			if (!controller.signal.aborted) {
				setEnabled(body.settings?.vibe?.enabled === true);
				setLoaded(true);
				setError(null);
			}
		} catch {
			if (!controller.signal.aborted) setError("Could not load Mistral Vibe settings.");
		}
	}, []);
	useEffect(() => {
		void read();
		return () => { settingsRead.current?.abort(); settingsWrite.current?.abort(); };
	}, [read]);
	useSettingsSaved((section) => { if (section === "vibe") void read(); });

	const save = async (next: boolean) => {
		const controller = new AbortController();
		settingsWrite.current = controller;
		settingsRead.current?.abort();
		setSaving(true);
		setError(null);
		try {
			const response = await fetch("/api/settings/vibe", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ enabled: next }),
				signal: controller.signal,
			});
			if (!response.ok) throw new Error("settings write failed");
			const body = await response.json() as { settings: UserSettings };
			if (typeof body.settings?.vibe?.enabled !== "boolean") throw new Error("invalid settings response");
			if (!controller.signal.aborted) {
				setEnabled(body.settings.vibe.enabled);
				notifySettingsSaved("vibe");
			}
		} catch {
			if (!controller.signal.aborted) setError("Could not save Mistral Vibe settings.");
		} finally {
			if (!controller.signal.aborted) setSaving(false);
		}
	};

	const refresh = useCallback(async (explicit = false) => {
		if (!enabled) return;
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		setBusy(true);
		try {
			const value = await checkVibeStatus(explicit);
			if (!controller.signal.aborted) setStatus(value);
		} catch {
			if (!controller.signal.aborted) setStatus(null);
		} finally {
			if (!controller.signal.aborted) setBusy(false);
		}
	}, [enabled]);
	useEffect(() => {
		if (enabled) void refresh();
		else { request.current?.abort(); setStatus(null); setBusy(false); }
		return () => request.current?.abort();
	}, [enabled, refresh]);

	return <div className="space-y-2" data-testid="vibe-installation">
		<div className="flex items-center gap-3">
			<span className="font-prose text-(length:--lh-prose-size) text-foreground">Mistral Vibe (ACP)</span>
			<Toggle label="Mistral Vibe (ACP)" checked={enabled} disabled={!loaded || saving} onChange={(next) => void save(next)} />
		</div>
		{error && <p role="alert" className="text-xs text-error">{error}</p>}
		{enabled && <>
			<div className="flex flex-wrap items-center gap-3">
				<span role="status" className="text-xs text-muted-foreground">{busy ? "Checking…" : vibeStatusLabel(status)}</span>
				<Button type="button" size="xs" variant="outline" className="cursor-pointer disabled:cursor-not-allowed" disabled={busy} onClick={() => void refresh(true)} data-testid="vibe-check-again">Check again</Button>
			</div>
			{!busy && status?.profileError && <p role="alert" className="text-xs text-error">{status.profileError}</p>}
			{!busy && status?.catalogError && <p role="alert" className="text-xs text-error">{status.catalogError}</p>}
			<p className="text-xs leading-relaxed text-muted-foreground"><strong className="font-medium">Install Mistral Vibe and sign in with <code>vibe --setup</code> in your terminal, then select a model in Models.</strong> LearnHarness starts <code>vibe-acp</code> on demand; no background process required.</p>
			<p className="text-xs leading-relaxed text-muted-foreground">Checks version and discovers models without inference—not a guarantee of quota or successful inference. Mistral controls billing. Requires v{VIBE_MINIMUM_VERSION}+.</p>
			<p className="text-xs leading-relaxed text-muted-foreground">LearnHarness installs a <code>learnharness</code> agent profile in your Vibe agents folder that enables only LearnHarness tools, and runs sessions in Vibe&apos;s ask mode.</p>
		</>}
	</div>;
}
