import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MINUTE } from "./common.ts";
import {
	categoryOf,
	describeNotification,
	describeStoredNotification,
	emailPlan,
	followerNotifications,
	invoiceEmailCopy,
	matchesWant,
	MESSAGE_EMAIL_DELAY,
	NOTIFICATION_CATEGORIES,
	NOTIFICATION_TYPES,
	notificationsForSaleEvents,
	parseEmailOff,
	parseNotificationPayload,
	referencedIds,
	SELLER_DIGEST_WINDOW,
	sellerDigest,
	wantListNotifications,
	type Listing,
	type NotificationCategory,
	type SaleEventContext,
	type WantListEntry,
} from "./notifications.ts";

const sale = {
	id: "sale-1",
	slug: "weekend-ygo",
	title: "Weekend YGO",
	sellerId: "seller",
	visibility: "public",
	liveAt: 1_000,
};

const context = (overrides: Partial<SaleEventContext> = {}): SaleEventContext => ({
	sale,
	entries: new Map([
		["e-claim", { buyerId: "buyer-a", kind: "claim" as const }],
		["e-offer", { buyerId: "buyer-b", kind: "offer" as const }],
	]),
	items: new Map([["item-1", { title: "Blue-Eyes" }]]),
	invoices: new Map([["inv-1", { buyerId: "buyer-a", totalCents: 4500 }]]),
	...overrides,
});

const map = (events: unknown[], ctx = context()) => notificationsForSaleEvents(events, ctx, "msg-1");

/** A seller's rescind of buyer-a's win, as the engine commits it (WS-I). */
const rescind = (phase: string) => [
	{ type: "entry_ended", entryId: "e-claim", status: "rescinded", itemId: "item-1" },
	{
		type: "winner_removed",
		entryId: "e-claim",
		buyerId: "buyer-a",
		by: "seller",
		reasonCode: "mutual_agreement",
		itemId: "item-1",
	},
	{
		type: "rescind_recorded",
		rescindId: "r1",
		entryId: "e-claim",
		buyerId: "buyer-a",
		reasonCode: "mutual_agreement",
		phase,
		itemId: "item-1",
	},
];

