// The second PC without its window: PC B's own local server reads and saves for a thread hosted on PC A, and what
// B's window would post goes into A's chat by B's own sign-in to A. Real T3 servers, local servers and board.
//   <pinned node.exe> integration/t3/ui/two-machines-routes.mjs <disposable checkout> <electron.exe>
// Electron stays closed. The checkout's client needs no build of the panel.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startBoard } from '../../../lib/board-call.mjs';
import { ownerOf } from '../../../lib/t3-owner.mjs';
import { askerdoPc } from '../lab/askerdo-pc.mjs';
import { withTwoMachines } from './two-machines.mjs';

if (!import.meta.main || !/[/\\]electron\.exe$/i.test(resolve(process.argv[3])))
  throw new Error('Expected a disposable T3 checkout and Electron 44.10.1');

async function exercise(lab) {
  const { A, B, call, track, tasks, servers, panel, knock, file, post, said, idle, until, ask, issue } = lab;
  const failures = [], q1 = () => ask('routes'), read = (pc, more) => panel(pc, 'read', more), show = q => call('show', { id: q.key });
  const status = async q => (await show(q)).status, about = async words => (await said()).filter(t => t.includes(words)).length;
  // What only a window knows: whether T3 on A answers it, and the time in A's last known state.
  const state = '~/.askerdo/t3/threads/' + createHash('sha256').update(A.threadId).digest('hex') + '.json';
  const far = async () => { const s = await file('A', state).catch(() => false); return { reach: s !== false, t3: s ? s.t3?.at ?? null : null }; };
  async function check(title, run) {
    const since = Date.now();
    try { await run(); console.log('pass ' + title + ' ' + (Date.now() - since) + ' ms'); }
    catch (error) { failures.push(title); console.log('FAIL ' + title + ': ' + error.message); }
  }

  // A key read once goes on working for as long as its file says, and the panel's rule never meets a refusal.
  const first = await file('A', '~/.askerdo/t3/panel.json'), began = Date.now();
  let reads = 0, refused = 0, watching = true;
  const watch = (async () => { while (watching) { const r = await panel('A', 'read').catch(error => ({ failed: error.message })); reads++; if (r.failed) refused++; await pause(500); } })();

  await check("B's own server shows A's track, tasks and question, and names A", async () => {
    const q = await q1(), [a, b] = [await read('A'), await read('B', { far: await far() })];
    for (const v of [a, b]) {
      assert.equal(v.track?.id, track.id);
      assert.deepEqual(v.questions.map(x => x.id), [q.id]);
      assert.deepEqual(v.working.map(w => w.id), [tasks[0].id]);
      assert.equal(v.notice, undefined);
    }
    assert.equal(a.host.here, true);
    assert.deepEqual(b.host, { here: false, known: true, pc: 'pc-a' });
    assert.equal(b.reader.state, 'elsewhere');
    await panel('B', 'drop', { question: q.id, version: b.questions[0].version });
    await until('A to follow', async () => !(await read('A')).questions.length);
  });

  await check('an answer from both PCs at once saves one and the thread hears one', async () => {
    const q = await q1(), { version } = await show(q);
    const out = await Promise.all([['A', 'a'], ['B', 'b']].map(([pc, pick]) => panel(pc, 'answer', { question: q.id, version, pick }).then(r => ({ pc, pick, ...r }))));
    const [won, ...more] = out.filter(r => r.posts), lost = out.find(r => !r.posts);
    assert.equal(more.length, 0);
    assert.equal(won.status, 'saved');
    assert.ok(['taken', 'already'].includes(lost.status), lost.status);
    assert.equal(lost.stands.pick, won.pick);
    await post(q.letter(won.pick));
    assert.equal((await panel(won.pc, 'told', { id: won.post.id, step: 'sent' })).yours, false);
    await until('the message', async () => await about(q.letter(won.pick)) === 1);
    await until('the turn', idle);
    await lab.refresh();
    for (const pc of ['A', 'B']) {
      const v = await read(pc);
      assert.deepEqual([v.questions.length, v.answers.find(x => x.id === q.id)?.chosen, v.post.length], [0, won.pick, 0]);
    }
    assert.equal((await show(q)).version, version + 1, 'the thread saved the answer a second time');
  });

  // A's Claude plugin reads its answers with this script at each tool call. A turn that reads the board first must
  // leave the answer to the message B is sending, and B must send none once A has told it.
  await check("an answer pressed on B is told by B's message or by A's plugin, never both", async () => {
    const config = join(servers.A.env.ASKERDO_ROOT, 'pc/config.json');
    writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, 'utf8')), queue: 'hub' }));
    const inbox = () => new Promise((yes, no) => execFile(process.execPath, [fileURLToPath(new URL('../../../scripts/mod-inbox.mjs', import.meta.url)), 'take', '--session', ownerOf(A.threadId), '--json'],
      { cwd: A.project, env: servers.A.env, windowsHide: true, timeout: 20000 }, (error, out) => error ? no(error) : yes(JSON.parse(out).events)));
    const reads = async q => { const row = await until("A's own copy of the answer", async () => (await inbox()).find(e => e.raw.id === q.id)); return row.post ?? 'tells'; };
    const first = await q1(), sent = await panel('B', 'answer', { question: first.id, version: (await show(first)).version, pick: 'a' });
    assert.equal(await reads(first), 'held');
    await post(first.letter('a'));
    await panel('B', 'told', { id: sent.post.id, step: 'sent' });
    assert.equal(await reads(first), 'sent');
    const second = await q1(), left = await panel('B', 'answer', { question: second.id, version: (await show(second)).version, pick: 'b' });
    await panel('B', 'told', { id: left.post.id, step: 'unsent' });
    assert.equal(await reads(second), 'tells');
    assert.equal((await panel('B', 'told', { id: left.post.id, step: 'start' })).yours, false);
    assert.equal((await read('B')).post.length, 0);
    await until('the turn', idle);
    assert.deepEqual([await about(first.letter('a')), await about(second.letter('b'))], [1, 0]);
  });

  await check('a message sent twice under one command id is one message', async () => {
    const id = crypto.randomUUID();
    await post('Sent twice', id);
    await post('Sent twice', id).catch(() => {});
    await until('the turn', idle);
    assert.equal(await about('Sent twice'), 1);
  });

  await check("B's connector refuses A's chat, names A and starts nothing", async () => {
    const r = await servers.B.t3({ op: 'connect', thread: A.threadId, track: track.id, cwd: B.project });
    assert.equal(r.status, 'refused');
    assert.match(r.text, /pc-a/);
    assert.equal(existsSync(servers.B.started), false);
    assert.equal((await call('trackView', { track: track.key })).holder.pc, 'pc-a');
  });

  await check("B's port through B's T3 opens nothing without the key of the file", async () => {
    const { port } = await file('B', '~/.askerdo/t3/panel.json'), token = await issue(B);
    const reach = await new Promise((yes, no) => request(B.origin + '/api/preview/tunnel?port=' + port, { headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13',
      'sec-websocket-key': Buffer.alloc(16, 1).toString('base64'), authorization: 'Bearer ' + token } }).on('upgrade', (r, socket) => { socket.destroy(); yes(r.statusCode); }).on('response', r => { r.resume(); yes(r.statusCode); }).on('error', no).end());
    assert.equal(reach, 101);
    for (const route of ['read', 'answer', 'change', 'snooze', 'drop', 'undo', 'finish', 'handoff', 'park', 'pickup', 'told', 'project', 'decide', 'health'])
      assert.equal((await knock({ port, key: '0'.repeat(64) }, route)).status, 403, route);
  });

  await check("answers saved on B while A's T3 is off wait there, outlive a restart and go out once", async () => {
    const closed = await q1(), open = await q1(), versions = await Promise.all([closed, open].map(async q => (await show(q)).version));
    await A.stopServer();
    try {
      assert.equal((await read('B', { far: await far() })).notice?.is, 'pc-away');
      // One window closes right after its press. The other finds that A does not answer and gives its message back.
      const mine = await panel('B', 'answer', { question: closed.id, version: versions[0], pick: 'a', far: await far() }), at = Date.now();
      const other = await panel('B', 'answer', { question: open.id, version: versions[1], pick: 'b', far: await far() });
      assert.deepEqual([mine.status, other.status], ['saved', 'saved']);
      await assert.rejects(post(open.letter('b')));
      await panel('B', 'told', { id: other.post.id, step: 'unsent' });
      await servers.B.stop();
      await servers.B.start();
      assert.deepEqual((await read('B')).post.map(p => p.id), [other.post.id]);
      await until('the closed window\'s message', async () => (await read('B')).post.length === 2, 75000);
      console.log('fact a closed window gives its message back after ' + (Date.now() - at) + ' ms');
    } finally { await A.startServer(); }
    await until("A's T3 again", async () => (await far()).reach, 45000);
    const waiting = (await read('B', { far: await far() })).post;
    for (const p of waiting) {
      const claims = await Promise.all([1, 2].map(() => panel('B', 'told', { id: p.id, step: 'start' })));
      assert.equal(claims.filter(c => c.yours).length, 1);
      await post(p.question.id.slice(1) + p.pick);
      await panel('B', 'told', { id: p.id, step: 'sent' });
    }
    await until('the turn', idle, 30000);
    await until("A's reader", async () => { await lab.refresh(); return (await read('A')).answers.filter(x => [closed.id, open.id].includes(x.id)).length === 2; }, 30000);
    assert.deepEqual([await about(closed.letter('a')), await about(open.letter('b')), (await read('B')).post.length], [1, 1, 0]);
    assert.deepEqual(await Promise.all([closed, open].map(async q => (await show(q)).version)), versions.map(v => v + 1));
  });

  await check("with A's AskerDo off B says so and a press still saves", async () => {
    const q = await q1();
    await lab.closeHelper();
    const now = await far(), v = await read('B', { far: { ...now, t3: now.t3 - 240000 } });
    assert.equal(v.notice?.is, 'reader-away');
    const r = await panel('B', 'answer', { question: q.id, version: v.questions[0].version, pick: 'a' });
    assert.equal(r.status, 'saved');
    await panel('B', 'told', { id: r.post.id, step: 'sent' });
  });

  await check('B on another board, and on none, says how to join', async () => {
    const other = await startBoard({ device: 'pc-b' }), base = join(B.home, 'base');
    const apart = await askerdoPc({ ...B, base }, { name: 'apart', url: other.url, token: other.token }), alone = await askerdoPc({ ...B, base }, { name: 'alone' });
    try {
      await Promise.all([apart.start(), alone.start()]);
      const ofB = async name => (await knock(await file('B', '~/' + name + '-t3/panel.json'), 'read', { far: await far() })).result;
      const [a, n] = [await ofB('apart'), await ofB('alone')];
      assert.deepEqual([a.notice?.is, a.track, n.notice?.is], ['apart', null, 'no-board']);
      assert.match(a.notice.says, /another board/);
    } finally { await Promise.all([apart.stop(), alone.stop()]); await other.close(); other.db.close(); }
  });

  await check('the key ends by itself and no read was ever refused', async () => {
    await pause(Math.max(0, first.until - Date.now() + 500));
    watching = false;
    await watch;
    assert.equal((await knock(first, 'read')).status, 403);
    assert.ok(Date.now() - began > 110000);
    assert.equal(refused, 0, refused + ' of ' + reads + ' reads failed');
    console.log('fact ' + reads + ' reads across the renewals, none refused');
  });
  watching = false;

  // Last, since the board goes. It is on A in this case, so its T3 is off as well.
  await check('with the board gone B shows what it last saw and says that nothing was saved', async () => {
    const q = await q1().catch(() => undefined), { version } = await show(q);
    await read('B');
    await Promise.all([lab.closeBoard(), A.stopServer()]);
    const v = await until('the notice', async () => { const v = await read('B', { far: await far() }); return v.notice?.is === 'board-away' && v; }, 30000);
    assert.deepEqual([v.live, v.track?.id, v.host.pc, v.questions.map(x => x.id)], [false, track.id, 'pc-a', [q.id]]);
    const r = await panel('B', 'answer', { question: q.id, version, pick: 'a' });
    assert.ok(r.failed >= 500, JSON.stringify(r).slice(0, 200));
    assert.equal((await read('B')).post.length, 0);
    await lab.openBoard();
    assert.equal(await status(q), 'open');
  });
  assert.deepEqual(failures, []);
}

test("PC B's own local server reads and answers for a thread hosted on PC A", { timeout: 540000 }, () => withTwoMachines(exercise, { windows: false }));
