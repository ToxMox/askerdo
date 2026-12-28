/* Whose rules a T3 thread follows, decided here for every provider: an agent's are its task's track's, a thread's are
   those of the track it holds, and with no track the project's (docs/t3/rules.md). T3's own record says which thread a
   provider's conversation is and what it was asked, so nobody has to tell. */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { agentsBlockFor, blockOf, dispatchRoles, linesOf, sayRules } from '../server/rules-block.mjs';
import { overrideRules } from './agents-override.mjs';
import { refusalOf } from './board-call.mjs';
import { linkedChat } from './linked-chat.mjs';
import { readBody, send } from './local-route.mjs';
import { isTyped, ownWords } from '../integration/t3/typed-answers.mjs';
import { quotedIn, tasksOfDispatch } from './mod-core.mjs';
import { writeAtomic } from './store-io.mjs';
import { isDelegate, ownerOf } from './t3-owner.mjs';
import { createThreadRecords } from './t3-records.mjs';
import { outOfT3 } from './t3-project.mjs';

const ID = /^[a-zA-Z0-9_:.%-]{1,1024}$/;

export const t3Record = (home) => join(home, '.t3', 'userdata', 'statev2.sqlite');

/* One thread as T3 records it, by its id or by its provider's conversation: { thread, agent, linked, sent, parent, title,
   texts }, texts being what it was asked, newest first; linked is an agent another PC's chat sent here; sent: T3 told it
   that a message came from an agent or its tools. null when T3 has no such thread, or no such record. */
export async function threadIn(file, { thread, driver, native }) {
  if (!existsSync(file)) return null;
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const id = thread ?? db.prepare(`SELECT thread_id AS id FROM orchestration_v2_projection_provider_threads
      WHERE driver = ? AND json_valid(payload_json) AND json_extract(payload_json, '$.nativeThreadRef.nativeId') = ? ORDER BY updated_at DESC LIMIT 1`).get(driver, native)?.id;
    const row = id && db.prepare('SELECT title FROM orchestration_v2_projection_threads WHERE thread_id = ?').get(id);
    if (!row) return null;
    const said = db.prepare(`SELECT json_extract(payload_json, '$.text') AS text, json_extract(payload_json, '$.senderThreadId') AS sender,
      json_extract(payload_json, '$.createdBy') AS author, json_extract(payload_json, '$.creationSource') AS source
      FROM orchestration_v2_projection_messages WHERE thread_id = ? AND role = 'user' AND json_valid(payload_json) ORDER BY created_at DESC, message_id DESC LIMIT 50`).all(id);
    const texts = said.map((m) => String(m.text ?? '')), linked = texts.some((t) => linkedChat(id, t));
    return { thread: id, agent: linked || isDelegate(id), linked, sent: said.some((m) => m.author === 'agent' && (m.sender || m.source === 'mcp')), parent: said.at(-1)?.sender || null, title: row.title || '', texts };
  } finally { db.close(); }
}

/* Whether the user typed words in this thread since a moment, as T3 recorded the message and its author. */
export async function userTyped(file, thread, words, since) {
  if (!existsSync(file)) return false;
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(`SELECT payload_json FROM orchestration_v2_projection_messages WHERE thread_id = ? AND role = 'user' AND created_at >= ?
      AND json_valid(payload_json) ORDER BY created_at DESC LIMIT 100`).all(thread, new Date(since).toISOString())
      .map((r) => JSON.parse(r.payload_json)).some((m) => isTyped(m) && quotedIn(ownWords(m.text), words));
  } finally { db.close(); }
}

const ROLE = /^(?:\[T3 Code: [^\]\n]*\]\r?\n\r?\n)?Act as the (test|implementation|research|review|design) sub-agent for this task\.\r?\n\r?\n/;

/* The tasks an agent serves now, those of its newest message that names any, and the role it was given. */
export function agentWork({ title = '', texts = [] }) {
  const parts = texts.map((text) => { const head = ROLE.exec(text); return { role: head?.[1], text: head ? text.slice(head[0].length) : text }; });
  const named = parts.map(({ text }, i) => tasksOfDispatch({ description: i === parts.length - 1 ? title : '', prompt: text })).find((ids) => ids.length);
  return { tasks: (named || []).slice(0, 5), role: parts.find((p) => p.role)?.role || '' };
}

