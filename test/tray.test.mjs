/* The tray, tested with no tray in sight: the spawner, the platform and the exe
 * path are injected in every case, so this file runs on CI and on a desktop
 * alike and NEVER starts the real exe. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn as nodeSpawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { TRAY_ATTACH_WAIT_MS, TRAY_RESTART_MIN_MS, TRAY_STOP_MS, createTray, trayArgs, trayExePath, trayRecordPath } from '../lib/tray.mjs';
import { pluginRoot } from '../lib/node-helpers.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const SECRET = 'a1b2c3d4'.repeat(4);
const PORT = 4321;
const BASE = 'http://127.0.0.1:' + PORT + '/' + SECRET + '/';
const INSTANCE = 'inst01';
const VERSION = '9.9.9';
/* THE MENU'S TWO LINKS, off the same base the board URL comes from: the
   exe is handed absolute loopback URLs because a relative path is exit 2 at its
   own argv parser. */
const SETTINGS_URL = BASE + 'notifications';
/* and the ROUTE the pause verb is posted to, which is NOT the page above it:
   measured, a POST to the settings page is a 404, since the route
   table gates the method */
const NOTIFY_URL = BASE + 'api/notify';
/* the Add a PC page */
const ADD_PC_URL = BASE + 'add-pc';

function fakeSpawn() {
  const calls = [];
  const fn = (exe, args, options) => {
    const child = {
      pid: 4242,
      listeners: {},
      killed: false,
      /* the exe is spawned with a stdin pipe and stopped by ending it, so the
         fake child carries one that records what was done to it */
      stdin: { ended: false, end() { child.stdin.ended = true; }, on() { return child.stdin; } },
      on(name, handler) { child.listeners[name] = handler; return child; },
      unref() { child.unrefs = (child.unrefs || 0) + 1; return child; },
      kill() { child.killed = true; return true; },
    };
    calls.push({ exe, args, options, child });
    return child;
  };
  fn.calls = calls;
  return fn;
}

/* The two clocks this module has, held rather than run: nothing here waits for
   an attach window to close or a kill to be due, the case fires the one it is
   about. */
function fakeTimers() {
  const armed = [];
  return {
    armed,
    setTimeout(fn, ms) {
      const t = { fn, ms, cleared: false, fired: false };
      armed.push(t);
      return t;
    },
    clearTimeout(t) { if (t) t.cleared = true; },
    fire(ms) {
      let ran = 0;
      for (const t of [...armed]) {
        if (t.ms !== ms || t.cleared || t.fired) continue;
        t.fired = true;
        ran += 1;
        t.fn();
      }
      return ran;
    },
  };
}

function fakeLog() {
  const lines = [];
  const fn = (line) => lines.push(line);
  fn.lines = lines;
  return fn;
}

/* An exe file that exists and is never run: every case that only reads the
   argv, the record or a handler wants the exe path taken, not a process. */
function paperExe() {
  const exe = join(tempDir('nd-tray-exe-'), 'paper-tray.exe');
  writeFileSync(exe, 'not a real binary\n');
  return exe;
}

function tray(over = {}) {
  const root = over.root || tempDir('nd-tray-');
  mkdirSync(join(root, 'board'), { recursive: true });
  const spawn = over.spawn || fakeSpawn();
  const log = over.log || fakeLog();
  const timers = over.timers || fakeTimers();
  /* the clock a case can move: gone() reads it against the last start, and the
     floor under the crash restart is the only thing it decides */
  const clock = { at: over.at === undefined ? 1000000 : over.at };
  const t = createTray({
    root,
    port: PORT,
    secret: SECRET,
    instance: over.instance || INSTANCE,
    spawn,
    platform: over.platform || 'win32',
    /* an exe that IS on disk by default, since there is nothing else to be:
       the paper file is never executed, only spawned through the fake */
    exe: over.exe === undefined ? paperExe() : over.exe,
    version: over.version || VERSION,
    env: over.env || {},
    timers,
    restartMinMs: over.restartMinMs,
    attachWaitMs: over.attachWaitMs,
    now: () => new Date(clock.at),
    log,
  });
  return { t, root, spawn, log, timers, clock, record: trayRecordPath(root) };
}

