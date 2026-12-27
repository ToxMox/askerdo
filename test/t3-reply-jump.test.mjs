import assert from 'node:assert/strict';
import test from 'node:test';
import { createReplyJump } from '../integration/t3/ui/replyJump.ts';

const user = { kind: 'message', id: 'row', message: { id: 'answer', role: 'user', runId: 'run' } };
const assistant = { kind: 'message', id: 'other', message: { id: 'response', role: 'assistant', runId: 'run' } };
const loaded = [{ kind: 'work' }, { kind: 'turn-fold' }, user, assistant];
const box = { top: 10, bottom: 310, left: 0, right: 400 };

function fixture() {
  const jumps = createReplyJump(24);
  const calls = [], listeners = new Set(), frames = new Map(), timers = new Map();
  const scroll = Promise.withResolvers();
  let nextId = 0;
  const state = { data: loaded, allowed: true, reduced: false, rendered: false, box, contained: true };
  const view = {
    matchMedia(query) {
      assert.equal(query, '(prefers-reduced-motion: reduce)');
      return { matches: state.reduced };
    },
    requestAnimationFrame(callback) { frames.set(++nextId, callback); return nextId; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout(callback) { timers.set(++nextId, callback); return nextId; },
    clearTimeout(id) { timers.delete(id); },
  };
  const doc = { defaultView: view, hidden: false };
  const trigger = { ownerDocument: doc, isConnected: true, focus: () => calls.push('focus') };
  doc.activeElement = trigger;
  const row = { dataset: { messageId: user.message.id, timelineRowId: user.id },
    getBoundingClientRect: () => state.box };
  const node = { ownerDocument: doc, isConnected: true, getBoundingClientRect: () => box,
    contains: element => state.contained && element === row };
  const list = {
    getScrollableNode: () => node,
    getState: () => ({ data: state.data, elementAtIndex(index) {
      if (!state.rendered || state.data[index] !== user) return undefined;
      return { querySelector: selector =>
        selector === '[data-timeline-row-kind="message"][data-message-role="user"]' ? row : null };
    } }),
    scrollToIndex(options) { calls.push(options); return scroll.promise; },
    cancelScroll() { calls.push('cancel'); },
  };
  const ref = { current: list };
  const viewport = {
    scrollNode: node,
    navigate(options) { calls.push(options); for (const listener of listeners) listener(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  const attach = target => jumps.attach(target, original => {
    assert.equal(original, target);
    calls.push('attach');
    return () => calls.push('detach');
  });
  const detach = attach(viewport);
  const bind = key => jumps.bind(key, ref, () => state.allowed);
  const release = bind('scope');
  const jump = (key = 'scope') => jumps.jump(key, 'answer', 'run', trigger);
  const finish = async () => {
    state.rendered = true;
    scroll.resolve();
    await Promise.resolve();
    for (const frame of frames.values()) frame();
  };
  const clean = () => assert.deepEqual([frames.size, timers.size, listeners.size], [0, 0, 0]);
  return { state, doc, trigger, calls, ref, viewport, row, attach, detach, bind, release,
    timers, frames, scroll, jump, finish, clean };
}

test('a virtualized user row uses the live list, waits for scroll and layout, and retains focus', async () => {
  for (const reduced of [true, false]) {
    const f = fixture();
    f.state.reduced = reduced;
    f.state.data = [{ kind: 'history-gap' }, ...loaded];
    const result = f.jump();
    assert.deepEqual(f.calls, ['attach', { releasesFollow: true }, { index: 3, animated: !reduced, viewOffset: 24 }]);
    assert.equal(f.frames.size, 0);
    f.state.data = loaded;
    await f.finish();
    assert.equal(await result, true);
    assert.equal(f.doc.activeElement, f.trigger);
    assert.equal(f.calls.length, 3);
    f.clean();
  }
});

test('missing, conflicting and ambiguous message or run identities never navigate', async () => {
  for (const data of [[], [assistant], [user, user], [user, { ...user, message: { ...user.message, id: 'second' } }],
    [user, { ...user, message: { ...user.message, runId: 'second' } }],
    [{ ...user, kind: 'assistant-meta' }], [{ ...user, message: { ...user.message, runId: null } }],
    [{ ...user, message: { ...user.message, role: 'assistant' } }]]) {
    const f = fixture();
    f.state.data = data;
    assert.equal(await f.jump(), false);
    assert.deepEqual(f.calls, ['attach']);
    f.clean();
  }
});

test('stale scope, Find, hidden or disconnected surfaces fail before navigation', async () => {
  for (const change of [f => { f.state.allowed = false; }, f => { f.doc.hidden = true; },
    f => { f.trigger.isConnected = false; }, f => { f.viewport.scrollNode.isConnected = false; },
    f => { f.ref.current = null; }, f => { f.ref.current.getScrollableNode = () => ({}); },
    f => f.bind('new'), f => f.release(), f => f.detach()]) {
    const f = fixture();
    change(f);
    assert.equal(await f.jump(), false);
    assert.equal(f.calls.some(call => call.releasesFollow), false);
    f.clean();
  }
});

test('a completed scroll cannot certify missing, clipped, stale or recycled rows', async () => {
  for (const change of [f => { f.state.rendered = false; }, f => { f.state.contained = false; },
    f => { f.row.dataset.messageId = 'second'; }, f => { f.row.dataset.timelineRowId = 'second'; },
    f => { f.state.data = [user, user]; }, f => { f.state.data = []; }, f => { f.state.allowed = false; },
    f => { f.state.box = { ...box, top: 310, bottom: 360 }; }, f => { f.state.box = { ...box, right: 0 }; },
    f => { f.ref.current = { ...f.ref.current }; }, f => { f.viewport.scrollNode.isConnected = false; }]) {
    const f = fixture();
    const result = f.jump();
    await f.finish();
    change(f);
    assert.equal(await result, false);
    f.clean();
  }
});

test('detach, replacement, scope change, navigation and timeout retire pending scrolls', async () => {
  for (const stop of [f => f.detach(), f => f.attach({ ...f.viewport }), f => f.release(),
    f => { f.bind('other'); f.bind('scope'); }, f => f.viewport.navigate({ releasesFollow: true }),
    f => f.timers.get(1)()]) {
    const f = fixture();
    const result = f.jump();
    stop(f);
    assert.equal(await result, false);
    assert.equal(f.calls.filter(call => call === 'cancel').length, 1);
    await f.finish();
    f.clean();
  }
});

test('old cleanups preserve the new visit and viewport, and focus never moves back', async () => {
  const f = fixture();
  const detach = f.attach({ ...f.viewport });
  const release = f.bind('next');
  f.detach();
  f.release();
  assert.equal(await f.jump(), false);
  const result = f.jump('next');
  const other = {};
  f.doc.activeElement = other;
  await f.finish();
  assert.equal(await result, true);
  assert.equal(f.doc.activeElement, other);
  release();
  detach();
  assert.deepEqual(f.calls.filter(call => typeof call === 'string'), ['attach', 'attach', 'detach', 'detach']);
  f.clean();
});

test('a rejected scroll returns false and releases its listener and timer', async () => {
  const f = fixture();
  const result = f.jump();
  f.scroll.reject(new Error('scroll interrupted'));
  assert.equal(await result, false);
  f.clean();
});

test('a superseded scroll cannot report success or tear down the next jump', async () => {
  const f = fixture();
  const first = f.jump();
  const second = f.jump();
  assert.equal(await first, false);
  assert.equal(f.timers.size, 1);
  await f.finish();
  assert.equal(await second, true);
  f.clean();
});

test('host detach still runs if the native scroller was already disposed', async () => {
  const f = fixture();
  const result = f.jump();
  f.ref.current.cancelScroll = () => { throw new Error('disposed'); };
  f.detach();
  assert.equal(await result, false);
  assert.equal(f.calls.at(-1), 'detach');
  f.clean();
});
