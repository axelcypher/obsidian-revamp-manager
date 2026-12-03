import { App, PluginSettingTab, Setting } from "obsidian";
import type RevampManagerPlugin from "./main";

export class RevampManagerSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: RevampManagerPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		containerEl.empty();

		new Setting(containerEl)
			.setName("GitHub user")
			.setDesc("Owner of the revamp repositories.")
			.addText((t) =>
				t.setValue(s.githubUser).onChange(async (v) => {
					s.githubUser = v.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Topic")
			.setDesc("Only public repositories with this GitHub topic are considered.")
			.addText((t) =>
				t.setValue(s.topic).onChange(async (v) => {
					s.topic = v.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Check automatically")
			.setDesc("On startup and while Obsidian is open, at most once per interval.")
			.addToggle((t) =>
				t.setValue(s.autoCheck).onChange(async (v) => {
					s.autoCheck = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Check interval (hours)")
			.addText((t) =>
				t.setValue(String(s.checkIntervalHours)).onChange(async (v) => {
					const hours = parseFloat(v);
					if (hours > 0) {
						s.checkIntervalHours = hours;
						await this.plugin.saveSettings();
					}
				}),
			);

		new Setting(containerEl)
			.setName("Update installed revamps automatically")
			.addToggle((t) =>
				t.setValue(s.autoUpdate).onChange(async (v) => {
					s.autoUpdate = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Install new revamps automatically")
			.setDesc("Off: new revamps are only announced and listed below. Revamps switched off below are never installed.")
			.addToggle((t) =>
				t.setValue(s.autoInstallNew).onChange(async (v) => {
					s.autoInstallNew = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setHeading()
			.setName("Revamps")
			.setDesc(s.lastCheck ? `Last check: ${new Date(s.lastCheck).toLocaleString()}` : "Not checked yet.")
			.addButton((b) =>
				b.setButtonText("Check now").onClick(async () => {
					b.setDisabled(true).setButtonText("Checking…");
					await this.plugin.check(true);
				}),
			);

		const known = [...s.known].sort((a, b) => a.name.localeCompare(b.name));
		if (known.length) {
			containerEl.createEl("p", {
				cls: "setting-item-description",
				text: "The switch decides whether a revamp is installed. Switching it off removes the plugin (its settings stay) and keeps it from being installed again.",
			});
		}
		for (const r of known) {
			const status = this.plugin.status(r);
			const installed = this.plugin.installedVersion(r.id);
			const isSelf = r.id === this.plugin.manifest.id;
			const switchedOff = s.ignored.includes(r.id);
			const undecided = !installed && !switchedOff;

			const setting = new Setting(containerEl)
				.setName(r.name)
				.setDesc(
					`${installed ? `Installed ${installed}` : switchedOff ? "Not installed (switched off)" : "Not installed (new)"}` +
						` · latest ${r.version}` +
						(r.description ? ` · ${r.description}` : ""),
				);

			if (status === "update") {
				setting.addButton((b) =>
					b
						.setButtonText("Update")
						.setCta()
						.onClick(async () => {
							b.setDisabled(true);
							await this.plugin.install(r, true);
							this.display();
						}),
				);
			}

			if (undecided) {
				setting.addExtraButton((b) =>
					b
						.setIcon("bell-off")
						.setTooltip("Keep off and stop announcing it")
						.onClick(async () => {
							await this.plugin.setInstalled(r, false);
							this.display();
						}),
				);
			}

			setting.addToggle((t) => {
				t.setValue(installed !== undefined).setTooltip(
					isSelf ? "Revamp Manager can't remove itself" : installed ? "Installed, switch off to remove" : "Switch on to install",
				);
				if (isSelf) {
					t.setDisabled(true);
					return;
				}
				t.onChange(async (on) => {
					t.setDisabled(true);
					await this.plugin.setInstalled(r, on);
					this.display();
				});
			});

			setting.addExtraButton((b) =>
				b
					.setIcon("external-link")
					.setTooltip("Open on GitHub")
					.onClick(() => window.open(r.url)),
			);
		}
	}
}
