import { AlarmClock, ArrowRight, CheckCheck, Clock3, Gauge, Layers3, TimerReset } from "lucide-react";
import type { ReactNode } from "react";
import { ProviderIcon, type ProviderKind } from "./t3Parts";
import { Card, Fact, Row, Sheet } from "./cardParts";
import { age, clock, duration, formatNumber, percent } from "./format";
import { HoverCard } from "./HoverCard";
import { amber, sky, violet } from "./palette";
import { contextReading, workCount, type Boundary, type Context } from "./session";
import { modelName, type Session } from "./sessionState";
import { Meter } from "./SharedParts";
import { icon, lane, muted, pressable, rule } from "./styles";
import { lateWords, markWords, nextStep, type Timing, type TimingPlan } from "./timing";

export type Quota = { label: string; left: number; kind?: "session" | "weekly" | "monthly" | "other"; otherModel?: boolean; pace: number | null; source: string;
  resets: { at: number; restores?: number }[]; pool?: boolean; checked?: number;
  credit?: { availableCount: number; nextExpiresAt?: string | undefined;
    options?: readonly { label: string; availableCount: number; expiresAt?: string | undefined }[] | undefined } | undefined };

export function CompactionFacts({ entry, brief = false }: { entry: Boundary; brief?: boolean }) {
  const { before, after, when, work } = entry;
  const elapsed = age(when);
  const time = when != null && <span className={"text-xs " + muted}>{brief && elapsed ? elapsed + " ago" : clock(when)}</span>;
  if (entry.unconfirmed) return <div className="space-y-1.5 text-xs tabular-nums" data-askerdo-boundary="" data-askerdo-unconfirmed="">
    <div className={lane}>
      <span className="inline-flex items-center gap-1.5 font-medium">
        <Layers3 className={icon + " " + violet} />Compaction unconfirmed
      </span>
      {time}
    </div>
    <p className={muted}>{entry.conflictingTimes ?
      "The compaction time falls outside the recorded Codex turn. Saved history can’t confirm whether it finished." :
      "This event and the end of the Codex turn have the same timestamp. T3 can mark an unfinished compaction complete when a turn ends."}</p>
  </div>;
  const measured = before != null && after != null;
  const hasReading = before != null || after != null;
  const delta = measured ? before - after : null;
  const ms = entry.duration;
  const timing = ms != null ? (ms < 1000 ? "<1s" : ms < 60000 ? Math.round(ms / 1000) + "s" : duration(ms)) : null;
  const later = work ? workCount(work) : null;
  return <div className="space-y-1.5 text-xs tabular-nums" data-askerdo-boundary="">
    <div className={lane}>
      <span className={"inline-flex items-center gap-1.5 font-medium " + violet}>
        <Layers3 className={icon} />{brief ? "Latest compaction" : "Compaction"}
      </span>
      {time}
    </div>
    {hasReading && <div className={lane}>
      <span className="inline-flex flex-wrap items-center gap-1.5">
        {before != null && <span>{!measured && "Before "}{formatNumber(before)}</span>}
        {measured && <ArrowRight className={icon + " " + muted} aria-label="to" />}
        {after != null && <span>{!measured && "After "}{formatNumber(after)}</span>} tokens
      </span>
      {delta != null && before != null && before > 0 && delta > 0 && <span className={sky.ink}>
        {Math.round(delta / before * 100)}% smaller
      </span>}
    </div>}
    {!brief && measured && before > 0 && after <= before && <Meter value={percent(after, before)} />}
    {!brief && !hasReading && <p className={muted}>Token counts unavailable</p>}
    {later != null && later > 0 ? <>
      <div className={lane}>
        <span className={"inline-flex items-center gap-1.5 " + sky.ink}>
          <CheckCheck className={icon} />Work continued in this run
        </span>
        {!brief && timing && <span className={muted}>Took {timing}</span>}
      </div>
      {work && !brief && <p className={"text-xs " + muted}>
        {[[work.commands, "command"], [work.edits, "file change"], [work.tools, "tool call"]]
          .filter(([n]) => n).map(([n, name]) => n + " " + name + (n === 1 ? "" : "s")).join(" · ")}
      </p>}
    </> : <p className={muted}>{work ? "No later work visible in this run" : "Run identity unavailable"}</p>}
  </div>;
}