const ON = { enabled: true, woken: true, closed: true, sound: true, tray: true };

const nativeArgs = (over = {}) => trayArgs({
  url: BASE,
  events: BASE + 'api/events',
  ping: BASE + 'ping',
  instance: INSTANCE,
  dot: 'waiting',
  blocking: 0,
  version: VERSION,
  /* the two the server always names; a case that means to exercise an
     absent one passes undefined for it in as many words */
  settings: SETTINGS_URL,
  notify: NOTIFY_URL,
  addPc: ADD_PC_URL,
  ...over,
});

test('the argv is the wire contract, in its order and with the loopback form', () => {
  assert.deepEqual(nativeArgs({ dot: 'blocking', blocking: 3 }), [
    '--board', BASE,
    '--events', BASE + 'api/events',
    '--ping', BASE + 'ping',
    '--instance', INSTANCE,
    '--dot', 'blocking',
    '--blocking', '3',
    '--version', VERSION,
    '--settings', SETTINGS_URL,
    '--notify', NOTIFY_URL,
    '--add-pc', ADD_PC_URL,
  ]);
  /* the OS resolver does not know askerdo.localhost: the browsers
     resolve it themselves (Chromium and Firefox, measured), and the
     exe hands its board URL to ShellExecute */
  for (const v of nativeArgs()) assert.ok(!String(v).includes('askerdo.localhost'), v);

  /* TWO optional flags, and both only when they are asked for. --log rides only
     when the environment names a path; --no-icon rides only when the tray
     switch is off, which hides the ICON and leaves the toasts. */
  assert.ok(!nativeArgs().includes('--log'));
  assert.ok(!nativeArgs().includes('--no-icon'));
  assert.ok(!nativeArgs({ icon: true }).includes('--no-icon'));
  assert.deepEqual(nativeArgs({ log: 'C:/tmp/tray.log' }).slice(-2), ['--log', 'C:/tmp/tray.log']);
  assert.deepEqual(nativeArgs({ icon: false }).slice(-1), ['--no-icon']);
  assert.deepEqual(nativeArgs({ icon: false, log: 'C:/tmp/tray.log' }).slice(-3),
    ['--no-icon', '--log', 'C:/tmp/tray.log'], 'the flag with no value comes first');

  /* an EMPTY version is a placeholder rather than an empty string: the value ends up
     in the exe's user agent, and a header ending in a bare slash is a malformed one */
  for (const bad of ['', undefined, null]) {
    assert.equal(nativeArgs({ version: bad })[13], '0.0.0', String(bad));
  }
  assert.equal(nativeArgs()[13], VERSION, 'and a real version is untouched');

  /* an unknown state starts on the waiting face, and anything that is not a
     count of blocking questions is 0 */
  assert.equal(nativeArgs({ dot: 'nonsense' })[9], 'waiting');
  for (const bad of [undefined, null, -3, 'many', NaN]) {
    assert.equal(nativeArgs({ blocking: bad })[11], '0', String(bad));
  }
  assert.equal(nativeArgs({ blocking: 12 })[11], '12');
});

test('the exe is spawned with a stdin pipe, hidden, undetached, and recorded as native', () => {
  const env = { ELECTRON_RUN_AS_NODE: '1', Path: 'C:/tools' };
  const n = tray({ env });
  const child = n.t.start(ON, 'blocking', { blocking: 2 });
  assert.ok(child);
  assert.equal(n.spawn.calls.length, 1);
  const call = n.spawn.calls[0];
  assert.equal(call.exe, n.t.exe, 'the exe itself, never a shell');
  assert.deepEqual(call.args, nativeArgs({ dot: 'blocking', blocking: 2 }));
  /* stdin is the control channel, so it is a pipe; the other two are ignored.
     NOT detached: the server owns this child, and a broken pipe is what tells
     the exe its server died without running a shutdown path. */
  assert.deepEqual(call.options, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, detached: false,
    env: { Path: 'C:/tools' } });
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(typeof call.child.listeners.error, 'function');
  assert.equal(typeof call.child.listeners.exit, 'function');

  const rec = JSON.parse(readFileSync(n.record, 'utf8'));
  assert.deepEqual(Object.keys(rec).sort(), ['instance', 'kind', 'pid', 'port', 'started']);
  assert.equal(rec.pid, 4242);
  assert.equal(rec.instance, INSTANCE);
  assert.equal(rec.port, PORT);
  /* ONE kind survives, and the field survives with it: a record that lost a
     key an older reader expects would read as a corrupt one */
  assert.equal(rec.kind, 'native');
  assert.equal(n.t.running(), child);
  /* NO clock is armed by a start: the only waits are a demand's and a stop's */
  assert.deepEqual(n.timers.armed, []);

  /* the log path rides only when the environment names one */
  const logged = tray({ env: { ASKERDO_TRAY_LOG: 'C:/tmp/tray.log' } });
  logged.t.start(ON, 'quiet', { blocking: 0 });
  assert.deepEqual(logged.spawn.calls[0].args.slice(-2), ['--log', 'C:/tmp/tray.log']);

  /* a second start is a no-op: one server, one tray */
  n.t.start(ON);
  assert.equal(n.spawn.calls.length, 1);
});

