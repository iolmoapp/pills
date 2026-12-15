import type { PluginServerContext } from "@getpaseo/plugin/server";
import { getListingAssets } from "./server/assets";
import { getListingAssetsRpc, pillsChangesSub, pillsSettings } from "./shared/contracts";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(pillsSettings);
  const listeners = new Set<(revision: string) => void>();

  const stopSettingsWatch = settings.subscribe((state) => {
    for (const notify of listeners) {
      notify(state.revision);
    }
  });

  server.handle(getListingAssetsRpc, getListingAssets);

  server.handle(pillsChangesSub, (_input, { push, signal }) => {
    const notify = (revision: string) => {
      if (signal.aborted) return;
      void push({ revision }).catch(() => undefined);
    };
    listeners.add(notify);
    const cleanup = () => {
      listeners.delete(notify);
    };
    signal.addEventListener("abort", cleanup, { once: true });
    return cleanup;
  });

  return () => {
    stopSettingsWatch();
    listeners.clear();
  };
}
