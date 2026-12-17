import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import {
  BUILTIN_NEW_TAB_ITEM_IDS,
  BUILTIN_PILL_IDS,
  DEFAULT_PILLS_CONFIG,
  PILL_SETTINGS_ID,
  type KnownPill,
  type NewTabMenuConfig,
  type PillsConfig,
  pillsChangesSub,
  pillsConfigSchema,
} from "../shared/contracts";
import { getPillsHub } from "./hub";

export interface PillsStoreSnapshot {
  readonly active: boolean;
  readonly loaded: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly config: PillsConfig;
  readonly liveSeenIds: ReadonlySet<string>;
  readonly liveSeenNewTabIds: ReadonlySet<string>;
}

export interface PillsStore {
  getOwnServerId(): string | null;
  getSnapshot(): PillsStoreSnapshot;
  subscribe(listener: () => void): () => void;
  updateConfig(mutator: (current: PillsConfig) => PillsConfig): Promise<void>;
  reportDiscovered(pills: readonly KnownPill[]): void;
  reportDiscoveredNewTabItems(items: readonly KnownPill[]): void;
  dispose(): void;
}

const DISCOVERY_DEBOUNCE_MS = 350;
const INITIAL_READ_RETRY_MS = 1500;
const MAX_WRITE_RETRIES = 3;

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameKnownPills(a: readonly KnownPill[], b: readonly KnownPill[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.id !== right.id ||
      left.label !== right.label ||
      left.source !== right.source ||
      left.kind !== right.kind
    ) {
      return false;
    }
  }
  return true;
}

function sameNewTabConfig(a: NewTabMenuConfig, b: NewTabMenuConfig): boolean {
  return (
    a.enabled === b.enabled &&
    a.hideNewByDefault === b.hideNewByDefault &&
    sameStringArray(a.order, b.order) &&
    sameStringArray(a.hiddenIds, b.hiddenIds) &&
    sameKnownPills(a.knownItems, b.knownItems)
  );
}

function sameConfig(a: PillsConfig, b: PillsConfig): boolean {
  return (
    a.enabled === b.enabled &&
    a.hideNewByDefault === b.hideNewByDefault &&
    sameStringArray(a.order, b.order) &&
    sameStringArray(a.hiddenIds, b.hiddenIds) &&
    sameKnownPills(a.knownPills, b.knownPills) &&
    sameNewTabConfig(a.newTabMenu, b.newTabMenu)
  );
}

function mergeDiscoveredIntoConfig(
  current: PillsConfig,
  discovered: readonly KnownPill[],
): PillsConfig | null {
  let changed = false;
  const nextKnown = [...current.knownPills];
  const nextHidden = [...current.hiddenIds];
  const hiddenSet = new Set(nextHidden);

  for (const pill of discovered) {
    if (BUILTIN_PILL_IDS.has(pill.id)) continue;
    const existingIdx = nextKnown.findIndex((item) => item.id === pill.id);
    if (existingIdx === -1) {
      nextKnown.push(pill);
      if (current.hideNewByDefault && !hiddenSet.has(pill.id)) {
        nextHidden.push(pill.id);
        hiddenSet.add(pill.id);
      }
      changed = true;
      continue;
    }
    const existing = nextKnown[existingIdx]!;
    // Imperative addComposerPill buttons often put live metrics in button.title; keep first captured label.
    const isImperative = pill.id.startsWith("plugin-btn:");
    const shouldUpdateLabel =
      !isImperative || existing.label === existing.id.slice(existing.id.indexOf("/") + 1);
    if (
      (shouldUpdateLabel && existing.label !== pill.label) ||
      existing.source !== pill.source ||
      existing.kind !== pill.kind
    ) {
      nextKnown[existingIdx] = {
        ...existing,
        label: shouldUpdateLabel ? pill.label : existing.label,
        source: pill.source,
        kind: pill.kind,
      };
      changed = true;
    }
  }

  if (!changed) return null;
  return {
    ...current,
    knownPills: nextKnown,
    hiddenIds: nextHidden,
  };
}