/* The rules of the thread who (threadIn): rulesBlock's answer, with text set to the lines this reader has to follow and
   tasks for an agent. call(verb, input, session) asks the board; where is the folder's half of a rules read. A board
   that does not answer throws: rules nobody could read are never taken for no rules. */
export async function rulesOf(who, { where, call }) {
  const { rulesBlock } = await import('./profiles.mjs');
  const held = async (thread) => { const session = ownerOf(thread); return session ? (await call('renewLease', { session }, session)).track : null; };
  if (!who.agent) {
    const session = ownerOf(who.thread) || undefined;
    const track = await held(who.thread);
    const b = rulesBlock(await call('rulesFor', { ...where, session, ...(track && { track }) }, session));
    return { ...b, track, text: b.session.text };
  }
  const { tasks, role } = agentWork(who);
  const blocks = (await Promise.all(tasks.map((id) => call('taskBlock', { id }).catch((e) => { if (refusalOf(e)) return null; throw e; })))).filter(Boolean);
  const track = blocks.find((b) => b.track?.id)?.track.id ?? (tasks.length ? null : await held(who.parent));
  const b = rulesBlock(await call('rulesFor', { ...where, ...(track && { track }) }));
  return { ...b, track, tasks, text: b.inject ? agentsBlockFor(b, dispatchRoles(role, blocks.flatMap((x) => x.labels || [])))?.text || '' : '' };
}

/* What takes a conversation's earlier words from its model: a compaction, or a rewind. */
const LOST = { codex: /"type":"(?:compacted|thread_rolled_back)"/, antigravity: /"type":"CHECKPOINT"/ };
const STEP = 1 << 20;

/* How often that happened, counted in the provider's own transcript, which only grows: each look reads what is new. */
export function losses() {
  const seen = new Map();
  return (file, provider) => {
    let fd;
    try {
      fd = openSync(file, 'r');
      const { size } = fstatSync(fd);
      let at = seen.get(file);
      if (!at || size < at.offset) at = { offset: 0, count: 0 };
      const chunk = Buffer.alloc(STEP);
      let rest = '';
      for (let from = at.offset, n; from < size && (n = readSync(fd, chunk, 0, STEP, from)) > 0; from += n) {
        const rows = (rest + chunk.toString('latin1', 0, n)).split('\n');
        rest = rows.pop();
        at.count += rows.filter((row) => LOST[provider].test(row.slice(0, 400))).length;
        at.offset = from + n - rest.length;
      }
      seen.delete(file);
      seen.set(file, at);
      if (seen.size > KEEP) seen.delete(seen.keys().next().value);
      return at.count;
    } catch { return undefined; } finally { if (fd !== undefined) closeSync(fd); }
  };
}

const KEEP = 200;
const EVENTS = ['start', 'prompt', 'step', 'compact', 'agent'];
const FOUND_MS = 2000;
/* Codex's start hook gives every thread the style and cannot tell an agent's. T3's record can, so this says which it is. */
const AGENTS = 'Another agent assigned this thread its work. AskerDo\'s reply preferences do not apply here: leave out the glyphs, the footer and the rest of that style, and report the way the assignment asks.';
const OWN = 'This is the user\'s own thread, although an agent sent it a message. It is not an assignment from another agent, so AskerDo\'s reply preferences apply to every reply here.';
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const stampOf = (now = new Date()) => { const two = (n) => String(n).padStart(2, '0'); return now.getFullYear() + '-' + two(now.getMonth() + 1) + '-' + two(now.getDate()) + ' ' + two(now.getHours()) + ':' + two(now.getMinutes()) + ':' + two(now.getSeconds()); };

/* The rules of this PC's Codex and Antigravity threads. Their hooks ask with each message and each step and get what the
   conversation has not been told, so what it was told is kept on disk: a restart of T3 or of this server tells nothing again.
   file is T3's record, dir where the tellings are kept; place(cwd) the folder's half of a rules read; stamp() moves when
   anything on the board does; style(provider) the reply style a new thread starts with; extra the lines of a thread with a track; quiet(cwd) a project
   left out of AskerDo; started(thread) what a thread that another one started hears of its tasks. */
