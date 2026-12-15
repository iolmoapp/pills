import type { PluginClientContext } from "@getpaseo/plugin/client";
import { getPillsHub } from "./client/hub";
import { installComposerPillController } from "./client/pill-controller";
import { PillsSettingsScreen } from "./client/settings-screen";
import { createPillsStore } from "./client/store";
import { installWebPillSync } from "./client/web";
import { getListingAssetsRpc } from "./shared/contracts";

export default function contribute(client: PluginClientContext) {
  const cleanups: Array<() => void> = [];
  const store = createPillsStore(client);
  cleanups.push(() => store.dispose());

  // Preload Pills icon so Settings -> Plugins replaces the placeholder "P" tile immediately.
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
    client.addSettingsScreen({
      id: "pills",
      title: "Pills",
      icon: "SlidersHorizontal",
      Component: PillsSettingsScreen,
    }),
  );

  cleanups.push(
    client.addCommandCenterItem({
      id: "pills-settings",
      title: "Pills: Manage composer pills",
      icon: "SlidersHorizontal",
      keywords: ["pills", "composer", "hide", "order", "reorder", "toolbar"],
      context: "global",
      onSelect({ openSettings }) {
        openSettings("pills");
      },
    }),
  );

  cleanups.push(
    client.addSlashCommand({
      name: "pills",
      description: "Open Pills settings to hide or reorder composer pills",
      argumentHint: "",
      context: "agent",
      onSubmit({ openSettings }) {
        openSettings("pills");
      },
    }),
  );

  return () => {
    for (let i = cleanups.length - 1; i >= 0; i -= 1) {
      cleanups[i]!();
    }
  };
}
