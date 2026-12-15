Pills gives you a single settings screen to show, hide, and reorder the pills displayed above the Paseo chat composer — across every installed plugin pill and every built-in Paseo pill, with instant live updates and zero reloads.

## Universal auto-discovery and unified ordering

Whenever an agent chat renders, Pills automatically discovers every pill in the composer track bar without any per-plugin configuration:

- **Declarative plugin pills (`addComposerPillItem`):** Keyed stably by `plugin:<pluginId>/<itemId>` using the plugin's registered title, so pills whose label changes dynamically (such as Better Paseo's Simple, Standard, and Detailed indicator) keep one consistent entry.
- **Imperative plugin pills (`addComposerPill`):** Keyed stably by `plugin-btn:<pluginId>/<buttonId>`, preserving identity across live metric updates such as turn speed or usage counters.
- **Built-in Paseo pills:** Covers Background work, Heartbeats, Parent agent, Tasks, Subagents, and Changes so you can interleave built-in pills and plugin pills in any left-to-right order.

Once discovered, each pill stays saved in **Settings → Plugins → Pills** so even conditional pills remain configurable. Entries from plugins you later uninstall can be removed from the list with one click.

## Instant updates and controls

Open **Pills** directly from the top-left sidebar header (can be shown or hidden under **Settings → Sidebar**), open **Settings → Plugins → Pills**, press `Cmd+K` / `Ctrl+K` and run **Pills: Manage composer pills**, or type `/pills` in any chat:

- Toggle any pill on or off and move pills up or down in the unified left-to-right order; changes apply immediately across open tabs and sync live to other connected clients of the same host.
- Filter the list by **All**, **Plugins**, or **Built-in**, or use **Show all** and **Reset order** to restore defaults in one tap.
- Turn on **Hide newly discovered plugin pills** to keep the composer bar uncluttered whenever you install new plugins until you explicitly enable their pills.
- Turn off **Manage composer pills** at any time to restore Paseo's default visibility and order immediately without uninstalling the plugin.

## Setup

No accounts, tokens, or external tools are required. Requires Paseo 0.21.4 or later on both daemon and app, and works on macOS, Linux, Windows, Web, iOS, and Android.

## Data, permissions, and limits

Pills runs locally on your Paseo host with zero runtime dependencies and makes no outbound network requests. All settings — visibility toggles, custom pill order, and discovered pill metadata — are stored locally in host-scoped Paseo plugin settings (`~/.paseo/plugin-settings/pills/pills.json`) and synced across connected clients of that host.

To read its own bundled listing images and overview for the in-app **Settings → Plugins → Pills** preview, the server handler checks `$PASEO_HOME/config.json` and the plugin's own directory for `paseo-plugin.json`, `package.json`, `OVERVIEW.md`, and `assets/*.png`.

Because `@getpaseo/plugin` does not yet expose a cross-plugin composer pill ordering API, Pills defensively wraps the shared `react/jsx-runtime` to discover, filter, and reorder pills inside `ComposerTrackBar` across Desktop, Web, iOS, and Android (and replaces the local plugin tile placeholder with its logo). On Desktop and Web (`Platform.OS === "web"`), Pills also runs an isolated stylesheet/flexbox sync in `client/web.ts` so already-open tabs reflect toggle and order changes immediately without remounting or reloading Paseo. If a future Paseo release changes those internals, Paseo falls back cleanly to its default composer pills.
