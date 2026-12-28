import { self } from "$app/service-worker";
import { readPush } from "../lib/push-message.ts";

/**
 * Web push only (TECH_STACK S14): shows what the engine pushes and opens it when it is clicked.
 * Nothing is cached and no request is intercepted. Registered when someone turns push on
 * (PushToggle.svelte).
 */

self.addEventListener("push", (event) => {
	const { title, ...options } = readPush(event.data?.text());
	event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const data: unknown = event.notification.data;
	const url = new URL(typeof data === "string" ? data : "/me/notifications", self.location.origin).href;
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			const open = windows.find((w) => w.url === url);
			if (open) await open.focus();
			else await self.clients.openWindow(url);
		})(),
	);
});
