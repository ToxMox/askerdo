/* Keeps a reader on each T3 chat (docs/t3/self-connect.md): the local server owns one of these, starts the
   installed helper for each chat and remembers which chats have one. The track is taken here; the helper follows. */
import { execFile, spawn } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { sharedCli } from './launcher.mjs';
import { pluginRoot } from './node-helpers.mjs';
import { panelHome, programFiles } from './places.mjs';
import { topOf } from './project-id.mjs';
import { writeAtomic } from './store-io.mjs';
import { isOwner, ownerOf, threadOf } from './t3-owner.mjs';
import { wordsFor } from '../integration/t3/system-words.mjs';

const sys = wordsFor(process.platform);

const ID = /^[a-zA-Z0-9_:-]{1,1024}$/;
const TRACK = /^TR-[1-9]\d{0,8}$/;
/* What a helper built before `ended blocked` says as it refuses over something an update or a repair on this PC cures. */
const BLOCKED = new RegExp('^(?:' + ['Cannot verify ', 'AskerDo could not verify this installation', 'The T3 environment or protocol ', "This terminal's profile ", 'This terminal uses a different T3 profile',
  'The (?:conversation|thread) or request changed\\. Review it again in AskerDo', 'The board refused access', 'The board and client use different protocols', 'The board uses a newer protocol',
  'AskerDo uses a newer protocol', 'The board is reachable, but its AskerDo server is too old', 'The saved board address ', 'The AskerDo settings on this (?:PC|Mac) are damaged',
  'Could not read ', 'This (?:PC|Mac) has '].join('|') + ')');
const plain = (say) => say.replace(/,? then reconnect(?: the (?:conversation|thread))?(?=\.)/g, '');
const LINE_MAX = 1024;
const KEEP = 200;
const TRIES = 3;
const CAN_CONNECT = ['win32', 'darwin'];
/* `wait`: the thread has its track by then, so an answer held longer would only look stuck */
const TIMES = { check: 30 * 60000, wait: 1500, stop: 8000, calm: 2 * 60000, first: 3000, delay: 1000, most: 60000, read: 2 * 60000 };

/* The helper refuses every other ASKERDO_ name and the runtime overrides (tray/src/t3/selection.rs),
   and this server may carry a session's, so the environment is built from these alone. */
const PASSED = ['USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'USERNAME',
  ...(process.platform === 'darwin' ? ['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG'] : [])];
export function helperEnv(env, { link, breadth, digest }) {
  const own = new Map(Object.entries(env).map(([k, v]) => [k.toUpperCase(), v]));
  const out = {};
  for (const k of PASSED) if (own.get(k.toUpperCase())) out[k] = own.get(k.toUpperCase());
  /* the one mode: it finds the thread's track itself */
  return { ...out, ASKERDO_BOARD_LINK: link, ASKERDO_BOARD_PACKAGE: digest, ASKERDO_BOARD_TRACK: 'none',
    ASKERDO_BOARD_BREADTH: breadth, ASKERDO_BOARD_MODE: 'project', ASKERDO_BOARD_SCOPE: 'host' };
}

/* The helper status --t3 names, checked in a child: hashing it would hold the server's loop. */
export function installedHelper() {
  return new Promise((ok, fail) => execFile(process.execPath, [join(pluginRoot, 'integration', 't3', 'release', 'selected-helper.mjs')],
    { windowsHide: true, timeout: 30000 }, (e, stdout) => {
      try { if (!e) return ok(JSON.parse(stdout)); } catch {}
      fail(new Error('The AskerDo connector is not installed on this ' + sys.pc + ', or its files do not match. Run ' + sharedCli + ' status --t3 and follow what it says.'));
    }));
}

/* Changes with each install: the receipt selected-helper.mjs reads is the last file one writes. */
function installedStamp() {
  try { return String(statSync(join(panelHome(programFiles()), 'installed.json')).mtimeMs); } catch { return ''; }
}

/* The problems status --t3 lists for one project folder, in a child for the same reason. */
export function t3Problems(cwd) {
  return new Promise((ok, fail) => execFile(process.execPath, [join(pluginRoot, 'bin', 'askerdo.mjs'), 'status', '--t3', '--json'],
    { cwd, windowsHide: true, timeout: 180000, maxBuffer: 1 << 20 }, (e, stdout) => {
      /* it exits 1 with a problem to tell */
      try { ok(JSON.parse(stdout).problems); } catch { fail(e || new Error('the check gave no answer')); }
    }));
}
/* The command a fix names, as this PC runs it. A fix in plain words has none. */
const COMMAND = /(?<!\w)(?:askerdo(?= t3 setup)|(?:~\/\.askerdo\/AskerDo-T3\/)?askerdo-t3(?:\.cmd)?|node bin\/askerdo\.mjs)((?: -{0,2}[a-z][a-z\d-]*)+?)(?= from\b| and\b|[.,;]|$)/;
export const fixCommand = (fix, cli = sharedCli) => {
  const found = COMMAND.exec(fix);
  return found && (found[0].startsWith('askerdo ') ? cli + found[1] : found[0]);
};