test('no exe on disk is no tray at all, and no platform without one either', () => {
  const gone = join(tempDir('nd-tray-exe-'), 'no-such-tray.exe');
  const missing = tray({ exe: gone });
  assert.equal(missing.t.available, false, 'there is nothing to fall back to');
  /* AND IT SAYS SO ONCE, at creation: a Windows checkout carrying no exe runs a
     board server with no tray and drops every alert, and the one line naming
     the missing binary is the only place that can be read from */
  assert.equal(missing.log.lines.length, 1);
  assert.ok(missing.log.lines[0].includes(gone));
  assert.equal(missing.t.start(ON), null);
  assert.equal(missing.spawn.calls.length, 0);
  assert.equal(existsSync(missing.record), false);
  /* and a demand cannot conjure one either */
  return missing.t.ensureRunning(ON).then((up) => {
    assert.equal(up, false);
    assert.equal(missing.spawn.calls.length, 0);

    const linux = tray({ platform: 'linux' });
    assert.equal(linux.t.available, false);
    assert.equal(linux.t.start(ON), null);
    assert.equal(linux.spawn.calls.length, 0);
    /* and a platform that never had a tray says nothing at all: that is not
       news about anything */
    assert.deepEqual(linux.log.lines, []);

    /* a Mac whose copy carries no program is as quiet, and one that does runs it */
    const bare = tray({ platform: 'darwin', exe: gone });
    assert.equal(bare.t.start(ON), null);
    assert.deepEqual(bare.log.lines, []);
    assert.ok(tray({ platform: 'darwin' }).t.start(ON));
    /* a plugin copy ships no Mac program, so it takes the one the T3 package left in the store */
    const root = tempDir('nd-tray-store-'), assets = join(root, 'none'), kept = join(root, 'board/tray/abc/askerdo-tray');
    assert.equal(trayExePath('darwin', { root, assets }), join(assets, 'askerdo-tray'));
    mkdirSync(dirname(kept), { recursive: true });
    writeFileSync(kept, 'x');
    assert.equal(trayExePath('darwin', { root, assets }), kept);

    /* a sandbox server's tray rewrote the person's real Start Menu link */
    const sandbox = tray({ env: { ASKERDO_SANDBOX_HOME: tempDir('nd-tray-def-') } });
    assert.equal(sandbox.t.available, false);
    assert.equal(sandbox.t.start(ON), null);
    assert.equal(sandbox.spawn.calls.length, 0);
    assert.match(sandbox.log.lines.join(), /ASKERDO_SANDBOX_HOME/);
  });
});

test('stop ends stdin first and kills only when the wait is up', () => {
  const n = tray();
  const child = n.t.start(ON, 'waiting', { blocking: 0 });
  n.t.attached();
  n.t.stop();
  /* the EOF is what removes the icon; a kill does not, so it comes first */
  assert.equal(child.stdin.ended, true);
  assert.equal(child.killed, false, 'the exe is given the whole wait to leave on its own');
  assert.equal(n.timers.fire(TRAY_STOP_MS), 1, 'one kill is armed, at the pinned wait');
  assert.equal(child.killed, true);
  assert.equal(n.t.running(), null);
  assert.equal(existsSync(n.record), false, 'and our record goes with it');
  assert.equal(TRAY_STOP_MS, 1000);
  assert.equal(TRAY_ATTACH_WAIT_MS, 500);
  assert.equal(TRAY_RESTART_MIN_MS, 60000);
  /* stopping twice is harmless: shutdown runs on several paths */
  n.t.stop();
});

