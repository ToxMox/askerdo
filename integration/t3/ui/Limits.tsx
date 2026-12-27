import { LimitRows, QuotaChip } from "./ContextCards";
import { LimitRings, tightest, weekOf, type ProviderLimits } from "./LimitRings";
import { quotasOf, windowsOf } from "./quotas";
import { accountsOf, limitsOf, providerName, useAccountSources, useShowsUsed, type ChatLimits } from "./t3Data";
import { useMinute } from "./t3Parts";

// Follow the same account, hub and HTTP source selection as T3's details pane.
// Avoid mounting a second copy of its dialog, access prompts and heading IDs.
// compact: the rows inside the band's context card.
export function Limits({ compact = false, ...input }: ChatLimits & { compact?: boolean }) {
  const now = useMinute(), used = useShowsUsed();
  const items = quotasOf(input, now), { notice } = limitsOf(input, now);
  if (compact) {
    const own = input.providers.find(p => p.instanceId === input.providerInstanceId);
    return <LimitRows items={items} used={used} now={now} provider={own && { driver: own.driver, name: providerName(own) }} />;
  }
  if (!items.length) return <p className="text-muted-foreground">{notice ?? "No provider limits reported"}</p>;
  return <div className="space-y-1">
    {items.map((item, i) => <QuotaChip key={i} item={item} used={used} now={now} />)}
  </div>;
}

// This thread's account first, then its provider's other accounts, then every other provider's, from every machine.
export function accountRings(input: ChatLimits, all: ReturnType<typeof useAccountSources>, environment: string, now: number): ProviderLimits[] {
  const { providers, sources, providerInstanceId } = input, rings: ProviderLimits[] = [];
  const accounts = accountsOf(all, environment, providerInstanceId), mine = accounts.find(a => a.own);
  const where = (machines: readonly string[]) => all.size > 1 && machines.length ? "Signed in on " + machines.join(", ") : undefined;
  const own = providers.find(p => p.instanceId === providerInstanceId);
  if (own) rings.push({ id: "own", name: providerName(own), driver: own.driver, own: true, where: where(mine?.machines ?? []), items: quotasOf(input, now, mine?.limits) });
  // A hub's pool counts its accounts already.
  const pooled = !!own && limitsOf(input, now).resolved?.kind === "pool";
  for (const a of accounts) {
    if (a.own || (pooled && a.driver === own.driver && !a.machines.length)) continue;
    rings.push({ id: a.key, name: a.name, driver: a.driver, own: false, place: a.machines[0] ?? a.sourceLabel ?? a.name, where: where(a.machines), items: windowsOf(a.limits, null, now) });
  }
  // Entries of this machine with a quota read from another source and no login of their own.
  for (const p of providers) {
    const other = { providers, sources, providerInstanceId: p.instanceId, model: null };
    if (p.enabled && p !== own && !p.usageLimits?.windows.length && limitsOf(other, now).quotas.length)
      rings.push({ id: "quota " + p.instanceId, name: providerName(p), driver: p.driver, own: false, place: providerName(p), items: quotasOf(other, now) });
  }
  const shown = rings.filter(r => weekOf(r.items) || (r.own && tightest(r.items, "session")));
  const order = [...new Set(shown.map(r => r.driver))];
  return shown.toSorted((a, b) => order.indexOf(a.driver) - order.indexOf(b.driver)).map(r => {
    const peers = shown.filter(o => o !== r && o.driver === r.driver);
    // A lone account needs no name. Two on one machine go by their own names.
    return { ...r, place: r.own || !peers.length ? undefined : peers.some(o => o.place === r.place) ? r.name : r.place };
  });
}

export function RowLimits({ busy, open, environment, ...input }: ChatLimits & { busy: boolean; open: () => void; environment: string }) {
  const now = useMinute(), used = useShowsUsed(), all = useAccountSources();
  return <LimitRings providers={accountRings(input, all, environment, now)} used={used} now={now} busy={busy} open={open} />;
}
