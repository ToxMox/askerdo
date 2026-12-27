/* The Notifications page's RENDERER: a model in and an HTML string out,
 * so every case is a pure call. What the routes do with the page is
 * test/board-server.test.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { SAMPLE_SHAPES, renderNotify, sampleAlert, sampleShape } from '../lib/notify-page.mjs';
import { ALERT_KINDS, CATEGORY_KEYS, validateAlert } from '../lib/notify.mjs';

const META = Object.freeze({
  assetBase: '/s/assets',
  boardBase: '/s/',
  getUrl: '/s/api/notify',
  postUrl: '/s/api/notify',
  testUrl: '/s/api/notify/test',
  version: '0.5.28',
});

const page = (over) => renderNotify({ ...META, ...(over || {}) });

/* Every sample goes through a production builder and names no real record. */
test('each sample builds an alert the route accepts, through the production builders', () => {
  /* a sample whose category lib/notify.mjs does not know yet draws no row */
  for (const shape of SAMPLE_SHAPES.filter((s) => CATEGORY_KEYS.includes(s.key))) {
    const a = sampleAlert(shape, 'IM');
    const v = validateAlert(a);
    assert.equal(v.error, undefined, shape.key);
    assert.ok(ALERT_KINDS.includes(v.value.kind), shape.key);
    assert.equal(v.value.sound, 'IM', shape.key + ': the sound on screen');
    if (shape.event.id) assert.match(shape.event.id, /^(Q|T-|P-)0$/, shape.key);
  }
  assert.equal(sampleShape('no such row'), null);
  assert.equal(sampleAlert(sampleShape('collapse'), 'IM').kind, 'info', 'the summary names no record');
});

/* THE ONE THING A ONE-POST-PER-CHANGE PAGE CAN GET WRONG: a change made while
   the last POST is still in flight. It is QUEUED, not dropped, so a control can
   never keep a value the board was never asked for. */
test('a change made while a write is in flight is queued into a pending patch', () => {
  const html = page();
  assert.ok(html.includes('var pending = null;'), 'there is a queue');
  assert.ok(html.includes('if (busy) { pending = merge(pending || {}, patch); return; }'),
    'the busy guard merges the patch rather than dropping it');
  assert.ok(!/if \(busy\) return;/.test(html), 'and the silent drop is gone');
  /* the merge is field by field under categories, so two rows changed in one
     tick both reach the board */
  assert.ok(html.includes('function merge(into, patch) {'));
  assert.ok(html.includes('into.categories[c][f] = one[f];'));
  /* busy is cleared down BOTH arms of the chain, so a throw inside paint can
     never wedge the page with a queue that goes out no more */
  assert.ok(html.includes('}).then(reset, reset);'));
  assert.ok(html.includes('if (next) save(next);'), 'and the queued patch is what goes next');
});

test('every value the renderer is handed is escaped on its way into the page', () => {
  const html = renderNotify({
    ...META,
    assetBase: '/s"><script>a()</script>/assets',
    boardBase: "/s/'b'?a=1&b=<x>",
    version: '0.5.28 <b>x</b>',
  });
  assert.ok(!html.includes('<script>a()</script>'), 'an asset base cannot open a tag');
  assert.ok(html.includes('&quot;&gt;&lt;script&gt;'), html.slice(0, 400));
  assert.ok(html.includes('/s/&#39;b&#39;?a=1&amp;b=&lt;x&gt;'));
  assert.ok(html.includes('board 0.5.28 &lt;b&gt;x&lt;/b&gt;'));
  /* the three URLs the script reads are a JS literal with '<' escaped, so a
     payload string can never close the script element */
  const evil = renderNotify({ ...META, getUrl: '</script><img src=x>' });
  assert.ok(!evil.includes('</script><img'), 'the literal is escaped for a script body');
  assert.ok(evil.includes('\\u003c/script>'));
  /* one script element and one style element, and the document closes */
  assert.equal((evil.match(/<script>/g) || []).length, 1);
  assert.ok(evil.endsWith('</body></html>\n'));
});

