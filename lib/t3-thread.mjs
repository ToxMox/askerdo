/* The one place a T3 thread's track, questions and presses are read and saved: this PC's local server
   (docs/t3/one-owner.md, "One place to read and write"). The answer comes from the server's copy of the board,
   whichever PC the thread runs on. The card and checkout code loads once a T3 thread asks. */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loopStep, readBody, send } from './local-route.mjs';
import { checkoutOfLater, normDir, repoOf } from './project-id.mjs';
import { writeAtomic } from './store-io.mjs';
import { isOwner, ownerOf } from './t3-owner.mjs';
import { wordsFor } from '../integration/t3/system-words.mjs';
import { typedText } from '../integration/t3/typed-answers.mjs';
import { CLAIM_MS, noticeId, stateName } from './t3-posts.mjs';
import { machineOf } from './t3-machines.mjs';
import { givenElsewhere, HEARD_MS, WEB } from '../server/paths.mjs';
import { asksGo, wordsNeeded } from '../server/ask-shape.mjs';

const sys = wordsFor(process.platform);

/* The routes' version: a panel that meets another one says that AskerDo needs its update. */
export const PANEL = 1;
const ID = { track: /^TR-[1-9]\d{0,8}$/, question: /^Q[1-9]\d{0,8}$/, wakeOn: /^(?:T-|TR-|WS-|Q)[1-9]\d{0,8}$/, record: /^K-[1-9]\d{0,14}$/ };
const NOTE_MAX = 8000, SAVE_EVERY = 10000, SETTLE_MS = 1500, POSTS = 50, MACHINE_MS = 60000, PAGES = 20, SETTINGS_MS = 15000, ROW_MS = 60000, NOTE_CUT = 160, CARDS = 200, KEY_MS = 60000, LOOKED_MS = 600000, WINDOW_MS = 15000, BOX_TRIES = 3, SAID_MS = 15000, BUSY_MS = 30000;

const list = (v) => (Array.isArray(v) ? v : []);
const hash = (v) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
const ms = (v) => { const at = Date.parse(v); return at >= 0 ? at : undefined; };
/* the user in a terminal, or in the session or thread named after the colon */
const byUser = (by) => /^user(?::|$)/.test(by ?? '');
const bad = (why, status = 400) => Object.assign(new Error(why), { status });
/* The panel of 0.12.1 and before reads the new version here, and knows none of what comes after the install. */
const olderPanel = (release) => (release?.state === 'installed' || release?.step === 'screens' ? undefined : release);
const refused = (e) => Number(e?.status) >= 400 && Number(e.status) < 500 && ![401, 403, 426].includes(e.status);

/* createThreads({ board, dir, own, log, now }): `board()` is the local board or null, `dir` holds the last known
   states, `own()` the T3 environments of this PC, `box(owner, line)` writes to a session's inbox and has it read, `reader(thread)`
   how its T3 reader stands, `health()` what is wrong with its T3 setup, `later()` what waits for a thread's agents and
   `taken(thread)` starts the reader of a thread that took a track by a press. */