test('a stale record from another instance is logged and deleted, and its pid is NOT killed', () => {
  const { t, spawn, log, record } = tray();
  writeFileSync(record, JSON.stringify({ pid: 9999, instance: 'older1', port: PORT, started: 'x' }));
  t.start(ON);
  assert.ok(log.lines.includes('tray: stale record from a previous instance, pid 9999'));
  assert.equal(spawn.calls.length, 1, 'the new tray still starts');
  assert.equal(JSON.parse(readFileSync(record, 'utf8')).instance, INSTANCE, 'and the record is ours now');

  /* the refusal is structural, not incidental: a recycled Windows pid would
     make a blind kill reach an unrelated process, and the exe's own self-reap
     already retires the old tray within about 20 seconds */
  const src = readFileSync(join(pluginRoot, 'lib', 'tray.mjs'), 'utf8');
  assert.ok(!/process\.kill/.test(src));
  assert.ok(!/taskkill/.test(src));
});

/* ---- what every ending means, and what starts a tray again -------- */

test('a CRASH after the attach starts the exe once, and never inside the floor', () => {
  /* every code that is not 0 or 4, and a signal (exit code null), is a crash,
     and a crash that left no tray at all would otherwise read exactly like the
     person choosing Exit */
  for (const code of [1, 3, 5, -1, null]) {
    const n = tray({ at: 1000000 });
    const child = n.t.start(ON, 'blocking', { blocking: 2 });
    n.t.attached();
    /* past the floor since the start, so the crash is answered with a restart */
    n.clock.at = 1000000 + TRAY_RESTART_MIN_MS;
    child.listeners.exit(code);
    assert.equal(n.spawn.calls.length, 2, 'code ' + code);
    assert.equal(n.spawn.calls[1].exe, n.t.exe, 'code ' + code + ': the same exe, never a shell');
    assert.deepEqual(n.spawn.calls[1].args, nativeArgs({ dot: 'blocking', blocking: 2 }),
      'code ' + code + ': on the face and count it was wearing');
    assert.equal(n.t.exited(), '', 'code ' + code);
    assert.equal(JSON.parse(readFileSync(n.record, 'utf8')).kind, 'native', 'code ' + code);
    assert.ok(n.log.lines.includes('tray: the exe exited with code ' + code
      + ' after it attached: starting it again'), n.log.lines.join('|'));

    /* ONCE: the restart's own child crashing inside the floor starts nothing,
       so a crash loop costs one start a minute and one line, never a fork bomb */
    const born = n.spawn.calls[1].child;
    n.t.attached();
    n.clock.at += 1;
    born.listeners.exit(code);
    assert.equal(n.spawn.calls.length, 2, 'no restart loop, code ' + code);
    assert.ok(n.log.lines.some((l) => l.includes('not starting it again inside 60000 ms')),
      n.log.lines.join('|'));
    assert.equal(existsSync(n.record), false, 'code ' + code);
  }
});

test('an old exe exiting after a stop and a start starts nothing beside the new one', () => {
  /* the exit and error handlers are bound to their own child: over module state
     alone, a stop and a start inside the wait, followed by the OLD child's exit,
     would act on a perfectly healthy new exe */
  const n = tray();
  const first = n.t.start(ON, 'waiting', { blocking: 0 });
  n.t.attached();
  n.t.stop();
  const second = n.t.start(ON, 'waiting', { blocking: 0 });
  assert.equal(n.spawn.calls.length, 2);
  assert.notEqual(second, first, 'a new child, and the old one is still exiting');

  first.listeners.exit(1);
  first.listeners.error(new Error('and the error behind it'));
  assert.equal(n.spawn.calls.length, 2, 'nothing acted on the old child');
  assert.equal(n.t.running(), second);
  assert.equal(JSON.parse(readFileSync(n.record, 'utf8')).kind, 'native');
});

/* ---- the demand seam --------------------------------------------- */

