import { Platform } from "react-native";
import {
  type KnownPill,
  type PillsConfig,
  isPillHidden,
} from "../shared/contracts";
import { getPillsHub } from "./hub";
import type { PillsStore } from "./store";

interface StyleLike {
  setProperty(name: string, value: string, priority?: string): void;
  removeProperty(name: string): string;
}

interface ElementLike {
  tagName?: string;
  style?: StyleLike;
  children: ArrayLike<ElementLike>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelector(selector: string): ElementLike | null;
  querySelectorAll(selector: string): ArrayLike<ElementLike>;
}

interface MutationObserverLike {
  observe(target: unknown, options: { childList?: boolean; subtree?: boolean; attributes?: boolean; attributeFilter?: string[] }): void;
  disconnect(): void;
}

interface WebGlobals {
  document?: {
    body?: ElementLike | null;
    querySelectorAll(selector: string): ArrayLike<ElementLike>;
  };
  getComputedStyle?: (el: ElementLike) => { display?: string; flexDirection?: string };
  MutationObserver?: new (callback: () => void) => MutationObserverLike;
  queueMicrotask?: (cb: () => void) => void;
}

const BUILTIN_TESTID_MAP: Readonly<Record<string, string>> = {
  "composer-diff-stat-pill": "builtin:diff",
  "agent-task-list-header": "builtin:tasks",
  "subagents-track-header": "builtin:subagents",
  "agent-heartbeats": "builtin:heartbeats",
};

const HIDDEN_ATTR = "data-paseo-pills-hidden";
const ORDERED_ATTR = "data-paseo-pills-ordered";

