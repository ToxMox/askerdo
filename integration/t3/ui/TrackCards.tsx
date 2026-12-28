import { ArrowRight, Bot, Clock3, ListChecks, NotebookPen } from "lucide-react";
import { Fact, Row, Sheet } from "./cardParts";
import { finishHeld, type Chain, type Panel } from "./desktop";
import { age, formatNumber, percent } from "./format";
import { onTask, onTaskWords, stepsOf } from "./onTask";
import { amber, violet } from "./palette";
import { RecordNumber, WithNumbers } from "./RecordLink";
import { Meter } from "./SharedParts";
import { icon, lane, muted, pressable, rule, tiny } from "./styles";
import { MiniMap, type FollowTask } from "./TrackMap";

type Destinations = { track: Panel["track"]; follow: FollowTask };

function Names({ chain, label, full, destinations }: {
  chain?: Chain | undefined; label: string; full?: boolean | undefined; destinations?: Destinations | undefined;
}) {
  if (!chain?.total || !chain.tasks[0]) return null;
  const shown = full ? chain.tasks : chain.tasks.slice(0, 1);
  return <div className="space-y-1">
    <div className={tiny + " " + muted}>{label} · {chain.total}</div>
    {shown.map((t, i) => {
      // The projection rejects duplicate task IDs. Resolve only an unchanged,
      // named row on this track, never a title or an unreported dependency.
      const loaded = destinations && t.name && t.id !== destinations.track.focus?.id &&
        destinations.track.map?.rows.some(row => row.id === t.id && row.name === t.name);
      const name = <>
        <bdi className={full ? "min-w-0 wrap-anywhere" : "line-clamp-2"}>{t.name || "Outside this track"}</bdi>
        <RecordNumber within={!!loaded} id={t.id} look={"text-xs " + violet} />
      </>;
      return <div key={t.id + "/" + i} className="flex items-start gap-2 leading-snug">
        {loaded && destinations ? <button type="button" onClick={event => destinations.follow(t.id, event.currentTarget)}
          className={"flex min-h-7 min-w-0 flex-1 items-start gap-2 rounded-md px-1.5 py-1.5 text-start bg-foreground/5 hover:bg-foreground/10 " + pressable}>
          <span className="sr-only">View task </span>{name}
          <ArrowRight aria-hidden="true" className={"ms-auto size-3.5 shrink-0 " + violet} />
        </button> : name}
        {i === shown.length - 1 && chain.total > shown.length &&
          <span className={"ms-auto shrink-0 " + muted}>+{chain.total - shown.length}</span>}
      </div>;
    })}
  </div>;
}

export function TaskDetails({ track, full = false, follow }: { track: Panel["track"]; full?: boolean; follow?: FollowTask }) {
  const { focus: f, inHand: hand } = track;
  const current = hand?.[0];
  const destinations = full && follow && current && f?.id === current.id ? { track, follow } : undefined;
  if (!current) return <div className="space-y-2">
    <p className={muted}>{!hand ? "This board does not say which tasks are being worked on." :
      "Nothing is being worked on right now."}</p>
    {track.map?.counts.running ? <Row glyph={Bot} label="Running on this track">{track.map.counts.running}</Row> : null}
    {track.ready.length ? <Names label="Ready to start" chain={{ total: track.ready.length, tasks: track.ready.slice(0, 3) }} full /> :
      <p className={muted}>Nothing ready on this track.</p>}
  </div>;
  const held = age(f?.since);
  const written = age(f?.note?.at);
  return <div className="space-y-2.5">
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium">
      {f?.priority && <span className={"capitalize " + (f.priority === "high" ? amber : violet)}>{f.priority} priority</span>}
      {f?.rank && <span>Rank {f.rank} of {track.total}</span>}
      {held && <span className={muted}>Held {held}</span>}
      {!full && current.unconfirmed && <span className={amber}>Run unconfirmed</span>}
    </div>
    {f?.intent && <bdi className={full ? "block" : "line-clamp-3"}>{f.intent}</bdi>}
    {f?.steps && <div className="space-y-1">
      <Row glyph={ListChecks} label="Checklist">{f.steps.done} of {f.steps.total}</Row>
      <Meter value={percent(f.steps.done, f.steps.total)} tone="done" />
    </div>}
    {!!f?.waits.length && (full ? <div className="space-y-1 rounded-lg bg-amber-500/10 px-2.5 py-2">
      <div className={"flex items-center gap-1.5 font-medium " + amber}>
        <Clock3 aria-hidden="true" className={icon} />Waiting on
      </div>
      {f.waits.map((line, index) => <bdi key={index} className="block wrap-anywhere"><WithNumbers look="text-xs">{line.replace(/^after /, "")}</WithNumbers></bdi>)}
    </div> : <Row glyph={Clock3} label="Waits for" tone={amber}><WithNumbers look="text-xs">{f.waits.join(", ")}</WithNumbers></Row>)}
    {f?.frees && <div className={rule}>
      {f.frees.total ? <Names chain={f.frees} label="Unblocks directly" full={full} destinations={destinations} /> :
        <span className={muted}>No other open task on this track depends on this one.</span>}
      <Names chain={f.next} label="One step later" full={full} destinations={destinations} />
    </div>}
    {f?.note && <div className="space-y-1 rounded-lg bg-foreground/5 px-2.5 py-2">
      <div className={lane + " text-xs " + muted}>
        <span className="inline-flex items-center gap-1.5"><NotebookPen className={icon} />Latest note</span>
        {written && <span>{written} ago</span>}
      </div>
      <bdi className={full ? "block whitespace-pre-wrap" : "line-clamp-3"}>{f.note.text}</bdi>
    </div>}
    {!full && !!hand && hand.length > 1 && <Names label="Also in hand" chain={{ total: hand.length - 1, tasks: hand.slice(1, 4) }} />}
    {!f && <span className={muted}>Additional task details unavailable.</span>}
  </div>;
}

