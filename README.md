# Revamp Manager

> **Private plugin.** Maintained by [axelcypher](https://github.com/axelcypher) for my own use.
> It is not published in the Obsidian community plugin directory.

Finds, installs and updates my private Obsidian plugin revamps directly from their GitHub
releases, so new revamps and new versions show up in the vault without adding them by hand.

## How it works

1. **Discovery:** lists all public repositories of the configured GitHub user (default
   `axelcypher`) that carry the topic `axlc-obsidian-revamp`.
2. **Version check:** reads `manifest.json` of each repo's latest release via
   `https://github.com/<user>/<repo>/releases/latest/download/manifest.json`.
   Repos without a release or with a plugin ID not starting with `axlc-` are skipped.
3. **Install/update:** downloads `main.js`, `manifest.json` and (if present) `styles.css`
   into `.obsidian/plugins/<id>/`. Updated plugins are reloaded if they were enabled;
   newly installed plugins are enabled.

Only one GitHub API request is made per check (the repo listing); release files are served by
github.com and don't count against the API rate limit. No token is needed.

The manager also finds and updates itself (its repo carries the same topic). After a self-update,
reload Obsidian.

## Settings

| Setting | Default | |
|---|---|---|
| GitHub user | `axelcypher` | Owner of the revamp repositories |
| Topic | `axlc-obsidian-revamp` | Only repos with this topic are considered |
| Check automatically | on | On startup and while Obsidian is open |
| Check interval | 6 h | Minimum time between automatic checks |
| Update installed revamps automatically | on | Otherwise updates are only announced |
| Install new revamps automatically | off | Otherwise new revamps are announced and listed |

The settings tab lists all found revamps with installed and latest version. Each revamp has a
switch that decides whether it is installed:

- **On:** installs the revamp right away and keeps it updated.
- **Off:** disables the plugin and removes its files (`main.js`, `manifest.json`, `styles.css`).
  Its own settings (`data.json`) stay, so switching it on again restores them. A revamp switched
  off is never installed automatically and no longer announced.

New revamps that were not decided on yet show up as "Not installed (new)"; the bell button keeps
them off without installing them. The manager's own switch is locked. Further buttons update a
revamp or open it on GitHub.

Commands:
- **Check for revamp updates**
- **Update all installed revamps**

## Adding a new revamp

1. Make the repo public and add the topic:
   `gh repo edit axelcypher/<repo> --add-topic axlc-obsidian-revamp`
2. Publish a release (push a tag `x.y.z`).

The next check picks it up.

## Installation

The manager itself has to be installed once by hand: download `main.js` and `manifest.json` from the
[latest release](https://github.com/axelcypher/obsidian-revamp-manager/releases/latest) into
`.obsidian/plugins/axlc-revamp-manager/` and enable it. After that it keeps itself up to date.

## Note

Installing and reloading plugins uses Obsidian's undocumented `app.plugins` API (the same one
BRAT uses). It has been stable for years but could change with an Obsidian update.