// The reminder beside how full the thread is. It turns amber only once a mark is reached.
function TimingReminder({ timing, plan }: { timing: Timing; plan: TimingPlan | null | undefined }) {
  const { phase, shared } = timing, due = phase === "window" || phase === "wrap";
  const mark = (key: "window" | "wrap") => markWords(timing[key], timing) ?? (plan?.mode === "percent" ? plan[key] + "% of the limit" : "Not known yet");
  return <div className={rule} data-askerdo-timing={timing.waiting ? "waiting" : phase}>
    <p className={"flex items-center gap-1.5 font-medium " + (due ? amber : violet)}>
      <AlarmClock aria-hidden="true" className={icon} />{shared === "checkpoint" ? "Checkpoint reminder" : "Reminder to hand off"}</p>
    {!timing.waiting && <><Fact label="First">{mark("window")}</Fact><Fact label="Second">{mark("wrap")}</Fact></>}
    <p className={"leading-snug " + (due ? amber : muted)}>{nextStep(timing)}{phase === "before" && timing.conflict && " " + lateWords(timing)}</p>
  </div>;
}

const tokens = (n: number) => n < 1000 ? formatNumber(n) : n < 999500 ? Math.round(n / 1000) + "k" : +(n / 1e6).toFixed(1) + "M";

// How full the chat is, counted toward the point where it compacts by itself.
// Without that point the model's whole window stands in for it.
export function fullness(context: Context | null | undefined) {
  const { target, capacity } = contextReading(context);
  const top = target && (!capacity || target <= capacity) ? target : capacity;
  return { top, compacts: top !== null && top === target, pct: context && top ? Math.round(percent(context.usedTokens, top)) : null };
}

// No warnings here: a chat that compacts by itself needs nothing from the user.
export function ContextCard({ data, plan, limits }: { data: Session; plan?: TimingPlan | null | undefined; limits?: ReactNode }) {
  const { context: c, activity, compacting, timing } = data;
  const local = timing && (timing.phase !== "off" || timing.waiting) ? <TimingReminder timing={timing} plan={plan} /> : null;
  const { top, compacts, pct } = fullness(c);
  const { capacity } = contextReading(c);
  const updated = c?.updatedAt ? age(Date.parse(c.updatedAt)) : null;
  const latest = activity?.latest, count = activity?.compactions ?? 0;
  const when = age(latest?.when);
  return <Sheet topic="Context" title="This thread's context" sub={modelName(data)}
    aside={compacting ? "Compacting" : pct !== null ? pct + "% full" : undefined}>
    {c ? <div className="space-y-1.5">
      {pct !== null && <Meter value={pct} />}
      <Fact label="Used">{tokens(c.usedTokens)} tokens</Fact>
      {top !== null && <Fact label={compacts ? "Compacts by itself at" : "Model's limit"}>{tokens(top)}</Fact>}
      {compacts && capacity !== null && capacity !== top && <Fact label="Model's limit">{tokens(capacity)}</Fact>}
      {updated && <Fact label="Reading from">{updated} ago</Fact>}
    </div> : <p className={muted}>No reading yet. It arrives with the next reply.</p>}
    <p className={muted}>{compacting ? "It is making a summary now and then carries on. Your messages wait until it is done." :
      compacts ? "When it is full, the thread sums itself up and carries on. There is nothing for you to do." :
      "The provider has not said when this thread compacts."}</p>
    {activity && <div className={rule}>
      <Fact label={activity.partial ? "Compactions in the loaded part" : "Compactions so far"}>{count}</Fact>
      {!!activity.unconfirmedCompactions && <Fact label="Not confirmed">{activity.unconfirmedCompactions}</Fact>}
      {latest && !latest.unconfirmed && (when || latest.before != null) && <Fact label="Last one">{[
        when && when + " ago", latest.before != null && latest.after != null && tokens(latest.before) + " to " + tokens(latest.after)].filter(Boolean).join(", ")}</Fact>}
    </div>}
    {local}
    {limits}
  </Sheet>;
}

const shareOf = (left: number, used: boolean) => used ? 100 - left + "% used" : left + "% left";
const quota = ({ left, resets }: Quota, now: number) => {
  const first = resets[0];
  return { low: left <= 10, first, due: !!first && first.at <= now };
};

// Every provider limit with its reset, for the band's context card.
export function LimitRows({ items, used, now, provider, first: top = false }: {
  // first: the card's own title names the provider.
  first?: boolean;
  items: readonly Quota[]; used: boolean; now: number; provider?: { driver: ProviderKind; name: string; place?: string | undefined } | undefined;
}) {
  if (!items.length) return null;
  return <div className={(top ? "" : rule + " ") + "space-y-2"} data-askerdo-limits="">
    {!top && <p className={"flex items-center gap-1.5 " + muted}>
      {provider && <ProviderIcon driverKind={provider.driver} displayName={provider.name} size="compact" showBadge={false} />}
      {provider ? provider.name + " limits" + (provider.place ? " on " + provider.place : "") : "Provider limits"}</p>}
    {items.map((item, i) => {
      const { low, first, due } = quota(item, now);
      const { credit, left, pace } = item;
      const fast = pace !== null && !due && left - pace < -5;
      const expires = credit?.nextExpiresAt ? Date.parse(credit.nextExpiresAt) : 0;
      return <div key={i} className="space-y-1 tabular-nums">
        <div className="flex items-baseline justify-between gap-3">
          <bdi className="min-w-0 truncate font-medium">{item.label}</bdi>
          <span className={"shrink-0 font-medium " + (low ? amber : "")}>{shareOf(left, used)}</span>
        </div>
        <Meter value={used ? 100 - left : left} tone="allowance" warn={low} mark={pace === null || due ? null : used ? 100 - pace : pace} />
        <div className={"flex flex-wrap justify-between gap-x-3 text-xs " + muted}>
          <span>{!first ? "No reset time given" : due ? "Reset due, waiting for a new reading" :
            "Resets in " + duration(first.at - now) + ", " + clock(first.at)}</span>
          {fast && <span className={amber}>Going faster than it refills</span>}
        </div>
        {!!credit?.availableCount && <p className="text-xs">{credit.availableCount} saved {credit.availableCount === 1 ? "reset" : "resets"} to use
          {expires > now && <span className={muted}>, next one runs out {clock(expires)}</span>}</p>}
      </div>;
    })}
  </div>;
}

