import { err, ok, parseCents, type Result } from "@claimsale/core";

/**
 * The invoice adjustment form (SM-6-adjustment): a kind, a dollar amount and a reason.
 * Core's `adjust` checks the rules; this only turns the fields into a signed amount.
 */
export function adjustmentFrom(input: {
	readonly kind: string;
	readonly amount: string;
	readonly reason: string;
}): Result<{ adjustmentCents: number; reason: string }, string> {
	if (input.kind === "none") return ok({ adjustmentCents: 0, reason: "" });
	if (input.kind !== "discount" && input.kind !== "charge")
		return err("Choose a discount or an extra charge");
	const amount = parseCents(input.amount);
	if (!amount.ok) return err(amount.error);
	if (amount.value === 0) return err("Enter more than $0");
	return ok({
		adjustmentCents: input.kind === "discount" ? -amount.value : amount.value,
		reason: input.reason,
	});
}
