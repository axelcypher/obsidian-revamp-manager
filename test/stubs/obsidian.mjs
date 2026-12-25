// Stand-in for the obsidian module: answers requests from a table, records notices and settings rows.

/** What the web answers, by URL: a text (200), a status, an Error (no connection) or a function returning one of them. */
export const web = new Map();
/** Every URL that was asked for, oldest first. */
export const requests = [];

export async function requestUrl({ url, throw: throws = true }) {
	requests.push(url);
	let answer = web.get(url) ?? 404;
	if (typeof answer === "function") answer = await answer();
	if (answer instanceof Error) throw answer;
	const status = typeof answer === "number" ? answer : 200;
	const text = typeof answer === "string" ? answer : "";
	if (status >= 400 && throws) throw new Error(`Request failed, status ${status}`);
	return {
		status,
		text,
		get json() {
			return JSON.parse(text);
		},
	};
}

/** The Obsidian that is running. */
export const apiVersion = "1.10.0";
export const requireApiVersion = (version) => apiVersion.localeCompare(version, "en", { numeric: true }) >= 0;

export const normalizePath = (path) => path.replace(/[\\/]+/g, "/").replace(/^\/|\/$/g, "") || "/";

/** What the plugin told the user, oldest first. */
export const notices = [];
export class Notice {
	constructor(message) {
		notices.push(message);
	}
}

/** Keeps its data.json next to its other files, like Obsidian. */
export class Plugin {
	constructor(app, manifest) {
		this.app = app;
		this.manifest = manifest;
		this.dataPath = `${app.vault.configDir}/plugins/${manifest.id}/data.json`;
		this.commands = {};
	}
	async loadData() {
		const { adapter } = this.app.vault;
		return (await adapter.exists(this.dataPath)) ? JSON.parse(await adapter.read(this.dataPath)) : null;
	}
	async saveData(data) {
		await this.app.vault.adapter.write(this.dataPath, JSON.stringify(data));
	}
	addCommand({ id, callback }) {
		this.commands[id] = callback;
	}
	addSettingTab(tab) {
		this.tab = tab;
	}
	registerInterval(timer) {
		timer.unref(); // must not keep the test process alive
	}
}

export class PluginSettingTab {
	constructor() {
		const rows = [];
		this.containerEl = { rows, isConnected: false, empty: () => void (rows.length = 0), createEl() {} };
	}
}

/** A switch, field or button: setDisabled(true) is kept as disabled, handlers stay callable. */
function control(kind) {
	const state = { kind };
	const self = new Proxy(state, {
		get(_target, key) {
			if (key in state || !/^(set|on)[A-Z]/.test(String(key))) return state[key];
			return (value = true) => {
				state[key.replace(/^set(.)/, (_all, first) => first.toLowerCase())] = value;
				return self;
			};
		},
	});
	return self;
}

export class Setting {
	constructor(containerEl) {
		this.controls = [];
		containerEl.rows.push(this);
	}
	setName(name) {
		this.name = name;
		return this;
	}
	setDesc(desc) {
		this.desc = desc;
		return this;
	}
	setHeading() {
		return this;
	}
	#add(kind, build) {
		const c = control(kind);
		this.controls.push(c);
		build(c);
		return this;
	}
	addText = (build) => this.#add("text", build);
	addToggle = (build) => this.#add("toggle", build);
	addButton = (build) => this.#add("button", build);
	addExtraButton = (build) => this.#add("extra", build);
}
