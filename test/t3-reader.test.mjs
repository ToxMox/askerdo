/* One T3 thread's reader (docs/t3/one-owner.md, "What verify() guards today, and what guards it after") on a real
   board and local server. T3's rows are made up. A press on a changed question or a lost track is in t3-thread.test.mjs. */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { call, close, follow, home, newTrack, takeByConnection, thread } from '../integration/t3/lab/thread-fixture.mjs';

after(close);
async function held(t, driver, extra) {
  const chat = thread(driver), track = await newTrack();
  await takeByConnection(chat, track);
  const r = await follow(chat, extra);
  t.after(r.stop);
  assert.ok(await r.until(() => r.pairs.length === 1), r.said.join('\n'));
  await r.pass();
  return { chat, track, r, shows: async () => { await r.pass(); return (await r.look()).track?.id ?? null; } };
}

test('a thread keeps its track through a new session, provider and folder, and its checks start over on the current one', async (t) => {
  const made = [];
  const part = (kind) => ({ seen }) => {
    const one = { kind, native: seen.nativeId, closed: false, close() { one.closed = true; }, cancel() {}, update() {}, stand() {}, installed: () => true };
    made.push(one);
    return one;
  };
  const { chat, track, r, shows } = await held(t, 'codex', { createGuard: part('guard'), ownerParts: { guard: {} } });
  const changes = {
    'a new session': () => { chat.native += '-b'; },
    'another folder': () => { chat.cwd = join(home, chat.id + '-tree'); mkdirSync(chat.cwd); },
    'another provider': () => { chat.driver = 'claudeAgent'; chat.native += '-claude'; chat.providerSession = 's3'; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const before = r.pairs.length, old = [...made];
    change();
    await r.pass();
    assert.ok(await r.until(() => r.pairs.length > before), name + ': ' + r.said.join('\n'));
    assert.equal(await shows(), track, name);
    const { t3 } = await r.look();
    assert.deepEqual([t3.folder, t3.provider], [chat.cwd, chat.driver], name);
    assert.ok(old.length && old.every((x) => x.closed), name + ' leaves a check on the earlier session');
    const now = made.filter((x) => !x.closed);
    assert.deepEqual(now.map((x) => x.kind).sort(), ['guard'], name);
    assert.ok(now.every((x) => x.native === chat.native), name);
  }
});

test('nothing is read from another thread, a delegate or a switch half way', async (t) => {
  const { chat, track, r, shows } = await held(t, 'claudeAgent');
  const rows = chat.rows, other = thread('claudeAgent');
  for (const [name, bad] of [['another thread', () => other.rows()],
    ['no current leg', () => { const v = rows(); v.thread.activeProviderThreadId = 'leg-coming'; return v; }],
    ['two legs', () => { const v = rows(); v.providerThreads.push({ ...v.providerThreads[0] }); return v; }]]) {
    const before = r.pairs.length, was = (await r.look()).t3;
    chat.rows = bad;
    await r.pass();
    assert.equal(await r.until(() => r.pairs.length > before, 300), false, name);
    const view = await r.look();
    assert.deepEqual([view.track?.id, view.t3], [track, was], name + ' changes nothing the panel shows');
    chat.rows = rows;
    assert.ok(await r.until(() => r.pairs.length > before), name + ': ' + r.said.join('\n'));
  }
  assert.equal(await shows(), track);
  const delegate = await follow({ ...chat, id: 'thread:delegated-task:' + chat.id });
  assert.equal(await delegate.over, 'ended');
});

test('a thread that lost, finished or handed off its track goes on with its project page and takes the next one by itself', async (t) => {
  const { track, chat, r, shows } = await held(t, 'claudeAgent');
  await call('takeOver', { track, session: 'someone-else', reason: 'sample' }, { session: 'someone-else' });
  await r.pass();
  assert.ok(await r.until(async () => await shows() === null && r.pairs.length === 2), r.said.join('\n'));
  assert.equal((await r.look()).over.reason, 'taken');
  /* a pickup saved by the server or the thread itself: the reader only notices it */
  const next = await newTrack();
  await takeByConnection(chat, next);
  assert.ok(await r.until(async () => await shows() === next && r.pairs.length === 3), r.said.join('\n'));
  /* the same thread takes its track again: a newer lease is read, not an end */
  const session = chat.session();
  await call('releaseLease', { track: next, session }, { session });
  await takeByConnection(chat, next);
  assert.equal(await shows(), next);
  assert.equal(r.ended, undefined);
});

test('a failed read is tried again, and only the user or T3 access withdrawn ends the reader', async (t) => {
  const { track, r, shows } = await held(t, 'claudeAgent');
  for (const fault of [Object.assign(new Error('away'), { code: 'T3_OFFLINE' }), new Error('an odd row')]) {
    r.fault = fault;
    await r.pass();
    assert.equal(await shows(), track, 'the last known track stays');
    r.fault = undefined;
    assert.ok(await r.until(async () => { const was = (await r.look()).at.t3; await r.pass(); return (await r.look()).at.t3 > was; }), r.said.join('\n'));
  }
  assert.equal(r.ended, undefined);
  r.fault = Object.assign(new Error('T3 read access revoked'), { end: 'refused', withdrawn: true, tell: 'Access was withdrawn.' });
  await r.pass();
  assert.equal(await r.over, 'ended');
  assert.equal((await r.look()).track?.id, track, 'the track stays on screen');
  const again = await held(t, 'claudeAgent');
  assert.equal(await again.r.stop(), 'stopped');
});