describe("sale events → notifications", () => {
	it("[NOTIF-idempotent] a buyer's win notifies them, keyed by batch and position", () => {
		const { drafts } = map([
			{
				type: "entry_won",
				entryId: "e-claim",
				buyerId: "buyer-a",
				amountCents: 4000,
				via: "instant",
				itemId: "item-1",
			},
		]);
		expect(drafts).toEqual([
			{
				userId: "buyer-a",
				type: "claim_won",
				dedupeKey: "msg-1:0",
				payload: {
					saleId: "sale-1",
					saleSlug: "weekend-ygo",
					saleTitle: "Weekend YGO",
					itemId: "item-1",
					itemTitle: "Blue-Eyes",
					amountCents: 4000,
					kind: "claim",
				},
				holdForInvoice: true,
			},
		]);
	});

	it("[NOTIF-idempotent] the same batch always maps to the same keys", () => {
		fc.assert(
			fc.property(
				fc.array(
					fc.record({
						type: fc.constantFrom("entry_won", "entry_placed", "invoice_sent", "counter_sent", "noise"),
						entryId: fc.constantFrom("e-claim", "e-offer"),
						buyerId: fc.constant("buyer-a"),
						invoiceId: fc.constant("inv-1"),
						itemId: fc.constant("item-1"),
					}),
				),
				(events) => {
					const a = map(events).drafts.map((d) => d.dedupeKey);
					const b = map(events).drafts.map((d) => d.dedupeKey);
					expect(a).toEqual(b);
					expect(new Set(a).size).toBe(a.length);
				},
			),
		);
	});

	it("maps promotions, counters, declines and seller rescinds to the buyer", () => {
		const { drafts } = map([
			{
				type: "entry_won",
				entryId: "e-offer",
				buyerId: "buyer-b",
				amountCents: 3000,
				via: "promotion",
				itemId: "item-1",
			},
			{ type: "counter_sent", entryId: "e-offer", amountCents: 3500, expiresAt: 99, itemId: "item-1" },
			{ type: "entry_ended", entryId: "e-offer", status: "declined", reason: "declined", itemId: "item-1" },
			{ type: "entry_ended", entryId: "e-claim", status: "withdrawn", reason: "withdrawn", itemId: "item-1" },
			{
				type: "winner_removed",
				entryId: "e-claim",
				buyerId: "buyer-a",
				by: "seller",
				reasonCode: "x",
				itemId: "item-1",
			},
			{
				type: "winner_removed",
				entryId: "e-claim",
				buyerId: "buyer-a",
				by: "buyer",
				reasonCode: null,
				itemId: "item-1",
			},
		]);
		expect(drafts.map((d) => [d.userId, d.type])).toEqual([
			["buyer-b", "claim_promoted"],
			["buyer-b", "offer_countered"],
			["buyer-b", "offer_declined"],
			["buyer-a", "win_rescinded"],
		]);
	});

	it("maps invoice events to the invoice's buyer and payments to the seller", () => {
		const events = [
			"invoice_sent",
			"invoice_overdue",
			"payment_not_received",
			"payment_confirmed",
			"invoice_shipped",
			"buyer_marked_paid",
			"invoice_created",
		].map((type) => ({ type, invoiceId: "inv-1", dueAt: 5 }));
		expect(map(events).drafts.map((d) => [d.userId, d.type])).toEqual([
			["buyer-a", "invoice_sent"],
			["buyer-a", "invoice_overdue"],
			["buyer-a", "payment_not_received"],
			["buyer-a", "payment_confirmed"],
			["buyer-a", "invoice_shipped"],
			["seller", "seller_buyer_paid"],
		]);
		// An invoice the consumer couldn't read tells nobody.
		expect(map([{ type: "invoice_sent", invoiceId: "missing" }]).drafts).toEqual([]);
	});

	it("links buyers' invoice notifications to their invoice and the seller's to the sale's invoices", () => {
		for (const type of [
			"invoice_sent",
			"invoice_overdue",
			"payment_not_received",
			"payment_confirmed",
			"invoice_shipped",
		] as const) {
			expect(describeNotification(type, { invoiceId: "inv-1" }).path).toBe("/me/invoices/inv-1");
			expect(describeNotification(type, {}).path).toBe("/me/invoices");
		}
		expect(describeNotification("seller_buyer_paid", { saleId: "sale-1" }).path).toBe(
			"/sell/sale-1/invoices",
		);
	});

	it("[SM-4.3.1-mutual] a seller's rescind tells the buyer once; a mutual one asks them to answer", () => {
		const { drafts } = map(rescind("awaiting_buyer"));
		expect(drafts).toHaveLength(1);
		expect(drafts[0]).toMatchObject({
			userId: "buyer-a",
			type: "win_rescinded",
			payload: { rescindId: "r1", phase: "awaiting_buyer", itemTitle: "Blue-Eyes" },
		});
		const ask = describeNotification("win_rescinded", drafts[0]!.payload);
		expect(ask).toMatchObject({ path: "/me/rescinds", action: "Answer the seller" });
		expect(ask.body).toContain("72 hours");
		const final = describeNotification("win_rescinded", map(rescind("final")).drafts[0]!.payload);
		expect(final).toMatchObject({ path: "/me/rescinds", action: "See the reason" });
	});

	it("[SM-4.3.1-contest] tells the seller about a contest, and both sides about the admin's decision", () => {
		const { drafts } = map([
			{ type: "rescind_contested", rescindId: "r1", entryId: "e-claim", itemId: "item-1" },
			{ type: "rescind_mutual_disputed", rescindId: "r2", entryId: "e-claim", itemId: "item-1" },
			{ type: "rescind_mutual_agreed", rescindId: "r3", entryId: "e-claim", itemId: "item-1" },
			{ type: "rescind_resolved", rescindId: "r1", entryId: "e-claim", fault: "seller", itemId: "item-1" },
		]);
		expect(drafts.map((d) => [d.userId, d.type])).toEqual([
			["seller", "seller_rescind_contested"],
			["seller", "seller_rescind_contested"],
			["buyer-a", "rescind_resolved"],
			["seller", "seller_rescind_resolved"],
		]);
		const buyer = describeNotification("rescind_resolved", drafts[2]!.payload);
		expect(buyer).toMatchObject({ path: "/me/rescinds" });
		expect(buyer.body).toContain("the seller's fault");
		expect(describeNotification("seller_rescind_contested", drafts[0]!.payload).path).toBe(
			"/sell/sale-1/manage",
		);
		expect(categoryOf("seller_rescind_resolved")).toBe("selling");
		expect(
			sellerDigest([{ type: "seller_rescind_contested", payload: drafts[0]!.payload }]).lines[0],
		).toContain("1 contested rescind");
	});

	it("tells the seller about new claims, offers and decisions, once per entry", () => {
		const { drafts } = map([
			{ type: "entry_placed", entryId: "e-claim", status: "open", itemId: "item-1" },
			{ type: "seller_notified", reason: "claim_needs_decision", itemId: "item-1" },
			{ type: "entry_placed", entryId: "e-offer", status: "open", itemId: "item-1" },
			{ type: "seller_notified", reason: "new_offer", itemId: "item-1" },
			{ type: "seller_notified", reason: "backup_below_asking", itemId: "item-1" },
			{ type: "entry_reopened", entryId: "e-offer", amountCents: 1, itemId: "item-1" },
			{ type: "takeback_requested", requestId: "t", entryId: "e-claim", itemId: "item-1" },
			{ type: "entry_placed", entryId: "unknown", status: "open", itemId: "item-1" },
		]);
		expect(drafts.map((d) => [d.userId, d.type])).toEqual([
			["seller", "seller_new_claim"],
			["seller", "seller_new_offer"],
			["seller", "seller_decision_needed"],
			["seller", "seller_decision_needed"],
			["seller", "seller_takeback_requested"],
		]);
	});

	it("[SM-2-go-live-alarm] going live asks for the followers of a public sale", () => {
		const live = map([{ type: "sale_live" }, { type: "followers_notified" }]).followUps;
		expect(live).toEqual({ followers: "live", matchWantLists: true, sendInvites: false });
		const scheduled = map([{ type: "sale_scheduled", liveAt: 5 }, { type: "followers_notified" }]).followUps;
		expect(scheduled.followers).toBe("scheduled");
		expect(map([{ type: "sale_closed" }]).followUps).toEqual({
			followers: null,
			matchWantLists: false,
			sendInvites: false,
		});
	});

	it("[SM-2-go-live-alarm] unlisted and private sales are never announced to followers", () => {
		for (const visibility of ["unlisted", "private"]) {
			const { followUps } = map(
				[{ type: "sale_live" }, { type: "followers_notified" }],
				context({ sale: { ...sale, visibility } }),
			);
			expect(followUps.followers).toBeNull();
			expect(followUps.matchWantLists).toBe(false);
			expect(followUps.sendInvites).toBe(visibility === "private");
		}
	});

	it("[SM-2-go-live-alarm] an unlisted sale still notifies the people in it (D69)", () => {
		const unlisted = context({ sale: { ...sale, visibility: "unlisted" } });
		const { drafts, followUps } = map(
			[
				{ type: "sale_live" },
				{ type: "followers_notified" },
				{
					type: "entry_won",
					entryId: "e-claim",
					buyerId: "buyer-a",
					amountCents: 4000,
					via: "instant",
					itemId: "item-1",
				},
				{ type: "invoice_shipped", invoiceId: "inv-1" },
				{ type: "buyer_marked_paid", invoiceId: "inv-1" },
			],
			unlisted,
		);
		expect(drafts.map((d) => [d.userId, d.type])).toEqual([
			["buyer-a", "claim_won"],
			["buyer-a", "invoice_shipped"],
			["seller", "seller_buyer_paid"],
		]);
		expect(followUps).toEqual({
			followers: null,
			matchWantLists: false,
			sendInvites: false,
		});
	});

	it("[TCG-want-list-notify] items changed after publishing are matched again while the sale is open", () => {
		const changed = [{ type: "listings_changed" }];
		for (const status of ["scheduled", "live"]) {
			const { drafts, followUps } = map(changed, context({ sale: { ...sale, status } }));
			expect(followUps).toEqual({
				followers: null,
				matchWantLists: true,
				sendInvites: false,
			});
			expect(drafts).toEqual([]);
		}
		for (const status of ["draft", "closed", "archived"]) {
			expect(map(changed, context({ sale: { ...sale, status } })).followUps.matchWantLists).toBe(false);
		}
		// A context without a status (older callers) never re-matches.
		expect(map(changed, context({ sale })).followUps.matchWantLists).toBe(false);
		for (const visibility of ["unlisted", "private"]) {
			const open = context({ sale: { ...sale, visibility, status: "live" } });
			expect(map(changed, open).followUps.matchWantLists).toBe(false);
		}
	});

	it("collects the IDs the events refer to", () => {
		expect(
			referencedIds([{ entryId: "e1", itemId: "i1" }, { entryId: "e1", invoiceId: "v1" }, "junk", null]),
		).toEqual({ entryIds: ["e1"], itemIds: ["i1"], invoiceIds: ["v1"] });
	});
});

