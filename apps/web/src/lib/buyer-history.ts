import type { Millis } from "@claimsale/core";

/** One seller's history with a buyer (REP-seller-history), shared by the server and the pages. */

export type HistoryEventKind = "non_pay" | "payment_reversed" | "takeback" | "violation" | "pro_rescind";

export interface HistoryEvent {
	readonly kind: HistoryEventKind;
	readonly itemTitle: string;
	readonly saleTitle: string;
	readonly at: Millis;
}

export interface BuyerHistory {
	/** Completed invoices in this seller's sales. */
	readonly completed: number;
	/** What went wrong, newest first. */
	readonly events: readonly HistoryEvent[];
}

export const HISTORY_LABELS: Readonly<Record<HistoryEventKind, string>> = {
	non_pay: "Didn't pay",
	payment_reversed: "Reversed a payment",
	takeback: "Took a claim back",
	violation: "Broke your terms",
	pro_rescind: "Rescinded (Pro)",
};

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * "2 completed with you · 1 problem": the history in one line, or null without any. A Pro
 * rescind is a perk the buyer paid for, so it is listed but isn't called a problem.
 */
export function describeHistory(history: BuyerHistory | undefined): string | null {
	if (!history) return null;
	const pro = history.events.filter((e) => e.kind === "pro_rescind").length;
	const problems = history.events.length - pro;
	return [
		`${history.completed} completed with you`,
		...(problems > 0 ? [counted(problems, "problem")] : []),
		...(pro > 0 ? [counted(pro, "Pro rescind")] : []),
	].join(" · ");
}
