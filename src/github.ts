import { requestUrl } from "obsidian";

/** A plugin found on GitHub, described by the manifest of its latest release. */
export interface RemoteRevamp {
	repo: string;
	id: string;
	name: string;
	version: string;
	description: string;
	url: string;
}

interface GitHubRepo {
	name: string;
	html_url: string;
	archived: boolean;
	topics?: string[];
}

const ID_PATTERN = /^axlc-[a-z0-9-]+$/;

/**
 * Lists all public repos of `user` tagged with `topic` and reads the manifest of
 * their latest release. Repos without a release or with a foreign plugin ID are skipped.
 *
 * Uses the plain repo listing instead of the search API: it already contains the
 * topics and has no index delay. Release files are read via github.com, which does
 * not count against the API rate limit.
 */
export async function discoverRevamps(user: string, topic: string): Promise<RemoteRevamp[]> {
	const repos = (await listRepos(user)).filter((r) => !r.archived && r.topics?.includes(topic));

	const results = await Promise.all(
		repos.map(async (repo): Promise<RemoteRevamp | null> => {
			try {
				const text = await fetchReleaseFile(user, repo.name, "manifest.json");
				if (text === null) return null;
				const m = JSON.parse(text);
				if (typeof m.id !== "string" || !ID_PATTERN.test(m.id) || typeof m.version !== "string") {
					console.warn(`[Revamp Manager] ${repo.name}: invalid manifest in latest release`);
					return null;
				}
				return {
					repo: repo.name,
					id: m.id,
					name: m.name ?? m.id,
					version: m.version,
					description: m.description ?? "",
					url: repo.html_url,
				};
			} catch (e) {
				console.warn(`[Revamp Manager] ${repo.name}: could not read latest release`, e);
				return null;
			}
		}),
	);

	return results.filter((r): r is RemoteRevamp => r !== null);
}

async function listRepos(user: string): Promise<GitHubRepo[]> {
	const repos: GitHubRepo[] = [];
	for (let page = 1; ; page++) {
		const res = await requestUrl({
			url: `https://api.github.com/users/${encodeURIComponent(user)}/repos?type=owner&per_page=100&page=${page}`,
			headers: { Accept: "application/vnd.github+json" },
			throw: false,
		});
		if (res.status === 403 || res.status === 429) throw new Error("GitHub rate limit reached, try again later");
		if (res.status !== 200) throw new Error(`GitHub returned ${res.status} for user "${user}"`);
		const batch = res.json as GitHubRepo[];
		repos.push(...batch);
		if (batch.length < 100) return repos;
	}
}

/** Reads a file attached to the latest release. Returns null if the release or file does not exist. */
export async function fetchReleaseFile(user: string, repo: string, file: string): Promise<string | null> {
	const res = await requestUrl({
		url: `https://github.com/${encodeURIComponent(user)}/${encodeURIComponent(repo)}/releases/latest/download/${file}`,
		throw: false,
	});
	if (res.status === 404) return null;
	if (res.status !== 200) throw new Error(`${repo}/${file}: HTTP ${res.status}`);
	return res.text;
}

/** Compares `x.y.z` versions numerically. Returns >0 if a is newer than b. */
export function compareVersions(a: string, b: string): number {
	const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
	const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}
