# Pillsly

Show, hide, and reorder **composer pills** and **`+` New tab menu items** across every [Paseo](https://paseo.sh) plugin and built-in control — with automatic discovery, instant live updates across open tabs, and host-synced settings on Desktop, Web, iOS, and Android.

![Pillsly Hero](assets/hero.png)

## Features

- **Control the `+` New tab menu & New tab page (above Terminal profiles):** Show, hide, and reorder every item in both the `+` dropdown menu and the blank **New tab** launcher screen — from **Agent**, **Terminal**, and **Browser**, through all installed plugin workspace panels (e.g. **Preview**, **Gen-UI Gallery**, **Git Tree**, **Live View**), up to **Reopen closed tab** and **Archived agents** — leaving **Terminal profiles** managed cleanly in Paseo Settings.
- **Works with any plugin, zero hardcoding:** Automatically discovers every declarative plugin pill (`addComposerPillItem`), every imperative plugin pill (`addComposerPill`), every plugin workspace panel in the `+` menu, and built-in Paseo controls without per-plugin configuration.
- **Show, hide & reorder in one unified list:** Mix plugin pills and built-in Paseo pills in any left-to-right order, filter by **All**, **Plugins**, or **Built-in**, and reset order or show all in one tap.
- **Side-by-side New workspace pills:** Automatically aligns multiple standalone plugin pills (such as **MCPsly** and **SKILLsly**) into one clean horizontal row above the **New workspace** composer instead of stacking them vertically.
- **Instant live apply — zero reloads:** Flipping a switch or moving a pill updates active and background tabs immediately on the spot without restarting Paseo or reloading the daemon.
- **Optional opt-in mode for new plugins:** Enable **Hide newly discovered plugin pills** to automatically keep new plugin pills out of your composer bar until you turn them on.
- **Live host sync across devices:** Stores your catalog, visibility toggles, and order in host-scoped Paseo settings (`~/.paseo/plugin-settings/pillsly/pillsly.json`) and pushes updates live across Desktop, Web, iOS, and Android.
- **Coexists safely with other plugins:** Chains cleanly alongside Forkly, MCPsly, SKILLsly, Better Paseo, Turn Speed, Live View, and any other installed plugin; clean up stale entries from uninstalled plugins in one click.
- **One-tap sidebar shortcut, slash command & Command Center:** Open **Pillsly** directly from the top-left sidebar header on Desktop, Web, iOS, and Android, from **Settings → Plugins → Pillsly**, via `/pillsly`, or from `Cmd+K` / `Ctrl+K`.

![Control the + New Tab Menu](assets/new-tab-menu.png)

![Auto-Discovery and Unified Ordering](assets/settings.png)

![Built for Desktop, Web, and Mobile](assets/platforms.png)

## Supported Pill Types

| Pill Source | Discovery | Stable Key | Hide & Reorder |
| --- | --- | --- | --- |
| **Declarative plugin pills (`addComposerPillItem`)** | Automatic on render | `plugin:<pluginId>/<itemId>` | Yes (e.g. Better Paseo, MCPsly, SKILLsly) |
| **Imperative plugin pills (`addComposerPill`)** | Automatic on render | `plugin-btn:<pluginId>/<buttonId>` | Yes (e.g. Live View, Turn Speed, Annotations) |
| **Built-in Paseo pills (`ComposerTrackBar`)** | Pre-seeded + live | `builtin:<name>` | Yes (Tasks, Subagents, Heartbeats, Background work, Parent agent, Changes) |
| **`+` New tab menu items (above Terminal profiles)** | Pre-seeded + live | `tab:<id>` / `tab:plugin:<plugin>:<panel>` | Yes (Agent, Terminal, Browser, plugin panels, Reopen closed tab, Archived agents) |

## Requirements

- Paseo `>=0.21.4` (daemon & app)
- Zero external runtime dependencies

## Installation

Install directly from GitHub:

```bash
paseo plugin add git:iolmoapp/pillsly
```

Or from the Paseo plugin marketplace:

```bash
paseo plugin add iolmoapp/pillsly
```

## License

MIT
