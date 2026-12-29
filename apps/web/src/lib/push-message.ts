/** What a push says, as the service worker shows it. `data` is the page it opens. */
export interface ShownPush {
	readonly title: string;
	readonly body: string;
	readonly tag: string;
	readonly icon: string;
	readonly data: string;
}

/**
 * Reads a push's text (core PushContent as JSON). Browsers insist that every push shows
 * something, so one we can't read still says that there is news.
 */
export function readPush(text: string | undefined): ShownPush {
	let message: Record<string, unknown> = {};
	try {
		const parsed: unknown = JSON.parse(text ?? "");
		if (typeof parsed === "object" && parsed !== null) message = { ...parsed };
	} catch {
		// Shown with the defaults below.
	}
	const or = (key: string, fallback: string) => {
		const value = message[key];
		return typeof value === "string" && value !== "" ? value : fallback;
	};
	const path = or("path", "");
	return {
		title: or("title", "ClaimSale"),
		body: or("body", "You have a new notification."),
		tag: or("tag", "news"),
		icon: "/icons/icon-192.png",
		// Our own pages only.
		data: /^\/(?![/\\])/.test(path) ? path : "/me/notifications",
	};
}
