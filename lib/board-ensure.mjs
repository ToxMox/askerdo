/* The permanent identity port sits inside every minted link. On Windows the task
 * starts the live store's board, never a spawn here; no fallback, and
 * every refusal lands before the stale stop. On a Mac a launchd agent does. */
/* Outcomes are RETURNED, never thrown, and callers read them; only a StoreError
 * propagates. */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentNode, dropAgent, startAgent, writeAgent } from './board-agent.mjs';
import { TASK_NAME, actionMatches, parseAction, taskXml, wantedAction } from './board-task.mjs';
import { codeLoads, startLocalServer } from './board-host.mjs';
import { withLock } from './local-inbox.mjs';
import { STORE_SLUG, accountHome, envSeam, isLiveRoot, pluginRoot, pluginVersion, replacedCopy } from './node-helpers.mjs';
import { appendLog, writeAtomic } from './store-io.mjs';

const STEP_MS = 150;

/* Cleanup after the rename: the task the releases before AskerDo
 * registered. It drops in a follow-on release, once no machine can still be
 * carrying one. */
export const LEGACY_TASK_NAME = 't.ask&ding board';

/* U+FEFF, spelled rather than typed: an invisible literal in a source file
   is a thing no reviewer can see and no editor is guaranteed to keep. */
const BOM = String.fromCharCode(0xfeff);

/* Fresh-read per call where the server bakes its own at boot: bake this one too
 * and the takeover compare goes vacuous. */
function version() {
  return envSeam('BOARD_VERSION') || pluginVersion();
}

export class StoreError extends Error {}

/* ---- the PC's identity: the secret and port every minted link carries ---------- */

const DEFAULT_PORT = 17435;
const INBOX_SWEEP_MS = 30 * 24 * 3600 * 1000;
const DEBRIS_SWEEP_MS = 24 * 3600 * 1000;
const validSecret = (s) => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);
const validPort = (p) => Number.isInteger(p) && p >= 1 && p <= 65535;

function readIdent(file) {
  try { return readFileSync(file, 'utf8').trim(); } catch { return null; }
}

/* The fixed default port once, at the root's first ensure; if something else
   owns it, an OS-assigned port is kept forever instead. 0 asks for an OS-assigned one. */
export function probePort(preferred = DEFAULT_PORT) {
  return new Promise((done, reject) => {
    const first = createNetServer();
    first.unref();
    first.once('error', (e) => {
      /* EACCES: Windows winnat port-range exclusions refuse the bind the same way */
      if (!e || (e.code !== 'EADDRINUSE' && e.code !== 'EACCES')) return reject(new StoreError('port probe failed: ' + (e && e.message)));
      const fallback = createNetServer();
      fallback.unref();
      fallback.once('error', (e2) => reject(new StoreError('port probe failed: ' + (e2 && e2.message))));
      fallback.listen(0, '127.0.0.1', () => {
        const p = fallback.address().port;
        fallback.close(() => done(p));
      });
    });
    first.listen(preferred, '127.0.0.1', () => {
      const p = first.address().port;
      first.close(() => done(p));
    });
  });
}

export function boardIdentity(root) {
  let secret, port;
  try {
    secret = readFileSync(join(root, 'board', 'secret'), 'utf8').trim();
    port = Number(readFileSync(join(root, 'board', 'port'), 'utf8').trim());
  } catch (e) {
    throw new StoreError('board identity unreadable: ' + (e && e.message));
  }
  if (!validSecret(secret) || !validPort(port)) {
    throw new StoreError('board identity is corrupt; remove board/ to re-mint (old links will break)');
  }
  return { secret, port };
}

/* new links carry the askerdo host; the server's guard still answers
   the older names, so every link ever minted reaches the same socket. */
export function boardUrl(root, kind, id, ident) {
  const { secret, port } = ident || boardIdentity(root);
  const base = 'http://askerdo.localhost:' + port + '/' + secret + '/';
  if (kind === 'root') return base;
  if (kind === 'q') return base + 'q/' + id;
  if (kind === 'w') return base + 'w/' + id;
  if (kind === 'r') return base + 'r/' + id;
  throw new StoreError('unknown board url kind: ' + kind);
}

