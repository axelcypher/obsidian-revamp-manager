// Which plugins are found on GitHub and which version counts as newer.
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { compareVersions, discoverRevamps, listing, manifest, publish, release, repo, requests, web } from "./helpers.mjs";

const TOPIC = "axlc-obsidian-revamp";
const discover = (user = "alice") => discoverRevamps(user, TOPIC);

beforeEach(() => {
	publish({});
	requests.length = 0;
});

describe("versions", () => {
	test("are compared as numbers, part by part", () => {
		for (const [newer, older] of [
			["1.10.0", "1.9.0"],
			["1.0.10", "1.0.9"],
			["2.0.0", "1.99.99"],
			["1.2.1", "1.2"],
			["10.0.0", "9.0.0"],
		]) {
			assert.ok(compareVersions(newer, older) > 0, `${newer} > ${older}`);
			assert.ok(compareVersions(older, newer) < 0, `${older} < ${newer}`);
		}
		assert.equal(compareVersions("1.2.0", "1.2.0"), 0);
		assert.equal(compareVersions("1.2", "1.2.0"), 0);
	});

	const RM4 = "BUG RM-4: a pre-release counts as newer than the final version";
	test("a final version is newer than its pre-releases", { todo: RM4 }, () => {
		assert.ok(compareVersions("1.2.0", "1.2.0-beta.1") > 0);
	});
});

describe("discovery", () => {
	test("a tagged repo is described by the manifest of its latest release", async () => {
		publish({ "obsidian-a": { "manifest.json": manifest("axlc-a", "1.2.0", { name: "A", description: "Does A" }) } });
		assert.deepEqual(await discover(), [
			{ repo: "obsidian-a", id: "axlc-a", name: "A", version: "1.2.0", description: "Does A", url: "https://github.com/alice/obsidian-a" },
		]);
	});

	test("archived repos, repos without the topic and repos without a release are skipped", async () => {
		const repos = [repo("gone", { archived: true }), repo("other", { topics: ["obsidian"] }), repo("untagged", { topics: undefined }), repo("empty")];
		web.set(listing(), JSON.stringify(repos));
		for (const { name } of repos.slice(0, 3)) web.set(release(name, "manifest.json"), manifest(`axlc-${name}`, "1.0.0"));
		assert.deepEqual(await discover(), []);
		assert.deepEqual(requests.slice(1), [release("empty", "manifest.json")], "nothing else is even asked for");
	});

	// The ID becomes the name of the folder that is written to and deleted from.
	test("a foreign or unsafe plugin ID is never offered", async () => {
		const ids = ["dataview", "axlc-", "axlc-../../../notes", "../axlc-a", "axlc-a/b", "axlc-a\\b", "axlc-a\n", "AXLC-a", "axlc-a.", 7, null];
		publish(Object.fromEntries([...ids.entries()].map(([i, id]) => [`repo-${i}`, { "manifest.json": manifest(id, "1.0.0") }])));
		assert.deepEqual(await discover(), []);
	});

	test("one broken manifest does not hide the other revamps", async () => {
		publish({
			html: { "manifest.json": "<!DOCTYPE html>" },
			empty: { "manifest.json": "" },
			unversioned: { "manifest.json": JSON.stringify({ id: "axlc-unversioned" }) },
			good: { "manifest.json": manifest("axlc-good", "1.0.0") },
		});
		assert.deepEqual((await discover()).map((r) => r.id), ["axlc-good"]);
	});

	test("more than 100 repos are read page by page", async () => {
		const page = (from, count) => JSON.stringify(Array.from({ length: count }, (_, i) => repo(`r${from + i}`, { topics: [] })));
		web.set(release("last", "manifest.json"), manifest("axlc-last", "1.0.0"));
		web.set(listing(1), page(0, 100));
		web.set(listing(2), JSON.stringify([repo("last")]));
		assert.deepEqual((await discover()).map((r) => r.id), ["axlc-last"]);

		web.set(listing(2), page(100, 100));
		web.set(listing(3), "[]");
		assert.deepEqual(await discover(), [], "exactly 200 repos: the empty third page ends it");
	});

	test("user and repo names can't change the address", async () => {
		web.set(listing(1, "..%2Forgs%2Fbob%3Fx%3D"), JSON.stringify([repo("../../bob/evil")]));
		await discover("../orgs/bob?x=");
		assert.deepEqual(requests, [
			listing(1, "..%2Forgs%2Fbob%3Fx%3D"),
			"https://github.com/..%2Forgs%2Fbob%3Fx%3D/..%2F..%2Fbob%2Fevil/releases/latest/download/manifest.json",
		]);
	});

	test("a refused repo listing is an error, not an empty list", async () => {
		for (const [status, message] of [
			[403, /rate limit/],
			[429, /rate limit/],
			[404, /404 for user "alice"/],
			[500, /500/],
		]) {
			web.set(listing(), status);
			await assert.rejects(discover(), message);
		}
		web.set(listing(), new Error("net::ERR_INTERNET_DISCONNECTED"));
		await assert.rejects(discover(), /DISCONNECTED/);
	});
});
