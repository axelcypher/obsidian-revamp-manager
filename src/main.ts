import { Notice, Plugin } from "obsidian";
import { RemoteRevamp, compareVersions, discoverRevamps } from "./github";
import { downloadRevamp, pluginsApi, removeRevamp } from "./installer";
import { RevampManagerSettingTab } from "./settings";

export interface RevampManagerSettings {
	githubUser: string;
	topic: string;
	autoCheck: boolean;
	checkIntervalHours: number;
	autoUpdate: boolean;
	autoInstallNew: boolean;
	/** Revamps switched off in the settings: never installed automatically, not announced. */
	ignored: string[];
	lastCheck: number;
	known: RemoteRevamp[];
}

const DEFAULT_SETTINGS: RevampManagerSettings = {
	githubUser: "axelcypher",
	topic: "axlc-obsidian-revamp",
	autoCheck: true,
	checkIntervalHours: 6,
	autoUpdate: true,
	autoInstallNew: false,
	ignored: [],
	lastCheck: 0,
	known: [],
};

export type RevampStatus = "new" | "update" | "current";

export default class RevampManagerPlugin extends Plugin {
	settings!: RevampManagerSettings;
	private settingTab!: RevampManagerSettingTab;
	private checking = false;

	async onload() {
		await this.loadSettings();

		this.settingTab = new RevampManagerSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.addCommand({
			id: "check",
			name: "Check for revamp updates",
			callback: () => this.check(true),
		});
		this.addCommand({
			id: "update-all",
			name: "Update all installed revamps",
			callback: () => this.updateAll(),
		});

		this.app.workspace.onLayoutReady(() => this.checkIfDue());
		this.registerInterval(window.setInterval(() => this.checkIfDue(), 60 * 60 * 1000));
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	installedVersion(id: string): string | undefined {
		return pluginsApi(this.app).manifests[id]?.version;
	}

	status(revamp: RemoteRevamp): RevampStatus {
		const installed = this.installedVersion(revamp.id);
		if (installed === undefined) return "new";
		return compareVersions(revamp.version, installed) > 0 ? "update" : "current";
	}

	private checkIfDue() {
		if (!this.settings.autoCheck) return;
		const interval = this.settings.checkIntervalHours * 60 * 60 * 1000;
		if (Date.now() - this.settings.lastCheck >= interval) this.check(false);
	}

	/** Looks for new revamps and updates; installs them according to the settings. */
	async check(manual: boolean) {
		if (this.checking) return;
		this.checking = true;
		try {
			const { githubUser, topic } = this.settings;
			this.settings.known = await discoverRevamps(githubUser, topic);
			this.settings.lastCheck = Date.now();
			await this.saveSettings();

			const updates = this.settings.known.filter((r) => this.status(r) === "update");
			const news = this.settings.known.filter(
				(r) => this.status(r) === "new" && !this.settings.ignored.includes(r.id),
			);
			const lines: string[] = [];

			if (this.settings.autoUpdate) {
				for (const r of updates) {
					const from = this.installedVersion(r.id);
					if (await this.install(r, false)) lines.push(`Updated ${r.name}: ${from} → ${r.version}`);
				}
			} else if (updates.length) {
				lines.push(`Updates available: ${updates.map((r) => `${r.name} ${r.version}`).join(", ")}`);
			}

			if (this.settings.autoInstallNew) {
				for (const r of news) {
					if (await this.install(r, false)) lines.push(`Installed ${r.name} ${r.version}`);
				}
			} else if (news.length) {
				lines.push(`New revamps available: ${news.map((r) => r.name).join(", ")} (see Revamp Manager settings)`);
			}

			if (lines.length) new Notice(lines.join("\n"), 10000);
			else if (manual) new Notice("All revamps are up to date.");
		} catch (e) {
			console.error("[Revamp Manager] check failed", e);
			if (manual) new Notice(`Revamp check failed: ${(e as Error).message}`);
		} finally {
			this.checking = false;
			this.refreshSettingTab();
		}
	}

	async updateAll() {
		const updates = this.settings.known.filter((r) => this.status(r) === "update");
		if (!updates.length) {
			await this.check(true);
			return;
		}
		for (const r of updates) await this.install(r, true);
		this.refreshSettingTab();
	}

	/**
	 * Installs or updates a revamp. Updated plugins are reloaded if they were enabled,
	 * newly installed ones are enabled. Returns false on failure.
	 */
	async install(revamp: RemoteRevamp, notify: boolean): Promise<boolean> {
		const api = pluginsApi(this.app);
		const wasInstalled = this.installedVersion(revamp.id) !== undefined;
		try {
			await downloadRevamp(this.app, this.settings.githubUser, revamp);
			await api.loadManifests();

			if (revamp.id === this.manifest.id) {
				new Notice("Revamp Manager was updated. Reload Obsidian to use the new version.", 10000);
			} else if (!wasInstalled) {
				await api.enablePluginAndSave(revamp.id);
			} else if (api.enabledPlugins.has(revamp.id)) {
				await api.disablePlugin(revamp.id);
				await api.enablePlugin(revamp.id);
			}

			if (notify) new Notice(`${wasInstalled ? "Updated" : "Installed"} ${revamp.name} ${revamp.version}`);
			return true;
		} catch (e) {
			console.error(`[Revamp Manager] installing ${revamp.id} failed`, e);
			new Notice(`Could not install ${revamp.name}: ${(e as Error).message}`);
			return false;
		}
	}

	/**
	 * Per-revamp switch. On: installs the revamp now and keeps it updated.
	 * Off: removes it (its data.json stays) and keeps it from being installed again.
	 * Returns false if installing or removing failed.
	 */
	async setInstalled(revamp: RemoteRevamp, on: boolean): Promise<boolean> {
		if (revamp.id === this.manifest.id) return false;
		const rest = this.settings.ignored.filter((i) => i !== revamp.id);
		this.settings.ignored = on ? rest : [...rest, revamp.id];
		await this.saveSettings();

		const installed = this.installedVersion(revamp.id) !== undefined;
		if (on && !installed) return this.install(revamp, true);
		if (!on && installed) {
			try {
				await removeRevamp(this.app, revamp.id);
				new Notice(`Removed ${revamp.name}`);
			} catch (e) {
				console.error(`[Revamp Manager] removing ${revamp.id} failed`, e);
				new Notice(`Could not remove ${revamp.name}: ${(e as Error).message}`);
				return false;
			}
		}
		return true;
	}

	private refreshSettingTab() {
		if (this.settingTab.containerEl.isConnected) this.settingTab.display();
	}
}