export function createThreads({ board, dir, own = () => [], box = async () => {}, reader = () => undefined, health = async () => null, follows: following = () => undefined, releases = () => undefined, keysPlace = () => undefined, later = () => null, taken = () => {}, log = () => {}, now = Date.now }) {
  const states = new Map(), machines = new Map();
  let code;
  const shapes = () => (code ??= Promise.all([import('../integration/t3/project-view.mjs'), import('../integration/t3/panel.mjs'), import('./t3-switch.mjs'), import('../integration/t3/thread-extras.mjs'), import('../server/verbs/task-block.mjs').then(({ isBoardLine }) => ({ isBoardLine }))])
    .then((parts) => Object.assign({}, ...parts)));

  /* ---- the last known state, one file per thread, never expiring ---- */

  function stateOf(thread) {
    let s = states.get(thread);
    if (s) return s;
    try { s = JSON.parse(readFileSync(join(dir, stateName(thread)), 'utf8')); } catch { /* first seen here */ }
    if (s?.v !== PANEL || s.thread !== thread) s = { v: PANEL, thread };
    delete s.letting;
    states.set(thread, s);
    return s;
  }
  /* the reader names the thread's folder, and until one runs the window that shows the thread does */
  const folderOf = (s) => s.t3?.folder ?? s.folder;
  const savedAt = new Map();
  /* `due`: only the clock moved, so it is written at most every SAVE_EVERY */
  function save(s, due = false) {
    const at = savedAt.get(s.thread) ?? 0;
    if (due && now() - at < SAVE_EVERY) return;
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      /* a window on another PC reads here what this one waits for */
      writeAtomic(join(dir, stateName(s.thread)), JSON.stringify({ ...s, letting: lettingOf(s) }));
      savedAt.set(s.thread, now());
    } catch (e) { log('T3 threads: the last known state did not save: ' + e.message); }
  }

  /* ---- what the board says ---- */

  const word = (owner, w) => ({ by: w.session !== owner ? 'other' : w.worker === 'agent' ? 'agent' : 'thread',
    ...(w.session !== owner && { app: isOwner(w.session) ? 'T3' : 'Claude' }), ...(w.pc && { pc: w.pc }), ...(w.job && { job: w.job }),
    ...(w.agentId && { agent: w.agentId }), ...(ms(w.since ?? w.started) && { since: ms(w.since ?? w.started) }), ...(ms(w.heard) && { heard: ms(w.heard) }) });

  async function cardOf(lb, q, x) {
    const whole = list(q.labels).includes('placement') && !q.placement ? (await lb.read('show', { id: q.id })).result : q;
    const card = x.describe(whole, x.filedOf(whole));
    return { id: q.id, version: q.version, name: x.shownLine(q.name) || q.id, kind: q.kind ?? (card?.options.length ? 'choice' : 'general'), blocking: q.blocking === true,
      ...(card ?? { readOnly: true }), ...(q.track && { track: q.track }), ...(ms(q.created) && { askedAt: ms(q.created) }), ...(q.pc && { pc: q.pc }),
      ...(list(q.gates).length && { waiting: list(q.gates).map((id) => ({ id, ...(lb.record(id)?.name && { name: x.shownLine(lb.record(id).name) }) })) }), path: WEB.record(q.id) };
  }

  /* A question no list of the board names any more, by its own row: kept until the board changes it, and read
     again after ROW_MS for a change made while this PC was offline. */
  const settledRows = new Map(), pressed = new Map(), finished = new Map();
  let followed;
  /* the questions answered since the waiting posts were last looked for, or all of them after a new board */
  let news = null;
  function follow(lb) {
    if (followed === lb) return;
    followed = lb;
    settledRows.clear();
    news = null;
    lb.onRow?.((ev) => {
      if (ev.kind !== 'question') return;
      const id = ev.head?.label ?? ev.id;
      settledRows.delete(id);
      if (['answer', 'amend'].includes(ev.verb)) { pressed.set(id, byUser(ev.by)); news?.add(id); }
    });
  }
  async function ownRow(lb, id, x) {
    const had = settledRows.get(id);
    if (had && now() - had.at < ROW_MS) return had.row;
    let row = null;
    try {
      const { result: q } = await lb.read('show', { id });
      const pick = chosen(q), words = (q.answer ?? '').split('\n\nEarlier answer, given ')[0];
      row = { ...await cardOf(lb, q, x), state: q.status, ...(q.status === 'snoozed' && { wakes: x.wakesText(q) }),
        ...(q.status === 'dropped' && q.takenBack && { takenBack: { reason: x.shownLine(q.takenBack.reason, 300), ...(asksGo(q) && { noGo: true }), ...(ms(q.takenBack.at) && { at: ms(q.takenBack.at) }),
          ...(q.takenBack.stands && { stands: { id: q.takenBack.stands, ...(lb.record(q.takenBack.stands)?.name && { name: x.shownLine(lb.record(q.takenBack.stands).name) }) } }) } }),
        ...(q.status === 'answered' && { ...stood(q, pick, pick ? words.split('. Why: ').slice(1).join('. Why: ') : words), at: ms(q.answered) }) };
    } catch (e) { if (e.status !== 400 && e.status !== 404) throw e; }
    settledRows.set(id, { at: now(), row });
    return row;
  }
  const stood = (q, pick, note) => ({ chosen: pick ?? null, ...(pick && { option: list(q.options).find((o) => o.type === pick)?.option }), ...(note && { note }) });

  /* The board sends the first NOTE_CUT characters of a note. The record's journal has it whole, until it is taken back. */
  const wholeNotes = new Map();
  async function savedRow(lb, { id, kind, title, at: when, words, state }, x) {
    const row = { id, kind, title, at: ms(when), when, state, ...(words && { words }) };
    if (kind !== 'note' || title.length < NOTE_CUT) return row;
    const key = id + ' ' + when;
    if (!wholeNotes.has(key)) {
      const journal = state === 'saved' && await lb.read('readRecord', { id }).then((r) => r.result.journal, () => undefined);
      const body = journal && ('\n\n' + journal).split('\n\n' + when + ': ').slice(1).map((s) => s.split(/\n\n(?=\d{4}-\d\d-\d\dT[\d:]{8}\S*: )/)[0]).find((s) => s.replace(/\s+/g, ' ').trim().startsWith(title.trimEnd()));
      if (!body) return { ...row, title: x.cutWords(title + '...', NOTE_CUT) };
      if (wholeNotes.size > 200) wholeNotes.clear();
      wholeNotes.set(key, x.shown(body, 8192));
    }
    const text = wholeNotes.get(key), line = x.shownLine(text, NOTE_CUT);
    return { ...row, title: line, ...(text !== line && { text }) };
  }

  async function readBoard(lb, owner, { cards: told = [], typed = [], board: was } = {}) {
    follow(lb);
    const x = await shapes();
    const got = lb.owned(owner), { track } = got;
    const read = (name, input) => lb.read(name, input).then((r) => r.result);
    const [runs, saved, live, history] = await Promise.all([read('sessionRuns', { session: owner }),
      /* a board older than this read has none to show */
      read('savedRecords', { session: owner }).catch(() => []),
      track && read('trackView', { track: track.key, leaseSequence: true, recentAnswers: true, recentActivity: true, foundThisLeg: true }), track && read('trackHandoffs', { track: track.key })]);
    const work = track && await read('rightNow', { session: owner, track: track.key }).catch(() => undefined);
    const t0 = performance.now();
    const more = track && x.describeWork({ ...live, tasks: live.tasks ?? track.tasks }, { work, session: owner, prior: finished.get(owner + track.key) });
    if (more) finished.set(owner + track.key, more.seen);
    const open = got.questions.filter((q) => q.status === 'open'), asleep = got.questions.filter((q) => q.status === 'snoozed');
    const cards = await Promise.all(x.shortList(open).map((q) => cardOf(lb, q, x)));
    const answered = new Set();
    const answers = await Promise.all(list(live?.recentAnswers).slice(0, 20).filter(({ question: q, event }) =>
      ['answer', 'amend'].includes(event?.verb) && q?.track === track.id && !answered.has(q.id) && answered.add(q.id)).map(async ({ question: q, event }) => ({
      ...await cardOf(lb, q, x), state: 'answered', ...stood(q, event.changes?.chosen?.[1], x.shown(event.note)), ...(event.verb === 'amend' && { amended: true }), at: ms(event.at),
      how: byUser(event.by) ? 'pressed' : 'recorded' })));
    /* every other question the replies tell, for as long as they tell it, each in the one list of its state */
    const listed = new Set([...got.questions, ...answers].map((q) => q.id));
    const rest = (await Promise.all(told.filter((id) => !listed.has(id)).map((id) => ownRow(lb, id, x)))).filter(Boolean);
    const old = new Map(list(was?.part.answers).map((a) => [a.id, a]));
    for (const row of rest) if (row.state === 'answered') {
      const by = pressed.has(row.id) ? (pressed.get(row.id) ? 'pressed' : 'recorded') : old.get(row.id)?.version === row.version ? old.get(row.id).how : undefined;
      answers.push({ ...row, ...(by && { how: by }) });
    }
    /* the thread may have recorded the user's typed words itself before its reader reached the message */
    for (const a of answers) if (typed.some((r) => r.question === a.id && r.pick === a.chosen && (r.state === 'saved' || (r.state === 'already' && a.how !== 'pressed')))) a.how = 'typed';
    answers.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    const at = now(), mine = runs.runs.filter((r) => r.session === owner);
    const working = list(track?.tasks).filter((t) => ['running', 'unconfirmed'].includes(t.word?.is))
      .map((t) => ({ id: t.id, name: x.shownLine(t.name) || t.id, state: t.word.is, who: word(owner, t.word) }));
    /* work in hand that sits on no track of this thread */
    for (const r of mine) if (!r.ended && r.worker === 'session') for (const t of list(r.tasks)) if (!working.some((w) => w.id === t.id) && !list(track?.tasks).some((w) => w.id === t.id))
      working.push({ id: t.id, name: x.shownLine(t.name) || t.id, state: at - ms(r.heard) > HEARD_MS ? 'unconfirmed' : 'running', who: word(owner, r), elsewhere: true });
    const part = {
      track: track ? { ...x.describeTrack(track, owner), ...more.out, version: live.leaseSeq, since: ms(track.holder.since), workstream: got.workstream, workstreamName: x.shownLine(got.workstreamName),
        path: WEB.record(track.id) } : null,
      working, questions: [...cards, ...rest.filter((r) => r.state === 'open').map((r) => ({ ...r, elsewhere: true }))], answers,
      asleep: [...asleep.map(x.sleepRow), ...rest.filter((r) => r.state === 'snoozed').map((r) => ({ ...r, elsewhere: true }))],
      dropped: rest.filter((r) => r.state === 'dropped').map(({ id, version, name, kind, ask, takenBack }) => ({ id, version, name, kind, ask, ...(takenBack && { takenBack }) })),
      agents: mine.filter((r) => r.worker === 'agent').map((r) => ({ ...word(owner, r), state: at - ms(r.heard) > HEARD_MS ? 'unconfirmed' : 'running',
        tasks: list(r.tasks).map((t) => ({ id: t.id, name: x.shownLine(t.name) || t.id })) })),
      handoffs: list(history?.handoffs).slice(-10).reverse().map((h) => ({ id: h.id, status: h.status, focus: x.shownLine(h.focus, 400), ...(ms(h.created) && { at: ms(h.created) }), path: WEB.record(h.id) })),
      /* the board writes a line of its own on a task whose question was answered: the answer shows already */
      saved: await Promise.all(saved.filter((row) => row.kind !== 'note' || !x.isBoardLine(row.title)).map((row) => savedRow(lb, row, x))),
      ...(track?.holder.pc && { pc: track.holder.pc }), repos: got.repos,
    };
    loopStep('T3 thread build', t0);
    return part;
  }

  /* The settings in force for the thread, read again at most every SETTINGS_MS and never waited for twice. */
  const prefs = new Map();
  async function settingsOf(lb, s, part) {
    const { track } = part, had = prefs.get(s.thread), key = track && track.id + '|' + folderOf(s) + '|' + s.t3?.provider;
    if (!track) return undefined;
    if (had?.key === key && now() - had.at < SETTINGS_MS) return had.value;
    const work = shapes().then((x) => x.threadSettings((name, input) => lb.read(name, { ...input }).then((r) => r.result), { track: { key: lb.owned(ownerOf(s.thread)).track?.key, id: track.id, name: track.name, workstream: track.workstream },
      cwd: folderOf(s), provider: s.t3?.provider, handoff: part.handoffs[0], workstreamName: track.workstreamName })).catch((e) => { log('T3 threads: settings: ' + e.message); return had?.value; });
    const next = { key, at: now(), value: had?.key === key ? had.value : undefined };
    prefs.set(s.thread, next);
    if (next.value) { void work.then((v) => { next.value = v; }); return next.value; }
    return next.value = await work;
  }

  /* Why the track this thread had is no longer its own: the one lasting reason a panel tells. */
  async function overOf(lb, owner, was) {
    const { result: t } = await lb.read('trackView', { track: was.id });
    if (t.holder?.session === owner) return undefined;
    const reason = t.holder ? 'taken' : t.state === 'done' ? 'finished' : ['dropped', 'folded'].includes(t.state) ? 'dropped' : ['waiting', 'parked'].includes(t.state) ? 'handed' : 'released';
    return { reason, track: was.id, name: was.name, at: now(), ...(t.state === 'parked' && { parked: true }), ...(t.holder && { by: word(owner, t.holder) }) };
  }

  /* `last`: what an earlier read found, for while the board cannot say */
  async function hostOf(lb, environment, pc, last) {
    const mine = own();
    if (!environment || !mine.length) return { ...(pc && { pc }), here: !pc || pc === await lb?.pc() };
    if (mine.includes(environment)) return { here: true, ...(lb && { pc: await lb.pc() }) };
    let m = machines.get(environment);
    if ((!m || now() - m.at > MACHINE_MS) && lb?.status().online) {
      const is = await machineOf(environment, (name, input) => lb.call(name, { input }));
      /* a board gone in the middle said nothing about that PC */
      if (is || lb.status().online) machines.set(environment, m = { at: now(), is });
    }
    if (!m) return { here: false, ...((last?.pc ?? pc) && { pc: last?.pc ?? pc }), ...(last?.known !== undefined && { known: last.known }) };
    /* known false: that PC reported to no board this one is on */
    return { here: false, known: !!m.is, ...((m.is?.pc ?? pc) && { pc: m.is?.pc ?? pc }) };
  }

  /* Which PC runs the thread: what the caller or a window here says, else the PC that holds its track. */
  async function whereIs(thread, environment) {
    const owner = ownerOf(thread), lb = board();
    if (!owner) return { here: true };
    const s = stateOf(thread);
    return hostOf(lb, environment ?? s.environment, (lb?.status().loaded ? lb.owned(owner).track?.holder?.pc : undefined) ?? s.board?.part.pc, s.host);
  }

  /* The one thing in the way of a thread, and what the user can do about it. `far` is what the window alone sees of
     a thread's own PC: `reach` false when its T3 does not answer, `t3` the time in that PC's last known state, or null. */
  function noticeOf(lb, { host, live, far, empty }) {
    const say = (is, says) => ({ is, says }), pc = host.pc ?? 'the ' + sys.other + ' that runs this thread', TYPE = ' Until then, answer by typing its token in a message, such as 28a.';
    const old = lb?.status().protocol;
    if (old) return say('update', 'Nothing can be saved from this ' + sys.pc + ': ' + old.says + '. To fix it, ' + old.fix + '.' + (host.here ? '' : TYPE));
    if (!lb) return say('no-board', 'This ' + sys.pc + ' is on no AskerDo board, so no questions, tracks or decisions are kept here. Help in this panel says how to get one, under Set up AskerDo on this ' + sys.pc + '.' + (host.here ? '' : TYPE));
    if (!live) return say('board-away', 'The board does not answer, so this is what AskerDo last saw and nothing can be saved. Turn on the ' + sys.other + ' that runs the board, or check the connection to it.');
    if (host.here) return undefined;
    if (host.known === false && empty) {
      return say('apart', typeof far?.t3 === 'number' ? 'AskerDo on the ' + sys.other + ' that runs this thread is on another board. To answer with a press here, join both ' + sys.other + 's to one board: askerdo join-code on one gives the code for the other.' + TYPE
        : 'The ' + sys.other + ' that runs this thread has no AskerDo on this board: it is on another board, has an older AskerDo or has none. Install or update AskerDo there and join it with a code from askerdo join-code on this ' + sys.pc + '.' + TYPE);
    }
    if (far?.reach === false) return say('pc-away', 'T3 on ' + pc + ' does not answer. You can still answer here: a press saves now, and T3 on this ' + sys.pc + ' sends it to the thread once ' + pc + ' is back.');
    if (far && (far.t3 === null || now() - far.t3 > HEARD_MS)) {
      return say('reader-away', 'AskerDo on ' + pc + ' does not read this thread now. ' + (empty ? 'It may be older than AskerDo here: update it there, then open the thread in T3 there.' + TYPE
        : 'Answer with a press here, which saves and reaches the thread; a typed token may not be saved. Its agents and context figure show again once AskerDo runs there.'));
    }
    return undefined;
  }

  /* the questions this thread's replies tell: those it had, and those its panel names */
  const kept = (ids, had) => [...new Set([...ids, ...list(had)])].filter((id) => ID.question.test(id)).slice(0, CARDS);

  const reading = new Map();
  /* One read per thread at a time. A read the board cannot answer leaves the last known part as it was. */
  function refresh(thread) {
    const lb = board(), s = stateOf(thread);
    if (!lb?.status().online || !lb.status().loaded) return Promise.resolve(false);
    if (reading.has(thread)) return reading.get(thread);
    const work = (async () => {
      const owner = ownerOf(thread), part = await readBoard(lb, owner, s), was = s.board, had = was?.part.track;
      const settings = await settingsOf(lb, s, part);
      if (settings) part.settings = settings;
      if (part.track) delete s.over;
      else if (had) { const over = await overOf(lb, owner, had); if (over) s.over = over; }
      s.cards = kept([...part.questions, ...part.asleep].map((q) => q.id), s.cards);
      const same = JSON.stringify(was?.part) === JSON.stringify(part);
      if (s.tried) await savedAfterAll(lb, s);
      await fromElsewhere(lb, s, part);
      s.board = { at: now(), part };
      save(s, same);
      return true;
    })().catch((e) => { log('T3 threads: ' + thread + ' kept its last known state: ' + e.message); return false; }).finally(() => reading.delete(thread));
    reading.set(thread, work);
    return work;
  }

  /* the first message that carried the answer saved it, whoever wrote it to the board */
  const receipts = (s, answers) => list(s.typed).map((r, i, all) => (r.state === 'already' && all.findIndex((o) => o.question === r.question) === i
    && answers.some((a) => a.id === r.question && a.how === 'typed' && a.chosen === r.pick) ? { ...r, state: 'saved' } : r));
  /* a claim is kept in the file, so a server that starts again gives no second window the same message */
  const inHand = (p) => now() - (p.claimed ?? -Infinity) < CLAIM_MS;
  const waiting = (s) => list(s.post).filter((p) => !inHand(p));
  const asPost = ({ claimed: _, elsewhere: __, boxed: ___, ...p }) => p;

  /* The whole answer for one thread. `live` false draws the last seen mark; each part has its own time. */
  async function threadView({ thread, environment, cards, far }) {
    const owner = ownerOf(thread);
    if (!owner) throw bad('this thread is a delegate or has no T3 thread id, so it owns nothing', 404);
    const s = stateOf(thread);
    /* a window here shows the thread, so its T3 says where the thread runs */
    if (typeof environment === 'string' && environment && s.environment !== environment) { s.environment = environment; delete s.host; save(s); }
    const more = list(cards).some((id) => !list(s.cards).includes(id));
    if (more) { s.cards = kept(cards, s.cards); if (reading.has(thread)) await reading.get(thread); }
    const live = await refresh(thread), lb = board();
    const { track = null, working = [], questions = [], asleep = [], answers = [], dropped = [], agents = [], handoffs = [], saved = [], pc, repos = [], settings } = s.board?.part ?? {};
    const host = await hostOf(lb, environment, pc, s.host);
    if (!host.here && host.known !== undefined && JSON.stringify(s.host) !== JSON.stringify(host)) { s.host = host; save(s); }
    const notice = noticeOf(lb, { host, live, empty: !track && !questions.length, far: far && typeof far === 'object' ? { reach: far.reach, t3: Number.isFinite(far.t3) ? far.t3 : null } : undefined });
    const follows = host.here ? following() : undefined, release = host.here ? olderPanel(releases()?.here()) : undefined;
    const stands = host.here ? reader(thread) : { state: 'elsewhere', says: 'This thread runs in T3 on ' + (host.pc ?? 'another ' + sys.other) + ', and AskerDo there reads it.' };
    return { v: PANEL, thread, owner, live, now: now(), at: { ...(s.board && { board: s.board.at }), ...(s.t3 && { t3: s.t3.at }) },
      board: !lb ? 'none' : live ? 'ready' : 'away', host, ...(notice && { notice }), ...(follows && { follows }), ...(release && { release }), track, working, questions, asleep, answers, dropped, typed: receipts(s, answers), agents, handoffs, saved, repos, ...(settings && { settings }),
      ...(lettingOf(s) && { letting: lettingOf(s) }), ...(s.over && { over: s.over }), ...(s.t3 && { t3: s.t3 }), ...(stands && { reader: stands }), post: waiting(s).map(asPost) };
  }

  /* ---- the rest of the thread's project: free tracks, other questions and what waits on the user ---- */

  const pages = new Map();
  /* The project the thread works in, for every view that shows one. */
  async function projectOf(lb, { thread, environment, folder }) {
    const s = stateOf(thread), { here } = await hostOf(lb, environment, s.board?.part.pc, s.host);
    /* another PC's folder says nothing here, so the project is the one the track's workstream names */
    if (here && typeof folder === 'string' && folder && s.folder !== folder) { s.folder = folder; save(s); }
    const cwd = here ? folderOf(s) : undefined, top = cwd && await checkoutOfLater(cwd);
    const repo = (cwd && repoOf(cwd)) || s.board?.part.repos?.[0], project = top ? normDir(top) : repo;
    return { project, repo };
  }
  async function pageOf(lb, body) {
    const { thread } = body, owner = ownerOf(thread), x = await shapes(), { project, repo } = await projectOf(lb, body);
    if (!project) return null;
    const key = project + '|' + (repo ?? ''), had = pages.get(thread);
    if (had?.key === key && had.lb === lb) return had.view;
    await had?.view.close();
    const call = (name, input, actor) => (lb.isRead(name) ? lb.read(name, input).then((r) => r.result) : lb.call(name, { input, ...actor }, { press: true }));
    const view = x.createProjectView({ call, project, projectRepo: repo, session: owner, held: () => lb.owned(owner).track ?? undefined });
    pages.set(thread, { key, lb, view });
    if (pages.size > PAGES) { const [first, old] = pages.entries().next().value; pages.delete(first); void old.view.close(); }
    return view;
  }

  /* What became of an answer the user typed: one receipt per message and question. The same message heard again
     finds its own answer on the board, which takes nothing from "saved". */
  function receive(thread, { message, token, state, name, why, stands }) {
    const [, number, pick] = /^(\d{1,9})([a-z])$/.exec(token) ?? [];
    if (!number || typeof message !== 'string' || !message) return {};
    const s = stateOf(thread), question = 'Q' + number, mine = (r) => r.message === message && r.question === question, was = list(s.typed).find(mine);
    if (was?.state === 'saved' && was.pick === pick) return {};
    s.typed = [...list(s.typed).filter((r) => !mine(r)), { message, question, pick, state, ...(name && { name }), ...(why && { why }), ...(stands && { stands }), at: now() }].slice(-CARDS);
    save(s);
    return {};
  }

  /* Whether the user typed this message, by what T3 recorded of who wrote it. Only a read that began after it says so:
     an earlier one knows an agent's words as the user's when they typed the same before. Nothing read is a no. */
  const said = new Map();
  async function typed(thread, text) {
    const mark = hash(typedText(text)), asked = Date.now();
    for (;;) {
      const s = said.get(thread);
      if (s?.at >= asked && s.typed.includes(mark)) return true;
      if (s?.at > asked + 1000 || Date.now() - asked > SAID_MS) return false;
      await new Promise((ok) => setTimeout(ok, 250));
    }
  }
  /* Whether the thread or an agent of it works now; null where no reader on this PC has just said so. */
  const busy = (thread) => { const { t3 } = stateOf(thread); return t3 && typeof t3.busy === 'boolean' && now() - t3.at < BUSY_MS ? t3.busy : null; };

  /* What only T3 knows, from the thread's reader on this PC: folder, provider, busy, its agents, the context figure. */
  async function heard({ thread, facts, receipt, notice }) {
    const owner = ownerOf(thread);
    if (!owner) return {};
    if (receipt) return receive(thread, receipt);
    if (notice) return claimNotice(thread, notice);
    /* asked with nothing to say: which track the thread holds now */
    if (!facts || typeof facts !== 'object') return { track: (board()?.status().loaded && board().owned(owner).track?.id) || null };
    const { notices, unsure, said: heardSaid, ...rest } = facts;
    if (Array.isArray(heardSaid?.typed)) said.set(thread, heardSaid);
    const s = stateOf(thread), { at: _, ...was } = s.t3 ?? {};
    s.t3 = { ...rest, at: now() };
    const moved = Array.isArray(notices) && keepNotices(s, notices, list(unsure));
    save(s, !moved && JSON.stringify(was) === JSON.stringify(rest));
    await refresh(thread);
    return { track: s.board?.part.track?.id ?? null };
  }

  /* What an agent on another PC came to and T3 did not say (integration/t3/worker-waits.mjs): one message, for the first
     that can bring it. An open window posts it, a working thread gets it at its next step, and an idle Claude thread
     no window took it for starts its turn from its inbox. T3's own word meanwhile withdraws it. */
  function keepNotices(s, notices, unsure) {
    let moved = false;
    for (const { key, text, agent } of notices) if (!list(s.notices).some((n) => n.key === key)) {
      s.notices = [...list(s.notices), { key }].slice(-POSTS);
      s.post = [...list(s.post), { id: noticeId(key), at: now(), start: text, track: s.board?.part.track?.id ?? '', key, agent }].slice(-POSTS);
      moved = true;
    }
    const stands = (p) => !p.key || inHand(p) || notices.some((n) => n.key === p.key) || unsure.includes(p.agent);
    if (!list(s.post).every(stands)) { s.post = s.post.filter(stands); moved = true; }
    for (const p of list(s.post)) if (p.key && !(p.boxed >= BOX_TRIES) && !inHand(p) && s.t3.provider === 'claudeAgent' && now() - p.at >= WINDOW_MS) {
      const line = p.boxed ? undefined : { at: new Date(now()).toISOString(), kind: 'agent', id: p.id, name: 'An agent on another ' + sys.other, by: 'board:t3', note: p.start };
      p.boxed = (p.boxed ?? 0) + 1;
      moved = true;
      box(ownerOf(s.thread), line).catch((e) => { if (line) p.boxed = undefined; log('T3 threads: an agent\'s end did not reach the inbox: ' + e.message); });
    }
    return moved;
  }
  async function claimNotice(thread, { key, id = noticeId(key), step, by }) {
    const s = stateOf(thread), here = () => list(s.post).some((p) => p.id === id), known = list(s.notices).find((n) => noticeId(n.key) === id);
    if (!known) return { yours: false };
    /* the plugin's inbox keeps its line until the thread has it, so taking it ends the message for everyone else */
    if (known.by && known.by === by) return { yours: true };
    const { yours } = await told(thread, { id, step });
    if (yours && by) { known.by = by; await told(thread, { id, step: 'sent' }); }
    return { yours, ...(!here() && !yours && { told: true }) };
  }

  /* ---- the user's presses ---- */

  /* A press is the user's on this PC, never the thread's, so it can take no task and let go of no track. */
  const press = (lb, name, input, owner) => lb.call(name, { input, user: owner }, { press: true });
  const act = (lb) => (name, input, actor) => lb.call(name, { input, ...actor });
  /* the board holds this very answer now */
  const holds = (q, p) => q.status === 'answered' && (p.pick ? chosen(q) === p.pick : (q.answer ?? '').includes(p.note));
  const chosen = (q) => /^Q?\d+([a-z])(?=[,.]|$)/.exec(q.answer ?? '')?.[1];
  /* The copy follows the board's own row, so the read after a press already shows it. It holds no closed question:
     one that `opens` again is there once the row came. */
  async function settled(lb, q, opens = false) {
    const until = Date.now() + SETTLE_MS;
    while (Date.now() < until && lb.record(q.id)?.version === (opens ? undefined : q.version)) await lb.wait(lb.status().seq, Math.max(1, Math.min(250, until - Date.now())));
  }
  async function questionOf(lb, { question, version }) {
    if (!ID.question.test(question) || !Number.isSafeInteger(version)) throw bad('name the question and the version you saw');
    const q = await lb.now(question);
    if (!q || q.id !== question) throw bad('no question ' + question, 404);
    return q;
  }

  const toPost = (s, say) => { s.post = [...list(s.post).filter((p) => p.question?.id !== say.question.id || inHand(p)), { ...say }].slice(-POSTS); };
  const claim = (s, entry) => { entry.claimed = now(); save(s); return entry; };
  /* An answer whose press got no reply: once the board shows it, a window here posts it like any other. */
  async function savedAfterAll(lb, s) {
    const { version, say } = s.tried ?? {};
    const q = say && await lb.now(say.question.id).catch(() => null);
    if (!q || (q.version === version && now() - say.at < CLAIM_MS)) return false;
    const ours = q.version !== version && holds(q, say);
    delete s.tried;
    if (ours) toPost(s, say);
    save(s);
    return ours;
  }

  /* An answer the user gave anywhere but in this thread (a terminal, a Claude session, another thread) since the
     thread was last read: a window posts it like a press here, so an idle thread hears it at once. */
  async function fromElsewhere(lb, s, part) {
    const owner = ownerOf(s.thread), was = s.board?.part, had = s.looked, looked = {};
    const asked = new Set([...list(was?.questions), ...list(was?.asleep)].map((q) => q.id));
    for (const a of part.answers) {
      looked[a.id] = a.version;
      if (!was || had?.[a.id] === a.version || !(asked.has(a.id) || (had && part.track && was.track?.id === part.track.id))) continue;
      const last = list((await lb.read('activity', { id: a.id, limit: 20 })).result.lines).find((l) => ['answer', 'amend'].includes(l.verb));
      if (!last || !givenElsewhere(last.by, owner) || Array.isArray(last.changes) || ms(last.ts) < s.board.at - LOOKED_MS) continue;
      const { result: q } = await lb.read('show', { id: a.id }), pick = last.changes?.chosen?.[1], amended = last.verb === 'amend', created = q.placement?.created;
      /* the thread that holds the question's track hears it, else the one that asked, as the inbox has it */
      if (q.track && !list(q.labels).includes('placement') ? q.track !== part.track?.id : q.session !== owner) continue;
      const id = hash(['answer', q.key, 'row', last.seq]);
      if (q.status !== 'answered' || [...list(s.post), ...list(s.posted)].some((p) => p.id === id)) continue;
      toPost(s, { id, at: now(), elsewhere: true, question: { id: q.id, name: q.name, ask: q.ask }, ...(pick && { pick, option: list(q.options).find((o) => o.type === pick)?.option }), ...(a.note && { note: a.note }),
        ...(amended && { amended: true }), ...(q.track && { track: q.track }), ...(created?.id && { filed: { task: created.id, track: created.track, ...(created.where && { where: created.where }) } }) });
    }
    s.looked = looked;
  }

  let known;
  /* What waits for any thread this PC has seen, for a window that may show another one. Only a thread whose
     question was answered since the last look is read from the board. */
  async function waitingHere() {
    const lb = board();
    if (!lb?.status().online || !lb.status().loaded) return { threads: [] };
    follow(lb);
    known ??= readdir(dir).catch(() => []).then((names) => Promise.all(names.filter((n) => n.endsWith('.json')).map(async (n) => {
      try { const { thread } = JSON.parse(await readFile(join(dir, n), 'utf8')); if (stateName(thread) === n) stateOf(thread); } catch { /* half written, or no thread's */ }
    })));
    await known;
    const answered = news;
    news = new Set();
    for (const s of [...states.values()]) {
      const owner = ownerOf(s.thread), part = s.board?.part;
      if (!owner || !part) continue;
      const got = lb.owned(owner), open = new Set(got.questions.map((q) => q.id));
      const mine = answered && [...answered].some((id) => [...list(part.questions), ...list(part.asleep), ...list(part.answers)].some((q) => q.id === id) || (got.track && lb.record(id)?.track === got.track.id));
      if ((mine || [...list(part.questions), ...list(part.asleep)].some((q) => !q.elsewhere && !open.has(q.id))) && !await refresh(s.thread)) for (const id of answered ?? []) news.add(id);
    }
    return { threads: [...states.values()].map((s) => ({ thread: s.thread, environment: s.environment ?? own()[0], posts: waiting(s).map((p) => p.id) })).filter((t) => t.environment && t.posts.length) };
  }

  async function answer(lb, thread, body, amend = false) {
    const { pick, note } = body, owner = ownerOf(thread);
    if ((pick !== undefined && !/^[a-z]$/.test(pick)) || (note !== undefined && (typeof note !== 'string' || !note.trim() || note.length > NOTE_MAX)) || (!pick && !note)) throw bad('an answer is a letter, words, or both');
    const q = await questionOf(lb, body);
    const stands = (now_) => (now_.status === 'answered' ? { status: 'taken', posts: false, stands: { pick: chosen(now_), text: now_.answer } } : { status: 'changed', posts: false, is: now_.status, version: now_.version });
    /* the thread took it back while the user was answering: their answer wins, unless it was reworded in between */
    const late = !amend && q.status === 'dropped' && !!q.takenBack && !(q.reworded?.version > body.version);
    if (!late && (q.version !== body.version || q.status !== (amend ? 'answered' : 'open'))) return stands(q);
    if (wordsNeeded(q.kind, pick) && !note) throw bad(wordsNeeded(q.kind, pick));
    const held = lb.owned(owner).track, here = q.session === owner || (!!held && q.track === held.id);
    const sayOf = ({ placement }) => { const created = placement?.created; return { id: hash(['answer', q.key, q.version, amend]), at: now(), question: { id: q.id, name: q.name, ask: q.ask }, ...(pick && { pick, option: list(q.options).find((o) => o.type === pick)?.option }),
      ...(note && { note }), ...(amend && { amended: true }), ...(q.track && { track: q.track }), ...(created?.id && { filed: { task: created.id, track: created.track, ...(created.where && { where: created.where }) } }) }; };
    let r;
    try { r = await press(lb, 'answer', { id: q.key ?? q.id, ...(pick && { pick }), ...(note && { note }), shown: q.version, ...(amend && { amend: true }) }, owner); } catch (e) {
      if (refused(e)) {
        const after = await lb.now(q.id);
        return after.version === q.version ? { status: 'refused', posts: false, why: e.message } : stands(after);
      }
      /* the board may have saved it and only its reply was lost: look now, and at each read after this one */
      if (here && ![401, 403, 426].includes(e?.status)) {
        const s = stateOf(thread);
        s.tried = { version: q.version, say: sayOf({}) };
        save(s);
        await settled(lb, q);
        if (await savedAfterAll(lb, s)) return { status: 'saved', posts: true, post: asPost(claim(s, s.post.at(-1))) };
      }
      throw e;
    }
    if (r.already || r.amended === false) return { ...stands(await lb.now(q.id)), status: 'already' };
    const say = sayOf(r);
    if (here) {
      /* kept until T3 has the message, so a window closed in between posts it when it is next open; a change
         made before that takes the first answer's place */
      const s = stateOf(thread);
      delete s.tried;
      toPost(s, say);
      claim(s, s.post.at(-1));
    }
    await settled(lb, q);
    return { status: 'saved', posts: here, ...(here ? { post: say } : { to: { ...(r.owner?.track && { track: r.owner.track }), ...(r.owner?.pc && { pc: r.owner.pc }) } }),
      ...(r.placement?.why && { notFiled: r.placement.why }) };
  }

  async function aside(lb, thread, body, action) {
    const q = await questionOf(lb, body), { until, wakeOn, note, next } = body;
    if (q.version !== body.version) return { status: 'changed', is: q.status, version: q.version };
    if (action === 'undo') action = { snoozed: 'wake', dropped: 'reopenRecord' }[q.status];
    else if (q.status !== 'open') action = undefined;
    if (!action) return { status: 'changed', is: q.status, version: q.version };
    if (note !== undefined && (typeof note !== 'string' || !note.trim() || note.length > NOTE_MAX)) throw bad('the words are empty or too long');
    if (action === 'snooze' && ([until, wakeOn, note].filter(Boolean).length !== 1 || (until && !/^\d{4}-\d\d-\d\d$/.test(until)) || (wakeOn && !ID.wakeOn.test(wakeOn)))) throw bad('a snooze takes one of a day, a record or your words');
    try {
      await press(lb, action, { id: q.key ?? q.id, ...(action === 'drop' && note && { note }), ...(action === 'snooze' && (until ? { until } : wakeOn ? { wakeOn } : { trigger: note, asWords: true, ...(next === true && { next }) })) }, ownerOf(thread));
    } catch (e) { if (refused(e)) return { status: 'refused', why: e.message }; throw e; }
    await settled(lb, q, q.status === 'dropped');
    return { status: 'saved', version: (await lb.now(q.id))?.version };
  }

  /* What waits for the thread's agents, whoever asked for it, or why one that waited could not be done. */
  function lettingOf(s) {
    const row = later()?.kept(s.thread), wish = row && (row.handoff ?? row.track);
    if (!wish) return s.failed;
    const { action = row.handoff ? (wish.input?.status === 'parked' ? 'park' : 'handoff') : 'pickup', track = wish.track } = wish.press ?? {};
    return { action, ...(track && { track }), agents: list(row.jobs) };
  }

  /* A press that waited for the last agent. The words go to the thread; nothing means ask again later. */
  async function landed(thread, { action, ...body }) {
    const lb = board(), s = stateOf(thread);
    if (!lb?.status().online || !lb.status().loaded || s.t3?.busy) return '';
    let r;
    try { r = await onTrack(lb, thread, body, action, true); } catch (e) { log('T3 threads: a kept ' + action + ' is tried again: ' + e.message); return ''; }
    const what = { handoff: 'handing off ', park: 'parking ', pickup: 'picking up ' }[action] + body.track;
    if (r.status !== 'saved') s.failed = { action, track: body.track, agents: [], failed: r.why ?? 'The track changed meanwhile.' };
    /* the first window open posts what the thread starts from */
    else if (r.start) s.post = [...list(s.post), { id: hash(['start', body.track, now()]), at: now(), start: r.start, track: body.track }].slice(-POSTS);
    save(s);
    await refresh(thread);
    return 'The user asked for ' + what + ' in the panel while your agents worked. ' + (r.status === 'saved' ? 'It is done now.' : 'It could not be done: ' + s.failed.failed);
  }

  /* What lets go of a track or takes one acts for the thread, so only the PC that runs it does it. Another PC
     gets the request back to send as the user's message. */
  async function onTrack(lb, thread, body, action, waited = false) {
    const s = stateOf(thread), owner = ownerOf(thread), x = await shapes(), b = act(lb);
    if (!(await hostOf(lb, body.environment, s.board?.part.pc, s.host)).here) return { status: 'ask-thread', posts: true, ask: { action, ...(body.track && { track: body.track }) } };
    if (body.cancel === true) {
      for (const kind of ['handoff', 'track']) later()?.drop(thread, kind);
      delete s.failed;
      save(s);
      return { status: 'saved', track: body.track };
    }
    const held = lb.owned(owner).track, cwd = folderOf(s);
    if (action === 'pickup' ? !ID.track.test(body.track) : !held || body.track !== held.id) return { status: 'changed', track: held?.id ?? null };
    const view = held && await b('trackView', { track: held.key, leaseSequence: true });
    if (action !== 'pickup' && !waited && view.leaseSeq !== body.version) return { status: 'changed', track: held.id, version: view.leaseSeq };
    try {
      if (action === 'finish') {
        await b('leasedWrite', { operation: 'finishPanelTrack', track: held.key, since: view.holder.since, leaseSeq: view.leaseSeq, payload: { session: owner, outcome: String(body.outcome ?? '') } }, { session: owner });
        return { status: 'saved', track: held.id };
      }
      /* with nothing said of the track it leaves, that one is parked with a note of where it stood */
      const leave = action === 'pickup' ? x.leaveOf(body.leave) : x.leaveOf({ ...body.leave, how: action === 'park' ? 'park' : 'handoff' });
      const target = action === 'pickup' && await x.openTarget({ board: b, track: body.track, session: owner, cwd, reopen: body.reopen === true });
      if (target?.held) return { status: 'saved', track: body.track };
      const jobs = waited || (action === 'pickup' && !held) ? [] : await later()?.known(thread) ?? [];
      if (later() && !waited && (jobs.length || s.t3?.busy)) {
        delete s.failed;
        const { environment, track, leave: said, reopen } = body;
        later().keep(thread, action === 'pickup' ? 'track' : 'handoff', { press: { action, environment, track, ...(said && { leave: said }), ...(reopen === true && { reopen }) } }, jobs);
        save(s);
        return { status: 'waiting', track: body.track, agents: jobs };
      }
      if (held) {
        const st = await x.standing({ board: b, track: held.key, session: owner, cwd });
        if (x.inTheWay(st)) return { status: 'refused', why: x.inTheWay(st) };
        await x.leaveTrack({ board: b, st, leave, to: action === 'pickup' ? body.track + ' ' + target.view.name : 'other work' });
      }
      if (!target) return { status: 'saved', track: held.id };
      await x.takeTrack({ board: b, ...target, session: owner });
      taken(thread);
      return { status: 'saved', track: body.track, posts: true, ...(held && { parked: { id: held.id, name: x.shownLine(held.name) || held.id } }), /* a thread that opens again what it just finished knows it */
        ...(body.reopen !== true && { start: x.startText(target.view, target.handoff) }) };
    } catch (e) { if (e.reason === 'refused' || refused(e)) return { status: 'refused', why: e.message }; throw e; }
  }

  /* Takes back what the thread saved on its own: a ruling, a fact, or a note by its time. */
  async function takeBack(lb, thread, { record, at }) {
    try {
      const r = await press(lb, 'undoSaved', { id: record, ...(at !== undefined && { at }) }, ownerOf(thread));
      return { status: 'saved', record, ...(list(r.restored).length && { restored: r.restored }) };
    } catch (e) { if (refused(e)) return { status: 'refused', why: e.message }; throw e; }
  }

  /* One window posts each message: `start` claims it, `sent` ends it and `unsent` gives it back. An answer that
     was changed elsewhere while it waited is not posted: the PC that changed it tells the thread. */
  async function told(thread, { id, step }) {
    if (!['start', 'sent', 'unsent'].includes(step)) throw bad('step is start, sent or unsent');
    const s = stateOf(thread), find = () => list(s.post).find((p) => p.id === id), first = find();
    const q = step === 'start' && first?.question && board()?.status().online ? await board().now(first.question.id).catch(() => null) : null;
    const stale = q && !holds(q, first);
    /* found again: another window may have claimed it during the read */
    let entry = find();
    if (!entry || (step === 'start' && inHand(entry))) return { yours: false };
    /* the thread may have read the answer from the board meanwhile, on this PC or another (server/verbs/answer-told.mjs) */
    const mark = entry.question && !stale && await board()?.call('answerTold', { input: { id: entry.question.id, session: ownerOf(thread), pick: entry.pick ?? '', amended: !!entry.amended, by: 'message', ...(step !== 'start' && { step }) },
      user: ownerOf(thread) }, { press: true }).catch(() => null);
    /* one given elsewhere goes out only where the board keeps the mark, since its own inbox may bring it too */
    const over = step === 'start' && (mark?.yours === false || (!!mark && !!entry.elsewhere && !mark.kept));
    entry = find();
    if (!entry || (step === 'start' && (inHand(entry) || (entry.elsewhere && !stale && !mark)))) return { yours: false };
    /* T3 has the message, so nothing else tells the thread the same answer (lib/t3-posts.mjs) */
    if (step === 'sent' && entry.question) s.posted = [...list(s.posted), { id: entry.id, question: { id: entry.question.id }, pick: entry.pick, amended: entry.amended }].slice(-POSTS);
    if (step === 'sent' || stale || over) s.post = s.post.filter((p) => p !== entry);
    else if (step === 'start') entry.claimed = now();
    else delete entry.claimed;
    save(s);
    return step === 'start' && !stale && !over ? { yours: true, post: asPost(entry) } : { yours: false, ...(over && mark?.yours === false && { told: true }) };
  }

  /* A choice the board put to the user (an override), by the ticket its page row carries: the board checks its facts again. */
  async function decide(lb, thread, body) {
    const page = await pageOf(lb, body);
    if (!page || typeof body.ticket !== 'string') return { status: 'refresh' };
    return page.act({ ticket: body.ticket, ...(body.confirmed === true && { confirmed: true }) });
  }

  const ACTS = { decide, answer: (lb, t, b) => answer(lb, t, b), change: (lb, t, b) => answer(lb, t, b, true),
    undo: (lb, t, b) => (ID.record.test(b.record) || (typeof b.at === 'string' && ID.wakeOn.test(b.record)) ? takeBack(lb, t, b) : aside(lb, t, b, 'undo')),
    ...Object.fromEntries(['snooze', 'drop'].map((a) => [a, (lb, t, b) => aside(lb, t, b, a)])),
    ...Object.fromEntries(['finish', 'handoff', 'park', 'pickup'].map((a) => [a, (lb, t, b) => onTrack(lb, t, b, a)])) };

  /* What changed past the thread's own track, or how much changed on it since the user last looked. */
  async function activity(lb, thread, body) {
    const { scope, since } = body, owner = ownerOf(thread), { track } = lb.owned(owner), x = await shapes();
    if (since !== undefined) {
      const n = track && (await lb.read('trackView', { track: track.key, sinceLook: since })).result.sinceLook;
      return n?.at ? { at: n.at, seq: n.seq, new: n.new, started: n.started, done: n.done } : null;
    }
    const only = scope === 'project' ? await projectOf(lb, body) : {};
    /* with no project known, the board would list every project's changes as this one's */
    if (scope === 'project' && !only.project) return [];
    return x.activityRows((await lb.read('activity', { places: true, limit: 300, ...(only.project && { project: only.project }), ...(only.repo && { projectRepo: only.repo }) })).result, [owner]);
  }

  /* a window from before the To do kind crashes on it, so it draws one as a general question */
  const beforeTodo = (v) => (Array.isArray(v) ? v.map(beforeTodo) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'kind' && x === 'todo' ? 'general' : beforeTodo(x)])) : v);
  async function request(op, body) {
    const out = await answerTo(op, body);
    return list(body.draws).includes('todo') ? out : beforeTodo(out);
  }
  async function answerTo(op, body) {
    const { thread } = body;
    if (body.v !== PANEL) throw Object.assign(bad(body.v > PANEL ? 'AskerDo on this ' + sys.pc + ' is older than this panel: update AskerDo, then open T3 again' : 'this panel is older than AskerDo on this ' + sys.pc + ': close T3 and open it again', 409), { data: { v: PANEL } });
    if (op === 'read') return threadView(body);
    if (op === 'waiting') return waitingHere();
    /* of this PC, whichever thread is open. `follows` null: it does not follow T3 by itself */
    if (op === 'build') { const follows = following(); return { making: follows?.making, follows: follows ?? null, release: releases()?.here() ?? null }; }
    /* it installs on this PC, board or none */
    if (op === 'update') { releases()?.press(body.version); return { release: releases()?.here() ?? null, ...(ownerOf(thread) && { view: await threadView(body) }) }; }
    if (!ownerOf(thread)) throw bad('this thread owns nothing', 404);
    if (op === 'project') { const page = board() && await pageOf(board(), body); return page ? page.readPage({ fresh: body.fresh === true }) : null; }
    if (op === 'health') return health({ thread, cwd: folderOf(stateOf(thread)), again: body.again === true });
    if (op === 'told') return told(thread, body);
    if (op === 'page') {
      const next = typeof body.next === 'string' && /^\/(?!\/)/.test(body.next) ? body.next : undefined, { boardPage } = await shapes();
      if (next !== '/notifications') return boardPage(next);
      /* with where this PC takes keys; a board from before that page opens its settings */
      const pc = keysPlace();
      return { ...await boardPage(pc ? next : '/settings'), ...(pc && { pc }) };
    }
    const lb = board();
    if (op === 'activity' && lb) return activity(lb, thread, body);
    if (!Object.hasOwn(ACTS, op)) throw bad('no route ' + op, 404);
    if (!lb) throw bad('this ' + sys.pc + ' is on no board, so nothing was saved', 503);
    const out = await ACTS[op](lb, thread, body);
    if (op === 'decide') return out;
    /* a read under way began before this press */
    if (reading.has(thread)) await reading.get(thread);
    return { ...out, view: await threadView(body) };
  }

  /* the agents T3 shows at work in a thread, while its reader is there to say when they end */
  const agents = (thread) => (reader(thread)?.state === 'paired' ? list(stateOf(thread).t3?.agents).map((a) => String(a.title || 'an agent').slice(0, 80)) : []);

  const readAt = (thread) => stateOf(thread).t3?.at ?? 0;

  return { threadView, heard, typed, busy, request, agents, readAt, landed, whereIs };
}

