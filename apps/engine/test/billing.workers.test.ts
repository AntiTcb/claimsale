/** Paid Pro as the engine sees it (D73): the tier rows the web Worker writes, and the failed-renewal notice. */
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { proPaymentFailed, type NotifyDeps } from "../src/notifications/index.ts";
import { PRO_SQL } from "../src/sale/store.ts";
import { addUser, db, uid } from "./sale-fixtures.ts";

const NOW = Date.now();
const DAY = 86_400_000;

const addSubscription = (
	userId: string,
	plan: string,
	proUntil: number,
	pastDueSince: number | null = null,
) => {
	const id = uid("sub");
	return db
		.prepare(
			`INSERT INTO billing_subscriptions (id, user_id, plan_id, status, interval, current_period_end,
				cancel_at_period_end, past_due_since, pro_until, updated_at)
			VALUES (?1, ?2, ?3, ?4, 'month', ?5, 0, ?6, ?5, ?7)`,
		)
		.bind(id, userId, plan, pastDueSince === null ? "active" : "past_due", proUntil, pastDueSince, NOW)
		.run()
		.then(() => id);
};
const isPro = async (userId: string, side: "seller" | "buyer", now = NOW) =>
	(
		await env.DB.prepare(`SELECT ${PRO_SQL("?1", side, "?2")} AS pro`)
			.bind(userId, now)
			.first<{ pro: number }>()
	)?.pro === 1;

describe("paid Pro in the engine", () => {
	it("[BILL-pro-until] gives the plan's side until pro_until", async () => {
		const user = await addUser();
		expect(await isPro(user, "seller")).toBe(false);
		await addSubscription(user, "seller_pro", NOW + DAY);
		expect(await isPro(user, "seller")).toBe(true);
		expect(await isPro(user, "buyer")).toBe(false);
		expect(await isPro(user, "seller", NOW + DAY)).toBe(false);
	});

	it("[BILL-grace] tells the user once per failed renewal", async () => {
		const user = await addUser();
		const id = await addSubscription(user, "bundle", NOW + 7 * DAY, NOW);
		const sent: unknown[] = [];
		const queue = { send: async (body: unknown) => void sent.push(body) } as unknown as NotifyDeps["queue"];
		const deps: NotifyDeps = { db, queue, siteUrl: "https://claimsale.test" };
		const tell = () => Effect.runPromise(proPaymentFailed(deps, { subscriptionId: id }));
		expect(await tell()).toBe(true);
		await tell();
		const notified = () =>
			db
				.prepare("SELECT type FROM notifications WHERE user_id = ?1")
				.bind(user)
				.all()
				.then((r) => r.results);
		expect(await notified()).toEqual([{ type: "pro_payment_failed" }]);
		expect(sent[0]).toMatchObject({ kind: "notify_deliver" });

		// Paid, then the next renewal fails too.
		await db.prepare("UPDATE billing_subscriptions SET past_due_since = NULL WHERE id = ?1").bind(id).run();
		expect(await tell()).toBe(false);
		await db
			.prepare("UPDATE billing_subscriptions SET past_due_since = ?2 WHERE id = ?1")
			.bind(id, NOW + 30 * DAY)
			.run();
		await tell();
		expect(await notified()).toHaveLength(2);
	});
});
