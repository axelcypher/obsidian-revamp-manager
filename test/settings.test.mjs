// The settings tab: the switches install and remove, so each row has to act on its own revamp.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { listing, notices, obsidian, plugin, publish, web } from "./helpers.mjs";

const SELF = "axlc-revamp-manager";
const known = [
	["axlc-new", "New", "0.1.0"],
	["axlc-current", "Current", "1.0.0"],
	["axlc-old", "Old", "1.10.0"],
	["axlc-off", "Off", "1.0.0"],
	[SELF, "Manager", "1.0.0"],
].map(([id, name, version]) => ({ repo: `repo-${id}`, id, name, version, description: "", url: `https://github.com/alice/repo-${id}` }));

/** Opens the settings tab; row(name) gives the text of a row and its controls by kind. */
async function open() {
	publish(Object.fromEntries(known.map((r) => [r.repo, plugin(r.id, r.version)])));
	const installed = { "axlc-current": plugin("axlc-current", "1.0.0"), "axlc-old": plugin("axlc-old", "1.9.0") };
	const o = await obsidian(installed, { settings: { known, ignored: ["axlc-off"] } });
	const { tab } = o.manager;
	tab.display();
	const row = (name) => {
		const found = tab.containerEl.rows.find((r) => r.name === name);
		return { desc: found.desc, ...Object.fromEntries(found.controls.map((c) => [c.tooltip === "Open on GitHub" ? "link" : c.kind, c])) };
	};
	return { ...o, row };
}

describe("settings tab", () => {
	test("shows for every revamp whether it is installed and what can be done", async () => {
		const { row } = await open();
		const state = (name) => {
			const { desc, toggle, button, extra } = row(name);
			return [desc, toggle.value, button?.buttonText, extra?.tooltip];
		};
		assert.deepEqual(state("Current"), ["Installed 1.0.0 · latest 1.0.0", true, undefined, undefined]);
		assert.deepEqual(state("Old"), ["Installed 1.9.0 · latest 1.10.0", true, "Update", undefined]);
		assert.deepEqual(state("New"), ["Not installed (new) · latest 0.1.0", false, undefined, "Keep off and stop announcing it"]);
		assert.deepEqual(state("Off"), ["Not installed (switched off) · latest 1.0.0", false, undefined, undefined]);
	});

	test("the switch installs and removes its own revamp only", async () => {
		const o = await open();
		await o.row("New").toggle.onChange(true);
		assert.deepEqual(o.files("axlc-new"), plugin("axlc-new", "0.1.0"));
		assert.equal(o.row("New").toggle.value, true, "the row is up to date afterwards");

		await o.row("Current").toggle.onChange(false);
		assert.equal(o.files("axlc-current"), null);
		assert.equal(o.row("Current").desc, "Not installed (switched off) · latest 1.0.0");
		assert.deepEqual(o.files("axlc-old"), plugin("axlc-old", "1.9.0"));
		assert.equal(o.files("axlc-off"), null);
	});

	test("the bell keeps a new revamp off without installing it", async () => {
		const o = await open();
		await o.row("New").extra.onClick();
		assert.equal(o.files("axlc-new"), null);
		assert.deepEqual(o.saved().ignored, ["axlc-off", "axlc-new"]);
		assert.deepEqual(notices, []);
	});

	test("the update button updates its revamp", async () => {
		const o = await open();
		await o.row("Old").button.onClick();
		assert.deepEqual(o.files("axlc-old"), plugin("axlc-old", "1.10.0"));
		assert.equal(o.row("Old").button, undefined);
	});

	test("the manager's own switch is locked", async () => {
		const { row } = await open();
		const { toggle } = row("Manager");
		assert.equal(toggle.disabled, true);
		assert.equal("onChange" in toggle, false);
	});

	test("each link opens its own repo", async (t) => {
		const { row } = await open();
		const opened = [];
		window.open = (url) => opened.push(url);
		t.after(() => delete window.open);
		for (const r of known) row(r.name).link.onClick();
		assert.deepEqual(opened, known.map((r) => r.url));
	});

	test("an open tab shows what a check has changed", async () => {
		const o = await open();
		o.manager.tab.containerEl.isConnected = true;
		await o.manager.check(false);
		assert.equal(o.row("Name of axlc-old").desc, "Installed 1.10.0 · latest 1.10.0");
	});

	test("Check now reports the result", async () => {
		const o = await open();
		web.set(listing(), 500);
		await o.row("Revamps").button.onClick();
		assert.match(notices.join(), /^Revamp check failed: /);
	});

	test("each field saves its own setting", async () => {
		const o = await open();
		for (const [name, kind, value, key] of [
			["GitHub user", "text", "bob", "githubUser"],
			["Topic", "text", "my-topic", "topic"],
			["Check automatically", "toggle", true, "autoCheck"],
			["Update installed revamps automatically", "toggle", false, "autoUpdate"],
			["Install new revamps automatically", "toggle", true, "autoInstallNew"],
		]) {
			const before = { ...o.manager.settings };
			await o.row(name)[kind].onChange(value);
			assert.deepEqual(o.saved(), { ...before, [key]: value }, name);
		}
	});

	test("an unusable check interval is not saved", async () => {
		const o = await open();
		for (const text of ["", "0", "-1", "soon"]) await o.row("Check interval (hours)").text.onChange(text);
		assert.equal(o.manager.settings.checkIntervalHours, 6);
		await o.row("Check interval (hours)").text.onChange("0.5");
		assert.equal(o.saved().checkIntervalHours, 0.5);
	});
});
