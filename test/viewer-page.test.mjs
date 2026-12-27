/* The board's FILE VIEWER page, in process: metadata in, HTML out, and the
 * MODULE reads no file, which is the point. Every path is synthetic because
 * this file is public. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Script, createContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderRefView } from '../lib/viewer-page.mjs';
import { pluginRoot } from '../lib/node-helpers.mjs';

const META = {
  assetBase: '/s/assets',
  recordId: 'T-4',
  recordName: 'file refs, cut 2',
  ref: 'X:/synthetic/repo/docs/spec.md',
  index: 2,
  total: 5,
  rawUrl: '/s/f/T-4/2/raw',
  backUrl: '/s/w/T-4',
  cap: 1048576,
  version: '9.9.9',
  /* the open-in payload, ENTIRE: one route the row posts a kind to. No template and
     no program name is a field here, because nothing is minted in the browser. */
  openUrl: '/s/f/T-4/2/open',
};

const render = (over = {}) => renderRefView({ ...META, ...over });

test('the page script parses, sanitizes every fragment, and forbids the media tags', () => {
  const html = render();
  const script = /<script>\n([\s\S]*?)\n<\/script>/.exec(html)[1];
  assert.doesNotThrow(() => new Script(script, { filename: 'viewer-page.js' }));
  /* every HTML insertion goes through ONE function, and that function
     sanitizes: two innerHTML assignments would be two places to check */
  assert.equal((script.match(/innerHTML/g) || []).length, 1);
  assert.ok(script.includes('out.innerHTML = window.DOMPurify.sanitize(html, PURIFY);'));
  /* text only, no remote fetches: the forbid list names them rather than
     trusting a default */
  for (const tag of ['img', 'picture', 'source', 'video', 'audio', 'iframe', 'object',
    'embed', 'svg', 'style', 'link']) {
    assert.ok(script.includes('"' + tag + '"'), tag);
  }
  /* the ladder's rungs, each present and each falling back to plain */
  for (const needle of ['markdownit(', 'JSON.parse(text)', 'window.hljs.highlight(',
    'pre.textContent = text;', 'RICH_MAX = 204800']) {
    assert.ok(script.includes(needle), needle);
  }
  /* every refusal the raw route can answer with has a sentence here, the folder state
     included */
  for (const status of ['404', '409', '413', '415']) {
    assert.ok(script.includes('res.status === ' + status), status);
  }
  /* A FOLDER IS ITS OWN STATE, not a 404 saying the file is gone, and NOT a red one:
     the hue is empty, so the box wears the page's own ink and the controls stand. */
  assert.ok(script.includes('refuse("", "This ref names a folder, not a file.'));
  assert.ok(script.includes('box.className = hue ? "callout " + hue : "callout";'));
  assert.ok(script.includes('the controls above open the folder itself.'));
  /* and the 404's own red sentence is exactly what it was, for a file that is
     really gone */
  assert.ok(script.includes('refuse("red", "This file was named here, '
    + 'and it is not there now. "'));
  /* A STRING-LEVEL PIN on the forbidden sinks: innerHTML through insert() is
     the only way HTML reaches this page. A text search cannot prove the
     sanitizer, but a second door cannot be added without failing here. */
  for (const sink of ['insertAdjacentHTML', 'outerHTML', 'document.write',
    'createContextualFragment', 'DOMParser']) {
    assert.ok(!script.includes(sink), sink);
  }
  /* rendered markdown anchors wear the refs chips' own outbound posture, in
     ONE post-sanitize pass over whatever survived the sanitizer */
  assert.equal((script.match(/addHook/g) || []).length, 1);
  assert.ok(script.includes('window.DOMPurify.addHook("afterSanitizeAttributes"'));
  assert.ok(script.includes('node.setAttribute("target", "_blank");'));
  assert.ok(script.includes('node.setAttribute("rel", "noreferrer");'));
});

