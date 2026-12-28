import { Effect } from "effect";
import { stripeErrorFacts, type SyncResult } from "./billing.ts";
import { buyerStandingChanged, notifyProPaymentFailed, type NotifyRpc } from "./notify-rpc.ts";

/**
 * Runs Stripe work for a route: a failure is logged without its message (which can quote an
 * email address) and comes back as null, so the page can say to try again.
 */
export const attemptBilling = <A>(what: string, work: () => Promise<A>) =>
	Effect.tryPromise({ try: work, catch: (error) => stripeErrorFacts(error) }).pipe(
		Effect.tapError((facts) => Effect.logWarning(`billing: ${what} failed`).pipe(Effect.annotateLogs(facts))),
		Effect.orElseSucceed(() => null),
	);

/** After a sync: the sale engines read the user's tier again, and a failed renewal is announced. */
export const announceSync = (engine: NotifyRpc, result: SyncResult) =>
	Effect.gen(function* () {
		yield* buyerStandingChanged(engine, result.userId);
		for (const id of result.failed) yield* notifyProPaymentFailed(engine, id);
	});
