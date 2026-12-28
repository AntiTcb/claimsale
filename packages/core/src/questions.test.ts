import { describe, expect, it } from "vitest";
import { canComment, COMMENT_MAX_LENGTH, commentThreads, validateComment } from "./questions.ts";

const visitor = { isSeller: false, emailVerified: true, blocked: false };
const seller = { isSeller: true, emailVerified: true, blocked: false };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? "ok" : r.error!.code);
const comment = (
	id: string,
	createdAt: number,
	parentId: string | null = null,
	deletedAt: number | null = null,
) => ({
	id,
	createdAt,
	parentId,
	deletedAt,
});

describe("who can post", () => {
	it.each([
		["scheduled", "ok", "ok"],
		["live", "ok", "ok"],
		["closed", "closed", "ok"],
		["archived", "closed", "closed"],
		["draft", "closed", "closed"],
		["deleted", "closed", "closed"],
	])("[QA-post] in a %s sale a visitor gets %s and the seller answering gets %s", (status, asks, answers) => {
		expect(code(canComment(status, visitor, "question"))).toBe(asks);
		expect(code(canComment(status, visitor, "answer"))).toBe(asks);
		expect(code(canComment(status, seller, "answer"))).toBe(answers);
	});

	it("[QA-post] refuses blocked and unverified people, and a seller asking themself", () => {
		expect(code(canComment("live", { ...visitor, blocked: true }, "question"))).toBe("blocked");
		expect(code(canComment("live", { ...visitor, emailVerified: false }, "question"))).toBe("unverified");
		expect(code(canComment("live", seller, "question"))).toBe("closed");
	});

	it("[QA-post] trims the text and limits its length", () => {
		expect(validateComment("  Any creases?  ")).toEqual({ ok: true, value: "Any creases?" });
		expect(code(validateComment(" \n "))).toBe("empty");
		expect(code(validateComment("x".repeat(COMMENT_MAX_LENGTH)))).toBe("ok");
		expect(code(validateComment("x".repeat(COMMENT_MAX_LENGTH + 1)))).toBe("too_long");
	});
});

describe("threads", () => {
	it("[QA-threads] puts the newest question first and its answers in order", () => {
		const threads = commentThreads([
			comment("a2", 5, "q1"),
			comment("q1", 1),
			comment("q2", 3),
			comment("a1", 2, "q1"),
		]);
		expect(threads.map((t) => [t.question.id, t.answers.map((a) => a.id)])).toEqual([
			["q2", []],
			["q1", ["a1", "a2"]],
		]);
	});

	it("[QA-threads] keeps a removed question only while it has answers", () => {
		const threads = commentThreads([
			comment("q1", 1, null, 9),
			comment("a1", 2, "q1"),
			comment("a2", 3, "q1", 9),
			comment("q2", 4, null, 9),
			comment("a3", 5, "q2", 9),
		]);
		expect(threads.map((t) => [t.question.id, t.answers.map((a) => a.id)])).toEqual([["q1", ["a1"]]]);
	});
});
