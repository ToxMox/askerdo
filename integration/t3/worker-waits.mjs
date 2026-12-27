// An agent of this chat that waits on the user, by T3's own waiting signal. T3 wakes the chat for an agent's
// question, and for nothing else, so the chat went on saying the agent was at work.
// Also the end of a run on another PC that no task of T3 follows (linked-sends.mjs).
import { wordsFor } from './system-words.mjs';

const sys = wordsFor(process.platform);
const jobs = { approval:'an approval', card:'a card only the user can fill in, such as a sign-in or a secret',
  step:'a step only the user can do' };

// T3's rules for flagging an agent (its subagentRequest), less the question it already hands to the parent.
export function waitOf(child) {
  const request = child?.pendingRuntimeRequest;
  if (request && request.kind !== 'auth_refresh') {
    if (request.kind !== 'user_input') return 'approval';
    if (request.userOnly === true) return 'card';
  }
  if (Array.isArray(child?.pendingBackgroundTasks) && child.pendingBackgroundTasks.some(t => t?.needsUserAction === true))
    return 'step';
}

export const linkedKey = child => JSON.stringify([child.environmentId, child.threadId]);

// An agent on another PC has no summary here. T3 on this PC streams its thread over the link it sent the agent
// by, so the thread is folded to the two fields above, by T3's own rules for them.
export function linkedThread() {
  const working = ['preparing', 'starting', 'running', 'waiting'];
  const ends = { completed:'completed', failed:'failed', interrupted:'stopped', cancelled:'stopped' };
  let rows;
  const put = (kind, row) => { if (typeof row?.id === 'string') rows[kind].set(row.id, row); };
  const card = item => (item?.type === 'secret_request' && item.secretStatus === 'pending') ||
    (item?.type === 'link_request' && item.linkStatus === 'pending');
  const kinds = { 'run.created':'runs', 'run.updated':'runs', 'runtime-request.updated':'requests',
    'provider-thread.updated':'legs', 'turn-item.updated':'cards', 'subagent.updated':'agents', 'message.updated':'messages' };
  return {
    apply(item) {
      if (item?.kind === 'snapshot') {
        const { runs = [], runtimeRequests = [], providerThreads = [], turnItems = [], visibleTurnItems = [], subagents = [], messages = [] } = item.projection;
        rows = { runs:new Map(), requests:new Map(), legs:new Map(), cards:new Map(), agents:new Map(), messages:new Map() };
        for (const row of runs) put('runs', row);
        for (const row of runtimeRequests) put('requests', row);
        for (const row of providerThreads) put('legs', row);
        for (const row of subagents) put('agents', row);
        for (const row of messages) put('messages', { id:row?.id, typed:row?.createdBy === 'user' });
        for (const row of [...turnItems, ...visibleTurnItems.map(shown => shown?.item)]) if (card(row)) put('cards', row);
      } else if (item?.kind === 'event' && rows) {
        const { type, payload } = item.event, kind = kinds[type];
        if (kind === 'messages') put(kind, { id:payload?.id, typed:payload?.createdBy === 'user' });
        else if (kind && (kind !== 'cards' || rows.cards.has(payload?.id) || card(payload))) put(kind, payload);
      }
    },
    // Unread until the first snapshot came.
    wait() {
      if (!rows) return 'unread';
      const runs = [...rows.runs.values()], live = runs.some(run => working.includes(run.status));
      const later = item => runs.some(run => run.status === 'completed' && run.ordinal > rows.runs.get(item.runId)?.ordinal);
      const request = live && [...rows.requests.values()].find(row => row.status === 'pending' && row.kind !== 'user_input' && row.kind !== 'auth_refresh');
      const asks = [...rows.cards.values()].some(item => card(item) && (item.type === 'link_request' ? !later(item) : live));
      return waitOf({ pendingRuntimeRequest: request || (asks && { kind:'user_input', userOnly:true }),
        pendingBackgroundTasks: live ? [] : [...rows.legs.values()].flatMap(leg => leg.pendingBackgroundTasks ?? []) });
    },
    // How the picked run stands. It ended once nothing runs there and it left no work open that T3 would wait for.
    picked(pick) {
      if (!rows) return 'unread';
      const runs = [...rows.runs.values()].filter(run => run.status !== 'rolled_back').toSorted((a, b) => a.ordinal - b.ordinal);
      const run = pick(runs.map(({ id, ordinal, userMessageId: by }) => ({ id, ordinal, by, typed:rows.messages.get(by)?.typed })));
      const { status, completedAt } = rows.runs.get(run?.id) ?? {}, last = run ?? runs.at(-1);
      const holds = [...rows.legs.values()].flatMap(leg => leg.pendingBackgroundTasks ?? []).some(t => t?.runId === last?.id &&
        (t?.awaited === true || t?.needsUserAction === true || ['subagent', 'background_task'].includes(t?.kind))) ||
        [...rows.agents.values()].some(row => row.runId === last?.id && (['pending', 'running', 'waiting'].includes(row.status) || row.parked === true));
      const idle = !holds && !runs.some(one => one.status === 'queued' || working.includes(one.status));
      return { idle, ...(run && { run, ...(idle && ends[status] && { ended:ends[status], at:Date.parse(completedAt) }) }) };
    },
  };
}