/** An entry_won event, as the SaleEngine commits it. */
const winEvent = (via: string, entryId = "e-claim") => ({
	type: "entry_won",
	entryId,
	buyerId: "buyer-a",
	amountCents: 4000,
	via,
	itemId: "item-1",
});

describe("buyer wins and the invoice email", () => {
	it("[NOTIF-buyer-wins-invoice] every win and promotion is held, live or after close", () => {
		for (const status of ["live", "closed"]) {
			const { drafts } = map(
				[winEvent("instant"), winEvent("promotion", "e-offer"), winEvent("award")],
				context({ sale: { ...sale, status } }),
			);
			expect(drafts.map((d) => [d.type, d.holdForInvoice])).toEqual([
				["claim_won", true],
				["claim_promoted", true],
				["claim_won", true],
			]);
		}
	});

	it("[NOTIF-buyer-wins-invoice] the invoice is emailed as usual, not held", () => {
		const { drafts } = map([{ type: "invoice_sent", invoiceId: "inv-1", dueAt: 9 }]);
		expect(drafts.map((d) => [d.type, d.holdForInvoice])).toEqual([["invoice_sent", undefined]]);
	});

	it("[NOTIF-buyer-wins-invoice] the invoice email lists every unit won, grouped by item, with the total", () => {
		const copy = invoiceEmailCopy({ saleTitle: "Weekend YGO" }, [
			{ description: "Blue-Eyes", amountCents: 4000 },
			{ description: "Dark Magician", amountCents: 1250 },
			{ description: "Blue-Eyes", amountCents: 4000 },
		]);
		expect(copy).toEqual({
			subject: "You won 3 items in “Weekend YGO”",
			heading:
				"The seller finalized “Weekend YGO”. Here's everything you won: $92.50 before shipping. Pick shipping and pay the seller before the deadline.",
			lines: ["2 × “Blue-Eyes”: $80.00 ($40.00 each)", "“Dark Magician”: $12.50"],
		});
		expect(invoiceEmailCopy({ saleTitle: "T" }, [{ description: "A", amountCents: 100 }]).subject).toBe(
			"You won 1 item in “T”",
		);
	});

	it("[NOTIF-buyer-wins-invoice] units of one item at different prices show their sum only", () => {
		const { lines } = invoiceEmailCopy({ saleTitle: "T" }, [
			{ description: "A", amountCents: 500 },
			{ description: "A", amountCents: 400 },
		]);
		expect(lines).toEqual(["2 × “A”: $9.00"]);
	});
});

