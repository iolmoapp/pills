import type { PluginClientContext } from "@getpaseo/plugin/client";
import { getPillsHub } from "./client/hub";
import { installComposerPillController } from "./client/pill-controller";
import { PillsSettingsScreen } from "./client/settings-screen";
import { PILLS_ICON_SVG, PILLS_SCREEN_ID, PillsSidebarItem } from "./client/sidebar-item";
import { createPillsStore } from "./client/store";
import { installWebPillSync } from "./client/web";
import { getListingAssetsRpc } from "./shared/contracts";

export default function contribute(client: PluginClientContext) {
  const cleanups: Array<() => void> = [];
  const store = createPillsStore(client);
  cleanups.push(() => store.dispose());

  // Preload Pillsly icon so Settings -> Plugins replaces the placeholder "P" tile immediately.
  void client
    .rpc(getListingAssetsRpc, {})
    .then((assets) => {
      if (assets.iconUri) getPillsHub().setIconUri(assets.iconUri);
    })
    .catch(() => undefined);

  const stopController = installComposerPillController();
  if (stopController) {
    cleanups.push(stopController);
  }

  cleanups.push(installWebPillSync(store));

  cleanups.push(
    client.addScreen({
      id: PILLS_SCREEN_ID,
      title: "Pillsly",
      Component: PillsSettingsScreen,
    }),
  );

  cleanups.push(
    client.addSidebarHeaderItem({
      id: PILLS_SCREEN_ID,
      title: "Pillsly",
      Component: PillsSidebarItem,
    }),
  );

  cleanups.push(
    client.addSettingsScreen({
      id: PILLS_SCREEN_ID,
      title: "Pillsly",
      icon: { svg: PILLS_ICON_SVG },
      Component: PillsSettingsScreen,
    }),
  );

  cleanups.push(
    client.addCommandCenterItem({
      id: "pillsly-settings",
      title: "Pillsly: Manage composer pills & new tab menu",
      icon: { svg: PILLS_ICON_SVG },
      keywords: ["pillsly", "pills", "composer", "new tab", "menu", "hide", "order", "reorder", "toolbar"],
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: PILLS_SCREEN_ID });
      },
    }),
  );

  cleanups.push(
    client.addSlashCommand({
      name: "pillsly",
      description: "Open Pillsly settings to hide or reorder composer pills and + New tab menu items",
      argumentHint: "",
      context: "agent",
      onSubmit({ openScreen }) {
        openScreen({ screenId: PILLS_SCREEN_ID });
      },
    }),
  );

  return () => {
    for (let i = cleanups.length - 1; i >= 0; i -= 1) {
      cleanups[i]!();
    }
  };
}