/* A Mac has no tray, no Windows sound and no lock the report reads. */
test('on a Mac the page speaks of the menu bar app and offers the one alert sound there is', () => {
  const markup = (over) => page(over).replace(/<(script|style)>[^]*?<\/\1>/g, '');
  const sounds = (html) => (html.match(/<select data-f="sound">.*?<\/select>/) || [''])[0].match(/value="[^"]+"/g);
  const mac = markup({ mac: true });
  assert.match(mac, /menu bar app/);
  assert.doesNotMatch(mac, /tray|Windows|locked/i);
  assert.deepEqual(sounds(mac), ['value="Default"', 'value="silent"']);
  assert.match(mac, /id="nf-mute"[^>]* hidden/, 'the line for a zero alert volume waits for the reading');
  assert.doesNotMatch(page(), /id="nf-mute"/);
  assert.match(markup(), /tray exe/);
  assert.ok(sounds(markup()).length > 20, 'Windows keeps its whole list');
});

/* ---- the destinations section ---------------------------------- */

/* Enough of a DOM for the page script: elements built by the script, the
   static ids it reads, and a selector of one tag, class or attribute. */
function node(tag) {
  const n = {
    tagName: String(tag).toUpperCase(), children: [], parentNode: null, attrs: {},
    className: '', value: '', checked: false, hidden: false, type: '', placeholder: '', ownText: '',
    appendChild(c) { c.parentNode = n; n.children.push(c); return c; },
    setAttribute(k, v) { n.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(n.attrs, k) ? n.attrs[k] : null; },
    get textContent() { return n.ownText + n.children.map((c) => c.textContent).join(''); },
    set textContent(v) { n.children = []; n.ownText = String(v); },
    querySelectorAll(sel) {
      const out = [];
      const walk = (e) => e.children.forEach((c) => { if (matches(c, sel)) out.push(c); walk(c); });
      walk(n);
      return out;
    },
    querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    closest(sel) {
      for (let e = n; e; e = e.parentNode) if (matches(e, sel)) return e;
      return null;
    },
  };
  return n;
}

function matches(e, sel) {
  const m = /^([a-z]*)(?:\.([a-z-]+))?(?:\[([a-z-]+)\])?$/.exec(sel);
  if (!m || !e.tagName) return false;
  if (m[1] && e.tagName !== m[1].toUpperCase()) return false;
  if (m[2] && !String(e.className).split(' ').includes(m[2])) return false;
  if (m[3] && e.getAttribute(m[3]) === null) return false;
  return true;
}

/* Runs the page's script against a view: answers the GET with it, records
   every POST, and answers a destinations POST with the same view. */
async function drawn(view) {
  const html = page({
    destinationsUrl: '/s/api/notify/destinations',
    destinationTestUrl: '/s/api/notify/destinations/test',
  });
  const src = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const ids = {};
  for (const id of ['nf-err', 'nf-enabled', 'nf-from', 'nf-to', 'nf-pause-now', 'nf-resume',
    'nf-ed-file', 'nf-ed-folder', 'nf-away-state', 'nf-away-min', 'nf-dest-list', 'nf-dest-add',
    'nf-dest-form']) ids[id] = node('div');
  const on = {};
  const posts = [];
  const answer = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  const ctx = {
    document: {
      getElementById: (id) => ids[id] || null,
      createElement: node,
      createTextNode: (t) => ({ textContent: String(t), children: [], attrs: {} }),
      querySelectorAll: () => [],
      addEventListener: (type, fn) => { on[type] = fn; },
    },
    fetch: (url, init) => {
      if (!init || init.method !== 'POST') return answer(view);
      posts.push({ url, body: JSON.parse(init.body) });
      return answer({ ok: true, settings: view });
    },
  };
  vm.runInNewContext(src, ctx);
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise((ok) => setImmediate(ok));
  };
  await settle();
  const press = async (b) => { on.click({ target: b }); await settle(); };
  const change = async (t) => { on.change({ target: t }); await settle(); };
  /* every string the drawn section holds: words, values, placeholders, attributes */
  const strings = () => {
    const out = [];
    const walk = (e) => {
      out.push(e.ownText || e.textContent || '', e.value || '', e.placeholder || '',
        ...Object.values(e.attrs || {}));
      e.children.forEach(walk);
    };
    for (const id of ['nf-dest-list', 'nf-dest-add', 'nf-dest-form', 'nf-away-state']) walk(ids[id]);
    return out.join('\n');
  };
  return { html, ids, posts, press, change, strings };
}