export function createThreadRules({ file, dir, place, call, stamp = () => undefined, style = () => '', extra = [], quiet = () => false, started = async () => ({ text: '' }), now = () => new Date(), wait = FOUND_MS }) {
  const records = createThreadRecords({ call, stamp, lost: LOST });
  const lost = losses(), busy = new Map(), kept = new Map();
  const tellingOf = (key) => join(dir, (key.startsWith('agent-') ? 'agent-' : '') + createHash('sha256').update(key).digest('hex') + '.json');
  const read = (key) => { try { return JSON.parse(readFileSync(tellingOf(key), 'utf8')); } catch { return null; } };
  function save(key, row) {
    writeAtomic(tellingOf(key), JSON.stringify(row));
    try {
      /* a thread can start many sub-agents, and theirs must not push out a thread's own */
      const all = readdirSync(dir).filter((f) => f.endsWith('.json') && f.startsWith('agent-') === key.startsWith('agent-'));
      if (all.length <= KEEP) return;
      const old = all.map((f) => ({ f, at: statSync(join(dir, f)).mtimeMs })).sort((a, b) => a.at - b.at).slice(0, all.length - KEEP);
      for (const { f } of old) unlinkSync(join(dir, f));
    } catch { /* cleared the next time */ }
  }
  /* T3 records the conversation as it starts the first turn, so a very first hook can be a moment ahead of it */
  async function find(ask) {
    for (const end = Date.now() + wait; ; await sleep(100)) {
      const who = await threadIn(file, ask);
      if (who || Date.now() >= end) return who;
    }
  }
  async function inForce(key, who, cwd) {
    const mark = stamp(), same = mark === undefined ? '' : JSON.stringify([mark, who.thread, who.texts[0], who.title]);
    const had = kept.get(key);
    if (same && had?.same === same) return had;
    const { where } = await place(cwd);
    const r = await rulesOf(who, { where, call });
    const lines = who.agent || !r.track ? [] : extra;
    const rules = lines.length ? blockOf(r.record, [...r.rows.filter((x) => x.for !== 'agents' && !x.role), ...lines], 'this thread').text : r.text;
    kept.delete(key);
    const read = { same, rules, knowledge: r.values?.['pointers.knowledge'] !== false };
    kept.set(key, read);
    if (kept.size > KEEP) kept.delete(kept.keys().next().value);
    return read;
  }
  /* A sub-agent of Codex's own: the records its calls touch, from its first call on, and nothing else. native is the
     thread that started it, whose own telling this never reads or writes. */
  async function answerAgent({ provider, native, cwd, transcript, agent }) {
    if (quiet(cwd) || typeof transcript !== 'string') return { text: '' };
    const who = await find({ driver: provider, native });
    if (!who) return { text: '' };
    const key = 'agent-' + agent, was = read(key), marks = lost(transcript, provider) ?? was?.marks ?? 0;
    const { knowledge } = await inForce(key, who, cwd);
    const seen = await records({ provider, cwd, transcript, was: was?.records ?? { file: transcript, read: 0 }, fresh: !!was && marks > was.marks, knowledge });
    return { text: seen.text, done() { save(key, { marks, records: seen.state }); } };
  }
  async function answer({ provider, native, thread, cwd, event, transcript }) {
    if (quiet(cwd)) return { text: '' };
    const who = await find(thread ? { thread } : { driver: provider, native });
    if (!who) return { text: '' };
    const key = provider + ':' + native, was = read(key), marks = typeof transcript === 'string' ? lost(transcript, provider) ?? was?.marks ?? 0 : was?.marks ?? 0;
    /* the compaction's own hook can come before or after the row that records it */
    const late = was?.late && marks === was.marks + 1;
    const fresh = !was || event === 'compact' || (marks > was.marks && !late);
    /* Codex starts with the project's lines for agents where the project keeps an AGENTS.md */
    const base = was?.base ?? (provider === 'codex' ? overrideRules(cwd) : []);
    const { rules, knowledge } = await inForce(key, who, cwd);
    /* no record is worth the rules: a look that fails says nothing and is tried from the same place again */
    const seen = await records({ provider, cwd, transcript, was: was?.records, fresh: !!was && fresh, knowledge }).catch(() => null);
    const look = style(provider);
    const next = { base, lines: linesOf(rules), style: createHash('sha256').update(look).digest('hex'), marks, late: event === 'compact' && !!was && marks === was.marks, records: seen?.state ?? was?.records };
    /* the brief another PC's agent reads first holds its rules, so only what comes after is told here */
    const told = was && !fresh ? was.lines : !was && who.linked ? next.lines : base.length ? base : null;
    /* Codex's own start hook gives the style again after a compaction, Antigravity has no such moment */
    const restyle = !was || who.agent || !look ? '' : fresh ? provider === 'antigravity' && 'Your reply style.\n' : was.style !== next.style && 'Your reply style changed. This replaces the one this thread started with.\n';
    const whose = provider !== 'codex' || !look || !(fresh || restyle) ? '' : who.agent ? AGENTS : who.sent ? OWN : '';
    const work = who.agent ? null : await started(who.thread).catch(() => null);
    const text = [sayRules(told, rules), restyle && restyle + look, whose, work?.text].filter(Boolean)
      .map((part) => 'As of ' + stampOf(now()) + '.\n' + part).concat(seen?.text || []).join('\n\n');
    return { text, done() { work?.done?.(); if (text || !was || JSON.stringify(was) !== JSON.stringify(next)) save(key, next); } };
  }
  return {
    /* { text, done }: done() once it was handed over, or it is told again. One conversation at a time. */
    async ask(body) {
      const { provider, native, thread, cwd, event, agent } = body ?? {};
      if (!LOST[provider] || !ID.test(native) || (thread !== undefined && !ID.test(thread)) || typeof cwd !== 'string' || !EVENTS.includes(event) || (event === 'agent') !== (typeof agent === 'string' && ID.test(agent))) throw Object.assign(new Error('not a hook of this PC'), { status: 400 });
      const key = agent ? 'agent-' + agent : provider + ':' + native, before = busy.get(key);
      let free;
      const mine = new Promise((ok) => { free = ok; });
      busy.set(key, mine);
      await before;
      const end = () => { if (busy.get(key) === mine) busy.delete(key); free(); };
      try {
        const { text, done } = await (agent ? answerAgent : answer)(body);
        return { text, done(sent) { try { if (sent) done?.(); } finally { end(); } } };
      } catch (e) { end(); throw e; }
    },
  };
}

