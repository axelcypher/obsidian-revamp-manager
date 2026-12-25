// The check for new versions: what it changes by itself, what it reports and when it runs.
import { test, describe, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { listing, manifest, notices, obsidian, plugin, publish, release, requests, web } from "./helpers.mjs";

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 2, 29, 0, 30); // half an hour before the clocks change in Berlin
const LOST = new Error("net::ERR_INTERNET_DISCONNECTED");

/** A found revamp as the manager remembers it. */
const known = (id, version) => ({ repo: `repo-${id}`, id, name: `Name of ${id}`, version, description: "", url: "" });
/** Lets a check that nobody waits for finish. */
const settled = () => new Promise((done) => setImmediate(done));
const versions = (o, ...ids) => ids.map((id) => JSON.parse(o.files(id)?.["manifest.json"] ?? "{}").version);

beforeEach(() => {
	mock.timers.reset();
	mock.timers.enable({ apis: ["Date", "setInterval"], now: NOW });
	publish({
		"repo-axlc-a": plugin("axlc-a", "1.10.0"),
		"repo-axlc-b": plugin("axlc-b", "2.0.0"),
		"repo-axlc-new": plugin("axlc-new", "0.1.0"),
	});
});
const INSTALLED = { "axlc-a": plugin("axlc-a", "1.9.0"), "axlc-b": plugin("axlc-b", "2.0.0") };

describe("result of a check", () => {
	test("installed revamps are updated, new ones only announced", async () => {
		const o = await obsidian(INSTALLED);
		const before = o.disk();
		await o.manager.check(false);
		assert.deepEqual(o.disk(), {
			...before,
			".obsidian/plugins/axlc-a/main.js": "axlc-a 1.10.0",
			".obsidian/plugins/axlc-a/manifest.json": manifest("axlc-a", "1.10.0"),
		});
		assert.deepEqual(notices, ["Updated Name of axlc-a: 1.9.0 → 1.10.0\nNew revamps available: Name of axlc-new (see Revamp Manager settings)"]);
		assert.equal(o.saved().lastCheck, NOW);
		assert.deepEqual(o.saved().known.map((r) => `${r.id} ${r.version}`), ["axlc-a 1.10.0", "axlc-b 2.0.0", "axlc-new 0.1.0"]);
	});

	test("with nothing to do an automatic check stays silent", async () => {
		publish({ "repo-axlc-b": plugin("axlc-b", "2.0.0") });
		const o = await obsidian(INSTALLED, { settings: { autoCheck: true } });
		await settled();
		assert.equal(o.saved().lastCheck, NOW);
		assert.deepEqual(notices, []);
	});

	test("without automatic updates nothing is written", async () => {
		const o = await obsidian(INSTALLED, { settings: { autoUpdate: false } });
		const before = o.disk();
		await o.manager.check(false);
		assert.deepEqual(o.disk(), before);
		assert.match(notices.join(), /^Updates available: Name of axlc-a 1\.10\.0\n/);
	});

	test("an installed version newer than the release is not replaced", async () => {
		const o = await obsidian({ "axlc-a": plugin("axlc-a", "1.11.0") });
		await o.manager.check(false);
		assert.deepEqual(versions(o, "axlc-a"), ["1.11.0"]);
	});

	test("new revamps are installed if wanted, but never one that was switched off", async () => {
		publish({ "repo-axlc-new": plugin("axlc-new", "0.1.0"), "repo-axlc-off": plugin("axlc-off", "1.0.0") });
		const o = await obsidian({ "axlc-off": { "data.json": "{}" } }, { settings: { autoInstallNew: true, ignored: ["axlc-off"] }, off: ["axlc-off"] });
		await o.manager.check(false);
		assert.deepEqual(notices, ["Installed Name of axlc-new 0.1.0"]);
		assert.ok(o.enabled.has("axlc-new"));
		assert.deepEqual(o.files("axlc-off"), { "data.json": "{}" });

		await o.manager.check(true);
		assert.equal(notices.at(-1), "All revamps are up to date.", "and it is not announced either");
	});

	const RM5 = "BUG RM-5: an update is installed even if it needs a newer Obsidian";
	test("a version made for a newer Obsidian does not replace the working one", { todo: RM5 }, async () => {
		const release = { ...plugin("axlc-a", "1.10.0"), "manifest.json": manifest("axlc-a", "1.10.0", { minAppVersion: "1.11.0" }) };
		publish({ "repo-axlc-a": release });
		const o = await obsidian(INSTALLED);
		await o.manager.check(false);
		assert.deepEqual(o.files("axlc-a"), INSTALLED["axlc-a"]);
	});

	test("one failing update does not stop the next one", async () => {
		publish({ "repo-axlc-a": { "manifest.json": manifest("axlc-a", "1.10.0") }, "repo-axlc-b": plugin("axlc-b", "2.1.0") });
		const o = await obsidian(INSTALLED);
		await o.manager.check(false);
		assert.deepEqual(versions(o, "axlc-a", "axlc-b"), ["1.9.0", "2.1.0"]);
		assert.deepEqual(notices, [
			"Could not install Name of axlc-a: Latest release of repo-axlc-a is missing main.js or manifest.json",
			"Updated Name of axlc-b: 2.0.0 → 2.1.0",
		]);
	});

	test("if GitHub refuses, the known list stays and the next check is still due", async () => {
		for (const answer of [403, 500, LOST]) {
			const settings = { known: [known("axlc-a", "1.9.0")], lastCheck: 5 };
			const o = await obsidian(INSTALLED, { settings });
			const before = o.disk();
			web.set(listing(), answer);
			await o.manager.check(false);
			assert.deepEqual(notices, [], "an automatic check fails silently");
			await o.manager.check(true);
			assert.match(notices.join(), /^Revamp check failed: /);
			assert.deepEqual(o.disk(), before);
			assert.deepEqual({ known: o.saved().known, lastCheck: o.saved().lastCheck }, settings);
		}
	});

	const RM1 = "BUG RM-1: unreadable releases vanish from the list and the check says all are up to date";
	test("releases that can't be read are not reported as up to date", { todo: RM1 }, async () => {
		const o = await obsidian(INSTALLED, { settings: { known: [known("axlc-a", "1.9.0"), known("axlc-b", "2.0.0")] } });
		for (const repo of ["repo-axlc-a", "repo-axlc-b", "repo-axlc-new"]) web.set(release(repo, "manifest.json"), 503);
		await o.manager.check(true);
		assert.doesNotMatch(notices.join(), /up to date/);
		assert.deepEqual(o.saved().known.map((r) => r.id), ["axlc-a", "axlc-b"]);
	});
});

