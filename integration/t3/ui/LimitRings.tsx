import { useLayoutEffect, useRef, useState } from "react";
import { Sheet } from "./cardParts";
import { LimitRows, type Quota } from "./ContextCards";
import { duration } from "./format";
import { HoverCard } from "./HoverCard";
import { LimitRing } from "./LimitRing";
import { focusRing, muted, rule } from "./styles";
import { ProviderIcon, watchSize, type ProviderKind } from "./t3Parts";

export type ProviderLimits = { id: string; name: string; driver: ProviderKind; own: boolean; items: readonly Quota[];
  // place: what tells it from another account of the same provider. where: every machine signed in to it.
  place?: string | undefined; where?: string | undefined };

export const tightest = (items: readonly Quota[], kind: NonNullable<Quota["kind"]>) =>
  items.filter(item => item.kind === kind && !item.otherModel).toSorted((a, b) => a.left - b.left)[0];
// The limit that runs longest. A provider without a week has a month at most.
export const weekOf = (items: readonly Quota[]) => tightest(items, "weekly") ?? tightest(items, "monthly");
const named = { session: "5h", weekly: "week", monthly: "month", other: "" } as const;

// This thread's provider shows its session and its week, any other its week.
const ringsOf = ({ own, items }: Pick<ProviderLimits, "own" | "items">) =>
  [own ? tightest(items, "session") : undefined, weekOf(items)].filter(item => item !== undefined);

// Accounts of one provider stand together behind one logo.
const leads = (providers: readonly Pick<ProviderLimits, "driver">[], i: number) => providers[i]?.driver !== providers[i - 1]?.driver;

// What fits beside T3's own controls, the roomiest first: names on second accounts, logos beside the rings, logos behind
// the numbers, or this thread's provider alone.
export function layoutFor(width: number, providers: readonly Pick<ProviderLimits, "own" | "items" | "driver" | "place">[], busy = false) {
  if (busy) return "own";
  const sum = (each: (p: (typeof providers)[number], i: number) => number) => providers.reduce((all, p, i) => all + each(p, i), 0);
  const beside = 350 + sum((p, i) => p.own ? 34 + ringsOf(p).length * 64 : leads(providers, i) ? 62 : 40);
  if (providers.some(p => p.place) && width >= beside + sum(p => p.place ? Math.min(80, p.place.length * 7) + 4 : 0)) return "named";
  if (width >= beside) return "beside";
  return width >= 290 + sum(p => ringsOf(p).length * 30) ? "behind" : "own";
}

// The provider limits in the free space of the message box's bottom row. busy: an open request puts wide buttons there.
export function LimitRings({ providers, used, now, busy = false, open }: {
  providers: readonly ProviderLimits[]; used: boolean; now: number; busy?: boolean; open: () => void;
}) {
  const place = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const any = providers.length > 0;
  useLayoutEffect(() => {
    const row = place.current?.parentElement;
    if (!row) return;
    const read = () => setWidth(row.clientWidth);
    read();
    return watchSize(row, read);
  }, [any]);
  if (!any) return null;
  // Where this thread's provider has no limits, the first one stands in for it.
  const alone = providers.find(p => p.own) ?? providers[0];
  const layout = layoutFor(width, providers, busy), hidden = layout === "own" ? providers.filter(p => p !== alone) : [];
  const shown = providers.filter(p => !hidden.includes(p)), beside = layout === "named" || layout === "beside";
  return <div ref={place} data-askerdo-limits-row={layout} className={"flex shrink-0 items-center " + (beside ? "gap-1.5" : "gap-0.5")}>
    {width > 0 && shown.map((p, i) =>
      <Provider key={p.id} provider={p} beside={beside} lead={leads(shown, i)} named={layout === "named"} more={hidden} used={used} now={now} open={open} />)}
  </div>;
}

function Provider({ provider, beside, lead, named: labelled, more, used, now, open }: {
  provider: ProviderLimits; beside: boolean; lead: boolean; named: boolean; more: readonly ProviderLimits[]; used: boolean; now: number; open: () => void;
}) {
  const { items, own, name, driver, place, where } = provider;
  const rings = ringsOf(provider);
  const said = rings.map(item => item.label + " " + (used ? 100 - item.left + "% used" : item.left + "% left")).join(", ");
  const checked = Math.min(...items.flatMap(item => item.checked ?? []));
  const read = !Number.isFinite(checked) ? undefined : now - checked < 60_000 ? "Read just now" : "Read " + duration(now - checked) + " ago";
  return <HoverCard card={<Sheet topic="Limits" lead={<Logo driver={driver} name={name} className="size-4" />} title={name + " limits"} aside={read}>
    {where && <p className={muted}>{own && "This thread's account. "}{where}</p>}
    <LimitRows items={items} used={used} now={now} first />
    {more.map(p => <LimitRows key={p.id} items={p.items.filter(item => item === weekOf(p.items))} used={used} now={now} provider={{ driver: p.driver, name: p.name, place: p.place }} />)}
    {/* The ring itself is the way in for the keyboard. */}
    <button type="button" tabIndex={-1} onClick={open} className={rule + " block w-full text-start font-medium underline-offset-2 hover:underline"}>Open T3's Usage page</button>
  </Sheet>}>
    <button type="button" data-askerdo-provider-limits={driver} onClick={open} aria-label={name + " limits" + (place ? " on " + place : "") + ": " + said + ". Opens T3's Usage page"}
      className={"inline-flex min-h-8 items-center rounded-lg hover:bg-foreground/5 " + (beside ? "gap-1.5 px-1.5 " : "gap-1 px-0.5 ") + focusRing}>
      {beside && lead && <Logo driver={driver} name={name} className="size-4" />}
      {rings.map((item, i) => <span key={i} className="inline-flex items-center gap-1">
        <LimitRing value={used ? 100 - item.left : item.left} low={item.left <= 10}
          old={!!item.resets[0] && item.resets[0].at <= now} logo={!beside && <Logo driver={driver} name={name} className="size-5" />} />
        {beside && own && <span className={"text-xs " + muted}>{named[item.kind ?? "other"]}</span>}
      </span>)}
      {labelled && place && <bdi className={"max-w-20 truncate text-xs " + muted}>{place}</bdi>}
    </button>
  </HoverCard>;
}

const Logo = ({ driver, name, className }: { driver: ProviderKind; name: string; className: string }) =>
  <ProviderIcon driverKind={driver} displayName={name} showBadge={false} iconClassName={className} />;