/* T3 names its own environment without a grant. Only a loopback address is asked. */
export async function localEnvironment(runtime = join(homedir(), '.t3', 'userdata', 'server-runtime.json')) {
  const { origin } = JSON.parse(readFileSync(runtime, 'utf8'));
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\]):\d{1,5}$/.test(origin)) throw new Error('T3 names no local address');
  const res = await fetch(origin + '/.well-known/t3/environment', { redirect: 'error', signal: AbortSignal.timeout(3000), headers: { connection: 'close' } });
  const id = res.ok ? (await res.json()).environmentId : '';
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('T3 is not ready');
  return id;
}

const refusal = (why) => Object.assign(new Error(why), { reason: 'refused' });
/* this PC is on no board, and the words say how to get one */
const noBoard = (e) => /^board not configured/.test(e.message);
const offline = (why) => Object.assign(new Error(why), { reason: 'offline' });

/* A chat of another PC's T3 is read there alone. '' for one of this PC, or of a PC nobody named. */
const away = ({ here, pc }) => (here || !pc ? '' : 'This thread runs in T3 on ' + pc + ', so AskerDo there connects it.');
const placeOf = (track) => track || 'its project page';

/* loaded when a chat asks: it brings the mod's core, which a server start never needs */
const switching = () => import('./t3-switch.mjs');

/* `board(verb, input, actor)` calls the board, `approved()` reads this PC's t3Connect, `cli` names the
   command in the refusal, `enter(thread, native)` gives the thread what its earlier names hold, `whereIs(thread,
   environment)` answers { here, pc }, the PC that runs it, `later()` keeps what waits for the thread's agents; `select`, `installed`, `inspect`, `environment` and `times` are a test's stand-ins. */
