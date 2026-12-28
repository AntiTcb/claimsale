import { describe, expect, it } from "vitest";
import { checkFeedback, FEEDBACK_COMMENT_MAX, positivePercent } from "./feedback.ts";
import { expectOk, expectRejected } from "./testing.ts";

const invoice = { buyerId: "b", sellerId: "s", status: "completed" } as const;
const good = { rating: "positive", comment: "  Fast shipping  " };

describe("feedback", () => {
	it("[REP-feedback] each side rates the other once the order is completed", () => {
		expect(expectOk(checkFeedback(invoice, "b", good))).toEqual({
			toUserId: "s",
			fromRole: "buyer",
			rating: "positive",
			comment: "Fast shipping",
		});
		expect(expectOk(checkFeedback(invoice, "s", { rating: "negative", comment: "" }))).toMatchObject({
			toUserId: "b",
			fromRole: "seller",
		});
	});

	it("[REP-feedback] refuses strangers, open orders, unknown ratings and long comments", () => {
		expect(expectRejected(checkFeedback(invoice, "x", good))).toBe("not_allowed");
		expect(expectRejected(checkFeedback({ ...invoice, status: "shipped" }, "b", good))).toBe(
			"invalid_status",
		);
		expect(expectRejected(checkFeedback(invoice, "b", { ...good, rating: "great" }))).toBe(
			"invalid_feedback",
		);
		const long = "x".repeat(FEEDBACK_COMMENT_MAX + 1);
		expect(expectRejected(checkFeedback(invoice, "b", { ...good, comment: long }))).toBe("invalid_feedback");
	});

	it("[REP-feedback] the positive share ignores neutral feedback and never rounds up to 100", () => {
		expect(positivePercent({ positive: 0, neutral: 4, negative: 0 })).toBeNull();
		expect(positivePercent({ positive: 3, neutral: 9, negative: 1 })).toBe(75);
		expect(positivePercent({ positive: 999, neutral: 0, negative: 1 })).toBe(99);
	});
});
