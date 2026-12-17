Pillsly gives you a single settings screen to show, hide, and reorder both the **pills displayed above the Paseo chat composer** and the **items above Terminal profiles in the `+` New tab menu** — across every installed plugin and built-in Paseo control, with instant live updates and zero reloads.

## Universal auto-discovery and unified ordering

Whenever an agent chat renders, Pillsly automatically discovers every pill in the composer track bar without any per-plugin configuration:

- **Declarative plugin pills (`addComposerPillItem`):** Keyed stably by `plugin:<pluginId>/<itemId>` using the plugin's registered title, so pills whose label changes dynamically (such as Better Paseo's Simple, Standard, and Detailed indicator) keep one consistent entry.
- **Imperative plugin pills (`addComposerPill`):** Keyed stably by `plugin-btn:<pluginId>/<buttonId>`, preserving identity across live metric updates such as turn speed or usage counters.
- **Built-in Paseo pills:** Covers Background work, Heartbeats, Parent agent, Tasks, Subagents, and Changes so you can interleave built-in pills and plugin pills in any left-to-right order.

Once discovered, each pill stays saved in **Settings → Plugins → Pillsly** so even conditional pills remain configurable. Entries from plugins you later uninstall can be removed from the list with one click.

## New tab menu (+) control

In the same Pillsly screen, the **New tab menu (+)** section lets you toggle visibility and customize top-to-bottom order for everything shown above **Terminal profiles** in both the `+` dropdown menu and the blank **New tab** launcher page:

- **Built-in items:** Agent, Terminal, Browser, Reopen closed tab, and Archived agents.
- **Plugin workspace panels:** Automatically discovers every workspace panel added by installed plugins (such as Preview, Gen-UI Gallery, Git Tree, Live View, or any future plugin) keyed stably by `tab:plugin:<pluginId>:<panelId>`.
- **Terminal profiles stay untouched:** Terminal profiles and **Edit profiles** remain managed in Paseo's own **Settings → Terminals**. Separators clean up automatically when items are hidden or reordered.

## Instant updates and controls

Open **Pillsly** directly from the top-left sidebar header (can be shown or hidden under **Settings → Sidebar**), open **Settings → Plugins → Pillsly**, press `Cmd+K` / `Ctrl+K` and run **Pillsly: Manage composer pills & new tab menu**, or type `/pillsly` in any chat:

- Toggle any composer pill or `+` New tab menu item on or off and move items up or down; changes apply immediately across open tabs and sync live to other connected clients of the same host.
- Filter either list by **All**, **Plugins**, or **Built-in**, or use **Show all** and **Reset order** to restore defaults in one tap.
- Turn on **Hide newly discovered plugin pills** or **Hide newly discovered tab menu plugins** to keep your UI uncluttered whenever you install new plugins until you explicitly enable their entries.
- Turn off **Manage composer pills** or **Manage new tab menu (+)** independently at any time to restore Paseo's defaults immediately without uninstalling the plugin.

## Setup

No accounts, tokens, or external tools are required. Requires Paseo 0.21.4 or later on both daemon and app, and works on macOS, Linux, Windows, Web, iOS, and Android.

## Data, permissions, and limits

Pillsly runs locally on your Paseo host with zero runtime dependencies and makes no outbound network requests. All settings — visibility toggles, custom pill order, and discovered pill metadata — are stored locally in host-scoped Paseo plugin settings (`~/.paseo/plugin-settings/pillsly/pillsly.json`) and synced across connected clients of that host.

To read its own bundled listing images and overview for the in-app **Settings → Plugins → Pillsly** preview, the server handler checks `$PASEO_HOME/config.json` and the plugin's own directory for `paseo-plugin.json`, `package.json`, `OVERVIEW.md`, and `assets/*.png`.

Because `@getpaseo/plugin` does not yet expose cross-plugin composer pill or `+` New tab menu ordering APIs, Pillsly defensively wraps the shared `react/jsx-runtime` to discover, filter, and reorder pills inside `ComposerTrackBar`, align multiple standalone plugin pills side-by-side in one horizontal row above the New workspace composer, filter and reorder items above Terminal profiles inside `workspace-new-tab-menu` and `workspace-new-tab-launchers`, and hide `workspace-new-tab-archived-group` on the New tab page across Desktop, Web, iOS, and Android (and replaces its local plugin tile placeholder with its logo). On Desktop and Web (`Platform.OS === "web"`), Pillsly also runs an isolated flexbox sync in `client/web.ts` so already-open tabs, New workspace screens, New tab pages, and menus reflect changes immediately without remounting or reloading Paseo. If a future Paseo release changes those internals, Paseo falls back cleanly to its default composer pills and New tab views.
