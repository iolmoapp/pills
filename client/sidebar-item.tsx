import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";

export const PILLS_SCREEN_ID = "pillsly";

/** Monochrome stacked-capsule mark matching assets/icon.png, drawn in the host surface colour. */
export const PILLS_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6.5" rx="3.25"/><circle cx="16.25" cy="7.25" r="1.4" fill="currentColor" stroke="none"/><rect x="3" y="13.5" width="18" height="6.5" rx="3.25"/><circle cx="7.75" cy="16.75" r="1.4" fill="currentColor" stroke="none"/></svg>';

export function PillsSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon={{ svg: PILLS_ICON_SVG }}
      active={currentScreen?.screenId === PILLS_SCREEN_ID}
      onPress={() => openScreen({ screenId: PILLS_SCREEN_ID })}
    />
  );
}
