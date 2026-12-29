import { Clock, Data, Effect } from "effect";

/** How long a file may wait for the answer it was uploaded for. */
export const UNPOSTED_MEDIA_MS = 24 * 3_600_000;

class AnswerMediaError extends Data.TaggedError("AnswerMediaError")<{ readonly cause: unknown }> {}

const attempt = <A>(thunk: () => Promise<A>) =>
	Effect.tryPromise({ try: thunk, catch: (cause) => new AnswerMediaError({ cause }) });

/**
 * Cron: removes photos and videos a seller uploaded for a Q&A answer they never posted. The rows
 * go first, in one statement, so an answer posted at the same moment can't lose its files.
 *
 * @spec QA-media-cleanup
 */
export const removeUnpostedMedia = (deps: { readonly db: D1Database; readonly bucket: R2Bucket }) =>
	Effect.gen(function* () {
		const now = yield* Clock.currentTimeMillis;
		const { results } = yield* attempt(() =>
			deps.db
				.prepare(
					`DELETE FROM comment_media WHERE comment_id IS NULL AND id IN
						(SELECT id FROM comment_media WHERE comment_id IS NULL AND created_at < ?1 LIMIT 100)
					RETURNING r2_key`,
				)
				.bind(now - UNPOSTED_MEDIA_MS)
				.all<{ r2_key: string }>(),
		);
		if (results.length > 0) yield* attempt(() => deps.bucket.delete(results.map((r) => r.r2_key)));
		yield* Effect.logInfo("unposted answer media removed").pipe(
			Effect.annotateLogs({ count: results.length }),
		);
		return results.length;
	});