describe("followers", () => {
	it("[SM-2-go-live-alarm] every follower but the seller is told once per phase", () => {
		const drafts = followerNotifications({ ...sale, sellerName: "Ash" }, ["f1", "seller", "f2"], "live");
		expect(drafts.map((d) => [d.userId, d.type, d.dedupeKey])).toEqual([
			["f1", "followed_sale_live", "follow:sale-1:live:f1"],
			["f2", "followed_sale_live", "follow:sale-1:live:f2"],
		]);
		expect(followerNotifications({ ...sale, sellerName: "Ash" }, ["f1"], "scheduled")[0]?.type).toBe(
			"followed_sale_scheduled",
		);
	});
});

describe("want lists", () => {
	const want: WantListEntry = {
		id: "w1",
		userId: "collector",
		productId: 42,
		finish: null,
		maxPriceCents: null,
		minCondition: null,
		language: null,
	};
	const listing: Listing = {
		itemId: "item-1",
		title: "Charizard",
		catalogProductId: "42",
		kind: "single",
		finish: "holo",
		condition: "LP",
		language: null,
		priceCents: 5000,
	};

	it("[TCG-want-list-notify] matches on product, finish, condition, price and language", () => {
		expect(matchesWant(want, listing)).toBe(true);
		expect(matchesWant(want, { ...listing, catalogProductId: "43" })).toBe(false);
		expect(matchesWant(want, { ...listing, catalogProductId: null })).toBe(false);
		expect(matchesWant({ ...want, finish: "holo" }, listing)).toBe(true);
		expect(matchesWant({ ...want, finish: "reverse-holo" }, listing)).toBe(false);
		expect(matchesWant({ ...want, minCondition: "LP" }, listing)).toBe(true);
		expect(matchesWant({ ...want, minCondition: "NM" }, listing)).toBe(false);
		expect(matchesWant({ ...want, minCondition: "NM" }, { ...listing, condition: null })).toBe(false);
		expect(
			matchesWant({ ...want, minCondition: "NM" }, { ...listing, kind: "sealed", condition: null }),
		).toBe(true);
		expect(matchesWant({ ...want, maxPriceCents: 5000 }, listing)).toBe(true);
		expect(matchesWant({ ...want, maxPriceCents: 4999 }, listing)).toBe(false);
		expect(matchesWant({ ...want, language: "en" }, listing)).toBe(true);
		expect(matchesWant({ ...want, language: "ja" }, listing)).toBe(false);
		expect(matchesWant({ ...want, language: "ja" }, { ...listing, language: "ja" })).toBe(true);
	});

	it("[TCG-want-list-notify] a stricter minimum condition never matches more listings", () => {
		const conditions = ["NM", "LP", "MP", "HP", "DMG"];
		fc.assert(
			fc.property(fc.constantFrom(...conditions), fc.constantFrom(...conditions), (min, cond) => {
				const strictest = matchesWant({ ...want, minCondition: "NM" }, { ...listing, condition: cond });
				const chosen = matchesWant({ ...want, minCondition: min }, { ...listing, condition: cond });
				expect(!strictest || chosen).toBe(true);
			}),
		);
	});

	it("[TCG-want-list-notify] each match is keyed once per want and item; the seller is never told", () => {
		const drafts = wantListNotifications(
			sale,
			[want, { ...want, id: "w2", userId: "seller" }],
			[listing, { ...listing, itemId: "item-2", catalogProductId: "7" }],
		);
		expect(drafts).toEqual([
			expect.objectContaining({ userId: "collector", type: "want_list_match", dedupeKey: "want:w1:item-1" }),
		]);
		expect(drafts[0]?.payload).toMatchObject({ itemTitle: "Charizard", priceCents: 5000 });
	});
});

