import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { removeUnpostedMedia, UNPOSTED_MEDIA_MS } from "../src/answer-media.ts";
import { db, makeSale } from "./sale-fixtures.ts";

it("deletes files that were never posted after a day, and nothing else [QA-media-cleanup]", async () => {
	const quiet = vi.spyOn(console, "log").mockImplementation(() => {});
	const sale = await makeSale({ items: [{ priceCents: 1500, title: "Charizard" }] });
	const item = await db
		.prepare("SELECT id FROM items WHERE sale_id = ?1")
		.bind(sale.saleId)
		.first<{ id: string }>();
	const now = Date.now();
	await db
		.prepare(
			"INSERT INTO comments (id, item_id, user_id, parent_id, body, created_at) VALUES ('am-c', ?1, ?2, NULL, '', ?3)",
		)
		.bind(item!.id, sale.sellerId, now)
		.run();
	const add = async (id: string, commentId: string | null, createdAt: number) => {
		await env.IMAGES.put(`answers/${id}`, "x");
		await db
			.prepare(
				`INSERT INTO comment_media (id, item_id, uploader_id, comment_id, kind, r2_key, content_type, bytes, width, height, created_at)
					VALUES (?1, ?2, ?3, ?4, 'photo', ?5, 'image/jpeg', 1, 1, 1, ?6)`,
			)
			.bind(id, item!.id, sale.sellerId, commentId, `answers/${id}`, createdAt)
			.run();
	};
	const old = now - UNPOSTED_MEDIA_MS - 1000;
	await add("am-old", null, old);
	await add("am-new", null, now);
	await add("am-posted", "am-c", old);
	expect(await Effect.runPromise(removeUnpostedMedia({ db: env.DB, bucket: env.IMAGES }))).toBe(1);
	const { results } = await db
		.prepare("SELECT id FROM comment_media WHERE item_id = ?1 ORDER BY id")
		.bind(item!.id)
		.all();
	expect(results).toEqual([{ id: "am-new" }, { id: "am-posted" }]);
	expect(await env.IMAGES.head("answers/am-old")).toBeNull();
	expect(await env.IMAGES.head("answers/am-posted")).not.toBeNull();
	quiet.mockRestore();
});
