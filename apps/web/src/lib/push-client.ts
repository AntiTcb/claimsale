/** Turning web push on and off in this browser (PushToggle.svelte). */

export type PushState =
	/** Not known yet (before the page has asked the browser). */
	| "unknown"
	| "unsupported"
	/** Safari on iPhone and iPad: only for a site added to the home screen. */
	| "needs_install"
	/** The user blocked notifications in the browser. */
	| "blocked"
	| "off"
	| "on";

const WORKER = "/service-worker.js";

const isAppleMobile = () =>
	/iPhone|iPad|iPod/.test(navigator.userAgent) ||
	(navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

/** `endpoint`: where the server sends this session's pushes, or null. */
export async function pushState(endpoint: string | null): Promise<PushState> {
	if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window))
		return isAppleMobile() ? "needs_install" : "unsupported";
	if (Notification.permission === "denied") return "blocked";
	const registration = await navigator.serviceWorker.getRegistration("/");
	const subscription = await registration?.pushManager.getSubscription();
	return subscription && subscription.endpoint === endpoint ? "on" : "off";
}

/** base64url → bytes, for browsers that don't take the key as text. */
export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
	const text = atob(key.replaceAll("-", "+").replaceAll("_", "/"));
	return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

const send = async (method: "POST" | "DELETE", body: unknown) => {
	const response = await fetch("/api/push", {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!response.ok) throw new Error(`push ${method} failed: ${response.status}`);
};

/** Asks for permission and subscribes. Call it from a click: browsers ignore it otherwise. */
export async function turnOn(publicKey: string): Promise<{ state: PushState; endpoint: string | null }> {
	const permission = await Notification.requestPermission();
	if (permission !== "granted") return { state: permission === "denied" ? "blocked" : "off", endpoint: null };
	await navigator.serviceWorker.register(WORKER, { type: "module", scope: "/" });
	const registration = await navigator.serviceWorker.ready;
	// One left from before may belong to another account or an old key, so it is always replaced.
	await (await registration.pushManager.getSubscription())?.unsubscribe();
	const subscription = await registration.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: keyBytes(publicKey),
	});
	try {
		await send("POST", subscription.toJSON());
	} catch (error) {
		await subscription.unsubscribe();
		throw error;
	}
	return { state: "on", endpoint: subscription.endpoint };
}

export async function turnOff(): Promise<void> {
	const registration = await navigator.serviceWorker.getRegistration("/");
	const subscription = await registration?.pushManager.getSubscription();
	if (!subscription) return;
	await send("DELETE", { endpoint: subscription.endpoint });
	await subscription.unsubscribe();
}