function agedFiles(dir, match, ms) {
  const out = [];
  const cutoff = Date.now() - ms;
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const n of names) {
    if (!match(n)) continue;
    const f = join(dir, n);
    try { if (statSync(f).mtimeMs < cutoff) out.push(f); } catch {}
  }
  return out;
}

/* inbox files a month untouched, and day-old debris: renamed-away stale locks and
   temp files whose rename never landed */
const sweepable = (root) => [
  ...agedFiles(join(root, 'inbox'), () => true, INBOX_SWEEP_MS),
  ...agedFiles(root, (n) => n.startsWith('.lock-stale-') || /\.tmp-/.test(n), DEBRIS_SWEEP_MS),
  ...agedFiles(join(root, 'board'), (n) => /\.tmp-/.test(n), DEBRIS_SWEEP_MS),
];

/* Idempotent: the identity is minted here, not at server start, so a link is
   permanent from the first; a torn identity heals like an absent one, and the
   lock is taken only when there is work. */
export async function ensureRoot(root, opts = {}) {
  for (const d of ['inbox', 'board']) {
    try {
      mkdirSync(join(root, d), { recursive: true });
    } catch (e) {
      throw new StoreError('could not create ' + d + '/ in ' + root + ': ' + (e && e.message));
    }
  }
  const secretFile = join(root, 'board', 'secret');
  const portFile = join(root, 'board', 'port');
  const ok = validSecret(readIdent(secretFile)) && validPort(Number(readIdent(portFile) ?? NaN));
  if (ok && !sweepable(root).length) return;
  await withLock(root, opts, async () => {
    /* re-checked under the lock: a contender may have minted or healed first */
    const s = readIdent(secretFile);
    if (!validSecret(s)) {
      if (s !== null) appendLog(root, 'healed corrupt board secret (was invalid, re-minted)');
      writeAtomic(secretFile, randomBytes(16).toString('hex') + '\n', 0o600);
    }
    const p = readIdent(portFile);
    if (!validPort(Number(p ?? NaN))) {
      if (p !== null) appendLog(root, 'healed corrupt board port (was invalid, re-minted)');
      /* a sandbox or test root never takes the live default, which would outlast a live server that was down */
      const port = await probePort(isLiveRoot(root, opts.home || homedir, opts.account || accountHome) ? DEFAULT_PORT : 0);
      writeAtomic(portFile, String(port) + '\n', 0o600);
    }
    for (const f of sweepable(root)) { try { rmSync(f, { recursive: true, force: true }); } catch {} }
  });
}

/* a live update stops the board and fast-forwards the checkout, and any
 * open session's band read would start it again in between. The hold expires on
 * its own, so a crashed update frees the board. */
export const HOLD_FILE = 'live-update-hold.json';

export function boardHeld(root, now = Date.now()) {
  try {
    const h = JSON.parse(readFileSync(join(root, 'board', HOLD_FILE), 'utf8'));
    return Number.isFinite(h.until) && h.until > now ? h : null;
  } catch { return null; }
}

/* A start on a loaded PC was measured past 3 s before its first answer; the
 * wait polls, so a bound this wide costs nothing when the server answers at once. */
const START_WAIT_MS = 10000;
/* each of a replace's two stop waits keeps its own bound, so a stubborn old server
 * still leaves the SessionStart hook's 30 s room for the start and what follows it */
const STOP_WAIT_MS = 3000;

/* The real ones are the defaults and every test hands in fakes, so no suite run
 * registers a task, asks the machine who it is, or moves the home. */