function declarativeTestIdForPill(pillId: string): string | null {
  if (!pillId.startsWith("plugin:")) return null;
  const rest = pillId.slice("plugin:".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const pluginId = rest.slice(0, slash);
  const itemId = rest.slice(slash + 1);
  return `plugin-composer-pill-${pluginId}-${itemId}`;
}

function leadingWords(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.slice(0, 2).join(" ");
}

function buildLookupTables(config: PillsConfig) {
  const testIdToPillId = new Map<string, string>(Object.entries(BUILTIN_TESTID_MAP));
  const labelToPillId = new Map<string, string>();
  const prefixCounts = new Map<string, number>();
  const prefixToPillId = new Map<string, string>();

  for (const pill of config.knownPills) {
    const tid = declarativeTestIdForPill(pill.id);
    if (tid) testIdToPillId.set(tid, pill.id);
    const trimmedLabel = pill.label.trim();
    if (trimmedLabel) {
      labelToPillId.set(trimmedLabel, pill.id);
      const prefix = leadingWords(trimmedLabel);
      if (prefix.length >= 4) {
        prefixCounts.set(prefix, (prefixCounts.get(prefix) ?? 0) + 1);
        prefixToPillId.set(prefix, pill.id);
      }
    }
  }

  // Only keep unambiguous prefixes for dynamic imperative pill titles (e.g. "turn speed ...").
  for (const [prefix, count] of prefixCounts) {
    if (count > 1) prefixToPillId.delete(prefix);
  }

  return { testIdToPillId, labelToPillId, prefixToPillId };
}

function resolvePillIdForElement(
  el: ElementLike,
  tables: ReturnType<typeof buildLookupTables>,
  liveTitleToId: ReadonlyMap<string, string>,
): { pillId: string; discovered?: KnownPill } | null {
  const ownTid = el.getAttribute("data-testid");
  const nestedTid = ownTid ?? el.querySelector("[data-testid]")?.getAttribute("data-testid") ?? null;

  if (nestedTid) {
    const exact = tables.testIdToPillId.get(nestedTid);
    if (exact) return { pillId: exact };
    if (nestedTid.startsWith("background-work")) {
      return { pillId: "builtin:background-work" };
    }
    if (nestedTid.startsWith("plugin-composer-pill-")) {
      // Fallback if a declarative pill rendered in DOM before React discovery recorded it.
      const suffix = nestedTid.slice("plugin-composer-pill-".length);
      for (const [tid, pid] of tables.testIdToPillId) {
        if (tid === nestedTid) return { pillId: pid };
      }
      const aria = el.getAttribute("aria-label")?.trim() || suffix;
      return { pillId: `dom:${suffix}`, discovered: undefined };
    }
  }

  const aria =
    el.getAttribute("aria-label")?.trim() ||
    el.querySelector("[aria-label]")?.getAttribute("aria-label")?.trim() ||
    "";

  if (aria) {
    const liveHit = liveTitleToId.get(aria);
    if (liveHit) return { pillId: liveHit };

    const exactLabel = tables.labelToPillId.get(aria);
    if (exactLabel) return { pillId: exactLabel };

    const prefix = leadingWords(aria);
    if (prefix.length >= 4) {
      const prefixHit = tables.prefixToPillId.get(prefix);
      if (prefixHit) return { pillId: prefixHit };
    }
  }

  return null;
}

function findTrackRow(
  scroller: ElementLike,
  getCS: NonNullable<WebGlobals["getComputedStyle"]>,
): ElementLike {
  // Walk down single-child ScrollView wrappers until we reach the multi-child track row (or the leaf flex row).
  let cur = scroller;
  for (let depth = 0; depth < 3; depth += 1) {
    if (cur.children.length !== 1) break;
    const only = cur.children[0]!;
    if (
      only.tagName === "BUTTON" ||
      only.getAttribute("role") === "button" ||
      only.getAttribute("data-testid") !== null ||
      only.getAttribute("aria-label") !== null
    ) {
      break;
    }
    const disp = getCS(only)?.display;
    if (disp === "contents") break;
    cur = only;
  }
  return cur;
}

function collectFlexItems(
  trackRow: ElementLike,
  getCS: NonNullable<WebGlobals["getComputedStyle"]>,
): ElementLike[] {
  // MenuRoot/Tooltip wrappers use display:contents so their child buttons are the actual flex items.
  const items: ElementLike[] = [];
  const visit = (parent: ElementLike) => {
    for (const child of Array.from(parent.children)) {
      const disp = getCS(child)?.display;
      if (disp === "contents") {
        visit(child);
      } else {
        items.push(child);
      }
    }
  };
  visit(trackRow);
  return items;
}

function clearElementOverrides(el: ElementLike): void {
  if (!el.style) return;
  if (el.getAttribute(HIDDEN_ATTR) === "1") {
    el.style.removeProperty("display");
    el.removeAttribute(HIDDEN_ATTR);
  }
  if (el.getAttribute(ORDERED_ATTR) === "1") {
    el.style.removeProperty("order");
    el.removeAttribute(ORDERED_ATTR);
  }
}

/**
 * Applies visibility and CSS flexbox order immediately across every rendered ComposerTrackBar
 * on Desktop and Web (including already-open and background tabs) with zero reloads.
 * Strictly a no-op on native iOS/Android, where client/pill-controller.ts handles React rendering.
 */
export function installWebPillSync(store: PillsStore): () => void {
  if (Platform.OS !== "web") return () => {};

  const g = globalThis as unknown as WebGlobals;
  const doc = g.document;
  const getCS = g.getComputedStyle;
  if (!doc || !getCS) return () => {};

  const hub = getPillsHub();
  let disposed = false;
  let scheduled = false;
  let applying = false;

  const applyAll = () => {
    scheduled = false;
    if (disposed) return;

    const snap = store.getSnapshot();
    const scrollers = Array.from(doc.querySelectorAll('[data-testid="composer-track-scroll"]'));
    if (scrollers.length === 0) return;

    const active = snap.active && snap.config.enabled;
    const tables = buildLookupTables(snap.config);
    const rank = new Map<string, number>();
    snap.config.order.forEach((id, index) => {
      if (!rank.has(id)) rank.set(id, index);
    });

    applying = true;
    try {
      for (const scroller of scrollers) {
        const trackRow = findTrackRow(scroller, getCS);
        const flexItems = collectFlexItems(trackRow, getCS);

        flexItems.forEach((el, naturalIndex) => {
          if (!el.style) return;
          if (!active) {
            clearElementOverrides(el);
            return;
          }

          const resolved = resolvePillIdForElement(el, tables, hub.liveTitleToId);
          if (!resolved) {
            clearElementOverrides(el);
            return;
          }

          const { pillId } = resolved;
          if (isPillHidden(pillId, snap.config)) {
            if (el.getAttribute(HIDDEN_ATTR) !== "1") {
              el.style.setProperty("display", "none", "important");
              el.setAttribute(HIDDEN_ATTR, "1");
            }
            if (el.getAttribute(ORDERED_ATTR) === "1") {
              el.style.removeProperty("order");
              el.removeAttribute(ORDERED_ATTR);
            }
            return;
          }

          if (el.getAttribute(HIDDEN_ATTR) === "1") {
            el.style.removeProperty("display");
            el.removeAttribute(HIDDEN_ATTR);
          }

          if (snap.config.order.length > 0) {
            const targetOrder = String(rank.get(pillId) ?? 10_000 + naturalIndex);
            el.style.setProperty("order", targetOrder);
            el.setAttribute(ORDERED_ATTR, "1");
          } else if (el.getAttribute(ORDERED_ATTR) === "1") {
            el.style.removeProperty("order");
            el.removeAttribute(ORDERED_ATTR);
          }
        });
      }
    } finally {
      applying = false;
    }
  };

  const scheduleApply = () => {
    if (disposed || scheduled || applying) return;
    scheduled = true;
    if (typeof g.queueMicrotask === "function") {
      g.queueMicrotask(applyAll);
    } else {
      void Promise.resolve().then(applyAll);
    }
  };

  // Immediate synchronous pass whenever settings change so toggling/reordering takes effect in 0ms.
  const stopStore = store.subscribe(applyAll);
  const stopHub = hub.subscribe(scheduleApply);

  let observer: MutationObserverLike | null = null;
  if (g.MutationObserver && doc.body) {
    observer = new g.MutationObserver(() => {
      if (!applying) scheduleApply();
    });
    observer.observe(doc.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-label", "data-testid"],
    });
  }

  applyAll();

  return () => {
    disposed = true;
    stopStore();
    stopHub();
    observer?.disconnect();
    const managed = Array.from(doc.querySelectorAll(`[${HIDDEN_ATTR}="1"], [${ORDERED_ATTR}="1"]`));
    for (const el of managed) {
      clearElementOverrides(el);
    }
  };
}