const VIEW = () => ({
  enabled: true,
  categories: {},
  destinations: [{
    id: 'd-4f2a1c', kind: 'pushover', name: 'Phone', enabled: true,
    events: ['blocking', 'open'], when: 'away', detail: 'full',
    token: { set: true }, user: { set: false }, device: '', blockers: 'high', failing: null,
  }],
  away: { state: 'here', afterMin: 3 },
  destinationKinds: [{
    kind: 'pushover', label: 'Pushover', when: 'away',
    fields: [
      { key: 'token', label: 'Application token', type: 'text', required: true, secret: true, hint: '' },
      { key: 'user', label: 'User key', type: 'text', required: true, secret: true, hint: '' },
      { key: 'device', label: 'Device', type: 'text', required: false, secret: false, hint: '' },
      {
        key: 'blockers', label: 'A blocking question', type: 'choice', required: false, secret: false,
        def: 'high', choices: [{ value: 'normal', label: 'normal' }, { value: 'high', label: 'high' }],
      },
    ],
  }],
  destinationEvents: [
    { key: 'blocking', label: 'a blocking question opened', def: true },
    { key: 'open', label: 'a question opened', def: true },
    { key: 'closed', label: 'a question closed', def: false },
  ],
});

const byDo = (root, act) => root.querySelectorAll('button').find((b) => b.getAttribute('data-do') === act);

test('the section draws each destination from the view, and a change is one set of its flat fields', async () => {
  const p = await drawn(VIEW());
  const card = p.ids['nf-dest-list'].querySelector('.nf-dc');
  assert.ok(card, 'a card for the destination');
  assert.equal(card.getAttribute('data-id'), 'd-4f2a1c');
  assert.ok(card.textContent.includes('Phone'));
  const evs = card.querySelectorAll('input').filter((i) => i.getAttribute('data-d') === 'event');
  assert.deepEqual(evs.map((i) => i.value), ['blocking', 'open', 'closed'], 'one box per event in the table');
  assert.deepEqual(evs.filter((i) => i.checked).map((i) => i.value), ['blocking', 'open']);
  for (const act of ['d-edit', 'd-test', 'd-remove']) assert.ok(byDo(card, act), act);
  assert.equal(p.ids['nf-away-min'].value, '3');
  assert.ok(p.ids['nf-away-state'].textContent.length > 0, 'this PC\'s state');

  evs[2].checked = true;
  await p.change(evs[2]);
  assert.equal(p.posts.length, 1);
  const { url, body } = p.posts[0];
  assert.equal(url, '/s/api/notify/destinations');
  assert.equal(body.op, 'set');
  assert.equal(body.id, 'd-4f2a1c');
  assert.deepEqual(body.destination.events, ['blocking', 'open', 'closed']);
  assert.equal(body.destination.when, 'away', 'the rest of the flat fields ride along');
  for (const k of ['token', 'user', 'id', 'failing']) assert.ok(!(k in body.destination), k + ' is not sent back');
});

/* the page never receives a secret, and if one reached it, never shows it */
test('a secret never appears in the page, its script or a drawn form, and an empty one is not sent', async () => {
  const view = VIEW();
  view.destinations[0].user = 'PLANTED-SECRET-VALUE';
  const p = await drawn(view);
  assert.ok(!p.html.includes('PLANTED'), 'the served page');
  assert.ok(!p.strings().includes('PLANTED'), 'the drawn card');

  await p.press(byDo(p.ids['nf-dest-list'], 'd-edit'));
  const form = p.ids['nf-dest-form'];
  assert.equal(form.hidden, false);
  const secrets = form.querySelectorAll('[data-k]').filter((i) => i.getAttribute('data-s'));
  assert.deepEqual(secrets.map((i) => i.getAttribute('data-k')), ['token', 'user']);
  for (const s of secrets) {
    assert.equal(s.type, 'password', 'a secret is a password field');
    assert.equal(s.value, '', 'and it holds nothing');
  }
  assert.ok(!p.strings().includes('PLANTED'), 'the edit form');

  await p.press(byDo(form, 'd-save'));
  const sent = p.posts.at(-1).body;
  assert.equal(sent.op, 'set');
  assert.ok(!('token' in sent.destination) && !('user' in sent.destination), 'an empty secret sends no value');
});