export async function ensureBoardServer(
  root, { waitMs = START_WAIT_MS, stopWaitMs = Math.min(waitMs, STOP_WAIT_MS), run = realRun, sid = realSid, home = homedir, node = registeringNode, platform = process.platform, start = startLocalServer, endPid = realEndPid, restart = false, loads = codeLoads,
    launchctl = realLaunchctl, uid = realUid,
    account = run === realRun && !envSeam('SCHTASKS') && launchctl === realLaunchctl && !envSeam('LAUNCHCTL') ? accountHome : home } = {},
) {
  /* only Windows has the task and only a Mac the agent, and only the live store may point
     either; any other root, and every root elsewhere, starts detached. A faked
     scheduler lets a test's home stand in for the account's */
  const live = isLiveRoot(root, home, account);
  const viaTask = platform === 'win32' && live;
  const viaAgent = platform === 'darwin' && live;
  await ensureRoot(root, { home });
  const { secret, port } = boardIdentity(root);
  const urls = () => {
    const url = boardUrl(root, 'root');
    const alt = new URL(url);
    alt.hostname = '127.0.0.1';
    return { url, altUrl: alt.href };
  };

  /* a copy an update replaced adopts any board of ours and runs the task as it stands,
     so an old session never takes the board and the task back to a folder due for deletion */
  const replaced = replacedCopy();
  /* off Windows its restart would start its own old server */
  if (restart && replaced) {
    return { status: 'refused', port, detail: 'this copy was replaced by an update: start a new session, which runs the installed copy, then run it again' };
  }
  const p = await probe(port, secret);
  /* restart (askerdo board --restart) takes the replace path whatever the version */
  if (p.mine && ((p.version === version() && codeFresh(p.code)) || replaced) && !restart) {
    /* a session start brings back a tray the person closed */
    await postRoute(port, secret, 'api/tray');
    return { status: 'running', ...urls(), port };
  }
  /* a stranger is refused before anything is planned, registered or run */
  if (p.listening && !p.mine) {
    return { status: 'foreign', port, ...(p.busy ? { busy: true, detail: 'port ' + port + ' did not answer within the wait' } : { detail: 'not an AskerDo board' }) };
  }
  if (boardHeld(root)) {
    return { status: 'failed', port, detail: 'a live update holds the board until it finishes' };
  }

  /* Plan, prove, register, and only then stop: neither half touches the
   * running instance, so a refusal is read with the board still serving. */
  const plan = replaced || !viaTask ? { ok: true, xml: null } : planTask(root, run, sid, node);
  if (!plan.ok) return { status: 'failed', port, detail: plan.detail };
  if (plan.xml) {
    dropLegacyTask(root, run);
    const wrote = registerTask(plan.xml, run);
    if (!wrote.ok) return { status: 'failed', port, detail: wrote.detail };
  }
  /* the file alone: launchd reads it at the start below, after the old server is gone */
  const agent = !viaAgent ? null : replaced ? { ok: true } : writeAgent(root, { home: account(), node: agentNode() });

  const replacing = p.mine === true;
  if (replacing) {
    /* the old server keeps serving rather than give way to code that cannot start */
    const load = await loads(root);
    if (!load.ok) return { status: 'failed', port, detail: 'the new code does not load, so the old local server keeps running: ' + load.why };
    const pid = platform === 'darwin' && serverPid(root);
    const gone = await stopOld(root, port, secret, stopWaitMs, endPid, restart ? undefined : p.version || 'none');
    if (!gone.ok) return { status: 'failed', port, detail: gone.detail };
    if (gone.adopted) return { status: 'running', ...urls(), port };
    if (pid) await processGone(pid);
  }
  let note = '';
  let go = viaTask ? runTask(run) : agent && agent.ok ? await startAgent({ launchctl, uid: uid(), home: account(), args: agent.args, changed: agent.changed }) : agent;
  /* a Mac with no one at its screen (over SSH), or a login item its user switched off, still gets a server */
  if (viaAgent && !go.ok) {
    note = go.detail + '; the local server was started without it';
    appendLog(root, 'board ensure: ' + note);
  }
  if (!viaTask && !(go && go.ok)) go = start(root);
  if (!go.ok) return { status: 'failed', port, detail: go.detail };
  const up = await waitFor(() => probe(port, secret).then((x) => x.mine), waitMs);
  if (up) return { status: !replacing ? 'started' : restart ? 'restarted' : 'replaced', ...urls(), port, ...(note ? { note } : {}) };
  return {
    status: 'failed',
    port,
    detail: replacing ? 'the replacement server did not answer'
      : 'the server did not answer within ' + waitMs + 'ms',
  };
}

