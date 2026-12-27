import { violet } from "./palette";
import { ArrowRight, RotateCcw } from "lucide-react";
import type { Target, View } from "./panelContext";
import type { Panel, TaskMap } from "./desktop";

export type Example = { stage: "question" | "ready" | "running" | "wrap"; started: number; choice?: string };

// No desktop, composer, provider, filesystem or transport in the sample.
// The same projection powers the strip, the hover cards and the pane.
export function samplePanel({ stage, started, choice }: Example): Panel {
  const open = stage !== "question";
  const running = stage === "running";
  const wrap = stage === "wrap";
  const ready = stage === "ready" || wrap;
  const names = ["Check keyboard navigation", "Check small displays", "Check high contrast", "Verify the final layout", "Review the changes"];
  const rows: TaskMap["rows"] = names.map((name, i) => ({
    id: "T-" + (277 + i), name, state: !i && running ? "running" : !i && ready ? "ready" : "waiting",
    review: i === 4, waits: i ? ["after T-" + (276 + i)] : open ? [] : ["after Q4"],
    ...(!i && (running || wrap) ? { steps: { done: 2, total: 4 } } : {}),
  }));
  const task = (i: number) => ({ id: rows[i]!.id, name: rows[i]!.name });
  const picked = choice === "b" ? "the search field" : "the first open task";
  return {
    track: { id: "TR-35", name: "Screens and layouts", goal: "Check the final layout at every size.",
      done: 276, total: 281, ready: ready ? [task(0)] : [],
      facts: { since: started - 3820000, stalled: !open,
        chain: { total: rows.length, tasks: [task(0), task(1), task(2)] } },
      inHand: running ? [{ ...task(0), unconfirmed: false }] : [],
      ...(running ? { focus: { id: task(0).id, rank: 277, since: started - 660000,
        priority: "high" as const, steps: { done: 2, total: 4 }, waits: [],
        intent: "Make sure keyboard users land on " + picked + " and can get back to the thread without a mouse.",
        frees: { total: 1, tasks: [task(1)] }, next: { total: 1, tasks: [task(2)] },
        note: { text: "Tab order works at desktop width. Check focus when the panel covers the chat.", at: started - 180000 },
      } } : {}),
      map: { rows, reviewed: 18, uncovered: 1, held: true,
        counts: { ready: ready ? 1 : 0, running: running ? 1 : 0, unconfirmed: 0, reviews: 1, waiting: open ? 4 : 5 },
        coverage: [{ id: "T-276", name: "Tighten the compact layout" }] } },
    questions: open ? [] : [{
      id: "Q4", name: "Keyboard navigation", blocking: true,
      ask: "Where should focus go when you open the track?",
      because: "The next keyboard test depends on which control gets focus first.",
      pick: "a", options: [
        { type: "a", option: "First open task", then: "Start with work you can inspect immediately.",
          catch: "Searching the whole track takes another keystroke." },
        { type: "b", option: "Search field", then: "Type a task name or ID right away." },
      ],
    }],
    workers: [
      ...(running ? [
        { name: "Keyboard navigation", kind: "native", status: "running", guard: "soft", guardAvailability: "ready" as const,
          tokens: 334500, depth: { soft: 320000, hard: 360000 } },
        { name: "Focus return", kind: "delegated", status: "running", guard: "ready",
          tokens: 116200, strategy: "compact" as const, estimate: "valid" as const,
          protection: "compact" as const, compactAt: 400000 },
      ] : []),
      ...(wrap ? [{ name: "Keyboard navigation", kind: "native", status: "finished", guard: "hard", guardAvailability: "off" as const,
        tokens: 361200, depth: { soft: 320000, hard: 360000 } }] : []),
      { name: "Contrast check", kind: "native", status: "finished", guard: "off" },
    ],
  };
}

const control = "inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 font-medium hover:bg-foreground/10 focus-visible:outline-2";
// The walk through a made-up track. The ordinary views below it show the sample's own data.
export function SampleBar({ example, update, go }: {
  example: Example; update: (next: Example | null) => void; go: (view: View, to?: Omit<Target, "view">) => void;
}) {
  const wrap = example.stage === "wrap";
  const running = example.stage === "running";
  const start = example.stage === "question";
  function advance() {
    if (wrap) {
      update({ stage: "question", started: Date.now() });
      go("Tracks");
      return;
    }
    update({ ...example, choice: example.choice ?? "a", stage: running ? "wrap" : "running" });
    go("Tracks");
  }
  return <section aria-label="Interactive sample" className="shrink-0 space-y-1.5 border-b border-violet-500/20 bg-violet-500/5 px-3 py-2">
    <div className="flex items-center gap-2">
      <strong className={"min-w-0 flex-1 " + violet}>Sample. Nothing is sent or saved.</strong>
      <button type="button" className={control + " shrink-0 bg-foreground/10"} onClick={() => { update(null); go("Now"); }}>Exit sample</button>
    </div>
    <p className="text-muted-foreground">{start ? "Answer the question, or see a task in progress with the suggested answer." :
      running ? "One agent is close to its limit. See it in Now." :
      wrap ? "The agents have finished. The next task on the track is ready." :
      "Your answer made keyboard navigation ready."}</p>
    <div className="flex flex-wrap gap-1.5">
      {start && <button type="button" className={control + " bg-violet-500/15"} onClick={() => go("Questions", { record: "Q4" })}>Answer Q4</button>}
      {example.stage === "ready" && <button type="button" className={control + " " + violet}
        onClick={() => go("Tracks", { section: example.choice === "b" ? "task-search" : "first-open" })}>
        Try keyboard focus <ArrowRight className="size-3.5" />
      </button>}
      <button type="button" className={control + " bg-foreground/5"} onClick={advance}>
        {start ? "Preview in progress" : wrap ? "Restart sample" : running ? "Finish the task" : "Take sample task"}
        {wrap ? <RotateCcw className="size-3.5" /> : <ArrowRight className="size-3.5" />}
      </button>
    </div>
  </section>;
}
