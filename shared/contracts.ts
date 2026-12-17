import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const PILL_SETTINGS_ID = "pillsly";

export const PillKindSchema = z.enum(["plugin", "builtin"]);
export type PillKind = z.infer<typeof PillKindSchema>;

export const KnownPillSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  source: z.string().min(1),
  kind: PillKindSchema,
});
export type KnownPill = z.infer<typeof KnownPillSchema>;

export const BUILTIN_PILLS: readonly KnownPill[] = [
  { id: "builtin:background-work", label: "Background work", source: "Paseo", kind: "builtin" },
  { id: "builtin:heartbeats", label: "Heartbeats", source: "Paseo", kind: "builtin" },
  { id: "builtin:parent-agent", label: "Parent agent", source: "Paseo", kind: "builtin" },
  { id: "builtin:tasks", label: "Tasks", source: "Paseo", kind: "builtin" },
  { id: "builtin:subagents", label: "Subagents", source: "Paseo", kind: "builtin" },
  { id: "builtin:diff", label: "Changes", source: "Paseo", kind: "builtin" },
];

export const BUILTIN_PILL_IDS: ReadonlySet<string> = new Set(BUILTIN_PILLS.map((p) => p.id));

export const BUILTIN_NEW_TAB_ITEMS: readonly KnownPill[] = [
  { id: "tab:agent", label: "Agent", source: "Paseo", kind: "builtin" },
  { id: "tab:terminal", label: "Terminal", source: "Paseo", kind: "builtin" },
  { id: "tab:browser", label: "Browser", source: "Paseo", kind: "builtin" },
  { id: "tab:reopen-closed", label: "Reopen closed tab", source: "Paseo", kind: "builtin" },
  { id: "tab:archived-agents", label: "Archived agents", source: "Paseo", kind: "builtin" },
];

export const BUILTIN_NEW_TAB_ITEM_IDS: ReadonlySet<string> = new Set(
  BUILTIN_NEW_TAB_ITEMS.map((item) => item.id),
);

export const NEW_TAB_HISTORY_IDS: ReadonlySet<string> = new Set([
  "tab:reopen-closed",
  "tab:archived-agents",
]);

export const newTabMenuConfigSchema = z.object({
  enabled: z.boolean().catch(true),
  hideNewByDefault: z.boolean().catch(false),
  order: z.array(z.string()).catch([]),
  hiddenIds: z.array(z.string()).catch([]),
  knownItems: z.array(KnownPillSchema).catch([]),
});

export type NewTabMenuConfig = z.output<typeof newTabMenuConfigSchema>;

export const DEFAULT_NEW_TAB_MENU_CONFIG: Readonly<NewTabMenuConfig> = {
  enabled: true,
  hideNewByDefault: false,
  order: [],
  hiddenIds: [],
  knownItems: [],
};

export const pillsConfigSchema = z.object({
  enabled: z.boolean().catch(true),
  hideNewByDefault: z.boolean().catch(false),
  order: z.array(z.string()).catch([]),
  hiddenIds: z.array(z.string()).catch([]),
  knownPills: z.array(KnownPillSchema).catch([]),
  newTabMenu: newTabMenuConfigSchema.catch(DEFAULT_NEW_TAB_MENU_CONFIG),
});

export type PillsConfig = z.output<typeof pillsConfigSchema>;

export const DEFAULT_PILLS_CONFIG: Readonly<PillsConfig> = {
  enabled: true,
  hideNewByDefault: false,
  order: [],
  hiddenIds: [],
  knownPills: [],
  newTabMenu: DEFAULT_NEW_TAB_MENU_CONFIG,
};

export const pillsSettings = defineSettings({
  id: PILL_SETTINGS_ID,
  scope: "host",
  version: 1,
  schema: pillsConfigSchema,
});

export const pillsChangesSub = defineSubscription({
  name: "pillsly.settings.changes",
  input: z.object({}),
  event: z.object({
    revision: z.string(),
  }),
});

export const getListingAssetsRpc = defineRpc({
  name: "pillsly.assets.get",
  input: z.object({}),
  output: z.object({
    iconUri: z.string().nullable(),
    media: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        caption: z.string(),
        uri: z.string(),
      }),
    ),
    overview: z.string(),
    version: z.string(),
    description: z.string(),
  }),
});

/** Merges built-in and discovered plugin pills, sorted by saved order then natural discovery order. */
export function buildOrderedPillCatalog(config: PillsConfig): KnownPill[] {
  const byId = new Map<string, KnownPill>();

  // Natural Paseo bar order places built-ins before diff, with plugins in between.
  for (const pill of BUILTIN_PILLS) {
    if (pill.id !== "builtin:diff") {
      byId.set(pill.id, pill);
    }
  }
  for (const pill of config.knownPills) {
    if (!BUILTIN_PILL_IDS.has(pill.id)) {
      byId.set(pill.id, pill);
    }
  }
  const diffPill = BUILTIN_PILLS.find((p) => p.id === "builtin:diff");
  if (diffPill) {
    byId.set(diffPill.id, diffPill);
  }

  const ordered: KnownPill[] = [];
  const placed = new Set<string>();
  for (const id of config.order) {
    const pill = byId.get(id);
    if (pill && !placed.has(id)) {
      ordered.push(pill);
      placed.add(id);
    }
  }
  for (const [id, pill] of byId) {
    if (!placed.has(id)) {
      ordered.push(pill);
      placed.add(id);
    }
  }
  return ordered;
}