/* The one place schtasks is named: a synchronous call returns its failure
 * rather than emitting it, which keeps the never-throws rule. The exe name is
 * an env test seam, not user API. */
function realRun(args) {
  return runProgram(envSeam('SCHTASKS') || 'schtasks', args);
}

/* The one place launchctl is named, by its path and with the same kind of seam. */
function realLaunchctl(args) {
  return runProgram(envSeam('LAUNCHCTL') || '/bin/launchctl', args);
}

const realUid = () => process.getuid();

function runProgram(exe, args) {
  const r = spawnSync(exe, args, { windowsHide: true, encoding: 'utf8' });
  if (r.error) return { code: -1, stdout: '', stderr: (r.error.message || String(r.error)) };
  return {
    code: typeof r.status === 'number' ? r.status : -1,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
  };
}

/* Read at run time and never stored, and only after the compare says the action
 * is stale, so an ordinary session start asks nothing. The env value is a test
 * seam. */
function realSid() {
  const injected = (envSeam('SID') || '').trim();
  if (injected) return injected;
  const r = spawnSync(whoamiCommand(), ['/user', '/fo', 'csv'], { windowsHide: true, encoding: 'utf8' });
  const hit = /\bS-1-[0-9-]*[0-9]\b/.exec((r && r.stdout) || '');
  return hit ? hit[0] : null;
}

/* whoami by its path, never its name: measured, Git Bash
 * resolves a bare whoami to MSYS coreutils, which prints no SID. SystemRoot is
 * read rather than written down. */
export function whoamiCommand() {
  const root = process.env.SystemRoot;
  return root ? join(root, 'System32', 'whoami.exe') : 'whoami';
}

function firstLine(r) {
  const text = (r.stderr || '') + (r.stderr && r.stdout ? '\n' : '') + (r.stdout || '');
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l);
  return line || '';
}

const because = (r) => (firstLine(r) ? ' (' + firstLine(r) + ')' : '');

/* The node running this ensure, which the task hands the tray: only a real
 * node.exe, so another runtime leaves the tray on PATH's node. Resolved through
 * links, since a version manager's per-shell link folder is gone by the next logon. */
export function registeringNode(exe = process.execPath) {
  try {
    const real = realpathSync.native(String(exe));
    return win32.basename(real).toLowerCase() === 'node.exe' && statSync(real).isFile() ? real : null;
  } catch { return null; }
}

/* This half touches nothing, so a register is proven before the board it
 * replaces stops. The read-compare spares a task already current; the
 * caller hands it the live store only. */
function planTask(root, run, sid, node) {
  const wanted = wantedAction(root, node());
  const q = run(['/query', '/tn', TASK_NAME, '/xml']);
  const current = q.code === 0 ? parseAction(q.stdout) : null;
  /* nothing is owed: the task already points where it should */
  if (actionMatches(wanted, current)) return { ok: true, xml: null };

  const id = sid();
  if (!id) {
    return { ok: false, detail: 'the scheduled task "' + TASK_NAME
      + '" could not be registered: the user SID could not be read' };
  }
  try {
    return { ok: true, xml: taskXml({ sid: id, command: wanted.command, args: wanted.args }) };
  } catch (e) {
    return { ok: false, detail: 'the scheduled task "' + TASK_NAME + '" could not be registered: '
      + ((e && e.message) || e) };
  }
}

/* two logon tasks on one port is a race, and the register is the one moment
 * both names are known. Best effort by design: a refused delete costs one line.
 * a PC that never had the old task logs nothing; the exit code says so,
 * never schtasks' localized text. */
function dropLegacyTask(root, run) {
  try {
    if (run(['/query', '/tn', LEGACY_TASK_NAME]).code !== 0) return;
    const r = run(['/delete', '/tn', LEGACY_TASK_NAME, '/f']);
    if (r.code === 0) appendLog(root, 'the scheduled task "' + LEGACY_TASK_NAME + '" was removed');
    else appendLog(root, 'the scheduled task "' + LEGACY_TASK_NAME + '" was not removed:'
      + ' schtasks /delete exited ' + r.code + because(r));
  } catch (e) {
    appendLog(root, 'the scheduled task "' + LEGACY_TASK_NAME + '" was not removed: '
      + ((e && e.message) || e));
  }
}