export function createT3Connector({ file, approved, board, enter = async () => {}, whereIs = async () => ({ here: true }), later = () => null, log = () => {}, cli = sharedCli, env = process.env, platform = process.platform,
  select = installedHelper, installed = installedStamp, inspect = t3Problems, environment = localEnvironment, times } = {}) {
  const T = { ...TIMES, ...times };
  const chats = new Map();
  /* why each forgotten connection ended, by chat, for whoever asks this server later */
  const past = new Map();
  /* what each chat was last seen with, kept past a disconnect. A `session` saved here is the name it had before its owner id. */
  const seen = new Map();
  const know = (thread, facts) => {
    const now = { ...seen.get(thread), ...facts };
    seen.delete(thread);
    seen.set(thread, now);
    if (seen.size > KEEP) seen.delete(seen.keys().next().value);
  };
  const heldBy = async (session) => (session ? (await board('renewLease', { session }, { session })).track : null);
  /* what the T3 check last found, by project folder: it takes long, so nobody waits for it */
  const checks = new Map();
  function health({ cwd, again }) {
    if (typeof cwd !== 'string' || !cwd || cwd.length > 1024) return {};
    let c = checks.get(cwd);
    if (!c) checks.set(cwd, c = { at: 0, checking: false, problems: [] });
    if (checks.size > KEEP) checks.delete(checks.keys().next().value);
    if (!c.checking && !stopping && (again === true || Date.now() - c.at > T.check)) {
      c.checking = true;
      inspect(cwd).then((rows) => {
        c.problems = (Array.isArray(rows) ? rows : []).slice(0, 12).map(({ key, problem, fix }) => {
          const command = fixCommand(String(fix), cli);
          return { about: String(key), problem: String(problem), fix: String(fix), ...(command && { command }) };
        });
      }).catch((e) => log('t3 check: ' + e.message)).finally(() => { c.checking = false; c.at = Date.now(); });
    }
    return { ...c };
  }
  /* helpers a disconnect is still stopping, so a chat never has two */
  const closing = new Map();
  let stopping = false;
  const keyOf = (c) => c.environmentId + '/' + c.threadId;

  function load() {
    let rows = [];
    let was = [];
    try { ({ chats: rows, seen: was } = JSON.parse(readFileSync(file, 'utf8'))); } catch {}
    for (const r of Array.isArray(was) ? was.slice(-KEEP) : []) {
      if (r && ID.test(r.threadId) && ID.test(r.session || r.native || '')) know(r.threadId, { ...(ID.test(r.session) && { session: r.session }), ...(ID.test(r.native) && { native: r.native }), ...(typeof r.cwd === 'string' && { cwd: r.cwd }) });
    }
    for (const r of Array.isArray(rows) ? rows.slice(0, KEEP) : []) {
      if (!r || !ID.test(r.environmentId) || !ID.test(r.threadId) || !(r.track === null || TRACK.test(r.track)) || !['track', 'workstream'].includes(r.breadth)) continue;
      const c = fresh(r);
      c.known = true;
      if (typeof r.native === 'string' && ID.test(r.native)) c.native = r.native;
      chats.set(keyOf(c), c);
    }
  }
  const fresh = ({ environmentId, threadId, track = null, breadth = 'track' }) => ({ environmentId, threadId, track, breadth,
    known: false, needs: false, reads: true, begin: null, begun: null, session: ownerOf(threadId), native: null, live: false, state: 'connecting', say: '', child: null, digest: '', stamp: '', busy: false, asked: false, gone: false, tries: 0, timer: null, delay: T.delay, since: 0, born: Date.now(), heard: new Set() });

  function save() {
    const rows = [...chats.values()].filter((c) => c.known && !c.gone).map(({ environmentId, threadId, track, breadth, session, native }) => ({ environmentId, threadId, track, breadth, session, native }));
    try { writeAtomic(file, JSON.stringify({ version: 1, chats: rows, seen: [...seen].map(([threadId, s]) => ({ threadId, ...s })) }, null, 2) + '\n', 0o600); } catch (e) { log('t3 connect: the remembered threads did not save: ' + e.message); }
  }

  function tell(c, state) {
    c.state = state;
    for (const f of [...c.heard]) f();
  }
  const heard = (c, done, ms) => new Promise((ok) => {
    const end = () => { clearTimeout(timer); c.heard.delete(look); ok(); };
    const look = () => { if (done()) end(); };
    const timer = setTimeout(end, ms);
    c.heard.add(look);
    look();
  });

  function forget(c) {
    clearTimeout(c.timer);
    if (chats.get(keyOf(c)) === c) chats.delete(keyOf(c));
    c.gone = true;
    if (c.known) save();
  }

  /* Everything but a refusal comes back with a growing delay, or a calm one where this PC needs something
     first ('blocked'). A chat that never paired gives up after TRIES failures, and at once when it is
     blocked or no helper is installed ('absent'). */
  function ended(c, reason, say) {
    c.child = null;
    c.live = false;
    if (say) c.say = say;
    if (Date.now() - c.since > T.most) c.delay = T.delay;
    if (c.gone || stopping) return tell(c, 'stopped');
    if (c.asked) {
      c.asked = false;
      tell(c, 'off');
      return approved() ? attempt(c) : undefined;
    }
    if (reason === 'refused' && BLOCKED.test(c.say)) reason = 'blocked';
    const blocked = reason === 'blocked';
    if (blocked) c.say = plain(c.say);
    log('t3 connect: ' + placeOf(c.track) + ' ended ' + reason + (c.say ? ': ' + c.say : ''));
    if (reason === 'refused' || (!c.known && (reason === 'absent' || blocked || (reason !== 'offline' && ++c.tries >= TRIES)))) {
      if (c.known) {
        past.delete(c.threadId);
        past.set(c.threadId, { track: c.track, breadth: c.breadth, thread: c.threadId, state: 'ended', says: c.say });
        if (past.size > KEEP) past.delete(past.keys().next().value);
      }
      forget(c);
      return tell(c, reason === 'refused' ? 'refused' : 'failed');
    }
    c.needs = blocked;
    c.reads = !blocked && reason !== 'absent';
    tell(c, 'connecting');
    c.timer = setTimeout(() => attempt(c), blocked ? T.calm : c.delay);
    c.timer.unref?.();
    if (!blocked) c.delay = Math.min(c.delay * 2, T.most);
    return undefined;
  }

  async function attempt(c) {
    clearTimeout(c.timer);
    c.timer = null;
    if (c.gone || stopping || c.child || c.busy) return;
    c.busy = true;
    c.needs = false;
    tell(c, 'connecting');
    let helper;
    let bad;
    try {
      if (!approved()) return tell(c, 'off');
      const here = await environment().catch(() => { throw offline('T3 does not answer on this ' + sys.pc + '.'); });
      if (here !== c.environmentId) throw offline(away(await whereIs(c.threadId, c.environmentId)) || 'The T3 running on this ' + sys.pc + ' is not the one this thread belongs to.');
      await enter(c.threadId, c.native);
      c.stamp = installed();
      helper = await select();
    } catch (e) { bad = e; } finally { c.busy = false; }
    if (bad) return ended(c, bad.reason || 'absent', bad.message);
    if (c.gone || stopping) return tell(c, 'stopped');
    if (!approved()) return tell(c, 'off');
    run(c, helper);
  }

  function run(c, helper) {
    const link = 't3-thread://v2/' + c.environmentId + '/' + c.threadId;
    let child;
    /* detached: Node kills an attached child when this server dies, before the helper can revoke its grant */
    try {
      child = spawn(helper.command, [...(helper.args || []), '--background'], { cwd: dirname(helper.command), detached: true, windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'], env: helperEnv(env, { link, breadth: c.breadth, digest: helper.digest }) });
    } catch (e) { return ended(c, 'failed', 'The AskerDo connector did not start (' + (e.code || e.message) + ').'); }
    c.child = child;
    c.digest = helper.digest;
    c.since = Date.now();
    let why = '';
    /* what a connector that works could not do, its first read before it is paired included: nobody else hears it */
    let aside = '';
    const tellAside = () => { if (aside) log('t3 connect: ' + placeOf(c.track) + ': ' + aside); aside = ''; };
    let rest = Buffer.alloc(0);
    child.stdin.on('error', () => {});
    child.stdout.on('error', () => {});
    child.stdout.on('data', (d) => {
      rest = Buffer.concat([rest, d]);
      for (let at; (at = rest.indexOf(10)) >= 0; rest = rest.subarray(at + 1)) if (at <= LINE_MAX) line(rest.subarray(0, at).toString('utf8').trim());
      if (rest.length > LINE_MAX) rest = rest.subarray(rest.length - LINE_MAX - 1);
    });
    function line(text) {
      const m = /^(paired|status|ended) (.+)$/.exec(text);
      if (!m) return;
      if (m[1] === 'status') {
        c.say = m[2].replace(/[\x00-\x1f\x7f]/g, ' ');
        if (!/^(?:Ready|Connecting)\b/.test(c.say)) aside = c.say;
        if (c.live) tellAside();
      }
      else if (m[1] === 'ended') why = ['stopped', 'refused', 'blocked', 'offline', 'failed'].includes(m[2]) ? m[2] : 'failed';
      else paired(m[2]);
    }
    function paired(text) {
      let p = null;
      try { p = JSON.parse(text); } catch {}
      if (!p || !isOwner(p.session) || p.environmentId !== c.environmentId || p.threadId !== c.threadId
          || !(p.native === null || (typeof p.native === 'string' && ID.test(p.native)))) {
        log('t3 connect: ' + placeOf(c.track) + ' answered for another thread, so it is stopped');
        why = 'failed';
        return void close(c);
      }
      know(c.threadId, { native: p.native || undefined });
      if (c.gone || c.asked || stopping) return;
      Object.assign(c, { native: p.native, known: true, live: true, reads: true, say: '' });
      past.delete(c.threadId);
      /* it says so again each time it follows the thread, onto another track too */
      heldBy(c.session).then((track) => { c.track = track; }, () => {}).then(() => {
        if (!c.live || c.gone) return;
        save();
        log('t3 connect: ' + placeOf(c.track) + ' is connected');
        tellAside();
        tell(c, 'paired');
      });
    }
    let over = false;
    const done = (said) => {
      if (over) return;
      over = true;
      ended(c, why || 'failed', why ? '' : said);
    };
    child.on('error', (e) => done('The AskerDo connector did not start (' + (e.code || e.message) + ').'));
    /* close, not exit: the last lines are read first */
    child.on('close', () => done('The AskerDo connector stopped without a reason. It may be older than this AskerDo copy: check ' + cli + ' status --t3.'));
    return undefined;
  }

  /* stdin closing is the stop: the helper revokes its grant and exits; only one that hangs is killed */
  async function close(c) {
    const { child } = c;
    if (!child) return;
    c.live = false;
    child.stdin.end();
    await heard(c, () => c.child !== child, T.stop);
    if (c.child === child) { try { child.kill('SIGKILL'); } catch {} }
  }

  /* An install puts a new helper beside the one that runs, which would keep the old code until this server restarts. */
  let looking = false;
  let lookAt = 0;
  async function renew() {
    const stamp = installed();
    const old = [...chats.values()].filter((c) => c.child && !c.asked && c.stamp !== stamp);
    if (!stamp || !old.length || looking || Date.now() < lookAt) return;
    looking = true;
    try {
      const { digest } = await select();
      for (const c of old) {
        c.stamp = stamp;
        if (!c.child || c.asked || c.gone || stopping || c.digest === digest) continue;
        log('t3 connect: ' + placeOf(c.track) + ' moves to the AskerDo connector installed now');
        c.asked = true;
        close(c);
      }
    } catch { lookAt = Date.now() + T.calm; } finally { looking = false; }
  }

  const said = (status, text, c) => ({ status, text, ...(c ? { track: c.track } : {}) });
  const offText = () => 'Reading T3 is not approved on this ' + sys.pc + ', so nothing changed. Ask the user whether AskerDo may read T3 for the threads on this ' + sys.pc + ' that hold a track, also after a restart.'
    + ' Only on their yes, run: ' + cli + ' settings set t3Connect on. Then connect again.';
  /* What this chat starts from, handed over once. */
  async function beginning(c) {
    const { begin } = c;
    c.begin = null;
    return begin ? (await switching()).startText(begin.view, begin.handoff) : '';
  }

  /* the caller is a main chat of T3, or the reason it is not */
  async function callerProblem(thread) {
    if (!CAN_CONNECT.includes(platform)) return said('unsupported', 'Connecting a T3 thread this way works on Windows and on a Mac.');
    if (typeof thread !== 'string' || !thread) return said('no-chat', 'This process carries no T3CODE_THREAD_ID, so AskerDo cannot tell which T3 thread asked. Nothing changed.');
    /* loaded here: it brings the mod's core, which a server start never needs */
    if ((await import('./delegate-guard.mjs')).delegateGuard(thread)) return said('refused', 'This is a delegate, and only a main thread connects to a track. Nothing changed.');
    return ID.test(thread) ? null : said('refused', 'T3CODE_THREAD_ID names no T3 thread. Nothing changed.');
  }

  /* The first answer to one request, read as it is told: the state moves on at once after a refusal. */
  async function settled(c) {
    let r;
    await heard(c, () => {
      if (!r && (stopping || c.needs || c.state === 'paired' || ['refused', 'failed', 'stopped'].includes(c.state))) r = c.state;
      return r;
    }, T.wait);
    return r;
  }

  /* Takes the track for the thread, here and at once. Null when it already holds it. */
  async function take(track, { session, cwd }) {
    const sw = await switching();
    const target = await sw.openTarget({ board, track, session, cwd });
    if (target.held) return null;
    const other = await heldBy(session);
    if (other) throw refusal('This thread holds ' + other + ' again. Ask for ' + track + ' once more.');
    await sw.takeTrack({ board, ...target, session });
    return target;
  }

  /* Finds or creates the track the user's words name and lets go of the one this chat holds, parked unless `leave`
     says otherwise. Returns the track to connect to, or the answer that stands in the way. `asks`: an older panel
     offers its own choice first. `done` collects what already happened. */
  async function toTrack({ thread, track, find, create, leave, breadth, cwd, asks }, done) {
    const sw = await switching();
    const who = seen.get(thread) || {};
    const folder = who.cwd || topOf(cwd) || cwd;
    const session = ownerOf(thread);
    const own = await heldBy(session);
    let workstream;
    if (find || create) {
      const all = await sw.projectTracks(board, folder);
      if (find) {
        const { fits, sure } = sw.findTracks(all.tracks, find);
        if (!sure || fits.length !== 1) {
          return said('choice', fits.length ? (sure ? 'Several tracks fit' : 'No track is named') + ' ' + JSON.stringify(find) + (sure ? '' : '. These come closest')
            + '. Nothing changed. Ask the user which one they mean:\n' + sw.tracksText(fits, own)
            : 'No open track of this project fits ' + JSON.stringify(find) + ', so nothing changed. List the tracks to see them all, or offer the user to start a new one.');
        }
        track = fits[0].id;
      } else {
        const same = all.tracks.find((t) => t.name.toLowerCase() === create.name.trim().toLowerCase());
        if (same) return said('refused', same.id + ' already has that name, so nothing was created. Connect to ' + same.id + ' if the user means that one, or pick another name.');
        workstream = sw.workstreamFor(all.workstreams, create.workstream, all.tracks.find((t) => t.id === own));
      }
    }
    if (own && own === track) return track;
    const target = (at) => track && sw.openTarget({ board, track, session, cwd: at });
    const next = await target();
    const to = next ? track + ' ' + next.view.name : track || 'a new track ' + JSON.stringify(create.name.trim());
    const st = own ? await sw.standing({ board, track: own, session, cwd: folder }) : null;
    const wants = sw.leaveOf(leave);
    if (st) {
      const facts = { track: own, holds: { id: st.id, name: st.name }, agents: st.agents, files: st.files, blocked: sw.inTheWay(st) };
      if (asks && !leave) return { ...said('choice', 'This thread holds ' + st.id + ' ' + st.name + '. Choose what happens to it.'), ...facts };
      if (wants.how === 'keep') {
        later()?.drop(thread, 'track');
        return { ...said('kept', 'Nothing changed. This thread keeps ' + st.id + '. Tell the user to open a new T3 thread in this project and say there: ' + (track ? 'Pick up ' + track : 'Start a new track ' + JSON.stringify(create.name.trim())) + '.'), ...facts };
      }
      const jobs = st.agents.length ? st.agents : await later()?.known(thread) ?? [];
      if (jobs.length) {
        if (!later()) throw refusal(facts.blocked);
        later().keep(thread, 'track', { track, create, leave, breadth, cwd }, jobs);
        return { ...said('later', (jobs.length === 1 ? 'An agent' : jobs.length + ' agents') + ' of this thread still work on ' + st.id + ' ' + st.name + ': ' + jobs.slice(0, 5).join(', ') + '. AskerDo ' + (wants.how === 'park' ? 'parks' : 'hands off')
          + ' it and gives this thread ' + to + ' by itself once the last one is done. Say so in your reply. When they have all reported, ask for ' + (track || 'the new track') + ' again: the answer holds what to start from. leave "keep" calls it off.'), ...facts };
      }
      if (facts.blocked) throw refusal(facts.blocked);
    }
    await target(who.cwd);
    if (create) {
      const made = await board('newTrack', { workstream: workstream.id, name: create.name.trim(), ...(create.goal?.trim() && { goal: create.goal.trim() }), hold: false }, { session });
      track = made.id;
      done.push(track + ' was created in ' + workstream.id + ' ' + workstream.name + '.');
    }
    if (st) {
      const id = await sw.leaveTrack({ board, st, leave: wants, to });
      done.push(st.id + ' ' + st.name + ' was ' + (wants.how === 'park' ? 'parked' : 'handed off') + (id === st.id ? '' : ' as ' + id) + ', with a note of where it stood.' + (st.files.length ? ' ' + sw.leftHere(st) : '')
        + ' Say so in your reply, and that "pick up ' + st.id + '" brings it back.');
    }
    return track;
  }

  /* chats between the track they left and the one they take */
  const moving = new Set();
  const textIn = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  async function connect({ thread, track = null, find, create, leave, breadth = 'track', cwd, native, wait = true, landed = false }) {
    const before = landed ? '' : later()?.told(thread) ?? '';
    const r = await connectTo({ thread, track, find, create, leave, breadth, cwd, native, wait, landed });
    return before ? { ...r, text: before + '\n\n' + r.text } : r;
  }
  async function connectTo({ thread, track, find, create, leave, breadth, cwd, native, wait, landed }) {
    if (!(track === null || (typeof track === 'string' && TRACK.test(track))) || !['track', 'workstream'].includes(breadth)
        || [track, find, create].filter((v) => v !== null && v !== undefined).length > 1 || (find !== undefined && !textIn(find, 200))) {
      return said('refused', create !== undefined && track !== null ? 'Nothing was created. A new track takes no id: name the workstream it goes in with --in.'
        : 'Name one track, such as TR-12, or none for the project page.');
    }
    if (create !== undefined && !(create && textIn(create.name, 200) && textIn(create.goal, 2000) && (create.workstream === undefined || textIn(create.workstream, 200)))) {
      return said('refused', 'A new track needs a name of a few words and a goal in a sentence or two, and takes a workstream. Nothing changed.');
    }
    /* the board gives the track to the thread itself; only the reader needs the user's yes */
    const reads = approved();
    if (!reads && !(track || find || create)) return said('off', offText());
    if (stopping) return said('connecting', 'The local server is stopping. Connect again in a moment.');
    let environmentId;
    if (reads) try { environmentId = await environment(); } catch { return { ...said('refused', 'T3 does not answer on this ' + sys.pc + ', so nothing was started. Connect from the ' + sys.other + ' that hosts this thread, with T3 open.'), away: true }; }
    await closing.get(environmentId + '/' + thread);
    if (typeof native === 'string' && ID.test(native)) know(thread, { native });
    let c = chats.get(environmentId + '/' + thread);
    if (moving.has(thread)) return said('connecting', 'This thread is already changing tracks. Ask again in a moment.');
    const done = [];
    const so = (r) => (done.length ? { ...r, text: done.join(' ') + ' ' + r.text } : r);
    let taken = null;
    if (track || find || create) {
      moving.add(thread);
      try {
        track = await toTrack({ thread, track, find, create, leave, breadth, cwd, asks: !wait && !landed }, done);
        if (typeof track !== 'string') return track;
        taken = await take(track, { session: ownerOf(thread), cwd: seen.get(thread)?.cwd });
        if (!landed) later()?.drop(thread, 'track');
      } catch (e) {
        const known = e.reason || noBoard(e) || (Number(e.status) >= 400 && Number(e.status) < 500);
        if (!known) log('t3 connect: ' + ((e && e.stack) || e));
        return so({ ...said('refused', known ? e.message : 'The board does not answer' + (done.length ? '.' : ', so nothing changed.')), ...(!known && !done.length && { away: true }) });
      } finally { moving.delete(thread); }
    }
    if (!reads) {
      if (!wait) return so(said('switching', 'This thread now holds ' + track + '.', { track }));
      return so(said('held', 'This thread holds ' + track + ', and it can ask and save.'
        + (taken ? '\n\n' + (await switching()).startText(taken.view, taken.handoff) : ''), { track }));
    }
    /* turned on again with no track named, the thread goes on with the one it holds */
    const holds = track ?? await heldBy(ownerOf(thread)).catch(() => null);
    c = chats.get(environmentId + '/' + thread);
    if (!c || c.gone) chats.set(environmentId + '/' + thread, c = fresh({ environmentId, threadId: thread, track: holds, breadth }));
    if (taken) c.begin = taken;
    if (holds) c.track = holds;
    if (c.known) save();
    if (c.breadth !== breadth) {
      c.breadth = breadth;
      if (c.child) { c.asked = true; close(c); }
    } else if (!c.live) { c.delay = T.delay; attempt(c); }
    if (!wait) return so(said('switching', 'This thread now holds ' + track + '.', { track }));
    /* the reader follows onto a track by itself, so only its first start is waited for */
    const state = await settled(c);
    if (c.gone && !track && !['refused', 'failed'].includes(state)) return said('disconnected', 'This thread was disconnected while it was connecting.', c);
    const why = c.say || (state === 'refused' ? 'The AskerDo connector refused this thread.' : state === 'failed' ? 'The AskerDo connector failed.' : '');
    const unread = state === 'paired' ? ' AskerDo reads it again after a restart.' : !state ? '' : ' AskerDo does not read T3 for this thread yet, so the panel misses its agents and context figure. ' + why
      + (c.gone ? '' : ' AskerDo keeps trying; run ' + cli + ' t3 connections to check.');
    const status = state === 'paired' ? state : c.gone ? (c.track ? 'held' : state) : 'connecting';
    if (!c.track) {
      return said(status, (state === 'paired' ? 'This thread is connected to its project page and holds no track.' : c.gone ? 'Not connected to its project page.' : 'Still connecting this thread to its project page.')
        + (c.gone ? ' ' + why + (state === 'refused' ? ' AskerDo will not try again by itself.' : '') : unread) + (state === 'paired' ? ' Connect with a track once the user names one.' : ''), c);
    }
    const begin = await beginning(c);
    return so(said(status, 'This thread ' + (state === 'paired' ? 'is connected to ' + c.track + ' and holds it.' : 'holds ' + c.track + ', and it can ask and save.') + unread + (begin ? '\n\n' + begin : ''), c));
  }

  /* A command of the thread gave it a track: a resume, a take-over, a new track or a side track. It is read from then on,
     as after `connect`, which leaves the telling to the command itself. */
  async function joined(thread, native) {
    if (stopping || !approved() || await callerProblem(thread) || !(await whereIs(thread)).here) return;
    if (!await heldBy(ownerOf(thread))) return;
    later()?.drop(thread, 'track');
    const breadth = [...chats.values()].find((c) => c.threadId === thread)?.breadth ?? 'track';
    await connectTo({ thread, track: null, breadth, native, wait: false });
  }

  /* The change of track that waited for the thread's agents. Nothing to tell means ask again later. */
  async function landed(thread, wish) {
    const r = await connect({ ...wish, thread, wait: false, landed: true });
    if (r.away || ['off', 'connecting', 'later'].includes(r.status)) return '';
    return 'The change of track that waited for this thread\'s agents: ' + r.text;
  }

  /* What this chat could pick up. A read, so it works before connecting is approved. */
  async function tracks({ thread, cwd, find }) {
    if (find !== undefined && !textIn(find, 200)) return said('refused', 'Search for a few words.');
    const sw = await switching();
    const who = seen.get(thread) || {};
    try {
      const own = await heldBy(ownerOf(thread));
      const all = (await sw.projectTracks(board, who.cwd || topOf(cwd) || cwd)).tracks;
      const rows = find ? sw.findTracks(all, find).fits : all;
      const news = later()?.told(thread);
      return { ...said('list', (news ? news + '\n\n' : '') + (sw.tracksText(rows, own) || (find ? 'No open track of this project fits ' + JSON.stringify(find) + '.' : 'This project has no open track.'))
        + (approved() ? '' : '\n\nConnecting T3 threads is off on this ' + sys.pc + '. With the user\'s yes: ' + cli + ' settings set t3Connect on')), tracks: rows };
    } catch (e) { return said('refused', e.reason || noBoard(e) ? e.message : 'The board does not answer, so there is no list.'); }
  }

  /* The panel's side of a pickup: how it stands, and the text the chat starts from, once. */
  function pickup({ thread }) {
    const c = [...chats.values()].find((x) => x.threadId === thread);
    if (!c) return {};
    return { track: c.track, state: moving.has(thread) ? 'connecting' : c.state, ...(c.begin && { start: true }) };
  }
  async function start({ thread, sent }) {
    const c = [...chats.values()].find((x) => x.threadId === thread);
    if (sent === false) {
      if (c && c.begun && c.begun.view.id === c.track) Object.assign(c, { begin: c.begun, begun: null });
      return {};
    }
    if (!c || !c.begin) return {};
    c.begun = c.begin;
    return { track: c.track, text: await beginning(c) };
  }

  /* The helper tells the chat's own folder, which a shell in the chat may have left. */
  function saw({ thread, cwd }) {
    if (typeof cwd === 'string' && cwd.length <= 1024) { know(thread, { cwd }); save(); }
    return {};
  }

  async function disconnect({ thread }) {
    const mine = [...chats.values()].filter((c) => c.threadId === thread);
    if (!mine.length) return said('none', 'AskerDo connected nothing for this thread, so there is nothing to disconnect.');
    for (const c of mine) forget(c);
    await Promise.all(mine.map((c) => {
      const key = keyOf(c);
      const over = close(c).finally(() => closing.delete(key));
      closing.set(key, over);
      return over;
    }));
    return said('disconnected', 'Disconnected from ' + placeOf(mine[0].track) + ' and forgotten.' + (mine[0].track ? ' The track stays assigned to this thread.' : ''), mine[0]);
  }

  return {
    landed,
    /* where T3 on this PC opens a board session's thread, for a popup's click; null for one it never read here */
    at(session) {
      const thread = threadOf(session), c = thread && [...chats.values()].find((x) => x.threadId === thread && x.known && !x.gone);
      return c ? { environmentId: c.environmentId, threadId: c.threadId } : null;
    },
    async request(body) {
      const { op, thread } = body || {};
      if (op === 'connections') {
        return { approved: approved(), connections: [...past.values()].map((p) => ({ ...p, here: Boolean(thread) && p.thread === thread })).concat([...chats.values()].map((c) => ({ track: c.track, breadth: c.breadth, thread: c.threadId, state: approved() || c.live ? c.state : 'off',
          ...(c.live || !c.say ? {} : { says: c.say }), here: Boolean(thread) && c.threadId === thread }))) };
      }
      const ops = { connect, disconnect, tracks, pickup, start, seen: saw, health };
      if (!Object.hasOwn(ops, op)) return said('refused', 'No T3 operation ' + String(op).slice(0, 40) + '.');
      const problem = await callerProblem(thread);
      if (problem || (op !== 'connect' && op !== 'tracks')) return problem || ops[op](body);
      const place = await whereIs(thread, typeof body.environment === 'string' ? body.environment : undefined);
      if (place.here) await enter(thread, body.native);
      else if (op === 'connect') {
        return said('refused', (away(place) || 'This thread runs in T3 on another ' + sys.other + ', so AskerDo there connects it.') + ' Nothing was started here. Its track and questions show in T3 on this ' + sys.pc + ', and an answer pressed here is saved.'
          + ' To change its track, ask in the thread itself. If the thread moved to this ' + sys.pc + ', open it in T3 here first, then connect again.');
      }
      return ops[op](body);
    },
    /* true while a new connection has not read the thread yet, so nobody can tell which agents T3 runs for it. `readAt` is its last read. */
    unread(thread, readAt = 0) {
      const c = [...chats.values()].find((x) => x.threadId === thread);
      return Boolean(c && !c.needs && Date.now() - c.born < T.read && (!c.live || readAt < c.since));
    },
    /* whether a wait of this session is its connector's to raise: it reads the thread, or comes back to it by itself.
       An older mod gives the first eight letters of the session. */
    tells(session) {
      const c = [...chats.values()].find((x) => x.session === session || (session.length === 8 && x.session.startsWith(session)));
      return Boolean(c && c.reads && approved());
    },
    /* how the thread's reader stands, for the panel's mark */
    state(thread) {
      const c = [...chats.values()].find((x) => x.threadId === thread);
      const { state, says } = c ? { state: c.live ? c.state : !approved() ? 'off' : c.needs ? 'blocked' : c.state, says: c.live ? '' : c.say } : past.get(thread) ?? { state: approved() ? 'none' : 'off' };
      return { state, ...(says && { says }) };
    },
    /* a command that ran here for a thread: one that takes a track connects it */
    ran(argv, { T3CODE_THREAD_ID: thread, CLAUDE_CODE_SESSION_ID: native }) {
      if (!thread || !(argv[0] === 'resume' ? !argv.includes('--read-only') : argv[0] === 'track' && ['new', 'splinter'].includes(argv[1]))) return;
      this.joined(thread, native);
    },
    /* the same for a press in the panel */
    joined: (thread, native) => joined(thread, native).catch((e) => log('t3 connect: ' + ((e && e.message) || e))),
    start() {
      if (!CAN_CONNECT.includes(platform)) return;
      load();
      /* a helper the last server left may still be revoking its grant */
      for (const c of chats.values()) { c.timer = setTimeout(() => attempt(c), T.first); c.timer.unref?.(); }
    },
    /* the approval switched while this runs: off ends each connection and keeps it remembered. An install brings each one the new helper. */
    follow() {
      if (stopping || !chats.size) return;
      const now = approved();
      for (const c of chats.values()) {
        if (now === (c.state !== 'off') || c.asked) continue;
        if (now) attempt(c);
        else if (c.child) { c.asked = true; close(c); } else { clearTimeout(c.timer); tell(c, 'off'); }
      }
      if (now) renew();
    },
    /* closes every helper's stdin at once and never kills: a closed pipe outlives this server */
    async stop() {
      stopping = true;
      await Promise.all([...chats.values()].map((c) => {
        clearTimeout(c.timer);
        for (const f of [...c.heard]) f();
        if (!c.child) return undefined;
        c.live = false;
        c.child.stdin.end();
        return heard(c, () => !c.child, T.stop);
      }));
    },
  };
}