describe("email decisions", () => {
	const on = { emailVerified: true, emailOff: new Set<NotificationCategory>() };

	it("[NOTIF-preferences] email goes out only for categories left on, to a verified address", () => {
		expect(emailPlan("claim_won", on, 0)).toEqual({ status: "pending", dueAt: null });
		expect(emailPlan("claim_won", { ...on, emailOff: new Set(["purchases"]) }, 0)).toEqual({
			status: "off",
			dueAt: null,
		});
		expect(emailPlan("claim_won", { ...on, emailVerified: false }, 0)).toEqual({
			status: "skipped",
			dueAt: null,
		});
	});

	it("[NOTIF-buyer-wins-invoice] a win is held for the invoice, unless email is off or unverified", () => {
		expect(emailPlan("claim_won", on, 0, true)).toEqual({ status: "held", dueAt: null });
		expect(emailPlan("claim_won", { ...on, emailOff: new Set(["purchases"]) }, 0, true).status).toBe("off");
		expect(emailPlan("claim_won", { ...on, emailVerified: false }, 0, true).status).toBe("skipped");
	});

	it("[NOTIF-seller-batch] seller activity waits for the digest window", () => {
		expect(emailPlan("seller_new_claim", on, 1000)).toEqual({
			status: "batched",
			dueAt: 1000 + SELLER_DIGEST_WINDOW,
		});
		expect(SELLER_DIGEST_WINDOW).toBe(5 * MINUTE);
	});

	it("[MSG-email-unread] a message's email waits for the unread delay", () => {
		expect(emailPlan("new_message", on, 1000)).toEqual({
			status: "pending",
			dueAt: 1000 + MESSAGE_EMAIL_DELAY,
		});
	});

	it("[NOTIF-preferences] reads stored preferences defensively", () => {
		expect(parseEmailOff('["selling","nope"]')).toEqual(new Set(["selling"]));
		expect(parseEmailOff(["messages"])).toEqual(new Set(["messages"]));
		expect(parseEmailOff("not json")).toEqual(new Set());
		expect(parseEmailOff({ selling: false })).toEqual(new Set());
		expect(parseEmailOff(null)).toEqual(new Set());
	});

	it("every type has a category and copy with a site-relative link", () => {
		for (const type of NOTIFICATION_TYPES) {
			expect(NOTIFICATION_CATEGORIES).toContain(categoryOf(type));
			const copy = describeNotification(type, {
				saleId: "s",
				saleSlug: "slug",
				saleTitle: "Sale",
				itemId: "i",
				itemTitle: "Item",
				amountCents: 100,
				totalCents: 200,
				priceCents: 300,
				liveAt: 0,
				conversationId: "c",
				senderName: "Ash",
				sellerName: "Ash",
			});
			expect(copy.title).not.toBe("");
			expect(copy.body).not.toBe("");
			expect(copy.path.startsWith("/")).toBe(true);
		}
	});

	it("reads stored payloads defensively", () => {
		expect(parseNotificationPayload('{"a":"x","b":2,"c":null,"d":{"nested":1},"e":[1]}')).toEqual({
			a: "x",
			b: 2,
			c: null,
		});
		expect(parseNotificationPayload({ a: "x" })).toEqual({ a: "x" });
		expect(parseNotificationPayload("not json")).toEqual({});
		expect(parseNotificationPayload("[1]")).toEqual({});
		expect(parseNotificationPayload(null)).toEqual({});
	});

	it("an unknown stored type still renders", () => {
		expect(describeNotification("from_the_future" as never, {}).path).toBe("/me/notifications");
		expect(describeStoredNotification("from_the_future", "{}").title).toBe("ClaimSale update");
		expect(describeStoredNotification("claim_won", '{"itemTitle":"Mew"}').title).toBe("You claimed “Mew”");
	});

	it("[NOTIF-buyer-wins-invoice] before invoices go out, the bell says claimed, not won", () => {
		const claim = describeNotification("claim_won", { itemTitle: "Mew", saleTitle: "S", amountCents: 500 });
		expect(claim.title).toBe("You claimed “Mew”");
		expect(claim.body).toBe(
			"You're first in line for “Mew” in “S” at $5.00. It's yours once the seller finalizes the sale and sends invoices.",
		);
		expect(describeNotification("claim_won", { kind: "offer", itemTitle: "Mew" }).body).toMatch(
			/^The seller accepted your offer on “Mew”/,
		);
		expect(describeNotification("claim_promoted", { itemTitle: "Mew" }).title).toBe(
			"You moved up: you hold “Mew”",
		);
		for (const type of ["claim_won", "claim_promoted"] as const) {
			const copy = describeNotification(type, { itemTitle: "Mew", saleTitle: "S" });
			expect(`${copy.title} ${copy.body}`).not.toMatch(/\bwon\b|is yours/);
		}
	});

	it("copy degrades gracefully when payload fields are missing", () => {
		expect(describeNotification("claim_won", {}).title).toBe("You claimed “an item”");
		expect(describeNotification("invoice_sent", { totalCents: null }).body).toMatch(
			/^Your invoice is ready./,
		);
		expect(describeNotification("claim_won", {}).body).not.toContain(" at ");
		expect(describeNotification("followed_sale_scheduled", {}).body).toContain("goes live soon");
		expect(describeNotification("seller_decision_needed", { reason: "counter_accepted" }).body).toContain(
			"accepted your counter",
		);
	});
});