export function isPillHidden(id: string, config: PillsConfig): boolean {
  if (!config.enabled) return false;
  if (config.hiddenIds.includes(id)) return true;
  if (
    config.hideNewByDefault &&
    !BUILTIN_PILL_IDS.has(id) &&
    !config.knownPills.some((pill) => pill.id === id)
  ) {
    return true;
  }
  return false;
}

/** Stable sort by `config.order`; pills not listed keep their relative default positions after ordered ones. */
export function sortByPillOrder<T extends { id: string }>(
  items: readonly T[],
  config: PillsConfig,
): T[] {
  if (!config.enabled || config.order.length === 0) {
    return [...items];
  }
  const rank = new Map<string, number>();
  config.order.forEach((id, idx) => {
    if (!rank.has(id)) rank.set(id, idx);
  });
  return items
    .map((item, naturalIndex) => ({
      item,
      naturalIndex,
      orderIndex: rank.get(item.id) ?? Number.MAX_SAFE_INTEGER,
    }))
    .sort((a, b) => a.orderIndex - b.orderIndex || a.naturalIndex - b.naturalIndex)
    .map((entry) => entry.item);
}

/** Merges built-in and discovered New Tab menu items (above Terminal profiles), sorted by saved order. */
export function buildOrderedNewTabCatalog(config: NewTabMenuConfig): KnownPill[] {
  const byId = new Map<string, KnownPill>();

  // Natural Paseo + menu order: launch built-ins, then plugin workspace panels, then history items.
  for (const item of BUILTIN_NEW_TAB_ITEMS) {
    if (!NEW_TAB_HISTORY_IDS.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  for (const item of config.knownItems) {
    if (!BUILTIN_NEW_TAB_ITEM_IDS.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  for (const item of BUILTIN_NEW_TAB_ITEMS) {
    if (NEW_TAB_HISTORY_IDS.has(item.id)) {
      byId.set(item.id, item);
    }
  }

  const ordered: KnownPill[] = [];
  const placed = new Set<string>();
  for (const id of config.order) {
    const item = byId.get(id);
    if (item && !placed.has(id)) {
      ordered.push(item);
      placed.add(id);
    }
  }
  for (const [id, item] of byId) {
    if (!placed.has(id)) {
      ordered.push(item);
      placed.add(id);
    }
  }
  return ordered;
}

export function isNewTabItemHidden(id: string, config: NewTabMenuConfig): boolean {
  if (!config.enabled) return false;
  if (config.hiddenIds.includes(id)) return true;
  if (
    config.hideNewByDefault &&
    !BUILTIN_NEW_TAB_ITEM_IDS.has(id) &&
    !config.knownItems.some((item) => item.id === id)
  ) {
    return true;
  }
  return false;
}

/** Stable sort by `config.order`; items not listed keep their relative default positions after ordered ones. */
export function sortByNewTabOrder<T extends { id: string }>(
  items: readonly T[],
  config: NewTabMenuConfig,
): T[] {
  if (!config.enabled || config.order.length === 0) {
    return [...items];
  }
  const rank = new Map<string, number>();
  config.order.forEach((id, idx) => {
    if (!rank.has(id)) rank.set(id, idx);
  });
  return items
    .map((item, naturalIndex) => ({
      item,
      naturalIndex,
      orderIndex: rank.get(item.id) ?? Number.MAX_SAFE_INTEGER,
    }))
    .sort((a, b) => a.orderIndex - b.orderIndex || a.naturalIndex - b.naturalIndex)
    .map((entry) => entry.item);
}

/**
 * Keeps the divider between launch items and history items (Reopen closed tab / Archived agents)
 * only when both groups are present and remain cleanly separated in order.
 */
export function shouldShowNewTabHistorySeparator(visibleIds: readonly string[]): boolean {
  let lastLaunchIdx = -1;
  let firstHistoryIdx = -1;
  for (let i = 0; i < visibleIds.length; i += 1) {
    const id = visibleIds[i]!;
    if (NEW_TAB_HISTORY_IDS.has(id)) {
      if (firstHistoryIdx === -1) firstHistoryIdx = i;
    } else {
      lastLaunchIdx = i;
    }
  }
  return lastLaunchIdx !== -1 && firstHistoryIdx !== -1 && lastLaunchIdx < firstHistoryIdx;
}
