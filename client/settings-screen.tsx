import { type PluginHostProps, useRpc } from "@getpaseo/plugin/client";
import {
  Icon,
  Markdown,
  ScrollView,
  SettingsCard,
  SettingsSection,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Image, Pressable, Text, View } from "react-native";
import {
  BUILTIN_NEW_TAB_ITEM_IDS,
  BUILTIN_PILL_IDS,
  buildOrderedNewTabCatalog,
  buildOrderedPillCatalog,
  getListingAssetsRpc,
  type KnownPill,
  type PillKind,
} from "../shared/contracts";
import { getPillsHub } from "./hub";
import {
  getActivePillsStore,
  type PillsStore,
  subscribeActivePillsStore,
  usePillsStore,
} from "./store";
import { ToggleSwitch } from "./toggle-switch";

type FilterMode = "all" | PillKind;

const COVERAGE_BADGES = [
  { label: "Declarative pills", detail: "addComposerPillItem (any plugin)" },
  { label: "Imperative pills", detail: "addComposerPill (dynamic metrics)" },
  { label: "Built-in Paseo pills", detail: "Tasks, Subagents, Changes & more" },
  { label: "New tab menu (+)", detail: "Agent → Archived agents & plugin panels" },
  { label: "Instant 0ms apply", detail: "Desktop, Web, iOS & Android" },
] as const;

function shortIdentifier(id: string): string {
  if (id.startsWith("tab:plugin:")) {
    const rest = id.slice("tab:plugin:".length);
    const colon = rest.indexOf(":");
    return colon > 0 ? `${rest.slice(0, colon)}/${rest.slice(colon + 1)}` : rest;
  }
  if (id.startsWith("tab:")) return id.slice("tab:".length);
  if (id.startsWith("plugin:")) return id.slice("plugin:".length);
  if (id.startsWith("plugin-btn:")) return id.slice("plugin-btn:".length);
  if (id.startsWith("builtin:")) return id.slice("builtin:".length);
  return id;
}

interface OrderableSectionProps {
  title: string;
  subtitle?: string;
  itemNoun: string;
  moveUpLabel: string;
  moveDownLabel: string;
  emptyPluginsHint: string;
  catalog: readonly KnownPill[];
  hiddenIds: readonly string[];
  hasCustomOrder: boolean;
  enabled: boolean;
  builtinIds: ReadonlySet<string>;
  liveSeenIds: ReadonlySet<string>;
  filter: FilterMode;
  onFilterChange: (next: FilterMode) => void;
  onShowAll: () => void;
  onResetOrder: () => void;
  onToggle: (item: KnownPill, visible: boolean) => void;
  onMove: (itemId: string, direction: -1 | 1) => void;
  onRemoveStale: (item: KnownPill) => void;
  error?: string | null;
  theme: PluginHostProps["theme"];
  compact: boolean;
}