describe("seller digest", () => {
	it("[NOTIF-seller-batch] many claims become one email with counts", () => {
		const rows = Array.from({ length: 12 }, () => ({
			type: "seller_new_claim" as const,
			payload: { saleId: "s1", saleTitle: "Weekend YGO" },
		}));
		expect(sellerDigest(rows)).toEqual({
			subject: "12 new claims in the last few minutes",
			lines: ["“Weekend YGO”: 12 new claims"],
			path: "/sell/s1",
		});
	});

	it("[NOTIF-seller-batch] mixed activity across sales is summarised per sale", () => {
		const digest = sellerDigest([
			{ type: "seller_new_claim", payload: { saleId: "s1", saleTitle: "A" } },
			{ type: "seller_new_offer", payload: { saleId: "s1", saleTitle: "A" } },
			{ type: "seller_new_offer", payload: { saleId: "s1", saleTitle: "A" } },
			{ type: "seller_buyer_paid", payload: { saleId: "s2", saleTitle: "B" } },
			{ type: "seller_takeback_requested", payload: { saleId: "s2", saleTitle: "B" } },
			{ type: "seller_decision_needed", payload: { saleId: "s2", saleTitle: "B" } },
			{ type: "claim_won", payload: { saleId: "s2", saleTitle: "B" } },
		]);
		expect(digest.subject).toBe("7 updates on your sales");
		expect(digest.lines).toEqual([
			"“A”: 1 new claim, 2 new offers",
			"“B”: 1 payment to confirm, 1 take-back request, 1 decision needed, 1 update",
		]);
		expect(digest.path).toBe("/sell");
		expect(
			sellerDigest([{ type: "seller_new_claim", payload: { saleId: "s1", saleTitle: "A" } }]).subject,
		).toBe("1 new claim in the last few minutes");
	});
});

