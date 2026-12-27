import test from 'node:test';
import assert from 'node:assert/strict';

// A native <details> stand-in: the summary press toggles unless prevented, like the browser.
class Details extends EventTarget {
  open = false;
  summary = new EventTarget();
  hasAttribute(name) { return name === "data-askerdo-fold-paused" && !!this.paused; }
  querySelector(selector) { return selector === ':scope > summary' ? this.summary : null; }
  press(prevent = false) {
    const click = new Event('click', { cancelable: true });
    if (prevent) this.summary.addEventListener('click', e => e.preventDefault(), { once: true });
    this.summary.dispatchEvent(click);
    if (!click.defaultPrevented) this.toggle(!this.open);
  }
  toggle(open) { this.open = open; this.dispatchEvent(new Event('toggle')); }
}

function useStorage(t, storage) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...storage });
  t.after(() => before ? Object.defineProperty(globalThis, 'localStorage', before) : delete globalThis.localStorage);
}

test('a remembered fold reopens as the user last left it, and only a summary press saves it', async t => {
  const saved = new Map([['askerdo.fold.guide-chat', 'true']]);
  const writes = [];
  useStorage(t, { value: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => { writes.push([k, v]); saved.set(k, v); } } });
  const { rememberFold } = await import('../integration/t3/ui/folds.ts?remembered');
  assert.equal(rememberFold('map-done'), rememberFold('map-done'), 'one stable ref per key, so a render never resets it');

  const chat = new Details();
  rememberFold('guide-chat')(chat);
  rememberFold('guide-chat')(chat);
  assert.equal(chat.open, true);
  const key = new Details();
  rememberFold('map-done')(key);
  assert.equal(key.open, false);
  assert.deepEqual(writes, [], 'mounting writes nothing');

  key.toggle(true);
  chat.press(true);
  assert.deepEqual(writes, [], 'a programmatic open or a prevented press is not the user choosing');

  key.press();
  chat.press();
  assert.deepEqual(writes, [['askerdo.fold.map-done', 'false'], ['askerdo.fold.guide-chat', 'false']]);
  key.press();
  const again = new Details();
  rememberFold('map-done')(again);
  assert.equal(again.open, true, 'a later mount, like a reopened workspace or reload, shows the last state');
  assert.ok([...saved.values()].every(v => v === 'true' || v === 'false'));
});

test('blocked storage leaves folds shut and never writes back', async t => {
  let writes = 0;
  useStorage(t, { get() { throw new Error('SecurityError'); }, set() { writes++; } });
  const { rememberFold } = await import('../integration/t3/ui/folds.ts?blocked');
  const key = new Details();
  rememberFold('map-done')(key);
  assert.equal(key.open, false);
  key.press();
  assert.equal(key.open, true, 'the fold itself still works');
  assert.equal(writes, 0);
});

test('an in-hand task fold is remembered per pairing, track and task, with no id or scope saved in clear', async t => {
  const saved = new Map([['askerdo.fold.tasks', '{"not":"a list"}']]);
  useStorage(t, { value: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) } });
  const { readTaskFold: read, writeTaskFold: write } = await import('../integration/t3/ui/folds.ts?tasks');
  const scope = 'a'.repeat(64), other = 'b'.repeat(64);
  assert.equal(read(scope, 'TR-7', 'T-12', 'work'), false, 'unreadable storage opens nothing');
  write(scope, 'TR-7', 'T-12', 'work', true);
  const stored = saved.get('askerdo.fold.tasks');
  for (const clear of [scope, 'TR-7', 'T-12', '12', 'work']) assert.ok(!stored.includes(clear), clear + ' stays out of storage');
  assert.equal(read(scope, 'TR-7', 'T-12', 'work'), true, 'a later mount, like a tab switch or reload, shows the last state');
  for (const [name, ...key] of [['another task', scope, 'TR-7', 'T-13', 'work'], ['another track', scope, 'TR-8', 'T-12', 'work'],
    ['another pairing', other, 'TR-7', 'T-12', 'work'], ['the other fold of the same task', scope, 'TR-7', 'T-12', 'details']])
    assert.equal(read(...key), false, name);
  write(undefined, 'TR-7', 'T-12', 'work', true);
  assert.equal(saved.get('askerdo.fold.tasks'), stored, 'a demo, test or unpaired view remembers nothing');
  for (let i = 0; i < 60; i++) write(scope, 'TR-9', 'T-' + i, 'work', true);
  assert.equal(JSON.parse(saved.get('askerdo.fold.tasks')).length, 40, 'storage stays bounded');
  write(scope, 'TR-9', 'T-59', 'work', false);
  assert.equal(read(scope, 'TR-9', 'T-59', 'work'), false, 'closing forgets it');
});