describe("while a check is running", () => {
	/** Holds back an answer of GitHub until the returned function is called. */
	function hold(url) {
		const answer = web.get(url);
		let go;
		const released = new Promise((done) => (go = done));
		web.set(url, async () => {
			await released;
			return answer;
		});
		return go;
	}

	test("a second one does not start", async () => {
		const o = await obsidian(INSTALLED);
		const go = hold(listing());
		const first = o.manager.check(false);
		await o.manager.check(true);
		go();
		await first;
		assert.equal(requests.filter((url) => url === listing()).length, 1);

		await o.manager.check(true);
		assert.equal(requests.filter((url) => url === listing()).length, 2, "after that it is possible again");
	});

	const RM2 = "BUG RM-2: a running check reinstalls a revamp that was just switched off";
	test("a revamp switched off meanwhile stays off", { todo: RM2 }, async () => {
		publish({ "repo-axlc-a": plugin("axlc-a", "1.10.0"), "repo-axlc-b": plugin("axlc-b", "2.1.0") });
		const o = await obsidian(INSTALLED);
		const go = hold(release("repo-axlc-a", "main.js"));
		const check = o.manager.check(false);
		await settled();
		assert.equal(await o.manager.setInstalled(known("axlc-b", "2.1.0"), false), true);
		assert.equal(o.files("axlc-b"), null);
		go();
		await check;
		assert.equal(o.files("axlc-b"), null);
		assert.equal(o.enabled.has("axlc-b"), false);
	});
});

describe("schedule", () => {
	const checks = () => requests.filter((url) => url === listing()).length;
	/** Lets the hours pass one by one and notes after how many of them a check ran. */
	async function hoursWithCheck(hours) {
		const ran = [];
		for (let h = 1; h <= hours; h++) {
			const before = checks();
			mock.timers.tick(HOUR);
			await settled();
			if (checks() > before) ran.push(h);
		}
		return ran;
	}

	test("on startup only when the interval is over", async () => {
		for (const [age, expected] of [
			[6 * HOUR - 1, 0],
			[6 * HOUR, 1],
		]) {
			await obsidian({}, { settings: { autoCheck: true, lastCheck: NOW - age } });
			await settled();
			assert.equal(checks(), expected);
		}
	});

	test("while Obsidian stays open, once per interval", async () => {
		await obsidian({}, { settings: { autoCheck: true } });
		await settled();
		assert.equal(checks(), 1, "never checked before: at once");
		assert.deepEqual(await hoursWithCheck(13), [6, 12]);
	});

	test("after a failure the next hour tries again", async () => {
		web.set(listing(), LOST);
		await obsidian({}, { settings: { autoCheck: true, checkIntervalHours: 24 } });
		await settled();
		assert.deepEqual(await hoursWithCheck(2), [1, 2]);
	});

	test("never when switched off", async () => {
		await obsidian({}, { settings: { autoCheck: false } });
		assert.deepEqual(await hoursWithCheck(48), []);
		assert.equal(checks(), 0);
	});
});

describe("commands", () => {
	test("update-all installs every known update, without any it checks", async () => {
		publish({ "repo-axlc-a": plugin("axlc-a", "1.10.0"), "repo-axlc-b": plugin("axlc-b", "2.1.0") });
		const settings = { autoUpdate: false, known: [known("axlc-a", "1.10.0"), known("axlc-b", "2.1.0"), known("axlc-new", "0.1.0")] };
		const o = await obsidian(INSTALLED, { settings });
		await o.manager.commands["update-all"]();
		assert.deepEqual(versions(o, "axlc-a", "axlc-b", "axlc-new"), ["1.10.0", "2.1.0", undefined]);
		assert.deepEqual(notices, ["Updated Name of axlc-a 1.10.0", "Updated Name of axlc-b 2.1.0"]);
		assert.equal(requests.includes(listing()), false);

		await o.manager.commands["update-all"]();
		assert.equal(notices.at(-1), "All revamps are up to date.");
	});
});