describe("adjusted and completed invoices", () => {
	it("[SM-6-adjustment] the buyer hears about a change only once they have the invoice", () => {
		expect(map([{ type: "invoice_adjusted", invoiceId: "inv-1", afterSend: false }]).drafts).toEqual([]);
		expect(map([{ type: "invoice_adjusted", invoiceId: "inv-1", afterSend: true }]).drafts).toMatchObject([
			{ userId: "buyer-a", type: "invoice_adjusted" },
		]);
		expect(describeNotification("invoice_adjusted", { totalCents: 900 }).body).toContain("$9.00");
	});

	it("[SM-6-adjustment] the invoice email lists the discount and the total after it", () => {
		const copy = invoiceEmailCopy({ adjustmentCents: -100, adjustmentReason: "Bundle" }, [
			{ description: "Pikachu", amountCents: 1000 },
		]);
		expect(JSON.stringify(copy)).toContain("Discount (Bundle): −$1.00");
		expect(JSON.stringify(copy)).toContain("$9.00");
	});

	it("[REP-feedback] both sides are asked for feedback when an order completes", () => {
		expect(map([{ type: "feedback_opened", invoiceId: "inv-1" }]).drafts).toMatchObject([
			{ userId: "buyer-a", type: "feedback_opened" },
			{ userId: "seller", type: "seller_feedback_opened" },
		]);
	});
});
