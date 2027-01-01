import { sys } from "./system.ts";

export const SETTINGS_COMMAND = sys.run + " run login --next /settings";
export const BOARD_COMMAND = sys.run + " run login --next /";
export const NOTIFY_COMMAND = sys.run + " run login --next /notifications";

// Supplied only by the host after it has verified this pane talks to the
// user's real board. The pane never derives, guesses or discovers an origin.
// `page` signs in once and lands on the page the press named. Nothing keeps it.
// `pc` is where this PC takes keys, which the Notifications page reads from the address's fragment.
export type SettingsBoard = { kind: "real" | "configured"; origin: string; page?: string; pc?: string };
type Place = { id?: string | undefined; path?: string | undefined };

// Only the host's saved-board receipt allows non-loopback HTTP.
export function rootOrigin(origin: unknown, configured = false) {
  if (typeof origin !== "string" || origin.length > 2048) return;
  let url: URL;
  try { url = new URL(origin); } catch { return; }
  if (url.username || url.password || url.origin !== origin) return;
  if (url.protocol !== "https:" && !(url.protocol === "http:" &&
      (configured || ["127.0.0.1", "[::1]"].includes(url.hostname)))) return;
  return url;
}

const signedIn = (page: unknown): page is string => typeof page === "string" && /^\/login\/[\w-]{16,256}$/.test(page);

// The helper's reply to one press for the board's address.
export function settingsBoard(receipt: any): SettingsBoard | undefined {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return;
  const { origin, configured, page, pc, ...rest } = receipt;
  if (Object.keys(rest).length || (configured !== undefined && configured !== true) || (page !== undefined && !signedIn(page)) ||
      (pc !== undefined && !(typeof pc === "string" && /^\d{1,5}\.[0-9a-f]{32}$/.test(pc)))) return;
  const url = rootOrigin(origin, configured);
  return url && { kind: configured ? "configured" : "real", origin: url.origin, ...(page && { page }), ...(pc && { pc }) };
}

// Any record's page: from the path the helper sent, else from the record's number.
export function pagePath(to: Place) {
  if (to.path && to.path.length <= 512 && /^\/(?!\/)[\w./%?=&-]*(?:#[\w-]+)?$/.test(to.path)) return to.path;
  if (to.id && /^(?:(?:TR|T|WS|K)-|Q)[1-9]\d{0,8}(?:\.\d{1,4})?$/.test(to.id))
    return (to.id.startsWith("WS-") ? "/ws/" : "/r/") + encodeURIComponent(to.id);
}

// The one place that turns a page into an address: already signed in when the helper could, else the plain page.
export function pageHref(board: SettingsBoard | undefined, to: Place) {
  const url = board && ["real", "configured"].includes(board.kind) && rootOrigin(board.origin, board.kind === "configured");
  const path = pagePath(to);
  if (url && path) return url.origin + (signedIn(board.page) ? board.page : path) + (board.pc ? "#pc=" + board.pc : "");
}

// The board's settings page, opened on this chat's track when it has one.
export const settingsPath = (track?: string) =>
  "/settings" + (track && /^TR-[1-9]\d{0,8}$/.test(track) ? "?scope=track&record=" + track : "");
