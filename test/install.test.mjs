// Installing, updating and removing: what ends up in .obsidian/plugins, also when something fails half way.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { manifest, notices, obsidian, plugin, publish, release, web } from "./helpers.mjs";

const SETTINGS = '{"key":"Grüße"}';
const A = { repo: "obsidian-a", id: "axlc-a", name: "A", version: "1.1.0", description: "", url: "" };
const OLD = plugin("axlc-a", "1.0.0", { "styles.css": "old", "data.json": SETTINGS });
const NEW = plugin("axlc-a", "1.1.0", { "styles.css": "new" });

describe("update", () => {
	test("replaces the release files, keeps the settings and everything else in the vault", async () => {
		publish({ "obsidian-a": NEW });
		const o = await obsidian({ "axlc-a": { ...OLD, "cache.db": "own file" }, dataview: plugin("dataview", "0.5.0", { "data.json": "{}" }) });
		const before = o.disk();
		assert.equal(await o.manager.install(A, true), true);
		assert.deepEqual(o.disk(), {
			...before,
			".obsidian/plugins/axlc-a/manifest.json": NEW["manifest.json"],
			".obsidian/plugins/axlc-a/main.js": "axlc-a 1.1.0",
			".obsidian/plugins/axlc-a/styles.css": "new",
		});
		assert.equal(o.running.get("axlc-a"), "axlc-a 1.1.0", "restarted with the new code");
		assert.deepEqual(notices, ["Updated A 1.1.0"]);
	});

	test("a disabled plugin stays disabled", async () => {
		publish({ "obsidian-a": NEW });
		const o = await obsidian({ "axlc-a": OLD }, { off: ["axlc-a"] });
		await o.manager.install(A, true);
		assert.equal(o.files("axlc-a")["main.js"], "axlc-a 1.1.0");
		assert.equal(o.running.has("axlc-a"), false);
		assert.equal(o.enabled.has("axlc-a"), false);
	});

	test("styles that the new release no longer has are removed", async () => {
		publish({ "obsidian-a": plugin("axlc-a", "1.1.0") });
		const o = await obsidian({ "axlc-a": OLD });
		await o.manager.install(A, false);
		assert.deepEqual(o.files("axlc-a"), { ...plugin("axlc-a", "1.1.0"), "data.json": SETTINGS });
	});

	for (const [title, file, answer, reason] of [
		["main.js is missing", "main.js", 404, /missing main\.js/],
		["manifest.json is missing", "manifest.json", 404, /missing main\.js or manifest\.json/],
		["main.js can't be read", "main.js", 503, /main\.js: HTTP 503/],
		["styles.css can't be read", "styles.css", 503, /styles\.css: HTTP 503/],
		["GitHub blocks the download", "main.js", 403, /main\.js: HTTP 403/],
		["the connection breaks", "main.js", new Error("net::ERR_CONTENT_LENGTH_MISMATCH"), /LENGTH_MISMATCH/],
		["the manifest is cut off", "manifest.json", '{"id":"axlc-a","ver', /JSON/],
		["the manifest is a login page", "manifest.json", "<html>Login</html>", /JSON/],
		["the release has become another plugin", "manifest.json", manifest("axlc-b", "1.1.0"), /Plugin ID of obsidian-a changed/],
	]) {
		test(`${title}: the installed version stays complete and running`, async () => {
			publish({ "obsidian-a": NEW });
			web.set(release("obsidian-a", file), answer);
			const o = await obsidian({ "axlc-a": OLD });
			const before = o.disk();
			assert.equal(await o.manager.install(A, true), false);
			assert.deepEqual(o.disk(), before);
			assert.equal(o.running.get("axlc-a"), "axlc-a 1.0.0");
			assert.equal(notices.length, 1);
			assert.match(notices[0], /^Could not install A: /);
			assert.match(notices[0], reason);
		});
	}

	const RM3 = "BUG RM-3: an empty main.js replaces the working one and counts as up to date";
	test("an empty main.js is not installed", { todo: RM3 }, async () => {
		publish({ "obsidian-a": { ...NEW, "main.js": "" } });
		const o = await obsidian({ "axlc-a": OLD });
		assert.equal(await o.manager.install(A, true), false);
		assert.deepEqual(o.files("axlc-a"), OLD);
	});

	// Obsidian and the manager go by the version in the manifest, so it must not run ahead of the code.
	for (const file of ["styles.css", "main.js"]) {
		test(`the disk is full at ${file}: still due for the update, the next try completes it`, async () => {
			publish({ "obsidian-a": NEW });
			const o = await obsidian({ "axlc-a": OLD });
			o.broken.add(`write axlc-a/${file}`);
			assert.equal(await o.manager.install(A, true), false);
			assert.match(notices.join(), /Could not install A: ENOSPC/);
			assert.equal(o.running.get("axlc-a"), "axlc-a 1.0.0", "not restarted with half of the files");
			assert.equal(o.manager.status(A), "update");
			assert.equal(o.files("axlc-a")["manifest.json"], OLD["manifest.json"]);
			assert.equal(o.files("axlc-a")["data.json"], SETTINGS);

			o.broken.clear();
			assert.equal(await o.manager.install(A, true), true);
			assert.deepEqual(o.files("axlc-a"), { ...NEW, "data.json": SETTINGS });
			assert.equal(o.running.get("axlc-a"), "axlc-a 1.1.0");
		});
	}

	test("the manager replaces its own files without stopping itself", async () => {
		const id = "axlc-revamp-manager";
		publish({ "obsidian-revamp-manager": plugin(id, "1.1.0") });
		const o = await obsidian({});
		const settings = o.files(id)["data.json"];
		assert.equal(await o.manager.install({ repo: "obsidian-revamp-manager", id, name: "Revamp Manager", version: "1.1.0" }, false), true);
		assert.deepEqual(o.files(id), { ...plugin(id, "1.1.0"), "data.json": settings });
		assert.equal(o.running.get(id), `${id} 1.0.0`);
		assert.match(notices.join(), /Reload Obsidian/);
	});
});