/* The only half that writes, and it writes the register, not the running board,
 * which is what makes it safe ahead of the stop. The document carries the SID,
 * so it dies in a finally. */
function registerTask(xml, run) {
  let dir = null;
  try {
    dir = mkdtempSync(join(tmpdir(), 'nd-board-task-'));
    const file = join(dir, 'board-task.xml');
    /* schtasks reads the file as Unicode; a UTF-8 document is refused as
       malformed, and the BOM is what the reader keys on. */
    writeFileSync(file, BOM + xml, 'utf16le');
    const created = run(['/create', '/tn', TASK_NAME, '/xml', file, '/f']);
    if (created.code !== 0) {
      return { ok: false, detail: 'the scheduled task "' + TASK_NAME + '" could not be registered:'
        + ' schtasks /create exited ' + created.code + because(created) };
    }
    return { ok: true, registered: true };
  } catch (e) {
    return { ok: false, detail: 'the scheduled task "' + TASK_NAME + '" could not be registered: '
      + ((e && e.message) || e) };
  } finally {
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
  }
}

export { accountHome, isLiveRoot };

/* The only step that must wait for the stop, and deliberately the smallest
 * left: the window in which a failure leaves no board is one schtasks call
 * wide. */
function runTask(run) {
  const started = run(['/run', '/tn', TASK_NAME]);
  if (started.code !== 0) {
    return { ok: false, detail: 'the scheduled task "' + TASK_NAME + '" could not be run:'
      + ' schtasks /run exited ' + started.code + because(started) };
  }
  return { ok: true };
}

/* Exported rather than copied, so the code has one loopback ping and not two
 * that can drift on the rule they read. */
export function pingBoard(port, secret) {
  return probe(port, secret).then((p) => p.mine === true, () => false);
}

/* the secret path is the identity, since every version reads the same
   board/secret; a 204 there is an AskerDo server of this store whatever header
   it sends, and its version is unknown (so older) without x-askerdo-board.
   Always dials 127.0.0.1: the OS resolver does not know *.localhost. */
export function probe(port, secret) {
  return new Promise((done) => {
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; done(v); } };
    const req = httpRequest({
      host: '127.0.0.1', port, method: 'POST', path: '/' + secret + '/ping', timeout: 1500,
    }, (res) => {
      res.resume();
      const header = res.headers['x-askerdo-board'];
      finish({
        listening: true,
        mine: res.statusCode === 204,
        version: typeof header === 'string' ? header : undefined,
        code: typeof res.headers['x-askerdo-code'] === 'string' ? res.headers['x-askerdo-code'] : undefined,
        held: typeof res.headers['x-askerdo-held'] === 'string' ? res.headers['x-askerdo-held'] : undefined,
        heldSince: typeof res.headers['x-askerdo-held-since'] === 'string' ? res.headers['x-askerdo-held-since'] : undefined,
        tray: typeof res.headers['x-askerdo-tray-state'] === 'string' ? res.headers['x-askerdo-tray-state'] : undefined,
      });
    });
    /* no answer in time is a busy server or a stranger, so it is never treated as ours */
    req.on('timeout', () => { req.destroy(); finish({ listening: true, mine: false, busy: true, version: undefined }); });
    req.on('error', () => finish({ listening: false, mine: false, version: undefined }));
    req.end();
  });
}

/* A server runs the code its copy holds unless its ping says stale; one too old to
   say anything predates the code watch and may run anything, so it is not fresh.
   A held one keeps its old code because the new code does not load yet: replacing it would leave none. */
export const codeFresh = (code) => code === 'current' || code === 'unwatched' || code === 'held';

/* The git dir of the checkout holding the plugin: .git is a file in a worktree */
function gitDir(plugin) {
  for (let d = resolve(plugin); ; d = dirname(d)) {
    const dot = join(d, '.git');
    try {
      if (statSync(dot).isDirectory()) return dot;
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
      if (m) return resolve(d, m[1].trim());
    } catch {}
    if (dirname(d) === d) return null;
  }
}