// The band's track: which one it is, what is being worked on in it and by whom, then the rest of it.
export function TrackCard({ panel }: { panel: Panel }) {
  const { track } = panel;
  const { focus, inHand: hand, map, facts } = track;
  const first = hand?.[0], f = first && focus?.id === first.id ? focus : undefined;
  const checks = track.work?.find(row => row.id === first?.id)?.checks;
  const step = checks?.find(c => c.state === "current") ?? checks?.find(c => c.state === "open");
  const written = age(f?.note?.at);
  return <Sheet topic="Track" over={<>Track <RecordNumber id={track.id} /></>} title={track.name} warn={!!first?.unconfirmed}>
    {track.total > 0 && <>
      <Fact label="Tasks done">{formatNumber(track.done)} of {formatNumber(track.total)}</Fact>
      {map && track.total <= 200 ? <MiniMap track={track} /> : <Meter value={percent(track.done, track.total)} tone="done" />}
    </>}
    <div className={rule}>
      {!first ? <p className={muted}>{!hand ? "This board does not say which tasks are being worked on." : "Nothing is being worked on right now."}</p> : <>
        <p className={muted}>Being worked on</p>
        {hand.slice(0, 4).map(task => {
          const who = onTask(track, task.id), steps = stepsOf(track, task.id);
          return <div key={task.id} className="py-0.5">
            <p className="flex items-baseline gap-1.5"><bdi className="min-w-0 truncate font-medium">{task.name}</bdi><RecordNumber id={task.id} /></p>
            <p className={"flex items-baseline gap-2 " + muted}><bdi className="min-w-0 truncate">{task.unconfirmed ? "No recent report" : who ? onTaskWords(who, task.name) : ""}</bdi>
              {steps && <span className="ms-auto shrink-0">{steps.done} of {steps.total} steps</span>}</p>
          </div>;
        })}
        {hand.length > 4 && <p className={muted}>and {hand.length - 4} more</p>}
      </>}
    </div>
    {hand?.length === 1 && (step || !!f?.waits.length || f?.note) && <div className={rule}>
      {step && <p className="line-clamp-2"><span className={muted}>{step.state === "current" ? "Now" : "Next"}{" "}</span><bdi><WithNumbers look="text-xs">{step.text}</WithNumbers></bdi></p>}
      {!!f?.waits.length && <p className={"line-clamp-2 " + amber}>Waits for <bdi><WithNumbers look="text-xs">{f.waits.map(line => line.replace(/^after /, "")).join(", ")}</WithNumbers></bdi></p>}
      {f?.note && <><p className={"text-xs " + muted}>Latest note{written && ", " + written + " ago"}</p>
        <bdi className="line-clamp-3">{f.note.text}</bdi></>}
    </div>}
    <div className={rule + " empty:hidden"}>
      {track.ready[0] && <Fact label={track.ready.length === 1 ? "Ready next" : track.ready.length + " ready, next"}>{track.ready[0].name} <RecordNumber id={track.ready[0].id} /></Fact>}
      {facts?.stalled && <p className={amber}>Nothing on this track can move right now.</p>}
      {finishHeld(track) && <p className={amber}>It can't be finished before its review is done.</p>}
    </div>
  </Sheet>;
}
