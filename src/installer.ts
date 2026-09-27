import { App, PluginManifest, normalizePath } from "obsidian";
import { RemoteRevamp, fetchReleaseFile } from "./github";

/** Undocumented but stable plugin API of Obsidian (also used by BRAT). */
export interface PluginsApi {
	manifests: Record<string, PluginManifest>;
	enabledPlugins: Set<string>;
	loadManifests(): Promise<void>;
	enablePlugin(id: string): Promise<boolean>;
	enablePluginAndSave(id: string): Promise<boolean>;
	disablePlugin(id: string): Promise<void>;
}

export function pluginsApi(app: App): PluginsApi {
	return (app as unknown as { plugins: PluginsApi }).plugins;
}

/** Downloads main.js, manifest.json and styles.css of the latest release into the plugin folder. */
export async function downloadRevamp(app: App, user: string, revamp: RemoteRevamp): Promise<void> {
	const [main, manifest, styles] = await Promise.all([
		fetchReleaseFile(user, revamp.repo, "main.js"),
		fetchReleaseFile(user, revamp.repo, "manifest.json"),
		fetchReleaseFile(user, revamp.repo, "styles.css"),
	]);
	if (main === null || manifest === null) {
		throw new Error(`Latest release of ${revamp.repo} is missing main.js or manifest.json`);
	}
	if (JSON.parse(manifest).id !== revamp.id) {
		throw new Error(`Plugin ID of ${revamp.repo} changed, run a new check first`);
	}

	const adapter = app.vault.adapter;
	const dir = normalizePath(`${app.vault.configDir}/plugins/${revamp.id}`);
	if (!(await adapter.exists(dir))) await adapter.mkdir(dir);

	const stylesPath = `${dir}/styles.css`;
	if (styles !== null) await adapter.write(stylesPath, styles);
	else if (await adapter.exists(stylesPath)) await adapter.remove(stylesPath);

	// Manifest last, so a half-finished download is never picked up as a new version.
	await adapter.write(`${dir}/main.js`, main);
	await adapter.write(`${dir}/manifest.json`, manifest);
}