const UNDERWAY = { MERGE_HEAD: 'merge', CHERRY_PICK_HEAD: 'cherry-pick', REVERT_HEAD: 'revert', 'rebase-merge': 'rebase', 'rebase-apply': 'rebase' };
const MARKER = /^(<{7}|>{7})( |$)/m;

/* A merge (or rebase or pick) under way in the checkout, or conflict markers in a changed
   file: its files are not the next code yet. Names what was found, '' when none. */
export function mergeUnderway(plugin = pluginRoot, files = []) {
  const git = gitDir(plugin);
  const hit = git && Object.keys(UNDERWAY).find((n) => existsSync(join(git, n)));
  if (hit) return 'a git ' + UNDERWAY[hit] + ' is in progress in ' + resolve(plugin);
  for (const f of files) {
    let text = '';
    try { text = readFileSync(f, 'utf8'); } catch { continue; }
    if (MARKER.test(text)) {
      const rel = relative(plugin, f);
      return 'conflict markers in ' + (rel && !rel.startsWith('..') ? rel.split('\\').join('/') : f);
    }
  }
  return '';
}


/* answers the status code, 0 when nothing answered */
function postRoute(port, secret, route, headers = {}) {
  return new Promise((done) => {
    const req = httpRequest({
      host: '127.0.0.1', port, method: 'POST', path: '/' + secret + '/' + route, timeout: 1500, headers,
    }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); });
    req.on('timeout', () => { req.destroy(); done(0); });
    req.on('error', () => done(0));
    req.end();
  });
}

const serverPid = (root) => { try { return JSON.parse(readFileSync(join(root, 'board', 'local.json'), 'utf8')).pid; } catch { return null; } };

/* launchd starts nothing while the old server's process still runs, a moment past its port closing */
const processGone = (pid) => waitFor(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, STOP_WAIT_MS);

/* /stop first; a server still up after the wait is ended by the pid its
   local.json names, once that pid checks out as the local server. The stop names
   the version seen, and a current server found instead is adopted: the session starts
   the harness runs side by side replace the old server once, not each other's. */
async function stopOld(root, port, secret, waitMs, endPid, seen) {
  const down = () => probe(port, secret).then((x) => !x.listening);
  const current = () => probe(port, secret).then((x) => x.mine && x.version === version() && codeFresh(x.code));
  const adopted = () => {
    appendLog(root, 'board ensure: another session start had already replaced the old local server');
    return { ok: true, adopted: true };
  };
  const code = await postRoute(port, secret, 'stop', seen === undefined ? {} : { 'x-askerdo-if-version': seen });
  if (code === 409 && await current()) return adopted();
  if (await waitFor(down, waitMs)) {
    appendLog(root, 'board ensure: the old local server stopped through /stop');
    return { ok: true };
  }
  if (seen !== undefined && await current()) return adopted();
  const pid = serverPid(root);
  if (!Number.isInteger(pid) || pid <= 0) {
    return { ok: false, detail: 'the old local server did not stop through /stop, and board/local.json names no pid to end' };
  }
  let ended;
  try { ended = await endPid(pid, port); } catch (e) { ended = { ok: false, detail: (e && e.message) || String(e) }; }
  if (!ended || !ended.ok) {
    return { ok: false, detail: 'the old local server did not stop through /stop, and pid ' + pid + ' was not ended: '
      + ((ended && ended.detail) || 'no reason given') };
  }
  if (!await waitFor(down, waitMs)) {
    return { ok: false, detail: 'the old local server still answers after pid ' + pid + ' was ended' };
  }
  appendLog(root, 'board ensure: the old local server ignored /stop and was ended by pid ' + pid);
  return { ok: true };
}

/* the copy this PC's local server runs, { dir, pid }, or null while none answers. */
export async function serverCopy(root) {
  try {
    const { code, pid } = JSON.parse(readFileSync(join(root, 'board', 'local.json'), 'utf8'));
    const { secret, port } = boardIdentity(root);
    return await pingBoard(port, secret) ? { dir: resolve(fileURLToPath(code)), pid } : null;
  } catch { return null; }
}

