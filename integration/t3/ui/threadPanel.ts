// The thread view in the shapes the panel's parts draw: the thread's own track, and the project's client.
import type { Agent } from "./agents.ts";
import type { Panel } from "./desktop.ts";
import type { AnsweredQuestion, ProjectClient, ProjectHealth, ProjectPage, ProjectQuestion, ProjectSaved, TypedAnswer } from "./project.ts";
import { settingsBoard } from "./settingsMap.ts";
import type { AnswerReply, AnswerRow, AsideReply, Door, QuestionRow, ThreadRef, ThreadView, TrackReply } from "./thread.ts";
import { beat, standingIn } from "./standing.ts";
import { sys } from "./system.ts";
import { cleanNote } from "./transcript.ts";

// The task a built-in agent works on: the one its name leads with, as AskerDo's rules have it, else its open board run's,
// when one run alone has that name. The board keeps a job's first 120 characters.
export function builtinTask(name: string, runs: Panel["agentRuns"] = []): string | undefined {
  const lead = /^[\s#]*(T-[1-9]\d*)\b/.exec(name)?.[1], same = lead ? [] : runs.filter(run => run.job === name || run.job === name.slice(0, 120).trim());
  return lead ?? (same.length === 1 ? same[0]!.id : undefined);
}

const leading = /^[\s#]*(?:T-[1-9]\d*\b[\s,:;.&-]*(?:and\s+(?=T-))?)*/;
// An agent's name without the task numbers it leads with, and those numbers. A name of numbers alone stays whole.
export function agentTitle(name: string): { title: string; tasks: string[] } {
  const lead = leading.exec(name)![0], title = name.slice(lead.length).trim();
  return title && lead.trim() ? { title: title[0]!.toUpperCase() + title.slice(1), tasks: lead.match(/T-\d+/g) ?? [] } : { title: name, tasks: [] };
}

// The tasks whose agent T3 lists as ended, while the board has only stopped hearing from it. T3 knows its own agents, and
// one it does not list at all may run on a PC this window cannot ask. One it lists with no name could be any of them, and `working` names only the last one heard of a task's agents.
export function endedInT3({ working, track, agents: runs = [] }: Pick<ThreadView, "working"> & Partial<Pick<ThreadView, "track" | "agents">>, agents: readonly Pick<Agent, "name" | "active" | "status" | "on">[]): string[] {
  const bare = (text: string) => text.replace(leading, "").replace(/\s+/g, " ").trim();
  const going = agents.filter(agent => agent.active || agent.status === "unconfirmed");
  // The board keeps a job's first 120 characters.
  const same = (name: string, job: string) => name.startsWith(job) || job.startsWith(name);
  return working.flatMap(({ id, state, who }) => {
    if (state !== "unconfirmed" || who.by !== "agent" || track?.work?.find(row => row.id === id)?.workers.some(worker => worker.kind === "self")) return [];
    const sent = [who, ...runs.filter(run => run.tasks.some(task => task.id === id))];
    return sent.every(({ agent, job }) => agent?.startsWith("t3-worker-") && job &&
      !going.some(({ name, on }) => on === id || new RegExp("\\b" + id + "\\b").test(name) || /^(?:Agent)?$/.test(bare(name)) || same(bare(name), bare(job))) &&
      agents.some(row => !going.includes(row) && same(bare(row.name), bare(job)))) ? [id] : [];
  });
}

// The view as the board draws it once those runs are over: the tasks are open, and nobody is on them.
export function withoutRuns(view: ThreadView, tasks: readonly string[]): ThreadView {
  const over = (row: { id: string }) => tasks.includes(row.id), { track } = view, working = view.working.filter(row => !over(row));
  if (!track) return { ...view, working };
  const { focus, work, map, ...rest } = track, freed: NonNullable<typeof map>["rows"] = [];
  const rows = map?.rows.map(row => {
    if (row.state !== "unconfirmed" || !over(row)) return row;
    freed.push({ ...row, state: row.waits.length ? "waiting" : "ready" });
    return freed.at(-1)!;
  });
  const counts = map && { ...map.counts };
  for (const row of freed) { counts!.unconfirmed--; counts![row.state]++; }
  return { ...view, working, track: { ...rest, ready: [...track.ready, ...freed.filter(row => row.state === "ready").map(({ id, name }) => ({ id, name }))],
    ...(focus && !over(focus) && { focus }), ...(work && { work: work.filter(row => !over(row)) }), ...(map && { map: { ...map, counts: counts!, rows: rows! } }) } };
}

// scope and look name the thread and its track in what this window remembers.
export function panelOf({ track, working, agents, settings, t3, handoffs, reader }: ThreadView, scope: string, look: string): Panel | undefined {
  if (!track) return;
  const mine = working.filter(row => row.who.by !== "other").sort((a, b) => Number(!!a.elsewhere) - Number(!!b.elsewhere));
  const agentRuns = agents.flatMap(({ job, tasks: [task] }) => job && task ? [{ job, ...task }] : []);
  return { ...settings, ...(agentRuns.length && { agentRuns }), track: { ...track, inHand: mine.map(({ id, name, state }) => ({ id, name, unconfirmed: state === "unconfirmed" })) },
    // Nobody says when a run ends while the connector is away.
    ...(t3?.away && { away: reader && !["paired", "elsewhere"].includes(reader.state) ? t3.away.map(run => run.status === "running" ? { ...run, status: "unconfirmed" as const } : run) : t3.away }),
    ...(t3?.contexts && { agents: t3.contexts }), ...(t3?.dispatched?.length && { agentTasks: t3.dispatched }), questions: [], answerHere: true, answerScope: scope, lookScope: look, handoffs, workers: [] };
}

export const receiptOf = ({ id, version }: { id: string; version: number }) => id + "/" + version;
export function questionOf(row: QuestionRow, track?: { id: string; name: string } | null): ProjectQuestion {
  const { id, version, name, title, kind, blocking, path = "/" + id, waiting, back, askedAt, ask = "", because = "", pick = null, options = [], detail, prior, grants, placement, files, pc, elsewhere } = row;
  const base = { id, version, name, ...(title && { title }), kind, blocking, path, ...(waiting && { waiting }), ...(back !== undefined && { back }), ...(askedAt && { askedAt }),
    from: { ...(row.track && { track: row.track, ...(track?.id === row.track && { trackName: track.name }) }), ...(pc && { pc }), thisChat: !elsewhere } };
  return row.readOnly || !ask ? { ...base, readOnly: true } : { ...base, receipt: receiptOf(row), ask, because, pick, options,
    ...(detail && { detail }), ...(prior && { prior }), ...(grants && { grants }), ...(placement && { placement: true as const }), ...(files && { files }) };
}
export const answeredOf = ({ id, version, name, kind, path = "/" + id, ask = "", options = [], chosen, note = "", at, amended, how }: AnswerRow): AnsweredQuestion =>
  ({ id, version, name, kind, path, ask, options, pick: chosen, note, ...(at && { at }), ...(amended && { amended }), ...(how && { how }) });
export const typedOf = ({ message, question, pick, state, name, why, stands }: ThreadView["typed"][number]): TypedAnswer =>
  ({ message, token: question.slice(1) + pick, state, ...(name && { name }), ...(why && { why }), ...(stands && { stands }) });

const said = (note?: string) => { const text = cleanNote(note ?? "").trim(); return text ? { note: text } : {}; };
const askWords = "Only the " + sys.other + " that runs this thread can do that. Open the thread there, or ask the thread.";

// Every press names the question and the version the user saw, so a second one, here or on another PC, changes nothing.
// seen: the thread as it is right after the press.
export function threadClient(door: Door, ref: ThreadRef, folder: () => string | undefined, seen: (view: ThreadView | undefined) => void): ProjectClient {
  const press = async <T extends { view?: ThreadView }>(route: string, body: object) => {
    const reply = await door.call<T>(route, ref, body, { press: true });
    seen(reply.view);
    return reply;
  };
  const answer = async (route: "answer" | "change", { id, version }: { id: string; version: number }, pick: string | null, note?: string): Promise<ProjectSaved> => {
    const reply = await press<AnswerReply>(route, { question: id, version, ...(pick !== null && { pick }), ...said(note) });
    switch (reply.status) {
      case "saved": return { status: "saved", id, ...(reply.post && { post: reply.post }), to: { ...reply.to, thisChat: !!reply.post }, ...(reply.notFiled && { notFiled: reply.notFiled }) };
      case "already": return { status: "saved", id, already: true, to: { thisChat: true } };
      case "taken": {
        // Pressed again after its receipt was lost, or on two PCs: the answer that stands says the same.
        const now = reply.view && standingIn(reply.view, id);
        if (now?.is === "answered" && now.pick === pick && now.note === (said(note).note ?? "")) return { status: "saved", id, already: true, to: { thisChat: true } };
        return { status: "refused", why: beat(id, reply.stands.pick) };
      }
      case "refused": return { status: "refused", why: reply.why };
      default: return { status: "refresh" };
    }
  };
  const aside = async (route: string, body: object): Promise<ProjectSaved> => {
    const reply = await press<AsideReply>(route, body);
    return reply.status === "saved" ? { status: "saved", ...(reply.version !== undefined && { version: reply.version }) } :
      reply.status === "refused" ? { status: "refused", why: reply.why } : reply.status === "ask-thread" ? { status: "refused", why: askWords } : { status: "refresh" };
  };
  return {
    async read(how) {
      const [page, health] = await Promise.all([door.call<ProjectPage | null>("project", ref, { folder: folder(), ...(how && { fresh: true }) }),
        door.call<ProjectHealth | null>("health", ref, { again: how === "check" }).catch(() => null)]);
      if (!page) throw new Error("This thread's project is not known yet.");
      return { ...page, boardPages: true, ...(health?.problems && (health.problems.length || health.checking) && { health }) };
    },
    answer: (question, pick, note) => answer("answer", question, pick, note),
    change: (question, pick, note) => answer("change", question, pick, note),
    setAside({ id: question, version }, { action, ...how }) { return aside(action, { question, version, ...("note" in how ? { ...said(how.note), ...("next" in how && how.next && { next: true }) } : how) }); },
    restore: ({ id: question, version }) => aside("undo", { question, version }),
    async now(question) {
      const view = await door.call<ThreadView>("read", ref, { cards: question ? [question] : [] });
      if (view.board !== "ready") throw new Error("The board is away.");
      seen(view);
      return view;
    },
    withdraw: (record, at) => aside("undo", { record, ...(at !== undefined && { at }) }),
    async choose(choice, confirmed) {
      if (!choice.ticket || (choice.confirm === true) !== (confirmed === true)) throw new Error("Refresh AskerDo and try again.");
      return door.call<ProjectSaved>("decide", ref, { ticket: choice.ticket, folder: folder(), ...(confirmed && { confirmed }) }, { press: true });
    },
    told: (id, step) => door.call<{ yours: boolean; post?: import("./thread.ts").Post; told?: boolean }>("told", ref, { id, step }, { press: true }),
    async locateBoard(page) {
      const board = settingsBoard(await door.call("page", ref, page ? { next: page } : {}));
      if (!board) throw new Error("The board's address is not known.");
      return board;
    },
    onTrack: (action, body) => press<TrackReply>(action, body),
    async pickUp(track) {
      const reply = await press<TrackReply>("pickup", { track: track.id, parked: track.pickup === "parked", ...(track.pickup === "finished" && { reopen: true }) });
      if (reply.status === "refused") return { status: "refused", says: reply.why };
      if (reply.status === "ask-thread" || reply.status === "saved" || reply.status === "waiting") return reply;
      return { status: "refresh" };
    },
    update: version => press("update", { version }),
    activity: scope => door.call("activity", ref, { scope }),
    look: async since => await door.call("activity", ref, { since }) ?? undefined,
  };
}
