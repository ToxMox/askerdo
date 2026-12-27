import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { keptPath } from '../lib/kept-handoff.mjs';
import { resumeTrackSession, updateTrackHandoff, writeTrackHandoff } from '../lib/tracks-session.mjs';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';

// A standalone handoff over a real loopback board, whose token names the PC test. `hold` intercepts one verb's request
// before the board's own handler sees it, so a reply can be lost after or instead of the verb.
async function setup(t) {
  const root = tempDir('askerdo-t3-');
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); dropTempDir(root); });
  const repo = join(root, 'repo'), dir = join(root, 'data');
  mkdirSync(repo); mkdirSync(dir, { mode: 0o700 });
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' };
  const git = (...a) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...a], { cwd: repo, env, stdio: 'pipe', windowsHide: true });
  git('init', '-b', 'main'); writeFileSync(join(repo, 'a.txt'), 'a\n'); git('add', '.'); git('commit', '-m', 'Initial');
  const call = (n, i, a) => boardCall(n, i, { ...a, direct: true, env: { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token } });
  const server = board.api.server;
  const handlers = server.listeners('request');
  server.removeAllListeners('request');
  const ran = [];
  const hold = new Map();
  server.on('request', (req, res) => {
    const verb = req.url.split('/verbs/')[1];
    const pass = () => { if (verb) ran.push(verb); for (const h of handlers) h.call(server, req, res); };
    const fn = verb && hold.get(verb);
    if (!fn) return pass();
    hold.delete(verb);
    fn(req, res, pass);
  });
  // The verb runs and commits; the socket closes before a reply byte leaves.
  const loseReply = (req, res, pass) => {
    res.writeHead = () => res; res.write = () => true; res.end = () => { req.socket.destroy(); return res; };
    pass();
  };
  const ws = await call('createRecord', { kind: 'workstream', name: 'Work', description: 'Local test' });
  const session = 'standalone-one';
  const tr = await call('newTrack', { workstream: ws.id, name: 'Release', session }, { session });
  const payload = { focus: 'Go on.', state: 'Ready.', session, verifyFirst: [{ path: repo }] };
  const write = (extra = {}, c = call) => writeTrackHandoff(tr.id, { ...payload, ...extra }, { pc: 'test', dir, cwd: repo, call: c });
  const chain = async () => (await call('trackHandoffs', { track: tr.id })).handoffs;
  return { root, board, call, ran, hold, loseReply, tr, session, repo, dir, payload, write, chain, writes: () => ran.filter((v) => v === 'writeHandoff').length };
}

test('a committed lost reply is not claimed: it names the handoff, keeps nothing and is sent once', async (t) => {
  const s = await setup(t);
  s.hold.set('writeHandoff', s.loseReply);
  let error;
  await s.write({ status: 'parked', parkReason: 'Waiting on review.' }).catch((e) => { error = e; });
  assert.equal(error.mayHaveRun, true);
  assert.match(error.message, /may have run/);
  assert.match(error.message, /TR-1\.1 \(parked\) on TR-1 from this session/);
  assert.match(error.message, /track show TR-1\.1\b/);
  assert.equal(s.writes(), 1);
  assert.ok(!existsSync(keptPath(s.dir, 'TR-1.1')));
  assert.deepEqual((await s.chain()).map((h) => [h.id, h.status, h.fromSession]), [['TR-1.1', 'parked', s.session]]);
  // The step the error names keeps the lists here, and the next session reads them.
  await updateTrackHandoff('TR-1.1', [{ op: 'verifyFirst', path: s.repo }], { session: s.session, pc: 'test', dir: s.dir, call: s.call });
  assert.ok(existsSync(keptPath(s.dir, 'TR-1.1')));
  const next = await resumeTrackSession(s.tr.id, { session: 'standalone-two', pc: 'test' }, { call: s.call, dir: s.dir, cwd: s.repo });
  assert.equal(next.handoff.id, 'TR-1.1');
  assert.notEqual(next.verify.lists, 'missing');
});
