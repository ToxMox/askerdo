import { createHash, randomBytes } from 'node:crypto';
import { fixedAnswers, goWords, hasFixedAnswers, pointsOf, titled, wordsNeeded } from '../../server/ask-shape.mjs';
import { WEB } from '../../server/paths.mjs';
import { NAME_DEFAULT, fillName, legAfter } from '../../server/session-name.mjs';
import { isKey } from '../../lib/record-ids.mjs';
import { isOwner } from '../../lib/t3-owner.mjs';
import { asleepWake } from '../../server/web/draw.mjs';
import { LOOK_BECAUSE, display, shown, shownLine } from './panel.mjs';

const QUESTIONS = 50, TRACKS = 40, ACTIVE = 8, CALLS = 30, GATES = 20, TICKET = 60000;
const FRESH = 10000, NEWS_EVERY = 20000;
const normDir = d => String(d || '').replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
const list = value => Array.isArray(value) ? value : [];
// The board's own words, for the user's screen alone.
const line = (value, max = 400) => shownLine(String(value ?? ''), max);
const words = (value, max) => shown(value, max);
const oneLine = shownLine;
const lines = (value, max) => list(value).slice(0, max).map(text => words(text)).filter(Boolean);
export const receiptOf = (key, version) => hash(['answer', key, version]);
const label = value => typeof value === 'string' && /^(?:T-|TR-|WS-|K-|Q)[1-9]\d*(?:\.\d+)?$/.test(value);
const stamp = value => { const at = Date.parse(value); return at >= 0 ? at : undefined; };
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Enough to tell two sessions apart. A full session ID never leaves the helper.
function runner(holder) {
  const id = String(holder.session), t3 = isOwner(id);
  return { app: t3 ? 'T3' : 'Claude', ref: id.replace(/^t3-/, '').slice(0, 8),
    ...(holder.pc && { pc: line(holder.pc, 64) }), ...(stamp(holder.seen) && { seenAt: stamp(holder.seen) }) };
}

const KINDS = ['choice', 'go', 'look', 'todo', 'general'];
function detailOf(kind, ask, shape) {
  const steps = kind === 'look' ? list(shape.try).slice(0, 10).map(s => ({ text: words(s?.do), note: words(s?.expect) })) :
    kind === 'go' ? list(shape.runs).slice(0, 12).map(s => ({ text: words(s?.step), note: words(s?.note), ...(s?.oneWay && { oneWay: true }) })) :
      lines(shape.steps, 10).map(text => ({ text }));
  const checked = lines(shape.checked, 6), unverified = lines(kind === 'look' ? shape.offscreen : shape.unchecked, 6);
  const facts = Object.entries({ waits: shape.waits, undo: shape.undo, where: ['look', 'todo'].includes(kind) && shape.where, why: ['general', 'todo'].includes(kind) && shape.why })
    .flatMap(([key, value]) => typeof value === 'string' && value.trim() ? [[key, words(value)]] : []);
  const points = kind === 'general' ? pointsOf(words(shape.why)) : [];
  return { ask, ...Object.fromEntries(facts), ...(points.length && { points }), steps: steps.filter(s => s.text).map(({ note, ...s }) => ({ ...s, ...(note && { note }) })),
    ...(checked.length && { checked }), ...(unverified.length && { unverified }) };
}

// Every open question gets a card the user can answer. Whatever a stored row
// lacks is left out of its card, and never turns the card away.
export function describe(row, filed) {
  const kind = KINDS.includes(row.kind) ? row.kind : list(row.options).length ? 'choice' : 'general';
  const shape = row.shape ?? {}, ask = words(row.ask) || words(row.gist) || oneLine(row.name);
  const seen = new Set();
  const fixed = hasFixedAnswers(kind, row.options) && fixedAnswers(kind);
  const options = list(fixed ? fixed.map(({ then, ...a }) => ({ ...a, getsYou: then })) : row.options).flatMap(o => {
    const { type, option, getsYou, costsYou } = o ?? {};
    if (typeof type !== 'string' || !/^[a-z]$/.test(type) || seen.has(type) || !words(option)) return [];
    seen.add(type);
    return [{ type, option: words(option), then: words(getsYou), ...(words(costsYou) && { catch: words(costsYou) }) }];
  });
  if (!ask || (!options.length && kind !== 'general')) return;
  const detail = detailOf(kind, ask, shape);
  const { goOption } = row, effects = goOption ? lines(shape.board, 12) : [];
  const placing = !!row.placement || list(row.labels).includes('placement');
  const rulings = list(row.reverses).slice(0, 8).filter(r => label(r?.id) && words(r.quote))
    .map(r => ({ id: r.id, name: oneLine(r.name) || r.id, quote: words(r.quote), declined: lines(r.declined, 6) }));
  const title = titled(row.name);
  return { ask, ...(title && title !== oneLine(row.name) && { title }), because: words(shape.because) || detail.why || (kind === 'look' ? LOOK_BECAUSE : ''),
    pick: seen.has(row.pick) ? row.pick : null, options,
    ...((kind !== 'choice' || detail.waits || detail.undo) && { detail }),
    ...(row.reversal && { prior: { why: words(row.reversal), rulings } }),
    ...(seen.has(goOption) && { grants: { pick: goOption, effects: (effects.length ? effects : [goWords(goOption, list(row.gates))]).map(text => text.replace(/^\*\*Go:\*\* /, '')) } }),
    ...(placing && { placement: true, ...(filed && { files: filed }) }) };
}