// used: the user's T3 setting, so every limit counts the same way.
function QuotaCard({ item, used, now }: { item: Quota; used: boolean; now: number }) {
  const { label, left, pace, source, credit, checked } = item, { low } = quota(item, now);
  const gap = pace == null ? null : left - pace;
  const first = item.resets[0];
  const expires = credit?.nextExpiresAt && Date.parse(credit.nextExpiresAt);
  const due = first && first.at <= now;
  return <Card glyph={Gauge} topic={item.pool ? "Provider pool" : "Provider allowance"} label={label}
    badge={shareOf(left, used)} warn={low}>
    <div className="space-y-2">
      {pace != null && !due && <p className={muted}>{used ? item.pool ? "Average time gone" : "Time gone" : item.pool ? "Average time left" : "Time left"} {used ? 100 - pace : pace}%</p>}
      <Meter tone="allowance" value={used ? 100 - left : left} warn={low} mark={due || pace == null ? null : used ? 100 - pace : pace} />
      {gap != null && !due && <p className={gap < -5 ? amber : gap > 5 ? sky.ink : muted}>
        {Math.abs(gap) <= 5 ? "Close to even pace" : Math.abs(gap) + " points " +
          (gap < 0 ? "over" : "under") + " an even usage pace"}</p>}
    </div>
    <div className={rule}>
      {!first ? <Row glyph={Clock3} label="Reset">Not reported</Row> : due ?
        <Row glyph={Clock3} label="Reset due">Waiting for a fresh reading</Row> : <>
        <Row glyph={AlarmClock} label={item.pool ? "Next refill" : "Resets in"}>{duration(first.at - now)}
          {first.restores != null && first.restores > 0 && " · +" + first.restores + "%"}</Row>
        <div className={"text-end " + muted}>{clock(first.at)}</div>
        {item.resets.slice(1, 3).map((reset, i) => <div key={i} className={lane + " " + muted}>
          <span>{clock(reset.at)}</span>{!!reset.restores && <span>+{reset.restores}%</span>}
        </div>)}
      </>}
    </div>
    {credit && credit.availableCount > 0 && <div className="space-y-1 rounded-lg bg-violet-500/10 p-2.5">
      <Row glyph={TimerReset} tone={violet} label="Banked resets">{credit.availableCount}</Row>
      {credit.options?.filter(opt => opt.availableCount > 0).map((opt, i) =>
        <div key={i} className={lane}><bdi>{opt.label} ×{opt.availableCount}</bdi>
          {opt.expiresAt && <span>Expires {clock(Date.parse(opt.expiresAt))}</span>}</div>)}
      {!!expires && !credit.options?.some(opt => opt.availableCount && opt.expiresAt) &&
        <div>{expires > now ? "Next expires " + clock(expires) : "Expiry reached. Check provider usage."}</div>}
    </div>}
    <div className={lane + " text-xs " + muted}><bdi>{source}</bdi>
      {checked != null && checked <= now && <span>Checked {duration(now - checked)} ago</span>}</div>
  </Card>;
}

export function QuotaChip({ item, used, now }: { item: Quota; used: boolean; now: number }) {
  const pct = used ? 100 - item.left : item.left;
  return <HoverCard card={<QuotaCard item={item} used={used} now={now} />}>
    <span tabIndex={0} className={pressable + " grid w-full grid-cols-[minmax(0,1fr)_minmax(3rem,1fr)_auto] items-center gap-2 px-1 py-1"}>
      <bdi className="truncate">{item.label}</bdi>
      <Meter value={pct} mark={item.pace == null ? null : used ? 100 - item.pace : item.pace} tone="allowance" warn={quota(item, now).low} />
      <span className="tabular-nums">{shareOf(item.left, used)}</span>
    </span>
  </HoverCard>;
}
