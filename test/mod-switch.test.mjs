/* The mod's switch and the scripts the mod runs: the
 * depth-guard marker, resolved on the board, and the session inbox the local
 * server fills. Both run in process here, as the local server runs them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { modRunning } from '../lib/node-helpers.mjs';
import { boardCall } from '../lib/board-call.mjs';
import { runScript } from '../lib/mod-scripts.mjs';
import { appendInbox } from '../lib/local-inbox.mjs';
import { childEnv, tempDir } from './helpers/sandbox.mjs';

process.removeAllListeners('warning');

test('modRunning reads the one switch value and nothing else', () => {
  assert.equal(modRunning({ ASKERDO_MOD: '1' }), true);
  for (const v of [undefined, '', '0', 'true', 'yes']) assert.equal(modRunning({ ASKERDO_MOD: v }), false, String(v));
});

const MY_APP = 'C:\\src\\my.app';

/* a sandbox home for the markers and a file: board beside it */
function markerHomes(board = 'file:') {
  const sandboxHome = tempDir('ttd-modsw-sandbox-');
  const base = join(sandboxHome, '.claude', 'projects', 'C--src-my-app');
  const env = { ...childEnv(), ASKERDO_SANDBOX_HOME: sandboxHome,
    ASKERDO_BOARD_URL: board === 'file:' ? 'file:' + join(sandboxHome, 'board.db').replace(/\\/g, '/') : board };
  const run = async (...args) => {
    const r = await runScript({ argv: ['depth-marker', '--cwd', MY_APP, ...args, '--json'], env });
    assert.equal(r.code, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const call = (name, input) => boardCall(name, input, { env });
  return { sandboxHome, base, env, run, call };
}

const OFF = { on: false, source: null, guard: { soft: 350000, hard: 450000, remind: 25000, hardDeny: false },
  main: { on: true, window: 30, wrap: 40 }, sources: {}, path: null, written: [], removed: [] };

test('no profile anywhere: the guard is off, the meter at 30 and 40, and no marker is written', async () => {
  const h = markerHomes();
  assert.deepEqual(await h.run('--session', 'sess-1', '--track', 'abcdefgh', '--write'), OFF);
  assert.equal(existsSync(join(h.sandboxHome, '.claude')), false, 'no marker was made');
});

test('/askerdo guard on puts guard-on on the project on the board; a track session inherits it and gets its own marker', async () => {
  const h = markerHomes();
  const ws = await h.call('createRecord', { kind: 'workstream', name: 'app', description: 'd', projects: ['C:/src/my.app'] });
  const tr = await h.call('newTrack', { name: 'the build', workstream: ws.id });
  const on = await h.run('--session', 'sess-1', '--project', 'on');
  assert.equal(on.on, true);
  assert.deepEqual(on.source, { profile: 'guard-on', record: 'C:/src/my.app', level: 'project' });
  const projectMarker = join(h.base, 'depth-guard.json');
  assert.ok(on.written.includes(projectMarker));
  const m = JSON.parse(readFileSync(projectMarker, 'utf8'));
  assert.deepEqual([m.by, m.projectDir, m.thread, m.agent.on], ['askerdo profiles', 'C:/src/my.app', null, true]);
  assert.ok((await h.call('profileList', {})).profiles.find((p) => p.profile === 'guard-on').records.includes('C:/src/my.app'), 'the board holds it');
  const held = await h.run('--session', 'sess-2', '--track', tr.key);
  const trackMarker = join(h.base, tr.key, 'depth-guard.json');
  assert.deepEqual([held.on, held.written], [true, [trackMarker]]);
  assert.equal(JSON.parse(readFileSync(trackMarker, 'utf8')).thread, tr.id);
  const off = await h.run('--session', 'sess-1', '--track', tr.key, '--project', 'off');
  assert.equal(off.on, false);
  assert.deepEqual(off.removed.sort(), [trackMarker, projectMarker].sort(), 'nothing sets anything now, so both markers go');
});

test('a hand-written marker no longer opts in and is never rewritten or removed', async () => {
  const h = markerHomes();
  mkdirSync(join(h.base, 'sess-1'), { recursive: true });
  const hand = '{"soft":300000,"hard":400000,"remind":25000}\n';
  writeFileSync(join(h.base, 'sess-1', 'depth-guard.json'), hand);
  writeFileSync(join(h.base, 'depth-guard.json'), hand);
  assert.equal((await h.run('--session', 'sess-1')).on, false);
  await h.run('--session', 'sess-1', '--project', 'on');
  assert.equal(JSON.parse(readFileSync(join(h.base, 'depth-guard.json'), 'utf8')).by, 'askerdo profiles',
    'the project slot belongs to the profiles once one sets something there');
  await h.run('--session', 'sess-1', '--project', 'off');
  assert.equal(existsSync(join(h.base, 'depth-guard.json')), false);
  assert.equal(readFileSync(join(h.base, 'sess-1', 'depth-guard.json'), 'utf8'), hand, 'the session marker is never touched');
});

test('a board that cannot be read leaves the markers as they are and reports what they hold, with the problem', async () => {
  const h = markerHomes();
  await h.run('--session', 'sess-1', '--project', 'on');
  const projectMarker = join(h.base, 'depth-guard.json');
  const before = readFileSync(projectMarker, 'utf8');
  const gone = { ...h, env: { ...h.env, ASKERDO_BOARD_URL: 'gopher://nowhere' } };
  const run = async (...args) => JSON.parse((await runScript({ argv: ['depth-marker', '--cwd', MY_APP, ...args, '--json'], env: gone.env })).stdout);
  const r = await run('--session', 'sess-1');
  assert.equal(readFileSync(projectMarker, 'utf8'), before, 'the marker is never synced to the built-ins');
  assert.deepEqual([r.on, r.guard.soft, r.source.level, r.path, r.written, r.removed], [true, 350000, 'marker', projectMarker, [], []]);
  assert.match(r.problem, /the board/);
  const none = await run('--session', 'sess-1', '--track', 'abcdefgh');
  assert.deepEqual([none.on, none.path, existsSync(join(h.base, 'abcdefgh'))], [false, null, false]);
  assert.match(none.problem, /the board/);
});

test('the marker script refuses a bad seam, session or track and writes nothing', async () => {
  const run = (env, args) => runScript({ argv: ['depth-marker', ...args], env: { ...childEnv(), ...env } });
  const bad = await run({ ASKERDO_SANDBOX_HOME: 'relative/dir' }, ['--session', 's', '--cwd', 'C:/x', '--project', 'on']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /nothing was written/);
  assert.equal((await run({}, ['--session', '../x', '--cwd', 'C:/x'])).code, 1);
  assert.equal((await run({}, ['--track', 'TR-3', '--cwd', 'C:/x'])).code, 1);
  assert.equal((await run({}, ['--project', 'maybe', '--cwd', 'C:/x'])).code, 1);
});

test('mod-inbox: take tells this session the board\'s answer line, once; put and --id move one back and out; peek takes nothing', async () => {
  const home = tempDir('ttd-modsw-home-');
  const data = join(home, '.claude', 'plugins', 'data', 'askerdo-askerdo');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'config.json'), JSON.stringify({ name: 'Probe', queue: 'hub' }));
  const inbox = join(home, '.claude', 'askerdo', 'inbox');
  /* the line the local server writes for a board answer row (lib/local-inbox.mjs) */
  appendInbox(inbox, 'sess-a', { at: '2026-10-25T09:00:00+00:00', kind: 'answer', id: 'Q1', key: 'qqqqqqq1', name: 'store shape',
    by: 'session:sess-b', seq: 7, pick: 'b', note: 'files are the truth' });
  const env = { ...childEnv(), ASKERDO_SANDBOX_HOME: home, CLAUDE_PLUGIN_DATA: data };
  const boxes = () => readdirSync(inbox).sort();
  const run = async (args, stdin) => {
    const r = await runScript({ argv: ['mod-inbox', ...args, '--json'], env, stdin });
    assert.equal(r.code, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const took = await run(['take', '--session', 'sess-a']);
  assert.equal(took.events.length, 1);
  assert.ok(['Q1', '1b', 'files are the truth'].every((s) => took.events[0].line.includes(s)), took.events[0].line);
  assert.equal(took.events[0].raw.id, 'Q1');
  /* what a take answered comes back until a later take acks its key */
  assert.deepEqual((await run(['take', '--session', 'sess-a'])).events.map((e) => e.key), [took.events[0].key]);
  assert.deepEqual((await run(['take', '--session', 'sess-a', '--ack'], JSON.stringify({ 'sess-a': [took.events[0].key] }))).events, []);
  assert.deepEqual(boxes(), []);
  assert.deepEqual(await run(['put', '--session', 'sess-a'], JSON.stringify(took.events)), { put: 1 });
  assert.deepEqual(boxes(), ['sess-a.jsonl']);
  /* peek counts what waits and takes nothing */
  assert.equal((await run(['peek', '--session', 'sess-a'])).events[0].key, took.events[0].key);
  assert.deepEqual(boxes(), ['sess-a.jsonl']);
  assert.deepEqual((await run(['take', '--session', 'sess-a', '--id', 'Q2'])).events, []);
  assert.deepEqual(boxes(), ['sess-a.jsonl']);
  assert.equal((await run(['take', '--session', 'sess-a', '--id', 'Q1'])).events[0].key, took.events[0].key);
  assert.deepEqual(boxes(), []);
  /* take looks for its file by the inbox's own name */
  assert.deepEqual(await run(['put', '--session', 'sess a/1'], JSON.stringify(took.events)), { put: 1 });
  assert.equal((await run(['take', '--session', 'sess a/1'])).events.length, 1);
});

/* the app's Local Storage as Chromium keeps it, a Snappy table and a newer log record of the font */
const FONT_KEY = Buffer.from('_https://claude.ai\x00\x01persisted.interface-font', 'latin1');
const vint = (n) => { const out = []; while (n >= 128) { out.push((n & 127) | 128); n = Math.floor(n / 128); } out.push(n); return Buffer.from(out); };
const textOf = (s) => Buffer.concat([Buffer.from([1]), Buffer.from(s, 'latin1')]);
/* raw Snappy: literals, and a copy wherever four bytes repeat within 2 KiB */
function snappy(b) {
  const out = [vint(b.length)];
  let lit = 0;
  const flush = (to) => { const n = to - lit - 1; if (n >= 0) out.push(Buffer.from(n < 60 ? [n << 2] : [60 << 2, n]), b.subarray(lit, to)); };
  for (let i = 0; i + 4 <= b.length;) {
    const j = b.lastIndexOf(b.subarray(i, i + 4), i - 1);
    if (j < 0 || i - j >= 2048 || j + 4 > i) { i++; continue; }
    flush(i);
    const off = i - j;
    out.push(Buffer.from([1 | ((4 - 4) << 2) | ((off >> 8) << 5), off & 255]));
    i += 4;
    lit = i;
  }
  flush(b.length);
  return Buffer.concat(out);
}
function fontTable(value, seq) {
  const ikey = Buffer.concat([FONT_KEY, Buffer.from(new BigUint64Array([(BigInt(seq) << 8n) | 1n]).buffer)]);
  const entry = Buffer.concat([vint(0), vint(ikey.length), vint(value.length), ikey, value]);
  const block = snappy(Buffer.concat([entry, Buffer.alloc(4), Buffer.from([1, 0, 0, 0])]));
  const handle = Buffer.concat([vint(0), vint(block.length)]);
  const ientry = Buffer.concat([vint(0), vint(ikey.length), vint(handle.length), ikey, handle]);
  const index = Buffer.concat([ientry, Buffer.alloc(4), Buffer.from([1, 0, 0, 0])]);
  const at = block.length + 5;
  const footer = Buffer.concat([vint(0), vint(0), vint(at), vint(index.length)]);
  return Buffer.concat([block, Buffer.from([1, 0, 0, 0, 0]), index, Buffer.from([0, 0, 0, 0, 0]), footer, Buffer.alloc(40 - footer.length), Buffer.from('57fb808b247547db', 'hex')]);
}
function fontLog(value, seq) {
  const head = Buffer.alloc(12);
  head.writeBigUInt64LE(BigInt(seq), 0);
  head.writeUInt32LE(1, 8);
  const batch = Buffer.concat([head, Buffer.from([1]), vint(FONT_KEY.length), FONT_KEY, vint(value.length), value]);
  const rec = Buffer.alloc(7);
  rec.writeUInt16LE(batch.length, 4);
  rec[6] = 1;
  return Buffer.concat([rec, batch]);
}

test('the font read: the newest record wins across a Snappy table and the log; a failed read keeps the last font and tells once', async () => {
  const home = tempDir('ttd-modsw-home-');
  const db = join(home, 'appdata', 'Claude', 'Local Storage', 'leveldb');
  mkdirSync(db, { recursive: true });
  mkdirSync(join(home, 'sb'));
  writeFileSync(join(db, '000005.ldb'), fontTable(textOf('atkinson'), 5));
  const env = { ...childEnv(), ASKERDO_SANDBOX_HOME: join(home, 'sb'), APPDATA: join(home, 'appdata'), LOCALAPPDATA: join(home, 'local') };
  const read = async (e = env) => JSON.parse((await runScript({ argv: ['app-font'], env: e })).stdout);
  assert.deepEqual(await read(), { font: 'atkinson', read: true });
  writeFileSync(join(db, '000007.log'), fontLog(textOf('system'), 9));
  assert.deepEqual(await read(), { font: 'system', read: true });
  const gone = { ...env, APPDATA: join(home, 'none') };
  const failed = await read(gone);
  assert.deepEqual([failed.font, failed.read, failed.tell], ['system', false, true]);
  assert.equal((await read(gone)).tell, undefined);
  assert.equal((await read()).read, true);
  assert.equal((await read(gone)).tell, true);
  /* a packaged app's folder left from an earlier install, written before the one in use, gives way to it */
  const stale = join(home, 'local', 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude', 'Local Storage', 'leveldb');
  mkdirSync(stale, { recursive: true });
  writeFileSync(join(stale, '000003.ldb'), fontTable(textOf('anthropic'), 99));
  utimesSync(join(stale, '000003.ldb'), new Date(Date.now() - 86400e3), new Date(Date.now() - 86400e3));
  assert.equal((await read()).font, 'system');
});