function mergeDiscoveredNewTabIntoConfig(
  current: PillsConfig,
  discovered: readonly KnownPill[],
): PillsConfig | null {
  const menu = current.newTabMenu;
  let changed = false;
  const nextKnown = [...menu.knownItems];
  const nextHidden = [...menu.hiddenIds];
  const hiddenSet = new Set(nextHidden);

  for (const item of discovered) {
    if (BUILTIN_NEW_TAB_ITEM_IDS.has(item.id)) continue;
    const existingIdx = nextKnown.findIndex((entry) => entry.id === item.id);
    if (existingIdx === -1) {
      nextKnown.push(item);
      if (menu.hideNewByDefault && !hiddenSet.has(item.id)) {
        nextHidden.push(item.id);
        hiddenSet.add(item.id);
      }
      changed = true;
      continue;
    }
    const existing = nextKnown[existingIdx]!;
    if (
      existing.label !== item.label ||
      existing.source !== item.source ||
      existing.kind !== item.kind
    ) {
      nextKnown[existingIdx] = { ...existing, ...item };
      changed = true;
    }
  }

  if (!changed) return null;
  return {
    ...current,
    newTabMenu: {
      ...menu,
      knownItems: nextKnown,
      hiddenIds: nextHidden,
    },
  };
}

let activeSettingsStore: PillsStore | null = null;
const activeStoreListeners = new Set<() => void>();

export function getActivePillsStore(): PillsStore | null {
  return activeSettingsStore;
}

export function subscribeActivePillsStore(listener: () => void): () => void {
  activeStoreListeners.add(listener);
  return () => activeStoreListeners.delete(listener);
}