describe("new revamp", () => {
	test("gets its folder and is enabled", async () => {
		publish({ "obsidian-a": NEW });
		const o = await obsidian();
		assert.equal(await o.manager.setInstalled(A, true), true);
		assert.deepEqual(o.files("axlc-a"), NEW);
		assert.equal(o.running.get("axlc-a"), "axlc-a 1.1.0");
		assert.ok(o.enabled.has("axlc-a"));
		assert.deepEqual(notices, ["Installed A 1.1.0"]);
	});

	test("a half-written one is not taken for an installed plugin", async () => {
		publish({ "obsidian-a": NEW });
		const o = await obsidian();
		o.broken.add("write axlc-a/main.js");
		assert.equal(await o.manager.setInstalled(A, true), false);
		assert.equal("manifest.json" in o.files("axlc-a"), false);
		assert.equal(o.manager.status(A), "new");
		assert.equal(o.enabled.has("axlc-a"), false);
	});
});

describe("switching off", () => {
	test("removes the release files, the settings survive until it is switched on again", async () => {
		publish({ "obsidian-a": NEW });
		const o = await obsidian({ "axlc-a": OLD });
		assert.equal(await o.manager.setInstalled(A, false), true);
		assert.deepEqual(o.files("axlc-a"), { "data.json": SETTINGS });
		assert.equal(o.running.has("axlc-a"), false);
		assert.equal(o.enabled.has("axlc-a"), false);
		assert.equal(o.manager.status(A), "new");
		assert.deepEqual(o.saved().ignored, ["axlc-a"]);

		assert.equal(await o.manager.setInstalled(A, true), true);
		assert.deepEqual(o.files("axlc-a"), { ...NEW, "data.json": SETTINGS });
		assert.deepEqual(o.saved().ignored, []);
	});

	test("only an empty folder is deleted, other plugins are left alone", async () => {
		const o = await obsidian({
			"axlc-a": plugin("axlc-a", "1.0.0"),
			"axlc-ab": plugin("axlc-ab", "1.0.0"),
			"axlc-b": plugin("axlc-b", "1.0.0", { "notes.txt": "mine" }),
			"axlc-c": plugin("axlc-c", "1.0.0", { "cache/index.json": "mine" }),
		});
		const before = o.disk();
		for (const id of ["axlc-a", "axlc-b", "axlc-c"]) assert.equal(await o.manager.setInstalled({ ...A, id }, false), true);
		assert.equal(o.files("axlc-a"), null);
		assert.deepEqual(
			o.disk(),
			Object.fromEntries(Object.entries(before).filter(([file]) => !/axlc-[abc]\/(main\.js|manifest\.json)$/.test(file))),
		);
	});

	test("a failed removal is reported, leaves no installed plugin behind and can be repeated", async () => {
		const o = await obsidian({ "axlc-a": OLD });
		o.broken.add("remove axlc-a/main.js");
		assert.equal(await o.manager.setInstalled(A, false), false);
		assert.match(notices.join(), /Could not remove A: ENOSPC/);
		assert.equal("manifest.json" in o.files("axlc-a"), false, "Obsidian finds plugins by their manifest");
		assert.equal(o.enabled.has("axlc-a"), false);

		o.broken.clear();
		assert.equal(await o.manager.setInstalled(A, false), true);
		assert.deepEqual(o.files("axlc-a"), { "data.json": SETTINGS });
		assert.deepEqual(o.saved().ignored, ["axlc-a"], "listed once");
	});

	test("the manager can't remove itself", async () => {
		const o = await obsidian();
		const before = o.disk();
		assert.equal(await o.manager.setInstalled({ ...A, id: "axlc-revamp-manager" }, false), false);
		assert.deepEqual(o.disk(), before);
		assert.ok(o.running.has("axlc-revamp-manager"));
	});
});