// One open stream for each linked agent at work, read at every poll. `open(child, item, over)` starts it and answers
// how to end it. A stream that broke is opened again after a while, and all end once nobody polls. A child with a
// `pick` also has that run's state in `picked`, ended only after `settle`: T3's own word may still be on its way.
export function linkedWaits(open, { retry = 30_000, idle = 90_000, settle = 30_000 } = {}) {
  // `ends` outlives a stream, since a link that keeps breaking would start the settling again each time.
  const streams = new Map(), ends = new Map();
  let timer;
  const end = key => { streams.get(key)?.close?.(); streams.delete(key); };
  const close = () => { clearTimeout(timer); for (const key of streams.keys()) end(key); };
  return {
    close,
    read(children) {
      clearTimeout(timer);
      timer = setTimeout(close, idle);
      timer.unref?.();
      const waits = new Map(children.map(child => [child.key, child])), picked = new Map();
      for (const key of streams.keys()) if (!waits.has(key)) end(key);
      for (const key of ends.keys()) if (!waits.has(key)) ends.delete(key);
      for (const [key, child] of waits) {
        let stream = streams.get(key);
        if (!stream || (stream.broken && Date.now() - stream.broken >= retry)) {
          const thread = linkedThread();
          stream = { thread };
          streams.set(key, stream);
          const own = stream;
          stream.close = open(child, item => own.thread.apply(item), () => { own.broken ??= Date.now(); });
        }
        waits.set(key, stream.broken ? 'unread' : stream.thread.wait());
        if (child.pick) picked.set(key, stream.broken ? 'unread' : pickedOf(key, stream, child.pick));
      }
      return Object.assign(waits, { picked });
    },
  };
  function pickedOf(key, stream, pick) {
    const state = stream.thread.picked(pick), now = Date.now();
    if (state === 'unread') return state;
    const { ended, at, ...rest } = state;
    // By this PC's clock when the stream saw it happen, else by the other's.
    if (!ended) ends.set(key, {});
    else if (ends.get(key)?.run !== state.run.id) ends.set(key, { run:state.run.id, since:ends.has(key) || !at ? now : at, due:now + settle });
    const { due, since } = ends.get(key);
    return { ...rest, ...(now >= due && { ended, since }) };
  }
}

// Each wait is told once, and its end once when its start was told. So is a run no task of T3 follows: a T3 window or
// the Claude plugin may tell it first, so `claim(key, step)` asks the local server: 'yours', 'told', or nothing while
// another has it in hand.
export function workerWaits(claim = async () => 'yours') {
  const waits = new Map(), said = [], ends = new Map();
  const nameOf = w => (w.title ? '"' + w.title + '"' : 'an agent') + (w.tasks.length ? ' (' + w.tasks.join(', ') + ')' : '');
  return {
    observe(rows) {
      const notices = new Map(rows.flatMap(r => r.notice ? [[r.notice.key, r.notice]] : []));
      for (const [key, end] of ends) if (!end.told && !notices.has(key)) ends.delete(key);
      for (const [key, { text }] of notices) if (!ends.has(key)) ends.set(key, { text });
      const live = new Map(rows.filter(r => r.how === 'running').map(r => [r.id, r]));
      for (const [id, wait] of waits) if (!live.has(id)) waits.delete(id);
        else if (!live.get(id).waits) wait.told ? wait.over = true : waits.delete(id);
      for (const [id, row] of live) {
        // T3 could not be asked this time, so what was known stands.
        if (!row.waits || row.waits === 'unread') continue;
        const had = waits.get(id);
        if (had?.kind === row.waits && !had.over) continue;
        waits.set(id, { kind:row.waits, title:(row.title || '').replace(/[\s"]+/g, ' ').slice(0, 80), away:row.away, tasks:row.tasks, told:false });
      }
    },
    // One line of its own. `claim` is asked at delivery, so a line lost with this helper is not marked told.
    say(line, claim) { said.push({ line, claim }); },
    pending: () => said.length > 0 || [...ends.values()].some(end => !end.told) || [...waits.values()].some(w => !w.told || w.over),
    // Asked just before a take, which then tells what is this helper's.
    async claim() {
      for (const [key, end] of ends) if (!end.told && !end.mine) {
        const says = await claim(key, 'start').catch(() => 'yours');
        end.mine = says === 'yours';
        end.told = says === 'told';
      }
    },
    take() {
      const lines = said.splice(0).filter(s => s.claim()).map(s => s.line);
      for (const [key, end] of ends) if (end.mine && !end.told) {
        lines.push(end.text);
        end.told = true;
        void claim(key, 'sent').catch(() => {});
      }
      for (const [id, wait] of waits) {
        if (wait.over) {
          lines.push('T3 agent ' + nameOf(wait) + ' has what it waited for and is at work again.');
          waits.delete(id);
        } else if (!wait.told) {
          lines.push('T3 agent ' + nameOf(wait) + ' is not at work: it waits on the user for ' + jobs[wait.kind] +
            ', in its own thread' + (wait.away ? ' on another ' + sys.other : '') + '. Tell the user, and do not report it as working until that is done.');
          wait.told = true;
        }
      }
      return lines.join('\n') || undefined;
    },
  };
}