export function createPillsStore(client: PluginClientContext): PillsStore {
  const hub = getPillsHub();
  const rpc = settingsRpc(PILL_SETTINGS_ID);
  const listeners = new Set<() => void>();
  let ownServerId: string | null = null;
  let revision: string | null = null;
  let disposed = false;
  let writeChain: Promise<void> = Promise.resolve();
  let discoveryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingDiscovered = new Map<string, KnownPill>();
  const pendingDiscoveredNewTab = new Map<string, KnownPill>();

  let snapshot: PillsStoreSnapshot = {
    active: true,
    loaded: false,
    saving: false,
    error: null,
    config: { ...DEFAULT_PILLS_CONFIG },
    liveSeenIds: new Set<string>(),
    liveSeenNewTabIds: new Set<string>(),
  };

  function emit(patch: Partial<PillsStoreSnapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const listener of [...listeners]) {
      listener();
    }
    hub.notify();
  }

  async function readFromHost(allowRetry = false): Promise<void> {
    if (disposed) return;
    try {
      const result = await client.rpc(rpc.read, {});
      if (disposed) return;
      revision = result.revision;
      if (result.status === "ready") {
        const parsed = pillsConfigSchema.parse(result.values);
        emit({ loaded: true, error: null, config: parsed });
      } else {
        emit({ loaded: true, error: result.error, config: { ...DEFAULT_PILLS_CONFIG } });
      }
      scheduleDiscoveryFlush();
    } catch (err) {
      if (disposed) return;
      emit({
        loaded: !allowRetry,
        error: err instanceof Error ? err.message : "Failed to load Pillsly settings",
      });
      if (allowRetry && retryTimer === null) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void readFromHost(false);
        }, INITIAL_READ_RETRY_MS);
      }
    }
  }

  async function persistMutation(mutator: (current: PillsConfig) => PillsConfig): Promise<void> {
    if (disposed) return;
    const optimistic = pillsConfigSchema.parse(mutator(snapshot.config));
    if (!sameConfig(snapshot.config, optimistic)) {
      emit({ config: optimistic, saving: true, error: null });
    } else {
      emit({ saving: true, error: null });
    }

    for (let attempt = 0; attempt < MAX_WRITE_RETRIES; attempt += 1) {
      if (disposed) return;
      if (revision === null) {
        const readRes = await client.rpc(rpc.read, {});
        if (disposed) return;
        revision = readRes.revision;
        if (readRes.status === "ready") {
          const fresh = pillsConfigSchema.parse(readRes.values);
          const merged = pillsConfigSchema.parse(mutator(fresh));
          emit({ config: merged });
        }
      }

      const targetValues = snapshot.config;
      const writeRes = await client.rpc(rpc.write, {
        revision: revision!,
        values: targetValues as unknown as Record<string, never>,
      });
      if (disposed) return;

      if (writeRes.status === "saved") {
        revision = writeRes.revision;
        const saved = pillsConfigSchema.parse(writeRes.values);
        emit({ config: saved, saving: false, error: null, loaded: true });
        return;
      }

      if (writeRes.status === "conflict") {
        const latest = await client.rpc(rpc.read, {});
        if (disposed) return;
        revision = latest.revision;
        const base =
          latest.status === "ready"
            ? pillsConfigSchema.parse(latest.values)
            : { ...DEFAULT_PILLS_CONFIG };
        const reapplied = pillsConfigSchema.parse(mutator(base));
        emit({ config: reapplied });
        continue;
      }

      emit({ saving: false, error: writeRes.error });
      return;
    }

    emit({ saving: false, error: "Could not save Pillsly settings after concurrent updates." });
  }

  function updateConfig(mutator: (current: PillsConfig) => PillsConfig): Promise<void> {
    const run = writeChain.then(
      () => persistMutation(mutator),
      () => persistMutation(mutator),
    );
    writeChain = run.catch(() => undefined);
    return run;
  }

  function flushDiscovery(): void {
    discoveryTimer = null;
    if (
      disposed ||
      !snapshot.loaded ||
      (pendingDiscovered.size === 0 && pendingDiscoveredNewTab.size === 0)
    ) {
      return;
    }
    const pillBatch = Array.from(pendingDiscovered.values());
    const newTabBatch = Array.from(pendingDiscoveredNewTab.values());
    pendingDiscovered.clear();
    pendingDiscoveredNewTab.clear();

    const applyBatches = (base: PillsConfig): PillsConfig | null => {
      let next = base;
      let changed = false;
      if (pillBatch.length > 0) {
        const merged = mergeDiscoveredIntoConfig(next, pillBatch);
        if (merged) {
          next = merged;
          changed = true;
        }
      }
      if (newTabBatch.length > 0) {
        const merged = mergeDiscoveredNewTabIntoConfig(next, newTabBatch);
        if (merged) {
          next = merged;
          changed = true;
        }
      }
      return changed ? next : null;
    };

    if (!applyBatches(snapshot.config)) return;
    void updateConfig((current) => applyBatches(current) ?? current);
  }

  function scheduleDiscoveryFlush(): void {
    if (
      disposed ||
      !snapshot.loaded ||
      (pendingDiscovered.size === 0 && pendingDiscoveredNewTab.size === 0)
    ) {
      return;
    }
    if (discoveryTimer !== null) return;
    discoveryTimer = setTimeout(flushDiscovery, DISCOVERY_DEBOUNCE_MS);
  }

  function reportDiscovered(pills: readonly KnownPill[]): void {
    if (disposed || pills.length === 0) return;

    let liveChanged = false;
    const nextLive = new Set(snapshot.liveSeenIds);
    for (const pill of pills) {
      if (!nextLive.has(pill.id)) {
        nextLive.add(pill.id);
        liveChanged = true;
      }
      if (!BUILTIN_PILL_IDS.has(pill.id)) {
        pendingDiscovered.set(pill.id, pill);
      }
    }

    if (liveChanged) {
      emit({ liveSeenIds: nextLive });
    }
    scheduleDiscoveryFlush();
  }

  function reportDiscoveredNewTabItems(items: readonly KnownPill[]): void {
    if (disposed || items.length === 0) return;

    let liveChanged = false;
    const nextLive = new Set(snapshot.liveSeenNewTabIds);
    for (const item of items) {
      if (!nextLive.has(item.id)) {
        nextLive.add(item.id);
        liveChanged = true;
      }
      if (!BUILTIN_NEW_TAB_ITEM_IDS.has(item.id)) {
        pendingDiscoveredNewTab.set(item.id, item);
      }
    }

    if (liveChanged) {
      emit({ liveSeenNewTabIds: nextLive });
    }
    scheduleDiscoveryFlush();
  }

  void client.paseo.hosts
    .list()
    .then((directory) => {
      ownServerId = directory.self.serverId;
      hub.notify();
    })
    .catch(() => undefined);

  void readFromHost(true);

  const stopSubscription = client.subscribe(pillsChangesSub, {}, (event) => {
    if (disposed) return;
    if (event.revision === revision) return;
    void readFromHost(false);
  });

  const store: PillsStore = {
    getOwnServerId: () => ownServerId,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    updateConfig,
    reportDiscovered,
    reportDiscoveredNewTabItems,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (discoveryTimer !== null) {
        clearTimeout(discoveryTimer);
        discoveryTimer = null;
      }
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      pendingDiscovered.clear();
      pendingDiscoveredNewTab.clear();
      stopSubscription();
      hub.stores.delete(store);
      emit({ active: false });
      listeners.clear();
      if (activeSettingsStore === store) {
        activeSettingsStore = null;
        for (const listener of [...activeStoreListeners]) listener();
      }
    },
  };

  hub.stores.add(store);
  hub.notify();

  activeSettingsStore = store;
  for (const listener of [...activeStoreListeners]) listener();

  return store;
}

export function usePillsStore(store: PillsStore): PillsStoreSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
