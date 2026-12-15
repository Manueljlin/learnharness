import { vibeEnabled, refreshVibeCatalog } from "./vibe-config.ts";
import { subscriptionRequestOrigin } from "./web-subscription-http.ts";

/** Explicit Settings check: bypass cached installation and model metadata. */
export async function vibeInstallationStatus(force = true) {
	return refreshVibeCatalog({ force });
}

/** Same-origin browser intent, not user authentication. No CORS grants. */
export async function vibeInstallationResponse(
	request: Request,
	inspect = vibeInstallationStatus,
	enabled = vibeEnabled,
): Promise<Response> {
	const origin = subscriptionRequestOrigin(request);
	const supplied = request.headers.get("origin");
	const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
	if (request.method !== "GET" || !origin
		|| request.headers.get("x-learnharness-vibe") !== "1"
		|| request.headers.get("sec-fetch-site") === "cross-site"
		|| (supplied !== null && supplied !== origin)) {
		return Response.json({ error: "Mistral Vibe checks require a same-origin LearnHarness request." }, { status: 403, headers });
	}
	if (!enabled()) return Response.json({ error: "Mistral Vibe is disabled." }, { status: 403, headers });
	return Response.json(await inspect(new URL(request.url).searchParams.get("refresh") !== "cached"), { headers });
}