/* a removed copy takes back its server, and with `task` what starts it at login: the
   scheduled task and Start Menu entry, or a Mac's agent, for which `mine` is asked about the copy's folder.
   One that runs any other copy, by `mine(path)`, is left alone. Returns { stopped, task }. */
export async function dropBoardServer(root, mine, { task = false, run = realRun, home = homedir, account = accountHome, unregister = unregisterTray, platform = process.platform, launchctl = realLaunchctl, uid = realUid } = {}) {
  const done = { stopped: false, task: false };
  const at = await serverCopy(root);
  if (at && mine(at.dir)) {
    const { secret, port } = boardIdentity(root);
    await postRoute(port, secret, 'stop');
    done.stopped = await waitFor(() => probe(port, secret).then((x) => !x.listening), STOP_WAIT_MS * 3);
    if (!done.stopped) throw new StoreError('the local server did not stop');
    if (platform === 'darwin') await processGone(at.pid);
  }
  if (!task || !['win32', 'darwin'].includes(platform) || !isLiveRoot(root, home, account)) return done;
  if (platform === 'darwin') return { ...done, task: await dropAgent(mine, { launchctl, uid: uid(), home: account() }) };
  const q = run(['/query', '/tn', TASK_NAME, '/xml']);
  const action = q.code === 0 ? parseAction(q.stdout) : null;
  if (!action || !mine(action.command)) return done;
  const r = run(['/delete', '/tn', TASK_NAME, '/f']);
  if (r.code !== 0) throw new StoreError('the scheduled task "' + TASK_NAME + '" was not removed' + because(r));
  unregister(action.command);
  return { ...done, task: true };
}

function unregisterTray(exe) {
  if (existsSync(exe)) spawnSync(exe, ['--unregister'], { windowsHide: true, stdio: 'ignore', timeout: 10000 });
}

/* A command line that is node running the local server, read through ps. */
export function isBoardServerCommand(line) {
  const text = String(line || '').replace(/[\\]/g, '/');
  const exe = (/^\s*"([^"]+)"/.exec(text) || /^\s*(\S+)/.exec(text) || [])[1] || '';
  return /(^|\/)node(\.exe)?$/i.test(exe) && /(^|[\s"/])board-server\.mjs(\s|"|$)/.test(text);
}

/* Windows tools by path, as whoami is: the image name, and the pids whose
   local address is the identity port (the state word is localized, so not read). */
const system32 = (exe) => (process.env.SystemRoot ? join(process.env.SystemRoot, 'System32', exe) : exe);

export function portHolders(netstat, port) {
  const at = new RegExp('^\\s*TCP\\s+127\\.0\\.0\\.1:' + port + '\\s+\\S+\\s+(?:\\S+\\s+)?(\\d+)\\s*$', 'i');
  const pids = new Set();
  for (const line of String(netstat || '').split(/\r?\n/)) {
    const m = at.exec(line);
    if (m && m[1] !== '0') pids.add(Number(m[1]));
  }
  return pids;
}

/* Ends the pid only when it is the node process holding this store's port
   (Windows) or a node running board-server.mjs (elsewhere): a reused pid is left alone. */
function realEndPid(pid, port) {
  if (process.platform === 'win32') {
    const opts = { encoding: 'utf8', windowsHide: true };
    const image = spawnSync(system32('tasklist.exe'), ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], opts);
    const name = (/^"([^"]*)"/.exec(String(image.stdout || '').trim()) || [])[1] || '';
    if (name.toLowerCase() !== 'node.exe') return { ok: false, detail: 'pid ' + pid + ' is not a node process' };
    const net = spawnSync(system32('NETSTAT.EXE'), ['-ano', '-p', 'tcp'], opts);
    if (!portHolders(net.stdout, port).has(pid)) return { ok: false, detail: 'pid ' + pid + ' does not hold port ' + port };
  } else {
    const r = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    if (!isBoardServerCommand((r.stdout || '').trim())) {
      return { ok: false, detail: 'pid ' + pid + ' is not a node process running board-server.mjs' };
    }
  }
  process.kill(pid);
  return { ok: true };
}

async function waitFor(check, capMs) {
  const deadline = Date.now() + capMs;
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, STEP_MS));
  }
}
