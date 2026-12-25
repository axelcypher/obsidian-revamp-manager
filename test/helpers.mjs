// A vault on disk with installed plugins, and GitHub with the releases of "alice".
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, mock } from "node:test";
import { RevampManagerPlugin, notices, requests, web } from "../build/test/bundle.mjs";

export { compareVersions, discoverRevamps, notices, requests, web } from "../build/test/bundle.mjs";

const SELF = "axlc-revamp-manager";
const TOPIC = "axlc-obsidian-revamp";
const PLUGINS = ".obsidian/plugins";

// The plugin talks to a browser window and logs every failure it handles.
globalThis.window = globalThis;
mock.method(console, "error", () => {});
mock.method(console, "warn", () => {});

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

export const manifest = (id, version, more = {}) => JSON.stringify({ id, name: `Name of ${id}`, version, ...more });

/** The files of an installed plugin. */
export const plugin = (id, version, more = {}) => ({ "manifest.json": manifest(id, version), "main.js": `${id} ${version}`, ...more });

export const release = (repo, file) => `https://github.com/alice/${repo}/releases/latest/download/${file}`;
export const listing = (page = 1, user = "alice") => `https://api.github.com/users/${user}/repos?type=owner&per_page=100&page=${page}`;
export const repo = (name, more = {}) => ({ name, html_url: `https://github.com/alice/${name}`, archived: false, topics: [TOPIC], ...more });

/** Sets what GitHub has: the latest release of each repo as its files (see plugin()). */
export function publish(releases) {
	web.clear();
	web.set(listing(), JSON.stringify(Object.keys(releases).map((name) => repo(name))));
	for (const [name, files] of Object.entries(releases)) {
		for (const [file, text] of Object.entries(files)) web.set(release(name, file), text);
	}
}

/**
 * Obsidian with the given plugins ({ id: files }) on disk and the manager running.
 * `settings` is the manager's data.json, `off` the installed plugins that are not enabled.
 */
export async function obsidian(plugins = {}, { settings = {}, off = [] } = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "rm-test-"));
	roots.push(root);
	const at = (p) => path.join(root, p);
	const data = JSON.stringify({ githubUser: "alice", autoCheck: false, ...settings });
	const all = { [SELF]: plugin(SELF, "1.0.0", { "data.json": data }), ...plugins };
	for (const [id, files] of Object.entries(all)) {
		for (const [name, text] of Object.entries(files)) {
			const file = at(`${PLUGINS}/${id}/${name}`);
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, text);
		}
	}

	/** Steps on disk that fail, e.g. "write axlc-a/main.js" */
	const broken = new Set();
	const step = (kind, p) => {
		if (broken.has(`${kind} ${p.slice(PLUGINS.length + 1)}`)) throw new Error("ENOSPC: no space left on device");
	};
	const adapter = {
		exists: async (p) => fs.existsSync(at(p)),
		read: async (p) => fs.readFileSync(at(p), "utf8"),
		async write(p, text) {
			// Like on a full disk: the old content is gone, the new one incomplete.
			fs.writeFileSync(at(p), text.slice(0, text.length / 2));
			step("write", p);
			fs.writeFileSync(at(p), text);
		},
		async remove(p) {
			step("remove", p);
			fs.unlinkSync(at(p));
		},
		mkdir: async (p) => void fs.mkdirSync(at(p), { recursive: true }),
		rmdir: async (p, recursive) => (recursive ? fs.rmSync(at(p), { recursive }) : fs.rmdirSync(at(p))),
		async list(p) {
			const entries = fs.readdirSync(at(p), { withFileTypes: true });
			const names = (wanted) => entries.filter(wanted).map((e) => `${p}/${e.name}`);
			return { files: names((e) => !e.isDirectory()), folders: names((e) => e.isDirectory()) };
		},
	};

	/** The main.js that each enabled plugin was started with */
	const running = new Map();
	const api = {
		manifests: {},
		enabledPlugins: new Set(Object.keys(all).filter((id) => !off.includes(id))),
		async loadManifests() {
			for (const folder of fs.readdirSync(at(PLUGINS))) {
				const file = at(`${PLUGINS}/${folder}/manifest.json`);
				if (!fs.existsSync(file)) continue;
				const m = JSON.parse(fs.readFileSync(file, "utf8"));
				this.manifests[m.id] = m;
			}
		},
		// A running plugin keeps its code until it is disabled.
		async enablePlugin(id) {
			if (!running.has(id)) running.set(id, fs.readFileSync(at(`${PLUGINS}/${id}/main.js`), "utf8"));
			return true;
		},
		async enablePluginAndSave(id) {
			this.enabledPlugins.add(id);
			return this.enablePlugin(id);
		},
		async disablePlugin(id) {
			running.delete(id);
		},
		async disablePluginAndSave(id) {
			this.enabledPlugins.delete(id);
			return this.disablePlugin(id);
		},
	};
	await api.loadManifests();
	for (const id of api.enabledPlugins) await api.enablePlugin(id);

	const app = { vault: { configDir: ".obsidian", adapter }, plugins: api, workspace: { onLayoutReady: (run) => run() } };
	const manager = new RevampManagerPlugin(app, api.manifests[SELF]);
	notices.length = 0;
	requests.length = 0;
	await manager.onload();
	return {
		manager,
		running,
		broken,
		enabled: api.enabledPlugins,
		installed: api.manifests,
		/** The files of a plugin folder with their content, null without the folder */
		files(id) {
			const dir = at(`${PLUGINS}/${id}`);
			if (!fs.existsSync(dir)) return null;
			return Object.fromEntries(fs.readdirSync(dir).map((name) => [name, fs.readFileSync(path.join(dir, name), "utf8")]));
		},
		/** The manager's settings on disk */
		saved: () => JSON.parse(fs.readFileSync(at(`${PLUGINS}/${SELF}/data.json`), "utf8")),
		/** Everything in the vault except the manager's data.json, by path */
		disk: () =>
			Object.fromEntries(
				fs
					.readdirSync(root, { recursive: true, withFileTypes: true })
					.filter((e) => e.isFile())
					.map((e) => path.join(e.parentPath, e.name))
					.filter((file) => file !== at(`${PLUGINS}/${SELF}/data.json`))
					.map((file) => [path.relative(root, file).replaceAll("\\", "/"), fs.readFileSync(file, "utf8")]),
			),
	};
}
