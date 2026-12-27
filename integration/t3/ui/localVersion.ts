import { isMac } from "./system.ts";
import type { ServerConfig } from "./t3Data";

export type LocalVersion = { expected: string; observed: string | null };

// The caller passes the config T3 captured for this computer's own live session, never the active
// thread's: a remote or WSL server says nothing about the T3 installed here.
export function localVersion(expected: string, origin: string, platform: string,
  config: Pick<ServerConfig, "environment"> | null): LocalVersion | undefined {
  if (!["t3code://app", "t3code-dev://app"].includes(origin) || !(isMac(platform) || /^win/i.test(platform))) return undefined;
  const environment = config?.environment, own = isMac(platform) ? "darwin" : "windows";
  return { expected, observed: environment?.platform.os === own ? environment.serverVersion || null : null };
}

// Only the controller can verify a running installation. This comparison
// identifies a later Nightly for display and never authorizes a connection.
// Match the controller's numeric release, date and build order, including a
// Nightly series that restarts its counter at a new release.
function nightly(version: string) {
  const parts = /^(\d+)\.(\d+)\.(\d+)-nightly\.(\d{8})\.(\d+)$/.exec(version)?.slice(1);
  return parts?.every(p => p.length <= 9 && String(Number(p)) === p) ? parts.map(Number) : null;
}

function later(a: number[], b: number[]) {
  const i = a.findIndex((part, index) => part !== b[index]);
  return i >= 0 && a[i]! > b[i]!;
}

export function newerNightly(expected: string, observed: string): boolean {
  const base = nightly(expected);
  const next = nightly(observed);
  return !!base && !!next && !later([0, 1, 18, 20261221, 6574], base) && later(next, base);
}

export const versionState = ({ expected, observed }: LocalVersion) =>
  observed === null ? "unconfirmed" : observed === expected ? "matches" :
    newerNightly(expected, observed) ? "newer" : "different";