test('a demand is refused after the person chose Exit, and after enabled went false', async () => {
  const n = tray();
  const child = n.t.start(ON, 'waiting', { blocking: 0 });
  n.t.attached();
  child.listeners.exit(0);
  assert.equal(n.t.exited(), 'byPerson');
  assert.equal(await n.t.ensureRunning(ON), false, 'the decision stands until the server restarts');
  assert.equal(n.spawn.calls.length, 1, 'and no icon goes back over it');

  /* the master switch is read per demand, so a hand edit takes effect at the
     next toast with nothing to restart */
  const off = tray();
  assert.equal(await off.t.ensureRunning({ ...ON, enabled: false }), false);
  assert.equal(off.spawn.calls.length, 0);
  /* and a demand after a stop starts nothing: the server is on its way down */
  const done = tray();
  done.t.start(ON, 'waiting', { blocking: 0 });
  done.t.stop();
  assert.equal(await done.t.ensureRunning(ON), false);
  assert.equal(done.spawn.calls.length, 1);
});

/* ---- the open's own demand, gate by gate -------------------------- */

/* A CLICK IS A DEMAND FROM THE PERSON, made a moment ago: the Exit rule exists
   so a TOAST cannot put the icon back, and this is not a toast. */
test('an open goes through after the person chose Exit, where a toast would not', async () => {
  const n = tray();
  const child = n.t.start(ON, 'waiting', { blocking: 0 });
  n.t.attached();
  child.listeners.exit(0);
  assert.equal(n.t.exited(), 'byPerson');
  assert.equal(await n.t.ensureRunning(ON), false, 'the toast is still refused');
  assert.equal(n.spawn.calls.length, 1);
  const answer = n.t.ensureForOpen(ON);
  assert.equal(n.spawn.calls.length, 2, 'the click started it again');
  n.t.attached();
  assert.equal(await answer, true);
  assert.equal(n.t.exited(), '', 'and the attach clears the word');
});

/* ---- the exe as a real child, through a stub ---------------------- */

/* A stub that behaves like the exe without ever being it: this node binary
   running a two-line script under a sandbox temp dir, handed the very argv the
   module built. */
function stubExe(body) {
  const dir = tempDir('nd-tray-stub-');
  const script = join(dir, 'stub.mjs');
  writeFileSync(script, body);
  const exe = join(dir, 'stub-tray.exe');
  writeFileSync(exe, 'not a real binary\n');
  const calls = [];
  const fn = (who, args, options) => {
    calls.push({ who, args, options });
    return nodeSpawn(process.execPath, [script, ...args], options);
  };
  fn.calls = calls;
  return { dir, exe, spawn: fn };
}

test('a stub exe that reads stdin exits on the EOF stop sends', async () => {
  const stub = stubExe('process.stdin.on("end", () => process.exit(0));\nprocess.stdin.resume();\n');
  const n = tray({ exe: stub.exe, spawn: stub.spawn });
  const child = n.t.start(ON, 'waiting', { blocking: 0 });
  n.t.attached();
  const ended = new Promise((resolve) => child.on('exit', resolve));
  n.t.stop();
  assert.equal(await ended, 0, 'stdin EOF is the clean exit that removes the icon');
  assert.equal(stub.spawn.calls.length, 1, 'a stop is not a failure: nothing started again');
  assert.equal(existsSync(n.record), false);
});

/* ---- the menu's two links ---------------------------------------- */

/* Pinned against the SERVER'S SOURCE rather than by starting a board server
   just to read one route. */
test('the menu link resolves to a route the server serves', () => {
  const server = readFileSync(join(pluginRoot, 'hooks', 'board-server.mjs'), 'utf8');
  for (const [flag, tail] of [['--settings', 'notifications'], ['--add-pc', 'add-pc']]) {
    /* the route table's own line decides whether the URL answers at all */
    const routed = "rest === '" + tail + "'";
    assert.ok(server.includes(routed), flag + ' names no route: ' + routed);
  }
  /* and the tray builds exactly that tail onto its own base */
  assert.equal(SETTINGS_URL, BASE + 'notifications');
  /* the base itself is the board URL the contract pins, trailing slash and all,
     which is what makes `base + tail` the same address the href resolves to */
  assert.equal(nativeArgs()[1], BASE);
  assert.ok(BASE.endsWith('/'));
});
