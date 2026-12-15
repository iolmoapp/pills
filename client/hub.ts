import type { PillsStore } from "./store";

export interface PillsGlobalHub {
  stores: Set<PillsStore>;
  listeners: Set<() => void>;
  liveTitleToId: Map<string, string>;
  iconUri: string | null;
  subscribe(listener: () => void): () => void;
  notify(): void;
  recordLiveTitle(title: string, pillId: string): void;
  setIconUri(uri: string | null): void;
  pickStore(serverId: string | undefined): PillsStore | null;
}

const HUB_KEY = Symbol.for("paseo.pills.globalHub.v1");

export function getPillsHub(): PillsGlobalHub {
  const g = globalThis as Record<symbol, unknown>;
  const existing = g[HUB_KEY] as PillsGlobalHub | undefined;
  if (existing) {
    if (typeof existing.setIconUri !== "function") {
      existing.iconUri = existing.iconUri ?? null;
      existing.setIconUri = (uri: string | null) => {
        if (existing.iconUri === uri) return;
        existing.iconUri = uri;
        existing.notify();
      };
    }
    return existing;
  }

  const stores = new Set<PillsStore>();
  const listeners = new Set<() => void>();
  const liveTitleToId = new Map<string, string>();

  const hub: PillsGlobalHub = {
    stores,
    listeners,
    liveTitleToId,
    iconUri: null,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      for (const listener of [...listeners]) {
        listener();
      }
    },
    recordLiveTitle(title, pillId) {
      const trimmed = title.trim();
      if (!trimmed) return;
      if (liveTitleToId.get(trimmed) !== pillId) {
        liveTitleToId.set(trimmed, pillId);
        // Keep map bounded for dynamic labels like turn-speed stats.
        if (liveTitleToId.size > 400) {
          const oldest = liveTitleToId.keys().next().value;
          if (oldest !== undefined) liveTitleToId.delete(oldest);
        }
      }
    },
    setIconUri(uri) {
      if (hub.iconUri === uri) return;
      hub.iconUri = uri;
      hub.notify();
    },
    pickStore(serverId) {
      let fallback: PillsStore | null = null;
      for (const store of stores) {
        const own = store.getOwnServerId();
        if (own && serverId && own === serverId) return store;
        if (!own || !serverId || stores.size === 1) fallback = store;
      }
      return fallback;
    },
  };

  g[HUB_KEY] = hub;
  return hub;
}