export const wakesText = q => oneLine(asleepWake(q.snooze).text) || 'Until you wake it';

// One that sleeps, with its kind and what it asks, so it can be told apart before it wakes.
export function sleepRow(q) {
  return { id: q.id, version: q.version, name: oneLine(q.name) || q.id, kind: KINDS.includes(q.kind) ? q.kind : list(q.options).length ? 'choice' : 'general',
    ask: words(q.ask) || words(q.gist), wakes: wakesText(q) };
}

// What a press would create: the task's own name and words, kept with the question.
export function filedOf(q) {
  const { draft, task, created } = q?.placement ?? {};
  if (!draft && !label(task)) return;
  const about = words(draft?.description, 4096);
  return { ...(label(task) && { task }), name: oneLine(draft?.name ?? q.name), ...(about && { about }), ...(label(created) && { created }) };
}

// What waits on the user: a request they decide, and a removal they can take back. A review due and a track
// or workstream gone quiet only draw their mark in Tracks.
const CALL_KINDS = ['override', 'scrub'];
const CALL_VERBS = ['overrideDecide', 'overrideUnscrub', 'overrideAside'];
const callKey = row => hash([row.kind, row.record ?? null, row.request ?? null, row.seal ?? null, row.since ?? null]);

// Everything the user can see beyond the held track, and an answer typed for a question there. The caller
// fixes the project and the thread. A choice the board put to the user goes back as a ticket.
export function createProjectView({ call, project, projectRepo, session, native, held = () => undefined, saveHeld, news, local, now = () => Date.now() }) {
  if (typeof project !== 'string' || !project) throw new Error('Missing project');
  const names = new Set([projectRepo || normDir(project), normDir(project)]);
  const filter = { project, ...(projectRepo && { projectRepo }) };
  const tickets = new Map(), handoffs = new Map(), taskNames = new Map(), filings = new Map();
  let page, readAt = 0, reading, newsAt = 0, closed = false;

  const mine = id => id === session || (!!native && id === native);
  // Task names and a placement's own task. Each is read once and kept.
  async function learn(rows) {
    const gates = [...new Set(rows.flatMap(q => list(q.gates)))].filter(label);
    for (const id of gates.filter(id => !taskNames.has(id)).slice(0, GATES)) {
      const found = await call('readRecord', { id }).catch(() => undefined);
      if (found?.name) taskNames.set(id, oneLine(found.name));
    }
    for (const q of rows.filter(q => list(q.labels).includes('placement') && isKey(q.key))) {
      const at = q.key + '/' + q.version;
      if (!filings.has(at)) filings.set(at, filedOf(q.placement ? q : await call('show', { id: q.key }).catch(() => undefined)));
      if (filings.size > 100) filings.delete(filings.keys().next().value);
    }
  }

  function rowOf(q, asked = {}) {
    const answers = isKey(q.key) && Number.isSafeInteger(q.version);
    const card = answers ? describe(q, filings.get(q.key + '/' + q.version)) : undefined;
    const kind = KINDS.includes(q.kind) ? q.kind : card?.options.length ? 'choice' : 'general';
    return { id: q.id, version: q.version, name: oneLine(q.name) || q.id, kind, blocking: q.blocking === true, ...card,
      ...(card ? { receipt: receiptOf(q.key, q.version) } : { readOnly: true }),
      ...(stamp(q.created) !== undefined && { askedAt: stamp(q.created) }), ...(q.wokeBy && { back: line(q.wokeBy, 64) }),
      ...(list(q.gates).length && { waiting: list(q.gates).filter(label)
        .map(id => ({ id, ...(taskNames.has(id) && { name: taskNames.get(id) }) })) }),
      from: { ...(label(q.track) && { track: q.track }), ...(asked.trackName && { trackName: line(asked.trackName, 256) }),
        ...(asked.pc && { pc: line(asked.pc, 64) }), ...(asked.project && { project: line(asked.project, 128) }), thisChat: mine(asked.session) },
      path: WEB.record(q.id) };
  }

  async function readQuestions() {
    const track = held()?.id;
    const rows = (await call('list', filter)).filter(q => q.status === 'open' && (!track || q.track !== track));
    // The full rows leave out who asked. The light read has it.
    const from = new Map((await call('peekOpenQuestions', filter)).map(q => [q.id, q]));
    // What this chat asked leads, so a long list never cuts it off.
    const own = q => mine(from.get(q.id)?.session);
    const first = [...rows.filter(own), ...rows.filter(q => !own(q))].slice(0, QUESTIONS);
    await learn(first);
    // This chat's own sleeping questions, where no track lists them.
    const asleep = track ? [] : (await call('list', { ...filter, session, snoozed: true })
      .catch(() => [])).filter(q => q.status === 'snoozed' && isKey(q.key)).slice(0, QUESTIONS);
    return { total: rows.length, blocking: rows.filter(q => q.blocking).length, rows: first.map(q => rowOf(q, from.get(q.id))),
      asleep: asleep.map(sleepRow) };
  }

  async function handoffOf(id) {
    if (!id) return;
    if (!handoffs.has(id)) {
      const h = await call('readHandoff', { id }).catch(() => undefined);
      if (!h) return;
      handoffs.set(id, { id, focus: line(h.focus), ...(stamp(h.created) !== undefined && { at: stamp(h.created) }) });
      if (handoffs.size > 100) handoffs.delete(handoffs.keys().next().value);
    }
    return handoffs.get(id);
  }

  async function readTracks(questions) {
    const own = held();
    const all = await call('listWork', { kind: 'workstream' });
    const workstreams = new Map(all
      .filter(w => [...list(w.projectRepos), ...list(w.projects).map(normDir)].some(n => names.has(n)))
      .map(w => [w.id, line(w.name, 256)]));
    const open = (await call('listTracks', { open: true })).tracks;
    const mineRow = own && open.find(t => t.key === own.key);
    if (label(mineRow?.workstream) && !workstreams.has(mineRow.workstream)) workstreams.set(mineRow.workstream, line(all.find(w => w.id === mineRow.workstream)?.name, 256));
    const shelf = (await call('shelf', {})).rows.filter(t => workstreams.has(t.workstream) && t.key !== own?.key);
    const asks = id => {
      const rows = questions?.rows.filter(row => row.from.track === id) ?? [];
      return rows.length ? { questions: { open: rows.length, blocking: rows.filter(row => row.blocking).length } } : {};
    };
    const base = t => ({ id: t.track ?? t.id, name: line(t.name, 256), workstream: t.workstream,
      ...(workstreams.get(t.workstream) && { workstreamName: workstreams.get(t.workstream) }), path: WEB.record(t.track ?? t.id) });
    const rows = shelf.map(t => {
      // A track its event reopened still resumes through its parked handoff.
      const pickup = t.state === 'parked' || t.woken ? 'parked' : 'free';
      return { ...base(t), section: t.state === 'parked' ? 'parked' : t.state === 'active' ? 'elsewhere' : 'ready', state: t.state,
        ...(t.state !== 'active' && { pickup }), progress: { done: t.done, total: t.total },
        ...(t.goal && { goal: line(t.goal) }), ...(t.stalled && { stalled: true }), ...(t.woken && { woken: true }),
        ...(Number.isSafeInteger(t.ready) && { ready: t.ready }),
        ...(t.state === 'parked' && { parked: { reason: line(t.parkReason) || 'No reason given', wakes: t.unpark ? line(t.unpark) : null } }),
        ...(t.handoff && { handoff: { id: t.handoff, focus: line(t.focus), ...(stamp(t.created) !== undefined && { at: stamp(t.created) }) } }),
        ...(list(t.waitingOnUser).length && { waitsOnYou: list(t.waitingOnUser).slice(0, 5).map(text => line(text)) }),
        ...asks(t.track), ...(t.holder && { running: { ...runner(t.holder), quietSince: stamp(t.quietSince), tasks: [] } }) };
    });
    const listed = new Set(shelf.map(t => t.key));
    const others = open.filter(t => workstreams.has(t.workstream) && t.key !== own?.key && !listed.has(t.key));
    // The shelf leaves out a new track that waits for an answer, so its goal and count come from its own read.
    const waits = t => { const { open = 0, blocking = 0 } = asks(t.id).questions ?? {}; return blocking * 100 + open; };
    for (const [i, t] of others.filter(t => t.state === 'new').sort((a, b) => waits(b) - waits(a)).entries()) {
      const view = i < ACTIVE ? await call('trackView', { track: t.key }).catch(() => undefined) : undefined;
      rows.push({ ...base(t), section: 'ready', state: 'new', pickup: 'free', ...asks(t.id),
        ...(view && { progress: { done: view.done, total: view.total }, ...(view.goal && { goal: line(view.goal) }), ready: list(view.ready).length }) });
    }
    const active = others.filter(t => t.state === 'active').reverse();
    for (const [i, t] of active.entries()) {
      // One full track read each. The rest keep their name and last handoff.
      const view = i < ACTIVE ? await call('trackView', { track: t.key }).catch(() => undefined) : undefined;
      const handoff = i < ACTIVE ? await handoffOf(t.handoff) : undefined;
      rows.push({ ...base(t), section: 'elsewhere', state: 'active', ...asks(t.id), ...(handoff && { handoff }),
        ...(view && { progress: { done: view.done, total: view.total }, ...(view.goal && { goal: line(view.goal) }),
          ...(view.hold && { onHold: true }),
          ...(view.holder && { running: { ...runner(view.holder), ...(stamp(view.quietSince) !== undefined && { quietSince: stamp(view.quietSince) }),
            tasks: list(view.now).slice(0, 5).map(n => ({ id: n.id, name: line(n.name, 256), state: n.word?.is === 'unconfirmed' ? 'unconfirmed' : 'running' })) } }) }) });
    }
    const rank = t => t.questions?.blocking ? 0 : t.questions ? 1 : t.waitsOnYou ? 2 : t.state === 'new' ? 4 : 3;
    const oldest = (a, b) => (a.handoff?.at ?? Infinity) - (b.handoff?.at ?? Infinity) || 0;
    const of = section => rows.filter(t => t.section === section);
    const ready = of('ready').sort((a, b) => rank(a) - rank(b) || oldest(a, b));
    const elsewhere = of('elsewhere'), parked = of('parked').sort(oldest);
    const last = own && await handoffOf(mineRow?.handoff);
    return { ...(own && { held: { ...base({ ...own, workstream: mineRow?.workstream }), section: 'held', state: 'active',
      progress: { done: own.done, total: own.total }, ...(own.goal && { goal: line(own.goal) }), ...(last && { handoff: last }) } }),
      ready: ready.slice(0, TRACKS), elsewhere: elsewhere.slice(0, TRACKS), parked: parked.slice(0, TRACKS),
      totals: { ready: ready.length, elsewhere: elsewhere.length, parked: parked.length } };
  }

  const readCalls = async () => list((await call('bandCalls', { session, projectRepo: projectRepo || normDir(project) })).rows);
  // The same read names the tracks a review is due on, held or waiting.
  async function readWaiting(tracks) {
    const rows = await readCalls(), due = new Set(rows.filter(row => row.kind === 'review').map(row => row.id));
    for (const t of [...tracks?.ready ?? [], ...tracks?.elsewhere ?? []]) t.reviewDue = due.has(t.id);
    return rows.filter(row => CALL_KINDS.includes(row.kind)).map(describeCall);
  }
  function describeCall(row) {
    const { kind } = row;
    // A removal can quote the text it removes. Its page shows the rest.
    const scrubbing = kind === 'override' && row.change === 'scrub';
    const text = scrubbing ? 'Remove a saved text from ' + (list(row.records).length === 1 ? row.records[0] : list(row.records).length + ' records') :
      // How much text it changes says nothing to a person. Its page shows the change.
      line(String(row.text ?? '').replace(' (' + row.measure + ')', ''), 1000);
    return { key: callKey(row), row: { id: callKey(row).slice(0, 16), kind, text, ...(label(row.id) && { record: row.id }),
      ...(stamp(row.since) !== undefined && { since: stamp(row.since) }), ...(stamp(row.until) !== undefined && { until: stamp(row.until) }),
      ...(kind === 'override' && { change: typeof row.change === 'string' ? row.change : 'fix',
        why: scrubbing ? 'A session found text that should not stay on the board.' : line(row.reason, 1000),
        ...(!scrubbing && { measure: line(row.measure) }), records: list(row.records).filter(label).slice(0, 20),
        ...(row.expired ? { stale: 'expired' } : row.changed ? { stale: 'changed' } : {}), path: WEB.override(row.request) }) },
      presses: list(row.presses).flatMap(p => {
        const shown = { label: line(p.label, 64), ...(p.does && { does: line(p.does) }) };
        if (p.url) return [{ row: { ...shown, path: p.url } }];
        if (!CALL_VERBS.includes(p.verb)) return [];
        // Keep and Leave it removed change no record. Anything that does asks twice.
        const confirm = p.verb !== 'overrideAside' && !(p.verb === 'overrideDecide' && p.input?.decision === 'keep');
        return [{ row: { ...shown, ...(confirm && { confirm: true }) }, bind: { verb: p.verb, input: p.input, confirm } }];
      }) };
  }

  async function read() {
    const next = { unavailable: [] };
    // One at a time. The board has two slots for its slow reads, and the
    // held track's own refresh needs one.
    for (const [name, load] of [['questions', readQuestions], ['tracks', () => readTracks(next.questions)],
      ['calls', () => readWaiting(next.tracks)]]) {
      if (closed) throw new Error('Project view closed');
      try { next[name] = await load(); }
      catch { next[name] = page?.[name]; next.unavailable.push(name); }
    }
    page = next;
    readAt = now();
  }
  const current = () => !!page && !page.unavailable.length && now() - readAt < FRESH;
  function refresh() {
    reading ??= read().finally(() => { reading = undefined; });
    return reading;
  }

  function issue(bind) {
    const ticket = randomBytes(32).toString('hex');
    tickets.set(ticket, { ...bind, expiresAt: now() + TICKET });
    return ticket;
  }

  async function readPage({ fresh = false } = {}) {
    let stale = false;
    if (fresh || !current()) {
      // A read already on its way may have started before what the user just saw.
      const work = fresh && reading ? reading.catch(() => {}).then(refresh) : refresh();
      // An earlier page is better than a wait. The next read has the new one.
      if (page) stale = !await Promise.race([work.then(() => true), new Promise(done => setTimeout(done, fresh ? 8000 : 2500, false).unref?.())]);
      else await work;
    }
    for (const [id, t] of tickets) if (now() >= t.expiresAt) tickets.delete(id);
    if (tickets.size > 4000) throw new Error('Too many project cards');
    const own = held()?.id;
    const { questions, tracks, calls, unavailable } = page;
    return { at: readAt, ...(stale && { stale }), project: line(projectRepo ? projectRepo.split('/').pop() : normDir(project).split('/').pop(), 128),
      ...(own && { track: own }),
      questions: (questions?.rows ?? []).filter(row => !own || row.from.track !== own),
      ...(questions?.asleep?.length && { asleep: questions.asleep }),
      calls: (calls ?? []).slice(0, CALLS).map(({ key, row, presses }) => ({ ...row, choices: presses.map(p =>
        ({ ...p.row, ...(p.bind && { ticket: issue({ type: 'call', key, ...p.bind }) }) })) })),
      tracks: tracks ?? { ready: [], elsewhere: [], parked: [], totals: { ready: 0, elsewhere: 0, parked: 0 } },
      totals: { questions: questions?.total ?? 0, blocking: questions?.blocking ?? 0, calls: calls?.length ?? 0 },
      ...(unavailable.length && { unavailable }) };
  }

  function told(event, state, more = {}) {
    const row = { message: event.message ?? event.id, token: event.question.slice(1) + event.pick, state, ...more };
    // This PC's server keeps the one receipt the panel shows, past this helper.
    void local?.({ op: 'facts', receipt: row }).catch(() => {});
    return state;
  }
  // An answer the user typed in this thread, from their own verified message. It
  // counts for the wording that was open before they sent it, and says why when not.
  // late: sent while no helper ran for this thread. It counts for this thread's own open question.
  async function typed(event, at, late = false) {
    const { question: id, pick, note, unclear, loose } = event;
    let q;
    try { q = await call('show', { id }); }
    catch (error) {
      if (error?.status !== 400 && error?.status !== 404) throw error;
      return loose || late ? undefined : told(event, 'missing');
    }
    const track = held()?.id, near = mine(q.session) || (!!track && q.track === track);
    const here = near || (!loose && [q.projectRepo, normDir(q.projectDir)].some(name => name && names.has(name)));
    if (late && !(mine(q.session) && q.status === 'open')) return;
    if (!here) return loose ? undefined : told(event, 'missing');
    const name = { name: oneLine(q.name) || id };
    // Another device may have answered first. Only the answer the board holds counts as this one.
    const settled = ({ answer }) => {
      const stands = /^Q?(\d+[a-z])(?=[,.]|$)/.exec(answer ?? '')?.[1];
      return stands === id.slice(1) + pick ? told(event, 'already', name) : told(event, 'taken', { ...name, ...(stands && { stands }) });
    };
    if (q.status === 'answered') return settled(q);
    // One the thread took back meanwhile still takes the user's answer.
    if (!['open', 'snoozed'].includes(q.status) && !(q.status === 'dropped' && q.takenBack)) return told(event, 'missing', name);
    if (unclear) return told(event, 'unclear', { ...name, why: unclear });
    // The board keeps whole seconds, so an edit in the same second counts as later.
    if (stamp(q.created) > at || stamp(q.reworded?.at) + 999 >= at) return told(event, 'changed', name);
    if (!list(q.options).some(o => o?.type === pick)) return told(event, 'missing-option', name);
    if (wordsNeeded(q.kind, pick) && !note) return told(event, 'needs-words', name);
    const save = () => call('answer', { id: q.key, pick, ...(note && { note }), shown: q.version }, { user: session });
    let result;
    try { result = near && track && q.track === track && saveHeld ? await saveHeld(q.key, save, !event.notifyOwner) : await save(); }
    catch (error) {
      if (error?.status !== 400) throw error;
      q = await call('show', { id });
      return q.status === 'answered' ? settled(q) : told(event, 'changed', name);
    }
    readAt = 0;
    return told(event, result?.already ? 'already' : 'saved', name);
  }
  typed.saved = (event, name) => told(event, 'saved', { name });
  typed.lost = event => told(event, 'unconfirmed');

  // A choice the board put to the user, by the ticket its row carries.
  async function act({ ticket, confirmed }) {
    const bound = tickets.get(ticket);
    if (!bound || now() >= bound.expiresAt) return { status: 'refresh' };
    if (bound.confirm ? confirmed !== true : confirmed !== undefined) throw new Error('Invalid choice');
    tickets.delete(ticket);
    readAt = 0;
    // Repeat the read Home uses. A call whose facts moved is a different call.
    const live = (await readCalls()).find(row => callKey(row) === bound.key);
    const same = live && list(live.presses).find(p => p.verb === bound.verb && JSON.stringify(p.input) === JSON.stringify(bound.input));
    if (!same) return { status: 'refresh' };
    // The board refuses a request whose record moved, or that ran out: nothing was saved.
    const result = await call(bound.verb, bound.input, { user: session })
      .catch(error => { if (error?.status >= 400 && error.status < 500) return { changed: true }; throw error; });
    if (!result) throw new Error('Choice unconfirmed');
    return result.changed === true ? { status: 'refresh' } : { status: 'saved' };
  }

  // What concerns this thread and moved elsewhere. Its reads never join the caller's own pass.
  async function follow() {
    if (closed || !news || now() - newsAt < NEWS_EVERY) return;
    newsAt = now();
    await news.refresh();
  }

  let following;
  return {
    tick() { following ??= follow().catch(() => {}).finally(() => { following = undefined; }); },
    readPage, act, typed,
    async close() { closed = true; tickets.clear(); await Promise.allSettled([following, reading]); },
  };
}

// A suggestion only. The client offers it and never replaces typed words.
export function chatTitle({ pattern = NAME_DEFAULT, project, track, handoff, workstream, workstreamName }) {
  // T3 keeps a title and may show it elsewhere, so a path or a link stays out of it.
  const screened = (value, max) => display(line(value, max));
  const name = screened(track.name, 256);
  if (name === '[private]') return;
  const leg = legAfter(handoff);
  const text = screened(fillName(pattern, { project, track: track.id, leg, trackName: name, workstream, workstreamName }), 200);
  return { track: track.id, leg, name, ...(text && text !== '[private]' && { text }) };
}
