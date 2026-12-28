import { describe, expect, it } from "vitest";
import { readPush } from "./push-message.ts";

describe("readPush", () => {
	it("[PUSH-what] shows the engine's title, text and page", () => {
		const push = { title: "Invoice", body: "From Ash", path: "/me/invoices/1", tag: "n1" };
		expect(readPush(JSON.stringify(push))).toMatchObject({
			title: "Invoice",
			body: "From Ash",
			data: "/me/invoices/1",
			tag: "n1",
		});
	});

	it.each([undefined, "", "not json", "null", '{"title":3}'])("still shows something for %s", (text) => {
		expect(readPush(text)).toMatchObject({ title: "ClaimSale", data: "/me/notifications" });
	});

	it.each(["https://evil.test/", "//evil.test", "/\\evil.test", "javascript:alert(1)"])(
		"never opens %s",
		(path) => {
			expect(readPush(JSON.stringify({ path })).data).toBe("/me/notifications");
		},
	);
});