function OrderableCatalogSection({
  title,
  subtitle,
  itemNoun,
  moveUpLabel,
  moveDownLabel,
  emptyPluginsHint,
  catalog,
  hiddenIds,
  hasCustomOrder,
  enabled,
  builtinIds,
  liveSeenIds,
  filter,
  onFilterChange,
  onShowAll,
  onResetOrder,
  onToggle,
  onMove,
  onRemoveStale,
  error,
  theme,
  compact,
}: OrderableSectionProps) {
  const { colors } = theme;
  const baseFont = theme.fontSize?.base ?? 14;
  const smFont = theme.fontSize?.sm ?? 12;

  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);
  const filtered = useMemo(() => {
    if (filter === "all") return catalog;
    return catalog.filter((item) => item.kind === filter);
  }, [catalog, filter]);

  const pluginCount = useMemo(
    () => catalog.filter((item) => item.kind === "plugin").length,
    [catalog],
  );
  const visibleCount = useMemo(
    () => catalog.filter((item) => !hiddenSet.has(item.id)).length,
    [catalog, hiddenSet],
  );
  const hiddenCount = catalog.length - visibleCount;

  return (
    <SettingsSection
      title={title}
      trailing={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Show all ${itemNoun}`}
            disabled={hiddenCount === 0}
            onPress={onShowAll}
            style={({ pressed }) => ({
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 7,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
              opacity: hiddenCount === 0 ? 0.45 : pressed ? 0.75 : 1,
            })}
          >
            <Text style={{ color: colors.foreground, fontSize: smFont, fontWeight: "500" }}>
              Show all
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Reset ${itemNoun} order`}
            disabled={!hasCustomOrder}
            onPress={onResetOrder}
            style={({ pressed }) => ({
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 7,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
              opacity: !hasCustomOrder ? 0.45 : pressed ? 0.75 : 1,
            })}
          >
            <Text style={{ color: colors.foreground, fontSize: smFont, fontWeight: "500" }}>
              Reset order
            </Text>
          </Pressable>
        </View>
      }
    >
      <View style={{ gap: 10 }}>
        {subtitle ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: smFont, lineHeight: 17 }}>
            {subtitle}
          </Text>
        ) : null}

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {(
              [
                { id: "all", label: `All (${catalog.length})` },
                { id: "plugin", label: `Plugins (${pluginCount})` },
                { id: "builtin", label: `Built-in (${catalog.length - pluginCount})` },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => onFilterChange(tab.id)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: active ? colors.accent : colors.border,
                    backgroundColor: active ? colors.surface2 : colors.surface1,
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <Text
                    style={{
                      color: active ? colors.foreground : colors.foregroundMuted,
                      fontSize: smFont,
                      fontWeight: active ? "600" : "500",
                    }}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={{ color: colors.foregroundMuted, fontSize: smFont }}>
            {visibleCount} shown · {hiddenCount} hidden
          </Text>
        </View>

        {error ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              padding: 10,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.statusDanger,
              backgroundColor: colors.surface1,
            }}
          >
            <Icon name="AlertCircle" size={14} color={colors.statusDanger} />
            <Text style={{ flex: 1, color: colors.statusDanger, fontSize: smFont }}>{error}</Text>
          </View>
        ) : null}

        {pluginCount === 0 ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              padding: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
            }}
          >
            <Icon name="Info" size={15} color={colors.foregroundMuted} />
            <Text style={{ flex: 1, color: colors.foregroundMuted, fontSize: smFont }}>
              {emptyPluginsHint}
            </Text>
          </View>
        ) : null}

        <SettingsCard>
          {filtered.length === 0 ? (
            <View style={{ padding: 16, alignItems: "center" }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: smFont }}>
                No {itemNoun} discovered in this category yet.
              </Text>
            </View>
          ) : (
            filtered.map((item, idx) => {
              const isVisible = !hiddenSet.has(item.id);
              const isLive = liveSeenIds.has(item.id);
              const isBuiltin = builtinIds.has(item.id);
              const canMoveUp = idx > 0;
              const canMoveDown = idx < filtered.length - 1;
              const fullPosition = catalog.findIndex((entry) => entry.id === item.id) + 1;

              return (
                <View
                  key={item.id}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: compact ? 8 : 10,
                    paddingHorizontal: compact ? 10 : 14,
                    paddingVertical: compact ? 10 : 11,
                    borderTopWidth: idx === 0 ? 0 : 1,
                    borderTopColor: colors.border,
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      minWidth: 0,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: compact ? 8 : 10,
                      opacity: enabled ? (isVisible ? 1 : 0.62) : 0.5,
                    }}
                  >
                    <View
                      style={{
                        width: 22,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                    <Text
                      style={{
                        color: colors.foregroundMuted,
                        fontSize: smFont - 1,
                        fontWeight: "600",
                      }}
                    >
                      {fullPosition}
                    </Text>
                  </View>

                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Move ${item.label} ${moveUpLabel}`}
                      disabled={!canMoveUp || !enabled}
                      onPress={() => onMove(item.id, -1)}
                      style={({ pressed }) => ({
                        width: 28,
                        height: 28,
                        borderRadius: 7,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface2,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: !canMoveUp || !enabled ? 0.32 : pressed ? 0.7 : 1,
                      })}
                    >
                      <Icon name="ChevronUp" size={14} color={colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Move ${item.label} ${moveDownLabel}`}
                      disabled={!canMoveDown || !enabled}
                      onPress={() => onMove(item.id, 1)}
                      style={({ pressed }) => ({
                        width: 28,
                        height: 28,
                        borderRadius: 7,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface2,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: !canMoveDown || !enabled ? 0.32 : pressed ? 0.7 : 1,
                      })}
                    >
                      <Icon name="ChevronDown" size={14} color={colors.foreground} />
                    </Pressable>
                  </View>

                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        flexWrap: "wrap",
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={{
                          color: colors.foreground,
                          fontSize: baseFont,
                          fontWeight: "600",
                          flexShrink: 1,
                        }}
                      >
                        {item.label}
                      </Text>
                      <View
                        style={{
                          paddingHorizontal: 6,
                          paddingVertical: 1,
                          borderRadius: 5,
                          backgroundColor: colors.surface2,
                          borderWidth: 1,
                          borderColor: colors.border,
                        }}
                      >
                        <Text
                          style={{
                            color: colors.foregroundMuted,
                            fontSize: Math.max(10, smFont - 2),
                            fontWeight: "600",
                          }}
                        >
                          {item.source}
                        </Text>
                      </View>
                      {isLive ? (
                        <View
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: colors.statusSuccess,
                          }}
                        />
                      ) : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={{
                        color: colors.foregroundMuted,
                        fontSize: Math.max(11, smFont - 1),
                      }}
                    >
                      {shortIdentifier(item.id)}
                    </Text>
                  </View>

                    {!isBuiltin && !isLive ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Remove saved entry ${item.label}`}
                        onPress={() => onRemoveStale(item)}
                        hitSlop={6}
                        style={({ pressed }) => ({
                          width: 28,
                          height: 28,
                          borderRadius: 7,
                          alignItems: "center",
                          justifyContent: "center",
                          opacity: pressed ? 0.65 : 0.8,
                        })}
                      >
                        <Icon name="Trash2" size={14} color={colors.foregroundMuted} />
                      </Pressable>
                    ) : null}
                  </View>

                  <ToggleSwitch
                    value={isVisible}
                    disabled={!enabled}
                    accessibilityLabel={`${isVisible ? "Hide" : "Show"} ${item.label}`}
                    onValueChange={(next) => onToggle(item, next)}
                    theme={theme}
                  />
                </View>
              );
            })
          )}
        </SettingsCard>
      </View>
    </SettingsSection>
  );
}

type PillsScreenProps = Pick<PluginHostProps, "theme" | "layout">;

export function PillsSettingsScreen(props: PillsScreenProps) {
  const store = useSyncExternalStore(
    subscribeActivePillsStore,
    getActivePillsStore,
    getActivePillsStore,
  );

  if (!store) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          backgroundColor: props.theme.colors.surface0,
        }}
      >
        <ActivityIndicator color={props.theme.colors.accent} />
      </View>
    );
  }

  return <PillsSettingsBody {...props} store={store} />;
}

function PillsSettingsBody({
  theme,
  layout,
  store,
}: PillsScreenProps & { store: PillsStore }) {
  const snap = usePillsStore(store);
  const fetchAssets = useRpc(getListingAssetsRpc);
  const toast = useToast();
  const [filter, setFilter] = useState<FilterMode>("all");
  const [tabMenuFilter, setTabMenuFilter] = useState<FilterMode>("all");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const assetsQuery = useQuery({
    queryKey: ["pillsly", "listing-assets"],
    queryFn: () => fetchAssets({}),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (assetsQuery.data?.iconUri) {
      getPillsHub().setIconUri(assetsQuery.data.iconUri);
    }
  }, [assetsQuery.data?.iconUri]);

  const { colors } = theme;
  const compact = layout.compact;
  const smFont = theme.fontSize?.sm ?? 12;

  const catalog = useMemo(() => buildOrderedPillCatalog(snap.config), [snap.config]);
  const filtered = useMemo(
    () => (filter === "all" ? catalog : catalog.filter((pill) => pill.kind === filter)),
    [catalog, filter],
  );

  const tabMenuConfig = snap.config.newTabMenu;
  const tabMenuCatalog = useMemo(
    () => buildOrderedNewTabCatalog(tabMenuConfig),
    [tabMenuConfig],
  );
  const tabMenuFiltered = useMemo(
    () =>
      tabMenuFilter === "all"
        ? tabMenuCatalog
        : tabMenuCatalog.filter((item) => item.kind === tabMenuFilter),
    [tabMenuCatalog, tabMenuFilter],
  );

  const media = assetsQuery.data?.media ?? [];
  const safeIndex = media.length > 0 ? Math.min(selectedIdx, media.length - 1) : 0;
  const activeSlide = media[safeIndex];

  const stepSlide = useCallback(
    (delta: number) => {
      if (media.length <= 1) return;
      setSelectedIdx((prev) => (prev + delta + media.length) % media.length);
    },
    [media.length],
  );

  const handleTogglePill = useCallback(
    (pill: KnownPill, visible: boolean) => {
      void store
        .updateConfig((current) => {
          const nextHidden = new Set(current.hiddenIds);
          if (visible) nextHidden.delete(pill.id);
          else nextHidden.add(pill.id);
          return { ...current, hiddenIds: Array.from(nextHidden) };
        })
        .catch((err) => {
          toast.error(err instanceof Error ? err.message : "Could not update pill visibility");
        });
    },
    [store, toast],
  );

  const handleMove = useCallback(
    (pillId: string, direction: -1 | 1) => {
      const visibleIndex = filtered.findIndex((item) => item.id === pillId);
      const swapVisibleIndex = visibleIndex + direction;
      if (visibleIndex < 0 || swapVisibleIndex < 0 || swapVisibleIndex >= filtered.length) {
        return;
      }
      const targetId = filtered[swapVisibleIndex]!.id;

      void store
        .updateConfig((current) => {
          const fullOrder = buildOrderedPillCatalog(current).map((item) => item.id);
          const fromIdx = fullOrder.indexOf(pillId);
          const toIdx = fullOrder.indexOf(targetId);
          if (fromIdx < 0 || toIdx < 0) return current;
          const nextOrder = [...fullOrder];
          const [moved] = nextOrder.splice(fromIdx, 1);
          nextOrder.splice(toIdx, 0, moved!);
          return { ...current, order: nextOrder };
        })
        .catch((err) => {
          toast.error(err instanceof Error ? err.message : "Could not reorder pills");
        });
    },
    [filtered, store, toast],
  );

  const handleRemoveStale = useCallback(
    (pill: KnownPill) => {
      void store
        .updateConfig((current) => ({
          ...current,
          knownPills: current.knownPills.filter((item) => item.id !== pill.id),
          order: current.order.filter((id) => id !== pill.id),
          hiddenIds: current.hiddenIds.filter((id) => id !== pill.id),
        }))
        .then(() => {
          toast.show(`Removed "${pill.label}" from list`, { variant: "info" });
        })
        .catch((err) => {
          toast.error(err instanceof Error ? err.message : "Could not remove pill entry");
        });
    },
    [store, toast],
  );

  const handleShowAll = useCallback(() => {
    void store
      .updateConfig((current) => ({ ...current, hiddenIds: [] }))
      .then(() => toast.show("All pills visible", { variant: "success" }))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Could not show all"));
  }, [store, toast]);

  const handleResetOrder = useCallback(() => {
    void store
      .updateConfig((current) => ({ ...current, order: [] }))
      .then(() => toast.show("Restored default pill order", { variant: "success" }))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Could not reset order"));
  }, [store, toast]);

  const handleToggleNewTabItem = useCallback(
    (item: KnownPill, visible: boolean) => {
      void store
        .updateConfig((current) => {
          const nextHidden = new Set(current.newTabMenu.hiddenIds);
          if (visible) nextHidden.delete(item.id);
          else nextHidden.add(item.id);
          return {
            ...current,
            newTabMenu: {
              ...current.newTabMenu,
              hiddenIds: Array.from(nextHidden),
            },
          };
        })
        .catch((err) => {
          toast.error(err instanceof Error ? err.message : "Could not update menu item visibility");
        });
    },
    [store, toast],
  );

  const handleMoveNewTabItem = useCallback(
    (itemId: string, direction: -1 | 1) => {
      const visibleIndex = tabMenuFiltered.findIndex((item) => item.id === itemId);
      const swapVisibleIndex = visibleIndex + direction;
      if (
        visibleIndex < 0 ||
        swapVisibleIndex < 0 ||
        swapVisibleIndex >= tabMenuFiltered.length
      ) {
        return;
      }
      const targetId = tabMenuFiltered[swapVisibleIndex]!.id;

      void store
        .updateConfig((current) => {
          const fullOrder = buildOrderedNewTabCatalog(current.newTabMenu).map((item) => item.id);
          const fromIdx = fullOrder.indexOf(itemId);
          const toIdx = fullOrder.indexOf(targetId);
          if (fromIdx < 0 || toIdx < 0) return current;
          const nextOrder = [...fullOrder];
          const [moved] = nextOrder.splice(fromIdx, 1);
          nextOrder.splice(toIdx, 0, moved!);
          return {
            ...current,
            newTabMenu: {
              ...current.newTabMenu,
              order: nextOrder,
            },
          };
        })
        .catch((err) => {
          toast.error(err instanceof Error ? err.message : "Could not reorder menu items");
        });
    },
    [tabMenuFiltered, store, toast],
  );

  const handleRemoveStaleNewTabItem = useCallback(
    (item: KnownPill) => {
      void store
        .updateConfig((current) => ({
          ...current,
          newTabMenu: {
            ...current.newTabMenu,
            knownItems: current.newTabMenu.knownItems.filter((entry) => entry.id !== item.id),
            order: current.newTabMenu.order.filter((id) => id !== item.id),
            hiddenIds: current.newTabMenu.hiddenIds.filter((id) => id !== item.id),
          },
        }))
        .then(() => {
          toast.show(`Removed "${item.label}" from New tab menu list`, { variant: "info" });
        })
        .catch((err) => {
          toast.error(err instanceof Error ? err.message : "Could not remove menu entry");
        });
    },
    [store, toast],
  );

  const handleShowAllNewTabItems = useCallback(() => {
    void store
      .updateConfig((current) => ({
        ...current,
        newTabMenu: { ...current.newTabMenu, hiddenIds: [] },
      }))
      .then(() => toast.show("All New tab menu items visible", { variant: "success" }))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Could not show all"));
  }, [store, toast]);

  const handleResetNewTabOrder = useCallback(() => {
    void store
      .updateConfig((current) => ({
        ...current,
        newTabMenu: { ...current.newTabMenu, order: [] },
      }))
      .then(() => toast.show("Restored default New tab menu order", { variant: "success" }))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Could not reset order"));
  }, [store, toast]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{
        padding: compact ? 16 : 24,
        gap: 20,
        maxWidth: 780,
        width: "100%",
        alignSelf: "center",
      }}
    >
      <OrderableCatalogSection
        title="Composer pills"
        itemNoun="pills"
        moveUpLabel="left"
        moveDownLabel="right"
        emptyPluginsHint="Open any agent chat tab to auto-discover pills from your installed plugins. Every pill seen once is saved here."
        catalog={catalog}
        hiddenIds={snap.config.hiddenIds}
        hasCustomOrder={snap.config.order.length > 0}
        enabled={snap.config.enabled}
        builtinIds={BUILTIN_PILL_IDS}
        liveSeenIds={snap.liveSeenIds}
        filter={filter}
        onFilterChange={setFilter}
        onShowAll={handleShowAll}
        onResetOrder={handleResetOrder}
        onToggle={handleTogglePill}
        onMove={handleMove}
        onRemoveStale={handleRemoveStale}
        error={snap.error}
        theme={theme}
        compact={compact}
      />

      <OrderableCatalogSection
        title="New tab menu (+)"
        subtitle="Control items shown above Terminal profiles in both the + New tab menu and the New tab page (Agent through Archived agents). Terminal profiles remain managed in Paseo Settings."
        itemNoun="menu items"
        moveUpLabel="up"
        moveDownLabel="down"
        emptyPluginsHint="Open any workspace or click the + New tab button to auto-discover workspace panels from your installed plugins (e.g. Preview, Gen-UI Gallery, Git Tree, Live View)."
        catalog={tabMenuCatalog}
        hiddenIds={tabMenuConfig.hiddenIds}
        hasCustomOrder={tabMenuConfig.order.length > 0}
        enabled={tabMenuConfig.enabled}
        builtinIds={BUILTIN_NEW_TAB_ITEM_IDS}
        liveSeenIds={snap.liveSeenNewTabIds}
        filter={tabMenuFilter}
        onFilterChange={setTabMenuFilter}
        onShowAll={handleShowAllNewTabItems}
        onResetOrder={handleResetNewTabOrder}
        onToggle={handleToggleNewTabItem}
        onMove={handleMoveNewTabItem}
        onRemoveStale={handleRemoveStaleNewTabItem}
        theme={theme}
        compact={compact}
      />

      <SettingsSection title="Behavior">
        <SettingsCard>
          <SettingsSwitch
            label="Manage composer pills"
            hint="Apply custom visibility and left-to-right ordering above every agent composer."
            value={snap.config.enabled}
            onValueChange={(enabled) => {
              void store.updateConfig((current) => ({ ...current, enabled }));
            }}
          />
          <SettingsSwitch
            label="Hide newly discovered plugin pills"
            hint="Automatically hide pills from newly installed plugins until you enable them here."
            value={snap.config.hideNewByDefault}
            disabled={!snap.config.enabled}
            onValueChange={(hideNewByDefault) => {
              void store.updateConfig((current) => ({ ...current, hideNewByDefault }));
            }}
          />
          <SettingsSwitch
            label="Manage new tab menu (+)"
            hint="Apply custom visibility and ordering to items above Terminal profiles in both the + New tab menu and the New tab page."
            value={tabMenuConfig.enabled}
            onValueChange={(enabled) => {
              void store.updateConfig((current) => ({
                ...current,
                newTabMenu: { ...current.newTabMenu, enabled },
              }));
            }}
          />
          <SettingsSwitch
            label="Hide newly discovered tab menu plugins"
            hint="Automatically hide workspace panels from newly installed plugins in the + menu until you enable them here."
            value={tabMenuConfig.hideNewByDefault}
            disabled={!tabMenuConfig.enabled}
            onValueChange={(hideNewByDefault) => {
              void store.updateConfig((current) => ({
                ...current,
                newTabMenu: { ...current.newTabMenu, hideNewByDefault },
              }));
            }}
          />
        </SettingsCard>
      </SettingsSection>

      {activeSlide ? (
        <SettingsSection title="Preview">
          <View
            style={{
              borderRadius: 14,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                width: "100%",
                aspectRatio: 16 / 9,
                backgroundColor: colors.surface0,
              }}
            >
              <Image
                source={{ uri: activeSlide.uri }}
                resizeMode="contain"
                style={{ width: "100%", height: "100%" }}
                accessibilityLabel={activeSlide.title}
              />
            </View>
            <View
              style={{
                padding: compact ? 12 : 14,
                gap: 10,
                borderTopWidth: 1,
                borderTopColor: colors.border,
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {media.map((slide, idx) => {
                    const active = idx === safeIndex;
                    return (
                      <Pressable
                        key={slide.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Show ${slide.title}`}
                        onPress={() => setSelectedIdx(idx)}
                        style={({ pressed }) => ({
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: active ? colors.accent : colors.border,
                          backgroundColor: active ? colors.accent : colors.surface2,
                          opacity: pressed ? 0.8 : 1,
                        })}
                      >
                        <Text
                          style={{
                            fontSize: smFont,
                            fontWeight: "600",
                            color: active ? colors.accentForeground : colors.foregroundMuted,
                          }}
                        >
                          {slide.title}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {media.length > 1 ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Previous preview image"
                      onPress={() => stepSlide(-1)}
                      style={({ pressed }) => ({
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface2,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Icon name="ChevronLeft" size={14} color={colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Next preview image"
                      onPress={() => stepSlide(1)}
                      style={({ pressed }) => ({
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface2,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Icon name="ChevronRight" size={14} color={colors.foreground} />
                    </Pressable>
                  </View>
                ) : null}
              </View>
              <Text style={{ fontSize: smFont + 0.5, lineHeight: 18, color: colors.foregroundMuted }}>
                {activeSlide.caption}
              </Text>
            </View>
          </View>
        </SettingsSection>
      ) : null}

      <SettingsSection title="Works everywhere">
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {COVERAGE_BADGES.map((item) => (
            <View
              key={item.label}
              style={{
                flexGrow: 1,
                minWidth: compact ? 140 : 170,
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface1,
                gap: 2,
              }}
            >
              <Text style={{ fontSize: smFont + 1, fontWeight: "600", color: colors.foreground }}>
                {item.label}
              </Text>
              <Text style={{ fontSize: smFont, color: colors.foregroundMuted }}>{item.detail}</Text>
            </View>
          ))}
        </View>
      </SettingsSection>

      {assetsQuery.data?.overview ? (
        <SettingsSection title="Overview">
          <SettingsCard>
            <View style={{ padding: compact ? 12 : 16 }}>
              <Markdown>{assetsQuery.data.overview}</Markdown>
            </View>
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </ScrollView>
  );
}