/* ---- the panel's door ----
   Outside the server's own secret, which opens the command line. A panel proves itself with the key from a file in
   the user's folder that its own T3 reads, and comes from T3's window: its origin, or none of a browser's marks,
   since T3 strips the origin of its main window. Loopback alone, so a thread of another PC is read on this one. */
const ORIGINS = ['t3code://app', 't3code-dev://app'];
function fromWindow({ headers, method }) {
  if (headers.origin !== undefined) return ORIGINS.includes(headers.origin);
  return ['POST', 'OPTIONS'].includes(method) && headers.cookie === undefined && headers.referer === undefined && !Object.keys(headers).some((k) => k.startsWith('sec-fetch-'));
}

/* The key of the panel's file, new every KEY_MS. The one before it opens for as long again, so a panel that read the
   file just before a renewal is never turned away. `save` writes the file; one that fails is tried again. */
export function createPanelKeys({ save, now = Date.now }) {
  let keys = [];
  function renew() {
    if (keys[0] && now() < keys[0].until - KEY_MS) return;
    const next = { key: randomBytes(32).toString('hex'), until: now() + 2 * KEY_MS };
    if (save(next) !== false) keys = [next, ...keys.slice(0, 1)];
  }
  function opens(header) {
    renew();
    const given = Buffer.from(String(header ?? ''));
    return keys.some(({ key, until }) => { const want = Buffer.from('Bearer ' + key); return now() < until && given.length === want.length && timingSafeEqual(given, want); });
  }
  return { renew, opens };
}

export async function handlePanel(threads, req, res, { op, keys, timing = () => {} }) {
  const t0 = performance.now();
  let status = 200;
  try {
    if (!fromWindow(req)) throw bad('not from T3', 403);
    /* T3 takes the origin off its window's requests, and the browser there still wants its own name in the answer */
    res.setHeader('access-control-allow-origin', req.headers.origin ?? ORIGINS[0]);
    res.setHeader('vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'Authorization, Content-Type', 'cache-control': 'no-store' });
      return void res.end();
    }
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json' || !keys.opens(req.headers.authorization)) throw bad('not from T3', 403);
    send(res, 200, { ok: true, result: await threads.request(op, await readBody(req)) });
  } catch (e) {
    status = Number.isInteger(e?.status) && e.status >= 400 ? e.status : e?.status === 0 ? 503 : 500;
    if (!res.headersSent) send(res, status, { ok: false, error: String(e?.message ?? e), ...(e?.data && { data: e.data }) });
  } finally { timing('t3 panel ' + (/^[a-z]+$/.test(op) ? op : ''), performance.now() - t0, status); }
}
