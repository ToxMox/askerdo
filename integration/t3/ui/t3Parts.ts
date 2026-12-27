// What AskerDo draws with that is T3's, under AskerDo's names. t3Data.ts holds what it reads and asks for, and
// t3Start.ts what runs before T3's screens. No other module here imports from T3.
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "~/hooks/useResizableWidth";
import { useNowMinute } from "~/hooks/useNowMinute";
import * as Schema from "effect/Schema";
import type { CSSProperties, ReactNode } from "react";
import { toastManager } from "../ui/toast";

export { Button } from "../ui/button";
export { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
export { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
export { ProjectFavicon as ProjectIcon, type ProjectFaviconProject as T3Project } from "../ProjectFavicon";
export { ProjectMonogram as ProjectLetter } from "../ProjectMonogram";
export { deriveProjectIdentity as letterOf } from "~/projectIdentity";
export { ProviderInstanceIcon as ProviderIcon } from "../chat/ProviderInstanceIcon";
export { T3Wordmark as T3Logo } from "../T3Wordmark";
export type ProviderKind = ProviderDriverKind;
// A thread can stand in a window of its own, so nothing here reads the page's globals.
export { isElementOfAnyWindow as isElement, useOwnerWindow as useWindow } from "~/lib/ownerWindow";
export { observeResize as watchSize } from "~/lib/observeResize";
// Where a card or list opens: the window that shows its trigger.
export { usePortalContainer as usePopupHome } from "../ui/portal-container";
export { useProjects as useProjectList } from "~/state/entities";

export const providerKind = (name: string) => ProviderDriverKind.make(name);
// The time in whole minutes, so a card redraws once a minute.
export const useMinute = () => Date.parse(useNowMinute() + ":00Z");
// T3's own drag and memory for a side panel's width. Forgotten, it follows the usual width again.
export function useDragWidth(options: Parameters<typeof useResizableWidth>[0]) {
  const { width, setWidth, handlers } = useResizableWidth(options);
  const forget = () => writeLocalStorageValue(options.storageKey, null, null, Schema.Null);
  return { width, setWidth, forget, handlers, style: { [RESIZABLE_WIDTH_PROPERTY]: width + "px" } as CSSProperties };
}
// T3's own notice, in the thread it names or in all of them. The answer closes it.
export function toast(ref: ScopedThreadRef | null, type: "info" | "success" | "warning" | "error" | "loading", title: string,
  // One with an id already on screen takes the new words. One that loads stays until it is closed.
  more: { id?: string; description?: ReactNode; timeout?: number; onClose?: () => void } = {}) {
  const id = toastManager.add({ type, title, ...more, data: { threadRef: ref } } as Parameters<typeof toastManager.add>[0]);
  return () => toastManager.close(id);
}