test('a panel information fold is remembered per pairing in its own bounded slot, and an unlisted or unpaired fold never is', async t => {
  const saved = new Map();
  useStorage(t, { value: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) } });
  const { rememberPanelFold, writeTaskFold } = await import('../integration/t3/ui/folds.ts?panel');
  const scope = 'c'.repeat(64), other = 'd'.repeat(64);
  const mount = (s, name) => { const d = new Details(); rememberPanelFold(s, name)(d); return d; };

  const recorded = mount(scope, 'recorded');
  recorded.toggle(true);
  assert.equal(saved.size, 0, 'a deep link opening Recent board answers is not saved');
  recorded.toggle(false);
  recorded.press();
  const stored = saved.get('askerdo.fold.panel');
  for (const clear of [scope, 'recorded', 'panel']) assert.ok(!stored.includes(clear), clear + ' stays out of storage');
  assert.equal(mount(scope, 'recorded').open, true, 'a reopened workspace or reload shows the last state');
  assert.equal(mount(scope, 'answers').open, false, 'another fold');
  assert.equal(mount(other, 'recorded').open, false, 'another pairing');

  const replies = mount(scope, 'replies');
  replies.paused = true;
  replies.press();
  assert.ok(replies.open && !mount(scope, 'replies').open, 'during a failed read the fold still works without saving');
  mount(undefined, 'connection').press();
  mount(scope, 'handoff').press();
  assert.equal(saved.get('askerdo.fold.panel'), stored, 'an unpaired view and an unlisted form remember nothing');

  writeTaskFold(scope, 'TR-1', 'T-1', 'work', true);
  for (let i = 0; i < 50; i++) mount('e'.repeat(63) + (i % 16).toString(16), ['replies', 'connection', 'style'][i % 3]).press();
  assert.ok(JSON.parse(saved.get('askerdo.fold.panel')).length <= 40, 'storage stays bounded');
  assert.equal(JSON.parse(saved.get('askerdo.fold.tasks')).length, 1, 'panel folds never crowd out task folds');
});

test('each chat keeps its place in the panel, the chat left longest ago drops first, and no chat id is saved in clear', async t => {
  const saved = new Map();
  useStorage(t, { value: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) } });
  const { chatMark } = await import('../integration/t3/ui/folds.ts');
  const { keepPlace } = await import('../integration/t3/ui/panelMemory.ts?places');
  const chats = Array.from({ length: 42 }, (_, i) => 'environment:thread-' + i), top = { Tracks: 120.4 };
  for (const chat of chats) keepPlace(chatMark(chat), { view: 'Tracks', page: 'help', scrolls: top });
  keepPlace(chatMark(chats[5]), { view: 'Questions', page: 'search', scrolls: {} });
  keepPlace(chatMark('environment:new'), { view: 'Tracks', scrolls: {} });
  // A reload reads storage alone.
  const { readPlace } = await import('../integration/t3/ui/panelMemory.ts?reloaded');
  const at = chat => readPlace(chatMark(chat));
  const start = { view: 'Now', page: undefined, scrolls: {} };
  assert.deepEqual([at(chats[2]), at(chats[41]), at(chats[5])],
    [start, { view: 'Tracks', page: 'help', scrolls: { Tracks: 120 } }, { view: 'Questions', page: undefined, scrolls: {} }]);
  assert.ok(![...saved.values()].some(text => text.includes('thread-')));
});
