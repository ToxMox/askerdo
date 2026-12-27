import { CircleHelp, Clock3, CornerDownRight, Moon, Pause, Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { ProviderIcon, providerKind, T3Logo } from "./t3Parts";
import { Row } from "./cardParts";
import { age, percent } from "./format";
import { Tooltip } from "./HoverCard";
import type { ProjectTrack } from "./project";
import { RecordLink, trackWords } from "./RecordLink";
import { stateColors, type WorkState } from "./stateColors";
import { icon, muted } from "./styles";
import { completed } from "./palette";


const claude = providerKind("claudeAgent");
export function AppLogo({ app }: { app: "T3" | "Claude" }) {
  return app === "Claude" ? <ProviderIcon driverKind={claude} displayName="Claude" size="compact" /> :
    <T3Logo aria-hidden="true" className="h-2.5 w-auto shrink-0" />;
}

export function Progress({ done, total }: { done: number; total: number }) {
  return <span role="img" aria-label={done + " of " + total + " tasks done"} className="flex w-14 shrink-0 flex-col items-end gap-1 text-xs leading-none tabular-nums text-muted-foreground">
    <span>{done} of {total}</span>
    <span className="h-1 w-full overflow-hidden rounded-full bg-foreground/10"><span className={"block h-full rounded-full " + completed} style={{ width: percent(done, total || 1) + "%" }} /></span>
  </span>;
}

function Chip({ tone, glyph: Glyph, children, tip }: { tone: WorkState; glyph: typeof Clock3; children: ReactNode; tip?: string | undefined }) {
  const chip = <span tabIndex={tip ? 0 : undefined} className={"inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 focus-visible:outline-2 " + stateColors[tone].badge}>
    <Glyph aria-hidden="true" className="size-3 shrink-0" /><span className="truncate">{children}</span></span>;
  return tip ? <Tooltip text={tip}>{chip}</Tooltip> : chip;
}

// Why this thread can or cannot take the track, in words the user can act on.
export function pickupReason(t: ProjectTrack, holding: string | undefined) {
  if (t.section === "held") return "This thread already has it.";
  if (t.section === "elsewhere") return (t.running ? (t.running.app === "T3" ? "Another T3 thread" : "A Claude session") + (t.running.pc ? " on " + t.running.pc : "") : "Another thread") +
    " has it, so it cannot be picked up here. Hand it off there first. If that one is gone, ask this thread to run askerdo resume " + t.id + " --take-over.";
  if (holding) return "This thread has " + holding + ". Picking this one up here lets that one go first, with a note of where it stood.";
  return t.section === "parked" ? "Set aside for now. It can still be picked up early." : "Free to pick up. No thread has it.";
}
function readyReason(t: ProjectTrack): string {
  const at = age(t.handoff?.at);
  if (t.woken) return "What it waited for has happened.";
  if (t.state === "new") return "Nobody has started it yet.";
  if (t.handoff) return "Handed off" + (at ? " " + at + " ago" : "") + ", ready to continue.";
  return "Its last thread let it go without a note.";
}

function TrackFacts({ track: t, holding }: { track: ProjectTrack; holding: string | undefined }) {
  const seen = age(t.running?.seenAt), left = age(t.handoff?.at);
  return <>
    <p className={t.goal ? "line-clamp-5 whitespace-pre-line" : muted}><bdi>{t.goal ?? "No goal written yet."}</bdi></p>
    {t.section === "ready" && <p className={muted}>{readyReason(t)}</p>}
    {t.handoff?.focus && <div className="rounded-lg bg-foreground/5 px-2.5 py-2"><p className={"text-xs " + muted}>Left to do next{left && ", " + left + " ago"}</p>
      <bdi className="line-clamp-5">{t.handoff.focus}</bdi></div>}
    {t.parked && <Row glyph={Pause} label="Parked because">{t.parked.reason || "No reason given"}</Row>}
    {t.parked && <Row glyph={Clock3} label="Comes back">{t.parked.wakes ?? "Only when picked up"}</Row>}
    {seen && <Row glyph={Clock3} label="Last heard from">{seen} ago</Row>}
    {t.waitsOnYou?.map((line, i) => <Row key={i} glyph={CircleHelp} label="Needs you" tone={stateColors.needsYou.ink}>{line}</Row>)}
    <p className="border-t border-foreground/10 pt-2">{pickupReason(t, holding)}</p>
  </>;
}

// One track on a line: what it is, the one thing worth knowing now, how far it is.
// `action` is the place for the one thing to do with it, such as picking it up.
export function TrackRow({ track: t, holding, action }: { track: ProjectTrack; holding: string | undefined; action?: ReactNode }) {
  const [state, tone] = trackWords(t as ProjectTrack);
  const quiet = t.running?.quietSince, tasks = t.running?.tasks ?? [];
  const asks = t.questions?.open ?? 0;
  const line = t.section === "elsewhere" ? tasks.length ? <>{tasks[0]!.name}{tasks.length > 1 && " and " + (tasks.length - 1) + " more"}</> : t.running ? "Nothing in hand right now" : t.handoff?.focus :
    t.section === "parked" ? t.parked?.reason || t.goal : t.woken ? readyReason(t) : t.handoff?.focus ?? t.goal ?? (t.state === undefined ? undefined : readyReason(t));
  const chips = <>
    {asks > 0 && <Chip tone="needsYou" glyph={CircleHelp} tip={t.questions!.blocking ? "Work on this track waits for your answer." : "It has a question for you. Work goes on meanwhile."}>{asks} {asks === 1 ? "question" : "questions"}</Chip>}
    {!asks && !!t.waitsOnYou?.length && <Chip tone="needsYou" glyph={CircleHelp} tip={t.waitsOnYou.join("\n")}>Needs you</Chip>}
    {t.onHold && <Chip tone="needsYou" glyph={Pause} tip="You put this track on hold.">On hold</Chip>}
    {t.stalled && <Chip tone="needsYou" glyph={Clock3} tip="Nothing on it has moved for days.">Stalled</Chip>}
    {t.reviewDue && <Chip tone="review" glyph={Undo2} tip="Enough finished work has built up for a review.">Review due</Chip>}

    {quiet !== undefined && <Chip tone="needsYou" glyph={Moon} tip="Nothing has been heard from it since then. Its thread may be closed.">Quiet for {age(quiet) ?? "a moment"}</Chip>}
    {t.running && <span className={"inline-flex min-w-0 items-center gap-1.5 " + muted}><AppLogo app={t.running.app} />
      <span className="truncate">{t.running.app === "Claude" ? "Claude" : <span className="sr-only">T3</span>}{t.running.pc && <> on <bdi>{t.running.pc}</bdi></>}</span></span>}
    {t.section === "parked" && <span className={"inline-flex min-w-0 items-center gap-1 " + muted}><Clock3 aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{t.parked?.wakes ? "Comes back " + t.parked.wakes : "Comes back when picked up"}</span></span>}
    {t.woken && <Chip tone="done" glyph={Clock3}>Back from its wait</Chip>}
    {!!t.ready && t.section === "ready" && <span className={muted}>{t.ready} {t.ready === 1 ? "task" : "tasks"} can start</span>}
  </>;
  return <li data-askerdo-track={t.id} tabIndex={-1} className="group/track flex min-w-0 scroll-my-14 items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-foreground/[.04] focus-visible:outline-2 focus-visible:outline-ring">
    <span aria-hidden="true" className={"mt-[7px] size-2 shrink-0 rounded-full " + (t.section === "ready" ? "border-2 border-foreground/70" : stateColors[tone].dot)} />
    <div className="min-w-0 flex-1 space-y-0.5">
      <RecordLink id={t.id} name={t.name} path={t.path} page about={{ known: { state, tone, facts: [], topic: t.workstreamName ?? "Track" }, body: <TrackFacts track={t} holding={holding} /> }} className="text-[0.8125rem]" />
      {line && <p className={"line-clamp-2 leading-snug wrap-anywhere " + muted}>{t.section === "ready" && t.handoff && !t.woken && <CornerDownRight role="img" aria-label="Next:" className={icon + " me-1 inline size-3 align-[-1px]"} />}<bdi>{line}</bdi></p>}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs empty:hidden">{chips}</div>
    </div>
    <div className="flex shrink-0 flex-col items-end gap-1.5 pt-1">
      {t.progress && t.progress.total > 0 && <Progress {...t.progress} />}
      {action}
    </div>
  </li>;
}
