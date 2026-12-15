# Pills

Show, hide, and reorder composer pills across every [Paseo](https://paseo.sh) plugin and built-in pill — with automatic discovery, instant live updates across open tabs, and host-synced settings on Desktop, Web, iOS, and Android.

![Pills Hero](assets/hero.png)

## Features

- **Works with any plugin, zero hardcoding:** Automatically discovers every declarative plugin pill (`addComposerPillItem`), every imperative plugin pill (`addComposerPill`), and all 6 built-in Paseo pills (`Tasks`, `Subagents`, `Heartbeats`, `Background work`, `Parent agent`, `Changes`) the moment an agent chat renders.
- **Show, hide & reorder in one unified list:** Mix plugin pills and built-in Paseo pills in any left-to-right order, filter by **All**, **Plugins**, or **Built-in**, and reset order or show all in one tap.
- **Instant live apply — zero reloads:** Flipping a switch or moving a pill updates active and background tabs immediately on the spot without restarting Paseo or reloading the daemon.
- **Optional opt-in mode for new plugins:** Enable **Hide newly discovered plugin pills** to automatically keep new plugin pills out of your composer bar until you turn them on.
- **Live host sync across devices:** Stores your catalog, visibility toggles, and order in host-scoped Paseo settings (`~/.paseo/plugin-settings/pills/pills.json`) and pushes updates live across Desktop, Web, iOS, and Android.
- **Coexists safely with other plugins:** Chains cleanly alongside Forkly, MCPsly, SKILLsly, Better Paseo, Turn Speed, Live View, and any other installed plugin; clean up stale entries from uninstalled plugins in one click.
- **One-tap sidebar shortcut, slash command & Command Center:** Open **Pills** directly from the top-left sidebar header on Desktop, Web, iOS, and Android, from **Settings → Plugins → Pills**, via `/pills`, or from `Cmd+K` / `Ctrl+K`.

![Auto-Discovery and Unified Ordering](assets/settings.png)

![Built for Desktop, Web, and Mobile](assets/platforms.png)

## Supported Pill Types

| Pill Source | Discovery | Stable Key | Hide & Reorder |
| --- | --- | --- | --- |
| **Declarative plugin pills (`addComposerPillItem`)** | Automatic on render | `plugin:<pluginId>/<itemId>` | Yes (e.g. Better Paseo, MCPsly, SKILLsly) |
| **Imperative plugin pills (`addComposerPill`)** | Automatic on render | `plugin-btn:<pluginId>/<buttonId>` | Yes (e.g. Live View, Turn Speed, Annotations) |
| **Built-in Paseo pills (`ComposerTrackBar`)** | Pre-seeded + live | `builtin:<name>` | Yes (Tasks, Subagents, Heartbeats, Background work, Parent agent, Changes) |

## Requirements

- Paseo `>=0.21.4` (daemon & app)
- Zero external runtime dependencies

## Installation

Install directly from GitHub:

```bash
paseo plugin add git:iolmoapp/pills
```

Or once approved in the Paseo plugin marketplace:

```bash
paseo plugin add iolmoapp/pills
```

## License

MIT
