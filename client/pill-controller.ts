import {
  cloneElement,
  createContext,
  Fragment,
  isValidElement,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import { View } from "react-native";
import * as jsxRuntimeNs from "react/jsx-runtime";
import {
  DEFAULT_NEW_TAB_MENU_CONFIG,
  type KnownPill,
  isNewTabItemHidden,
  isPillHidden,
  shouldShowNewTabHistorySeparator,
  sortByNewTabOrder,
  sortByPillOrder,
} from "../shared/contracts";
import { getPillsHub } from "./hub";
import type { PillsStore, PillsStoreSnapshot } from "./store";

type JsxFn = (type: unknown, props: Record<string, unknown>, key?: unknown) => unknown;

interface MutableJsxRuntime {
  jsx: JsxFn;
  jsxs: JsxFn;
  [key: symbol]: unknown;
}

interface PatchedRuntimeState {
  origJsx: JsxFn;
  origJsxs: JsxFn;
  wrappedJsx: JsxFn;
  wrappedJsxs: JsxFn;
  refCount: number;
}

interface DiscoveredEntry {
  id: string;
  pill: KnownPill | null;
  element: ReactElement;
}

type TrackMode = "full" | "items" | "buttons" | "builtins";

const PATCH_STATE_KEY = Symbol.for("pills.composerPillsPatch.v4");
const InsidePillsTrackCtx = createContext(false);
const InsideFallbackPillCtx = createContext(false);
const NewTabMenuHostCtx = createContext<{ serverId?: string; isMain: boolean } | null>(null);
const NewWorkspaceComposerCtx = createContext(false);
const patchedTrackViews = new WeakSet<ReactElement>();
const patchedNewTabMenus = new WeakSet<object>();
const patchedNewWorkspaceDocks = new WeakSet<object>();

interface ParsedNewTabEntry {
  id: string;
  meta: KnownPill;
  group: "launch" | "history";
  element: ReactElement;
}

interface ParsedNewTabMenu {
  sections: ReactElement[];
  tabsSectionIndex: number;
  tabsSection: ReactElement | null;
  entries: ParsedNewTabEntry[];
  historySeparatorEl: ReactElement | null;
  extraTrailing: ReactElement[];
  hasMainMenuMarkers: boolean;
}

function isPillsLocalPluginTileProps(props: Record<string, unknown>): boolean {
  if ((props.name !== "Pillsly" && props.name !== "Pills") || props.icon) return false;
  if (props.size !== undefined && props.size !== "lg" && props.size !== "md") return false;
  for (const key of Object.keys(props)) {
    if (key !== "name" && key !== "size" && key !== "icon" && key !== "key") return false;
  }
  return true;
}

let expandingInsideController = false;

const INACTIVE_SNAPSHOT: PillsStoreSnapshot = {
  active: false,
  loaded: false,
  saving: false,
  error: null,
  config: {
    enabled: false,
    hideNewByDefault: false,
    order: [],
    hiddenIds: [],
    knownPills: [],
    newTabMenu: DEFAULT_NEW_TAB_MENU_CONFIG,
  },
  liveSeenIds: new Set<string>(),
  liveSeenNewTabIds: new Set<string>(),
};

function resolveMutableJsxRuntime(): MutableJsxRuntime | null {
  const candidates: MutableJsxRuntime[] = [];
  let cur: unknown = jsxRuntimeNs;
  for (let depth = 0; depth < 5 && cur && typeof cur === "object"; depth += 1) {
    const obj = cur as MutableJsxRuntime & { default?: unknown };
    if (typeof obj.jsx === "function" && typeof obj.jsxs === "function") {
      candidates.push(obj);
    }
    if (obj.default && obj.default !== cur) {
      cur = obj.default;
    } else {
      break;
    }
  }
  // Patch the deepest real module.exports rather than an ESM interop wrapper.
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const candidate = candidates[i]!;
    const jsxDesc = Object.getOwnPropertyDescriptor(candidate, "jsx");
    const jsxsDesc = Object.getOwnPropertyDescriptor(candidate, "jsxs");
    if (
      jsxDesc &&
      jsxsDesc &&
      (jsxDesc.writable || jsxDesc.configurable) &&
      (jsxsDesc.writable || jsxsDesc.configurable)
    ) {
      return candidate;
    }
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function resolvePluginItemTitle(
  plugin: Record<string, unknown>,
  item: Record<string, unknown>,
): string {
  const rawTitle = item.title;
  try {
    const i18n = asRecord(plugin.i18n);
    if (typeof i18n?.resolve === "function") {
      const resolved = (i18n.resolve as (text: unknown, locale?: unknown) => unknown)(
        rawTitle,
        plugin.locale,
      );
      if (typeof resolved === "string" && resolved.trim()) return resolved.trim();
    }
  } catch {
    // Fall back to raw title or item id.
  }
  if (typeof rawTitle === "string" && rawTitle.trim()) return rawTitle.trim();
  return String(item.id ?? "Pill");
}

function isPluginComposerPillItemsElement(el: ReactElement): boolean {
  if (typeof el.type !== "function") return false;
  const p = asRecord(el.props);
  return Boolean(
    p &&
      typeof p.serverId === "string" &&
      typeof p.workspaceId === "string" &&
      typeof p.agentId === "string" &&
      "fallbackAnchorRef" in p,
  );
}

function isPluginComposerPillsElement(el: ReactElement): boolean {
  if (typeof el.type !== "function") return false;
  const p = asRecord(el.props);
  return Boolean(
    p &&
      typeof p.serverId === "string" &&
      typeof p.workspaceId === "string" &&
      typeof p.agentId === "string" &&
      typeof p.compact === "boolean",
  );
}

function describeDeclarativePillProps(
  props: Record<string, unknown>,
): { pill: KnownPill; serverId?: string } | null {
  const plugin = asRecord(props.plugin);
  const item = asRecord(props.item);
  if (!plugin || !item) return null;
  if (typeof plugin.id !== "string" || typeof item.id !== "string") return null;
  if (!("fallbackAnchorRef" in props) || typeof props.agentId !== "string") return null;
  const id = `plugin:${plugin.id}/${item.id}`;
  const label = resolvePluginItemTitle(plugin, item);
  getPillsHub().recordLiveTitle(label, id);
  return {
    pill: {
      id,
      label,
      source: plugin.id,
      kind: "plugin",
    },
    serverId: typeof plugin.serverId === "string" ? plugin.serverId : undefined,
  };
}

function describeImperativePillProps(
  props: Record<string, unknown>,
): { pill: KnownPill; serverId?: string } | null {
  const entry = asRecord(props.entry);
  if (!entry || entry.placement !== "composer") return null;
  const installation = asRecord(entry.installation);
  const button = asRecord(entry.button);
  if (!installation || typeof installation.id !== "string" || typeof entry.id !== "string") {
    return null;
  }
  const id = `plugin-btn:${installation.id}/${entry.id}`;
  const title = typeof button?.title === "string" && button.title.trim() ? button.title.trim() : "";
  const label = typeof button?.label === "string" && button.label.trim() ? button.label.trim() : "";
  if (title) getPillsHub().recordLiveTitle(title, id);
  return {
    pill: {
      id,
      label: title || label || entry.id,
      source: installation.id,
      kind: "plugin",
    },
    serverId: typeof installation.serverId === "string" ? installation.serverId : undefined,
  };
}

function describeBuiltinProps(p: Record<string, unknown>): KnownPill | null {
  if ("model" in p && "summary" in p && "bucket" in p) {
    return { id: "builtin:background-work", label: "Background work", source: "Paseo", kind: "builtin" };
  }
  if (
    typeof p.serverId === "string" &&
    typeof p.agentId === "string" &&
    !("workspaceId" in p) &&
    !("parentAgentId" in p)
  ) {
    return { id: "builtin:heartbeats", label: "Heartbeats", source: "Paseo", kind: "builtin" };
  }
  if (typeof p.serverId === "string" && typeof p.parentAgentId === "string") {
    return { id: "builtin:parent-agent", label: "Parent agent", source: "Paseo", kind: "builtin" };
  }
  if ("tasks" in p && !("serverId" in p)) {
    return { id: "builtin:tasks", label: "Tasks", source: "Paseo", kind: "builtin" };
  }
  if (Array.isArray(p.rows) && typeof p.onOpenSubagent === "function") {
    return { id: "builtin:subagents", label: "Subagents", source: "Paseo", kind: "builtin" };
  }
  if (
    typeof p.serverId === "string" &&
    typeof p.workspaceId === "string" &&
    typeof p.onPress === "function" &&
    !("agentId" in p)
  ) {
    return { id: "builtin:diff", label: "Changes", source: "Paseo", kind: "builtin" };
  }
  return null;
}

function describeBuiltinElement(el: ReactElement, fallbackIndex: number): KnownPill {
  const p = asRecord(el.props);
  const known = p ? describeBuiltinProps(p) : null;
  if (known) return known;
  return {
    id: `builtin:other-${fallbackIndex}`,
    label: `Track item ${fallbackIndex + 1}`,
    source: "Paseo",
    kind: "builtin",
  };
}

function flattenElements(children: unknown): ReactElement[] {
  const out: ReactElement[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (isValidElement(node)) {
      out.push(node);
    }
  };
  visit(children);
  return out;
}

function flattenElementsExpandingFragments(children: unknown): ReactElement[] {
  const out: ReactElement[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (isValidElement(node)) {
      if (node.type === Fragment) {
        const p = asRecord(node.props);
        if (p && "children" in p) visit(p.children);
        return;
      }
      out.push(node);
    }
  };
  visit(children);
  return out;
}

function isWorkspaceNewTabMenuHostProps(props: Record<string, unknown>): boolean {
  return (
    typeof props.serverId === "string" &&
    (props.host === "main" || props.host === "explorer") &&
    typeof props.purpose === "string" &&
    Array.isArray(props.panePanelKinds) &&
    "paneId" in props
  );
}

function isNewWorkspaceComposerDockProps(props: Record<string, unknown>): boolean {
  return (
    typeof props.centered === "boolean" &&
    props.fullscreen === false &&
    Array.isArray(props.children) &&
    props.children.length === 2
  );
}

function isWorkspaceCreateComposerElement(node: unknown): boolean {
  if (!isValidElement(node)) return false;
  const p = asRecord(node.props);
  return Boolean(p && p.submitButtonTestID === "workspace-create-submit");
}

function isStandaloneDraftPillOuterRowProps(props: Record<string, unknown>): boolean {
  const outerStyle = asRecord(props.style);
  if (
    !outerStyle ||
    outerStyle.width !== "100%" ||
    outerStyle.paddingHorizontal !== 16 ||
    outerStyle.alignItems !== "center" ||
    typeof outerStyle.paddingTop !== "number" ||
    typeof outerStyle.paddingBottom !== "number"
  ) {
    return false;
  }
  if (!isValidElement(props.children)) return false;
  const innerProps = asRecord(props.children.props);
  const innerStyle = asRecord(innerProps?.style);
  return Boolean(
    innerStyle &&
      innerStyle.width === "100%" &&
      innerStyle.flexDirection === "row" &&
      innerStyle.alignItems === "center" &&
      typeof innerStyle.maxWidth === "number",
  );
}

function isNewWorkspaceComposerOuterViewProps(props: Record<string, unknown>): boolean {
  if (!Array.isArray(props.children) || props.children.length !== 2) return false;
  const railChild = props.children[1];
  if (!isValidElement(railChild)) return false;
  const railProps = asRecord(railChild.props);
  const dataSet = asRecord(railProps?.dataSet);
  return Boolean(dataSet?.chatRailLane === "true" && typeof railProps?.onLayout === "function");
}

function describeNewTabMenuItemElement(el: ReactElement): ParsedNewTabEntry | null {
  const p = asRecord(el.props);
  if (!p) return null;

  // Built-in or plugin workspace panel launch row: <TabMenuItem item={{ id, label, launch, ... }} />
  const item = asRecord(p.item);
  if (
    item &&
    typeof item.id === "string" &&
    typeof item.label === "string" &&
    typeof item.launch === "function"
  ) {
    const rawId = item.id;
    if (rawId.startsWith("terminal-profile:")) return null;
    const isPlugin = rawId.startsWith("plugin:");
    const source = isPlugin ? rawId.slice("plugin:".length).split(":")[0] || "plugin" : "Paseo";
    const id = `tab:${rawId}`;
    const label = item.label.trim() || rawId;
    const keyed = el.key != null ? el : cloneElement(el, { key: `pills-tab:${id}` });
    return {
      id,
      meta: {
        id,
        label,
        source,
        kind: isPlugin ? "plugin" : "builtin",
      },
      group: "launch",
      element: keyed,
    };
  }

  // History rows below the divider (still above Terminal profiles).
  if (p.testID === "workspace-new-tab-menu-reopen-closed") {
    const label =
      typeof p.children === "string" && p.children.trim() ? p.children.trim() : "Reopen closed tab";
    return {
      id: "tab:reopen-closed",
      meta: {
        id: "tab:reopen-closed",
        label,
        source: "Paseo",
        kind: "builtin",
      },
      group: "history",
      element: cloneElement(el, { key: "pills-tab:tab:reopen-closed" }),
    };
  }

  if (p.testID === "workspace-header-archived-agents" || p.id === "archived-agents") {
    const label =
      typeof p.children === "string" && p.children.trim() ? p.children.trim() : "Archived agents";
    return {
      id: "tab:archived-agents",
      meta: {
        id: "tab:archived-agents",
        label,
        source: "Paseo",
        kind: "builtin",
      },
      group: "history",
      element: cloneElement(el, { key: "pills-tab:tab:archived-agents" }),
    };
  }

  return null;
}

function analyzeNewTabMenuSections(rawSections: unknown): ParsedNewTabMenu {
  const sections = flattenElements(rawSections);
  let tabsSectionIndex = sections.findIndex((s) => s.key === "tabs");
  if (tabsSectionIndex === -1 && sections.length > 0) {
    const first = sections[0]!;
    if (first.key !== "terminal-profiles") {
      tabsSectionIndex = 0;
    }
  }

  if (tabsSectionIndex === -1) {
    return {
      sections,
      tabsSectionIndex: -1,
      tabsSection: null,
      entries: [],
      historySeparatorEl: null,
      extraTrailing: [],
      hasMainMenuMarkers: false,
    };
  }

  const tabsSection = sections[tabsSectionIndex]!;
  const tabSectionProps = asRecord(tabsSection.props);
  const rawChildren = flattenElementsExpandingFragments(tabSectionProps?.children);

  const entries: ParsedNewTabEntry[] = [];
  let historySeparatorEl: ReactElement | null = null;
  const extraTrailing: ReactElement[] = [];

  for (const child of rawChildren) {
    const described = describeNewTabMenuItemElement(child);
    if (described) {
      entries.push(described);
      continue;
    }
    const cp = asRecord(child.props);
    const looksLikeSeparator =
      !cp ||
      (!("children" in cp) && !("onSelect" in cp) && !("item" in cp) && !("testID" in cp));
    if (looksLikeSeparator && entries.length > 0 && !historySeparatorEl) {
      historySeparatorEl = child;
      continue;
    }
    extraTrailing.push(child);
  }

  const hasHistory = entries.some(
    (e) => e.id === "tab:reopen-closed" || e.id === "tab:archived-agents",
  );
  const hasAgent = entries.some((e) => e.id === "tab:agent");
  const hasExplorerOnly = entries.some((e) => e.id === "tab:changes" || e.id === "tab:files");
  const hasMainMenuMarkers = hasHistory || (hasAgent && !hasExplorerOnly);

  return {
    sections,
    tabsSectionIndex,
    tabsSection,
    entries,
    historySeparatorEl,
    extraTrailing,
    hasMainMenuMarkers,
  };
}

function stripLeadingSectionSeparator(section: ReactElement): ReactElement {
  const props = asRecord(section.props);
  if (!props || !Array.isArray(props.children) || props.children.length === 0) return section;
  const first = props.children[0];
  if (!isValidElement(first)) return section;
  const fp = asRecord(first.props);
  const looksLikeSeparator =
    !fp || (!("children" in fp) && !("onSelect" in fp) && !("item" in fp) && !("testID" in fp));
  if (!looksLikeSeparator) return section;
  const nextChildren = [null, ...props.children.slice(1)];
  return cloneElement(section, undefined, ...nextChildren);
}

function inferServerId(elements: readonly ReactElement[]): string | undefined {
  for (const el of elements) {
    const p = asRecord(el.props);
    if (typeof p?.serverId === "string" && p.serverId) return p.serverId;
  }
  return undefined;
}

function expandPluginChild(el: ReactElement): ReactElement[] {
  const fn = el.type as (props: Record<string, unknown>) => unknown;
  expandingInsideController = true;
  try {
    return flattenElements(fn((el.props as Record<string, unknown>) ?? {}));
  } finally {
    expandingInsideController = false;
  }
}

function analyzeTrackChildren(rawChildren: unknown): {
  elements: ReactElement[];
  pluginItemsEl: ReactElement | null;
  pluginPillsEl: ReactElement | null;
  mode: TrackMode;
  serverId: string | undefined;
} {
  const elements = flattenElements(rawChildren);
  let pluginItemsEl: ReactElement | null = null;
  let pluginPillsEl: ReactElement | null = null;

  for (const el of elements) {
    if (!pluginItemsEl && isPluginComposerPillItemsElement(el)) {
      pluginItemsEl = el;
    } else if (!pluginPillsEl && isPluginComposerPillsElement(el)) {
      pluginPillsEl = el;
    }
  }

  const mode: TrackMode =
    pluginItemsEl && pluginPillsEl
      ? "full"
      : pluginItemsEl
        ? "items"
        : pluginPillsEl
          ? "buttons"
          : "builtins";

  return {
    elements,
    pluginItemsEl,
    pluginPillsEl,
    mode,
    serverId: inferServerId(elements),
  };
}

function buildUnifiedEntries(
  elements: readonly ReactElement[],
  pluginItemsEl: ReactElement | null,
  pluginPillsEl: ReactElement | null,
  expandedItems: readonly ReactElement[],
  expandedButtons: readonly ReactElement[],
): DiscoveredEntry[] {
  const unified: DiscoveredEntry[] = [];
  let unknownIndex = 0;

  for (const el of elements) {
    if (el === pluginItemsEl) {
      for (const itemEl of expandedItems) {
        const props = asRecord(itemEl.props);
        const info = props ? describeDeclarativePillProps(props) : null;
        if (info) {
          unified.push({ id: info.pill.id, pill: info.pill, element: itemEl });
        } else {
          const fallbackId = `plugin:unknown-item-${unknownIndex++}`;
          unified.push({ id: fallbackId, pill: null, element: itemEl });
        }
      }
      continue;
    }

    if (el === pluginPillsEl) {
      for (const btnEl of expandedButtons) {
        const props = asRecord(btnEl.props);
        const info = props ? describeImperativePillProps(props) : null;
        if (info) {
          unified.push({ id: info.pill.id, pill: info.pill, element: btnEl });
        } else {
          const fallbackId = `plugin-btn:unknown-${unknownIndex++}`;
          unified.push({ id: fallbackId, pill: null, element: btnEl });
        }
      }
      continue;
    }

    const builtin = describeBuiltinElement(el, unknownIndex);
    const id = builtin.id;
    if (id.startsWith("builtin:other-")) unknownIndex += 1;
    // Built-in elements arrive from a static array without explicit keys; assign stable keys so reordering preserves state.
    const keyed = el.key != null ? el : cloneElement(el, { key: `pills-slot:${id}` });
    unified.push({ id, pill: builtin, element: keyed });
  }

  return unified;
}

function createControllerComponents(origJsx: JsxFn, origJsxs: JsxFn) {
  const renderOrig = (type: unknown, props: Record<string, unknown>, key?: unknown) =>
    Array.isArray(props.children) ? origJsxs(type, props, key) : origJsx(type, props, key);
  function useHubStoreSnapshot(serverId: string | undefined): {
    store: PillsStore | null;
    snap: PillsStoreSnapshot;
  } {
    const hub = getPillsHub();
    const getSnapshot = () => hub.pickStore(serverId)?.getSnapshot() ?? INACTIVE_SNAPSHOT;
    const snap = useSyncExternalStore(hub.subscribe, getSnapshot, getSnapshot);
    const store = hub.pickStore(serverId);
    return { store, snap };
  }

  function useReportEntries(store: PillsStore | null, entries: readonly DiscoveredEntry[]) {
    const signature = entries
      .map((entry) => (entry.pill ? `${entry.pill.id}\u0000${entry.pill.label}` : ""))
      .filter(Boolean)
      .join("\u0001");

    useEffect(() => {
      if (!store) return;
      const pills: KnownPill[] = [];
      for (const entry of entries) {
        if (entry.pill && !entry.pill.id.startsWith("builtin:other-")) {
          pills.push(entry.pill);
        }
      }
      if (pills.length > 0) {
        store.reportDiscovered(pills);
      }
    }, [store, signature]);
  }

  function renderUnified(
    store: PillsStore | null,
    snap: PillsStoreSnapshot,
    entries: readonly DiscoveredEntry[],
  ) {
    if (!store || !snap.active || !snap.config.enabled) {
      return origJsx(InsidePillsTrackCtx.Provider, {
        value: true,
        children: entries.map((entry) => entry.element),
      });
    }

    const visible = entries.filter((entry) => !isPillHidden(entry.id, snap.config));
    const ordered = sortByPillOrder(visible, snap.config);
    return origJsx(InsidePillsTrackCtx.Provider, {
      value: true,
      children: ordered.map((entry) => entry.element),
    });
  }

  interface TrackProps {
    rawChildren: unknown;
  }

  // Separate components per mode keep hook counts strictly invariant across renders.
  function PillsFullTrack({ rawChildren }: TrackProps) {
    const { elements, pluginItemsEl, pluginPillsEl, serverId } = analyzeTrackChildren(rawChildren);
    const { store, snap } = useHubStoreSnapshot(serverId);
    const expandedItems = expandPluginChild(pluginItemsEl!);
    const expandedButtons = expandPluginChild(pluginPillsEl!);
    const entries = buildUnifiedEntries(
      elements,
      pluginItemsEl,
      pluginPillsEl,
      expandedItems,
      expandedButtons,
    );
    useReportEntries(store, entries);
    return renderUnified(store, snap, entries);
  }

  function PillsItemsTrack({ rawChildren }: TrackProps) {
    const { elements, pluginItemsEl, serverId } = analyzeTrackChildren(rawChildren);
    const { store, snap } = useHubStoreSnapshot(serverId);
    const expandedItems = expandPluginChild(pluginItemsEl!);
    const entries = buildUnifiedEntries(elements, pluginItemsEl, null, expandedItems, []);
    useReportEntries(store, entries);
    return renderUnified(store, snap, entries);
  }

  function PillsButtonsTrack({ rawChildren }: TrackProps) {
    const { elements, pluginPillsEl, serverId } = analyzeTrackChildren(rawChildren);
    const { store, snap } = useHubStoreSnapshot(serverId);
    const expandedButtons = expandPluginChild(pluginPillsEl!);
    const entries = buildUnifiedEntries(elements, null, pluginPillsEl, [], expandedButtons);
    useReportEntries(store, entries);
    return renderUnified(store, snap, entries);
  }

  function PillsBuiltinsTrack({ rawChildren }: TrackProps) {
    const { elements, serverId } = analyzeTrackChildren(rawChildren);
    const { store, snap } = useHubStoreSnapshot(serverId);
    const entries = buildUnifiedEntries(elements, null, null, [], []);
    useReportEntries(store, entries);
    return renderUnified(store, snap, entries);
  }

  // Fallback for tabs already mounted before Pills loaded: wraps outermost pill once so hiding works immediately.
  function PillsFallbackPillWrapper(rawProps: Record<string, unknown>) {
    const {
      __pillsOrigType: OrigType,
      __pillsMeta: meta,
      __pillsServerId: serverId,
      ...rest
    } = rawProps as {
      __pillsOrigType: unknown;
      __pillsMeta: KnownPill;
      __pillsServerId?: string;
      [key: string]: unknown;
    };
    const insideTrack = useContext(InsidePillsTrackCtx);
    const alreadyWrapped = useContext(InsideFallbackPillCtx);
    const { store, snap } = useHubStoreSnapshot(serverId);

    useEffect(() => {
      if (!insideTrack && !alreadyWrapped && store && meta) {
        store.reportDiscovered([meta]);
      }
    }, [insideTrack, alreadyWrapped, store, meta.id, meta.label]);

    if (alreadyWrapped || insideTrack || !store || !snap.active || !snap.config.enabled) {
      return origJsx(OrigType, rest);
    }
    if (isPillHidden(meta.id, snap.config)) {
      return null;
    }
    return origJsx(InsideFallbackPillCtx.Provider, {
      value: true,
      children: origJsx(OrigType, rest),
    });
  }

  function PillsPluginTileWrapper(rawProps: Record<string, unknown>) {
    const { __pillsOrigType: OrigType, ...props } = rawProps;
    const hub = getPillsHub();
    const iconUri = useSyncExternalStore(
      hub.subscribe,
      () => hub.iconUri,
      () => hub.iconUri,
    );
    return origJsx(OrigType, iconUri ? { ...props, icon: iconUri } : props);
  }

  function PillsNewTabHostWrapper(rawProps: Record<string, unknown>) {
    const { __pillsOrigType: OrigType, ...props } = rawProps;
    const serverId = typeof props.serverId === "string" ? props.serverId : undefined;
    const isMain = props.host === "main";
    return origJsx(NewTabMenuHostCtx.Provider, {
      value: { serverId, isMain },
      children: origJsx(OrigType, props),
    });
  }

  function PillsNewTabMenuController({ rawSections }: { rawSections: unknown }) {
    const hostCtx = useContext(NewTabMenuHostCtx);
    const { store, snap } = useHubStoreSnapshot(hostCtx?.serverId);
    const parsed = analyzeNewTabMenuSections(rawSections);
    const isMainMenu = hostCtx ? hostCtx.isMain : parsed.hasMainMenuMarkers;

    const signature = isMainMenu
      ? parsed.entries.map((entry) => `${entry.meta.id}\u0000${entry.meta.label}`).join("\u0001")
      : "";

    useEffect(() => {
      if (!store || !isMainMenu || parsed.entries.length === 0) return;
      store.reportDiscoveredNewTabItems(parsed.entries.map((entry) => entry.meta));
    }, [store, isMainMenu, signature]);

    if (!isMainMenu || !parsed.tabsSection || parsed.tabsSectionIndex === -1) {
      return rawSections;
    }

    const menuConfig = snap.config.newTabMenu;
    if (!store || !snap.active || !menuConfig.enabled) {
      return parsed.sections.map((section, idx) =>
        idx === parsed.tabsSectionIndex
          ? cloneElement(section as ReactElement<Record<string, unknown>>, {
              testID: "pills-controlled-new-tab-section",
            })
          : section,
      );
    }

    const visible = parsed.entries.filter((entry) => !isNewTabItemHidden(entry.id, menuConfig));
    const ordered = sortByNewTabOrder(visible, menuConfig);
    const showHistorySep =
      Boolean(parsed.historySeparatorEl) &&
      shouldShowNewTabHistorySeparator(ordered.map((entry) => entry.id));

    const tabsChildren: ReactElement[] = [];
    let insertedHistorySep = false;
    for (const entry of ordered) {
      if (showHistorySep && !insertedHistorySep && entry.group === "history") {
        tabsChildren.push(
          cloneElement(parsed.historySeparatorEl!, { key: "pills-tab-history-sep" }),
        );
        insertedHistorySep = true;
      }
      tabsChildren.push(entry.element);
    }
    for (const extra of parsed.extraTrailing) {
      tabsChildren.push(extra);
    }

    const tabsEmpty = tabsChildren.length === 0;
    const controlledTabsSection = cloneElement(
      parsed.tabsSection as ReactElement<Record<string, unknown>>,
      { testID: "pills-controlled-new-tab-section" },
      tabsChildren,
    );

    return parsed.sections.map((section, idx) => {
      if (idx === parsed.tabsSectionIndex) {
        return controlledTabsSection;
      }
      if (tabsEmpty && idx === parsed.tabsSectionIndex + 1) {
        return stripLeadingSectionSeparator(section);
      }
      return section;
    });
  }

  function PillsNewTabPanelLaunchersController({ rawGroups }: { rawGroups: unknown }) {
    const hostCtx = useContext(NewTabMenuHostCtx);
    const { store, snap } = useHubStoreSnapshot(hostCtx?.serverId);
    const parsed = analyzeNewTabMenuSections(rawGroups);
    const isMainPanel = hostCtx ? hostCtx.isMain : parsed.hasMainMenuMarkers;

    const signature = isMainPanel
      ? parsed.entries.map((entry) => `${entry.meta.id}\u0000${entry.meta.label}`).join("\u0001")
      : "";

    useEffect(() => {
      if (!store || !isMainPanel || parsed.entries.length === 0) return;
      store.reportDiscoveredNewTabItems(parsed.entries.map((entry) => entry.meta));
    }, [store, isMainPanel, signature]);

    if (!isMainPanel || !parsed.tabsSection || parsed.tabsSectionIndex === -1) {
      return rawGroups;
    }

    const menuConfig = snap.config.newTabMenu;
    if (!store || !snap.active || !menuConfig.enabled) {
      return parsed.sections.map((section, idx) =>
        idx === parsed.tabsSectionIndex
          ? cloneElement(section as ReactElement<Record<string, unknown>>, {
              testID: "pills-controlled-new-tab-section",
            })
          : section,
      );
    }

    const visible = parsed.entries.filter((entry) => !isNewTabItemHidden(entry.id, menuConfig));
    const ordered = sortByNewTabOrder(visible, menuConfig);
    const nextChildren: ReactElement[] = [
      ...ordered.map((entry) => entry.element),
      ...parsed.extraTrailing,
    ];

    const tabsEmpty = nextChildren.length === 0;
    const controlledTabsGroup = cloneElement(
      parsed.tabsSection as ReactElement<Record<string, unknown>>,
      tabsEmpty
        ? { testID: "pills-controlled-new-tab-section", style: { display: "none" } }
        : { testID: "pills-controlled-new-tab-section" },
      nextChildren,
    );

    return parsed.sections.map((section, idx) =>
      idx === parsed.tabsSectionIndex ? controlledTabsGroup : section,
    );
  }

  function PillsNewTabArchivedGroupController(rawProps: Record<string, unknown>) {
    const { __pillsOrigType: OrigType, __pillsOrigProps: origProps } = rawProps as {
      __pillsOrigType: unknown;
      __pillsOrigProps: Record<string, unknown>;
    };
    const hostCtx = useContext(NewTabMenuHostCtx);
    const { store, snap } = useHubStoreSnapshot(hostCtx?.serverId);
    const menuConfig = snap.config.newTabMenu;

    if (
      store &&
      snap.active &&
      menuConfig.enabled &&
      isNewTabItemHidden("tab:archived-agents", menuConfig)
    ) {
      return null;
    }

    return renderOrig(OrigType, origProps);
  }

  function PillsNewWorkspaceComposerSlot({ children }: { children: unknown }) {
    const { store, snap } = useHubStoreSnapshot(undefined);
    if (!store || !snap.active) {
      return children;
    }
    return origJsx(NewWorkspaceComposerCtx.Provider, {
      value: true,
      children: origJsx(View, {
        testID: "pills-new-workspace-composer-host",
        style: {
          width: "100%",
          maxWidth: 768,
          alignSelf: "center",
          paddingHorizontal: 16,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: 6,
        },
        children,
      }),
    });
  }

  function PillsNewWorkspacePillRowItem(rawProps: Record<string, unknown>) {
    const { __pillsOrigType: OrigType, __pillsOrigProps: origProps } = rawProps as {
      __pillsOrigType: unknown;
      __pillsOrigProps: Record<string, unknown>;
    };
    const inNewWorkspace = useContext(NewWorkspaceComposerCtx);
    if (!inNewWorkspace) {
      return renderOrig(OrigType, origProps);
    }

    const outerStyle = asRecord(origProps.style) ?? {};
    const innerEl = origProps.children as ReactElement<Record<string, unknown>>;
    const innerProps = asRecord(innerEl.props) ?? {};
    const innerStyle = asRecord(innerProps.style) ?? {};
    const { width: _iw, maxWidth: _imw, ...restInnerStyle } = innerStyle;
    const inlineInner = cloneElement(innerEl, {
      style: { ...restInnerStyle, flexDirection: "row", alignItems: "center", gap: 6 },
    });

    return renderOrig(OrigType, {
      ...origProps,
      testID: origProps.testID ?? "pills-nw-pill-item",
      style: {
        paddingTop: typeof outerStyle.paddingTop === "number" ? outerStyle.paddingTop : 8,
        paddingBottom: typeof outerStyle.paddingBottom === "number" ? outerStyle.paddingBottom : 8,
      },
      children: inlineInner,
    });
  }

  function PillsNewWorkspaceComposerBody(rawProps: Record<string, unknown>) {
    const { __pillsOrigType: OrigType, __pillsOrigProps: origProps } = rawProps as {
      __pillsOrigType: unknown;
      __pillsOrigProps: Record<string, unknown>;
    };
    const inNewWorkspace = useContext(NewWorkspaceComposerCtx);
    if (!inNewWorkspace) {
      return renderOrig(OrigType, origProps);
    }

    const origChildren = origProps.children as unknown[];
    const railEl = origChildren[1] as ReactElement<Record<string, unknown>>;
    const railProps = asRecord(railEl.props) ?? {};
    const patchedRail = cloneElement(railEl, {
      dataSet: undefined,
      style: [railProps.style, { paddingHorizontal: 0 }],
      children: origJsx(NewWorkspaceComposerCtx.Provider, {
        value: false,
        children: railProps.children,
      }),
    });

    return renderOrig(OrigType, {
      ...origProps,
      style: [origProps.style, { flexBasis: "100%", width: "100%" }],
      children: [origChildren[0], patchedRail],
    });
  }

  const controllers = new Set<unknown>([
    PillsFullTrack,
    PillsItemsTrack,
    PillsButtonsTrack,
    PillsBuiltinsTrack,
  ]);

  return {
    byMode: {
      full: PillsFullTrack,
      items: PillsItemsTrack,
      buttons: PillsButtonsTrack,
      builtins: PillsBuiltinsTrack,
    } satisfies Record<TrackMode, (props: TrackProps) => unknown>,
    controllers,
    PillsFallbackPillWrapper,
    PillsPluginTileWrapper,
    PillsNewTabHostWrapper,
    PillsNewTabMenuController,
    PillsNewTabPanelLaunchersController,
    PillsNewTabArchivedGroupController,
    PillsNewWorkspaceComposerSlot,
    PillsNewWorkspacePillRowItem,
    PillsNewWorkspaceComposerBody,
  };
}

/**
 * Intercepts Paseo's ComposerTrackBar via the shared react/jsx-runtime so pill discovery,
 * visibility filtering, and unified cross-plugin + built-in ordering work on Desktop, Web, iOS, and Android.
 */
export function installComposerPillController(): (() => void) | null {
  const runtime = resolveMutableJsxRuntime();
  if (!runtime) return null;

  const hub = getPillsHub();
  let state = runtime[PATCH_STATE_KEY] as PatchedRuntimeState | undefined;
  if (!state) {
    const origJsx = runtime.jsx;
    const origJsxs = runtime.jsxs;

    const nextState: PatchedRuntimeState = {
      origJsx,
      origJsxs,
      wrappedJsx: origJsx,
      wrappedJsxs: origJsxs,
      refCount: 0,
    };

    const {
      byMode,
      controllers,
      PillsFallbackPillWrapper,
      PillsPluginTileWrapper,
      PillsNewTabHostWrapper,
      PillsNewTabMenuController,
      PillsNewTabPanelLaunchersController,
      PillsNewTabArchivedGroupController,
      PillsNewWorkspaceComposerSlot,
      PillsNewWorkspacePillRowItem,
      PillsNewWorkspaceComposerBody,
    } = createControllerComponents(origJsx, origJsxs);

    let lastPreDiscoveredNewTabSig = "";
    const scheduleBackgroundNewTabDiscovery = (rawSections: unknown) => {
      const parsed = analyzeNewTabMenuSections(rawSections);
      if (!parsed.hasMainMenuMarkers || parsed.entries.length === 0) return;
      const sig = parsed.entries.map((e) => `${e.meta.id}\u0000${e.meta.label}`).join("\u0001");
      if (sig === lastPreDiscoveredNewTabSig) return;
      lastPreDiscoveredNewTabSig = sig;
      const items = parsed.entries.map((e) => e.meta);
      const notify = () => {
        hub.pickStore(undefined)?.reportDiscoveredNewTabItems(items);
      };
      if (typeof queueMicrotask === "function") queueMicrotask(notify);
      else void Promise.resolve().then(notify);
    };

    const wrapCall = (orig: JsxFn): JsxFn =>
      function pillsJsx(type: unknown, props: Record<string, unknown>, key?: unknown): unknown {
        if (props && typeof props === "object" && hub.stores.size > 0) {
          const resolvedKey = key !== undefined ? key : props.key;

          // 1. Intercept ComposerTrackBar's ScrollView exactly once (skip inner RN/Reanimated forwards).
          if (
            props.testID === "composer-track-scroll" &&
            isValidElement(props.children) &&
            !patchedTrackViews.has(props.children)
          ) {
            const trackView = props.children;
            const trackProps = asRecord(trackView.props);
            if (trackProps && "children" in trackProps) {
              const innerChild = trackProps.children;
              const alreadyControlled =
                isValidElement(innerChild) && controllers.has(innerChild.type);
              if (!alreadyControlled) {
                const { mode } = analyzeTrackChildren(innerChild);
                const Controller = byMode[mode];
                const controlled = origJsx(
                  Controller,
                  { rawChildren: innerChild },
                  `pills-mode:${mode}`,
                );
                const patchedTrackView = cloneElement(trackView, undefined, controlled as never);
                patchedTrackViews.add(patchedTrackView);
                return orig(type, { ...props, children: patchedTrackView }, key);
              }
            }
          }

          // 1b. Wrap WorkspaceNewTabMenuContent to capture serverId & host ("main" vs "explorer").
          if (
            type !== PillsNewTabHostWrapper &&
            typeof type === "function" &&
            isWorkspaceNewTabMenuHostProps(props)
          ) {
            return origJsx(
              PillsNewTabHostWrapper,
              { ...props, __pillsOrigType: type },
              resolvedKey,
            );
          }

          // 1c. Intercept the + New Tab menu DropdownMenuContent once (skip DropdownMenuContent -> MenuSurface forward).
          if (
            props.testID === "workspace-new-tab-menu" &&
            props.children !== undefined &&
            props.children !== null &&
            !(
              isValidElement(props.children) &&
              (props.children.type === PillsNewTabMenuController ||
                patchedNewTabMenus.has(props.children))
            )
          ) {
            // Auto-discover main menu plugin panels immediately even while the dropdown is closed.
            scheduleBackgroundNewTabDiscovery(props.children);
            const controlled = origJsx(
              PillsNewTabMenuController,
              { rawSections: props.children },
              "pills-new-tab-menu",
            ) as ReactElement;
            patchedNewTabMenus.add(controlled);
            return orig(type, { ...props, children: controlled }, key);
          }

          // 1d. Intercept the + New Tab page launcher rail so visibility & order apply there too.
          if (
            props.testID === "workspace-new-tab-launchers" &&
            props.children !== undefined &&
            props.children !== null &&
            !(
              isValidElement(props.children) &&
              (props.children.type === PillsNewTabPanelLaunchersController ||
                patchedNewTabMenus.has(props.children))
            )
          ) {
            scheduleBackgroundNewTabDiscovery(props.children);
            const controlled = origJsx(
              PillsNewTabPanelLaunchersController,
              { rawGroups: props.children },
              "pills-new-tab-launchers",
            ) as ReactElement;
            patchedNewTabMenus.add(controlled);
            return orig(type, { ...props, children: controlled }, key);
          }

          // 1e. Hide the Archived agents group on the + New Tab page when Archived agents is toggled off.
          if (
            props.testID === "workspace-new-tab-archived-group" &&
            type !== PillsNewTabArchivedGroupController
          ) {
            return origJsx(
              PillsNewTabArchivedGroupController,
              { __pillsOrigType: type, __pillsOrigProps: props },
              resolvedKey,
            );
          }

          // 1f. Place standalone draft pills side-by-side in one horizontal row on the New workspace screen.
          if (isNewWorkspaceComposerDockProps(props)) {
            const dockChildren = props.children as unknown[];
            const slotNode = dockChildren[1];
            if (isValidElement(slotNode) && !patchedNewWorkspaceDocks.has(slotNode)) {
              if (isWorkspaceCreateComposerElement(slotNode)) {
                const wrapped = origJsx(
                  PillsNewWorkspaceComposerSlot,
                  { children: slotNode },
                  "pills-new-workspace-slot",
                ) as ReactElement;
                patchedNewWorkspaceDocks.add(wrapped);
                return orig(type, { ...props, children: [dockChildren[0], wrapped] }, key);
              }
              if (slotNode.type === Fragment) {
                const fragProps = asRecord(slotNode.props);
                const fragChildren = Array.isArray(fragProps?.children) ? fragProps.children : null;
                if (fragChildren && isWorkspaceCreateComposerElement(fragChildren[0])) {
                  const wrappedComposer = origJsx(
                    PillsNewWorkspaceComposerSlot,
                    { children: fragChildren[0] },
                    "pills-new-workspace-slot",
                  ) as ReactElement;
                  const patchedFrag = cloneElement(
                    slotNode,
                    undefined,
                    wrappedComposer,
                    ...fragChildren.slice(1),
                  );
                  patchedNewWorkspaceDocks.add(patchedFrag);
                  return orig(type, { ...props, children: [dockChildren[0], patchedFrag] }, key);
                }
              }
            }
          }

          if (
            type !== PillsNewWorkspacePillRowItem &&
            isStandaloneDraftPillOuterRowProps(props)
          ) {
            return origJsx(
              PillsNewWorkspacePillRowItem,
              { __pillsOrigType: type, __pillsOrigProps: props },
              resolvedKey,
            );
          }

          if (
            type !== PillsNewWorkspaceComposerBody &&
            isNewWorkspaceComposerOuterViewProps(props)
          ) {
            return origJsx(
              PillsNewWorkspaceComposerBody,
              { __pillsOrigType: type, __pillsOrigProps: props },
              resolvedKey,
            );
          }

          // 2. Fallback for already-mounted tabs before ComposerTrackBar remounts.
          if (!expandingInsideController && type !== PillsFallbackPillWrapper) {
            const declarative = describeDeclarativePillProps(props);
            if (declarative) {
              return origJsx(
                PillsFallbackPillWrapper,
                {
                  ...props,
                  __pillsOrigType: type,
                  __pillsMeta: declarative.pill,
                  __pillsServerId: declarative.serverId,
                },
                resolvedKey,
              );
            }

            const imperative = describeImperativePillProps(props);
            if (imperative) {
              return origJsx(
                PillsFallbackPillWrapper,
                {
                  ...props,
                  __pillsOrigType: type,
                  __pillsMeta: imperative.pill,
                  __pillsServerId: imperative.serverId,
                },
                resolvedKey,
              );
            }
          }

          // 3. Local PluginTile for Pills in Settings -> Plugins (replaces placeholder "P" with icon.png).
          if (
            type !== PillsPluginTileWrapper &&
            typeof type === "function" &&
            isPillsLocalPluginTileProps(props)
          ) {
            return origJsx(
              PillsPluginTileWrapper,
              { ...props, __pillsOrigType: type },
              resolvedKey,
            );
          }
        }
        return orig(type, props, key);
      };

    const wrappedJsx = wrapCall(origJsx);
    const wrappedJsxs = wrapCall(origJsxs);
    nextState.wrappedJsx = wrappedJsx;
    nextState.wrappedJsxs = wrappedJsxs;

    try {
      runtime.jsx = wrappedJsx;
      runtime.jsxs = wrappedJsxs;
      runtime[PATCH_STATE_KEY] = nextState;
      state = nextState;
    } catch {
      runtime.jsx = origJsx;
      runtime.jsxs = origJsxs;
      return null;
    }
  }

  state.refCount += 1;
  return () => {
    state!.refCount = Math.max(0, state!.refCount - 1);
    if (state!.refCount === 0 && runtime[PATCH_STATE_KEY] === state) {
      // Only unwrap if no newer plugin patched on top; otherwise keep pass-through chain intact.
      if (runtime.jsx === state!.wrappedJsx) {
        runtime.jsx = state!.origJsx;
      }
      if (runtime.jsxs === state!.wrappedJsxs) {
        runtime.jsxs = state!.origJsxs;
      }
      delete runtime[PATCH_STATE_KEY];
    }
  };
}
