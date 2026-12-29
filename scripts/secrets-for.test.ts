import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requiredSecrets } from "./secrets-for.ts";
import { readWranglerConfig } from "./wrangler-config.ts";

const script = join(import.meta.dirname, "secrets-for.ts");

let dir: string;
let config: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "secrets-for-"));
	config = join(dir, "wrangler.jsonc");
	writeFileSync(
		config,
		`{
			"name": "w",
			"secrets": { "required": ["TOP"] },
			"env": {
				"staging": {
					"secrets": { "required": ["STAGING"] },
					"previews": { "secrets": { "required": ["PREVIEW"] } },
				},
				"bare": {},
			},
		}`,
	);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

// In-process: every run of the script loads all of Wrangler to parse the config, which takes
// seconds on a busy machine. Only the tests of the command line itself spawn it.
const required = (envName?: string, previews?: boolean) =>
	requiredSecrets(readWranglerConfig(config), envName, previews);

describe("secrets-for", () => {
	it("reads an env's own list, falling back to the top level", () => {
		expect(required("staging")).toEqual(["STAGING"]);
		expect(required("bare")).toEqual(["TOP"]);
		expect(required()).toEqual(["TOP"]);
	});

	it("reads previews.secrets for a Worker Preview, without inheriting", () => {
		expect(required("staging", true)).toEqual(["PREVIEW"]);
		expect(required("bare", true)).toEqual([]);
	});

	it("prints the required secrets' values as JSON", () => {
		const out = execFileSync("node", [script, config, "staging", "--previews"], {
			encoding: "utf8",
			env: { ...process.env, TOP: "t", STAGING: "s", PREVIEW: "p" },
		});
		expect(JSON.parse(out)).toEqual({ PREVIEW: "p" });
	});

	it("fails when a required secret is not set", () => {
		expect(() =>
			execFileSync("node", [script, config, "staging", "--previews"], {
				encoding: "utf8",
				stdio: "pipe",
				env: { ...process.env, PREVIEW: "" },
			}),
		).toThrow(/Missing secrets required by .*: PREVIEW/);
	});
});