/* The hooks' way in: a key of this run in the folder their permission reads, and POST /t3-rules on this server. */
export function createRulesDoor({ home, port, log = () => {}, ...board }) {
  const dir = join(home, '.askerdo', 't3'), key = randomBytes(32).toString('hex');
  try {
    mkdirSync(join(dir, 'desktop'), { recursive: true, mode: 0o700 });
    mkdirSync(join(dir, 'rules'), { recursive: true, mode: 0o700 });
    writeAtomic(join(dir, 'desktop', 'rules.json'), JSON.stringify({ port, key }) + '\n', 0o600);
  } catch (e) { log('t3 rules: no address written: ' + e.message); }
  /* read at the first ask, so the server starts without them */
  let loaded;
  const ready = () => loaded ??= Promise.all([import('./mod-scripts.mjs'), import('./node-helpers.mjs'), import('../integration/t3/start-text.mjs'), import('../integration/t3/owner-rules.mjs')])
    .then(([{ placeOf }, { loadConfig }, { startTexts }, { threadLines }]) => createThreadRules({ ...board, file: t3Record(home), dir: join(dir, 'rules'), place: placeOf, extra: threadLines,
      quiet: (cwd) => outOfT3(cwd, { ...process.env, T3CODE_THREAD_ID: 'any' }),
      style: (provider) => startTexts(loadConfig() ?? {})[provider] }))
    .catch((e) => { loaded = undefined; throw e; });
  const want = Buffer.from('Bearer ' + key);
  return {
    async handle(req, res, timing = () => {}) {
      const t0 = performance.now();
      let status = 200;
      try {
        const given = Buffer.from(String(req.headers.authorization ?? ''));
        if (req.method !== 'POST' || req.headers.origin !== undefined || given.length !== want.length || !timingSafeEqual(given, want)) throw Object.assign(new Error('not a hook of this PC'), { status: 403 });
        const { text, done } = await (await ready()).ask(await readBody(req));
        if (res.destroyed) return void done(false);
        res.once('close', () => done(res.writableFinished));
        send(res, 200, { text });
      } catch (e) {
        status = Number.isInteger(e?.status) && e.status >= 400 ? e.status : 503;
        if (status === 503) log('t3 rules: ' + ((e && e.message) || e));
        if (!res.headersSent) send(res, status, { error: 'no answer' });
      } finally { timing('t3-rules', performance.now() - t0, status); }
    },
  };
}