test('every metadata string is escaped, prose and attribute alike', () => {
  const hostile = '<script>alert(1)</script>';
  const html = render({
    recordId: hostile,
    recordName: hostile,
    ref: 'C:/repos/' + hostile + '/x.md',
    backUrl: '/s/w/' + hostile,
    rawUrl: '/s/f/' + hostile + '/0/raw',
  });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!/href="[^"]*[<>]/.test(html), 'no href carries a raw metacharacter');
  /* the literal helper escapes '<' so a metadata string can never close the
     script body it rides in */
  assert.ok(!/<script>[\s\S]*?<\/script>[\s\S]*?<\/script>/.test(html));
  /* two script elements would mean the payload opened one */
  assert.equal((html.match(/<script/g) || []).length, 4);
});

/* ---- the page script, RUN rather than read ----------------------------- */

/* The ladder is branches and a string search passes on a branch that never
   fires, so one harness RUNS the emitted script against the real markdown-it
   bundle. The sanitizer is stubbed, which is the harness's one limit. */
const MD_BUNDLE = readFileSync(join(pluginRoot, 'assets', 'markdown-it.min.js'), 'utf8');

function element(tag) {
  return {
    tagName: String(tag).toUpperCase(),
    className: '',
    textContent: '',
    innerHTML: '',
    href: '',
    disabled: false,
    parentNode: null,
    attrs: Object.create(null),
    kids: [],
    listeners: Object.create(null),
    appendChild(child) { this.kids.push(child); child.parentNode = this; return child; },
    getAttribute(name) { return this.attrs[name] === undefined ? null : this.attrs[name]; },
    setAttribute(name, value) { this.attrs[name] = value; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    /* the controls of this row, in render order: the page script walks up from
       the click target instead, and this stays honest for a caller that asks */
    querySelectorAll() { return this.kids.filter((k) => k.attrs['data-open-kind'] !== undefined); },
  };
}

/* The opener row, built from the HTML the module really emitted: every control
   is a BUTTON that posts now, and reading the tags back keeps the harness
   honest about that. */
function pickerRow(html) {
  const row = element('p');
  const block = /<p class="rv-open" id="rv-open">([\s\S]*?)<\/p>/.exec(html);
  if (!block) return row;
  for (const m of block[1].matchAll(/<(a|button) class="ab-btn"[^>]*data-open-kind="([a-z]+)"/g)) {
    const el = element(m[1]);
    el.className = 'ab-btn';
    el.setAttribute('data-open-kind', m[2]);
    row.appendChild(el);
  }
  return row;
}

/* A localStorage that records, or one that throws on every access: a browser
   with site data switched off is the second, and the page must not care. */
function fakeStorage(mode = 'ok') {
  const store = new Map();
  return {
    reads: 0,
    getItem(key) {
      this.reads++;
      if (mode === 'throws') throw new Error('access denied');
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      if (mode === 'throws') throw new Error('access denied');
      store.set(key, value);
    },
    seen: store,
  };
}

async function runScript({
  ref, text, langs = [], status = 200, length, over = {}, storage, openStatus = 200, openBody,
}) {
  const html = render({ ref, ...over });
  const script = /<script>\n([\s\S]*?)\n<\/script>/.exec(html)[1];
  const out = element('div');
  const note = element('p');
  const row = pickerRow(html);
  const oops = element('span');
  const posts = [];
  const ctx = {};
  /* the context IS its own window, so a UMD bundle's global assignment and the
     script's own window.<name> reads land on the same object */
  ctx.window = ctx;
  ctx.localStorage = storage || fakeStorage();
  const byId = {
    'rv-out': out, 'rv-note': note, 'rv-open': row, 'rv-open-error': oops,
  };
  ctx.document = {
    getElementById: (id) => (byId[id] === undefined ? null : byId[id]),
    createElement: element,
  };
  ctx.DOMPurify = { sanitize: (html2) => html2, addHook: () => {} };
  ctx.hljs = {
    getLanguage: (name) => (langs.includes(name) ? { name } : undefined),
    highlight: (body, opts) => ({ value: '[' + opts.language + ']' + body }),
  };
  ctx.fetch = (url, init) => {
    if (init && init.method === 'POST') {
      posts.push({ url, body: JSON.parse(init.body), headers: init.headers });
      return Promise.resolve({
        status: openStatus,
        json: () => (openBody === undefined
          ? Promise.reject(new Error('not json'))
          : Promise.resolve(openBody)),
      });
    }
    return Promise.resolve({
      status,
      headers: {
        get: (k) => (k === 'content-length' && length !== undefined ? String(length) : null),
      },
      text: () => Promise.resolve(text),
    });
  };
  createContext(ctx);
  new Script(MD_BUNDLE).runInContext(ctx);
  new Script(script).runInContext(ctx);
  /* the script's own promise chain runs on this same microtask queue */
  await new Promise((r) => setTimeout(r, 0));
  const click = async (id) => {
    const el = row.kids.find((k) => k.attrs['data-open-kind'] === id);
    assert.ok(el, 'no control for ' + id);
    let prevented = false;
    row.listeners.click({ target: el, preventDefault() { prevented = true; } });
    await new Promise((r) => setTimeout(r, 0));
    return { el, prevented };
  };
  return { out, note, row, oops, posts, click, storage: ctx.localStorage };
}

test('a fence body the highlighter never saw is escaped before it is wrapped', async () => {
  const { out } = await runScript({
    ref: 'X:/synthetic/repo/docs/doc.md',
    text: '```\n</code></pre><img src=x onerror="boom">\n```\n',
  });
  assert.ok(!out.innerHTML.includes('<img'), out.innerHTML);
  assert.ok(out.innerHTML.includes('&lt;/code&gt;&lt;/pre&gt;&lt;img src=x onerror=&quot;boom&quot;&gt;'),
    out.innerHTML);
  assert.equal((out.innerHTML.match(/<\/pre>/g) || []).length, 1, 'one tile, not two');
});

test('the rich-render cap measures the bytes the server said, not the characters', async () => {
  const { out, note } = await runScript({
    ref: 'X:/synthetic/repo/docs/doc.md',
    text: '# head\n',
    /* seven characters, and a content-length over the cap: only the header can
       tell those apart, which is the branch this pins */
    length: 204801,
  });
  assert.equal(out.className, 'rv-out', 'no markdown was rendered');
  assert.ok(note.textContent.includes('204800'), note.textContent);
  assert.equal(out.kids[0].textContent, '# head\n');
});

/* ---- open in (docs/file-refs-spec.md section 4) ------------------------ */

test('a control posts its kind and a refusal lands in the row, not on the file', async () => {
  const r = await runScript({
    ref: 'X:/synthetic/repo/notes.txt',
    text: 'x\n',
    openStatus: 409,
    openBody: { error: 'open with is for files' },
  });
  const { el, prevented } = await r.click('openwith');
  assert.equal(prevented, true, 'a button posts rather than navigating');
  assert.deepEqual(r.posts.map((p) => [p.url, p.body]),
    [['/s/f/T-4/2/open', { kind: 'openwith' }]]);
  assert.equal(r.posts[0].headers['Content-Type'], 'application/json');
  /* the failure is the SERVER'S OWN SENTENCE, in the answer bar's error
     vocabulary, and the row is where it is said */
  assert.equal(r.oops.textContent, 'open with is for files');
  /* and the control comes back, because success here is not a reload */
  assert.equal(el.disabled, false);
  /* the file itself is untouched by any of it */
  assert.equal(r.out.kids[0].textContent, 'x\n');

  /* every one of the four posts its own kind and nothing else */
  for (const kind of ['open', 'editor', 'reveal']) {
    const one = await runScript({ ref: META.ref, text: 'x\n' });
    await one.click(kind);
    assert.deepEqual(one.posts.map((p) => p.body), [{ kind }], kind);
  }

  /* a refusal with no JSON body still says something a reader can act on */
  const mute = await runScript({ ref: META.ref, text: 'x\n', openStatus: 500 });
  await mute.click('reveal');
  assert.equal(mute.oops.textContent, 'the board answered 500');

  /* and a 200 leaves no line at all */
  const ok = await runScript({ ref: META.ref, text: 'x\n' });
  await ok.click('reveal');
  assert.equal(ok.posts.length, 1);
  assert.equal(ok.oops.textContent, '');
});
