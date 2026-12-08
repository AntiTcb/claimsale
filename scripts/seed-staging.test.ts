import { execFile } from "node:child_process";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = join(import.meta.dirname, "seed-staging.sh");
const run = promisify(execFile);

interface Seen {
	method: string | undefined;
	url: string | undefined;
	headers: IncomingHttpHeaders;
	body: string;
}

let server: Server;
let seen: Seen[];
let base: string;

beforeEach(async () => {
	seen = [];
	server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk: Buffer) => (body += chunk.toString()));
		request.on("end", () => {
			seen.push({ method: request.method, url: request.url, headers: request.headers, body });
			response.writeHead(200, { "content-type": "application/json" });
			response.end('{"slots":[]}');
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));

const env = () => ({
	...process.env,
	STAGING_URL: base,
	ACCESS_CLIENT_ID: "access-id",
	ACCESS_CLIENT_SECRET: "access-secret",
	STAGING_OWNER_EMAIL: "owner@example.test",
	STAGING_OWNER_PASSWORD: "pass:word 123",
});

describe("seed-staging.sh", () => {
	// Regression: the first staging deploy with the seed sent an empty POST with no
	// Content-Type, which SvelteKit refuses as a cross-site form submission (403) before
	// the endpoint runs (Deploy staging run 48150080644).
	it("[STAGING-seed-sales] posts JSON, so SvelteKit's form CSRF check doesn't apply", async () => {
		const { stdout } = await run("bash", [script], { env: env() });

		expect(stdout.trim()).toBe('{"slots":[]}');
		expect(seen).toHaveLength(1);
		const [request] = seen;
		expect(request).toMatchObject({ method: "POST", url: "/api/staging/seed", body: "{}" });
		expect(request!.headers["content-type"]).toBe("application/json");
	});

	it("[STAGING-seed-sales] sends the owner sign-in as Basic credentials and the Access service token", async () => {
		await run("bash", [script], { env: env() });

		const headers = seen[0]!.headers;
		expect(headers.authorization).toBe(`Basic ${btoa("owner@example.test:pass:word 123")}`);
		expect(headers["cf-access-client-id"]).toBe("access-id");
		expect(headers["cf-access-client-secret"]).toBe("access-secret");
	});
});
