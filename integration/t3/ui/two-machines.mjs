// Two private T3 servers on this PC stand in for two of the user's PCs. A hosts the chat and runs its T3 reader.
// B runs its own T3 and opens A's chat through T3's own saved connection to A. Both windows are the patched
// client in a hidden Electron 44.10.1. Each PC has its own home, project folder, AskerDo local server and board
// token on one scratch board. A server's folder for T3 is the one its own T3 reads as ~/.askerdo/t3.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { boardCall, boardJoin, boardJoinCode, startBoard } from '../../../lib/board-call.mjs';
import { tellBlock } from '../../../lib/mod-core.mjs';
import { ownerOf } from '../../../lib/t3-owner.mjs';
import { followThread } from '../board-session.mjs';
import { askerdoPc } from '../lab/askerdo-pc.mjs';
import { wire } from '../lab/wire.mjs';
import { box, options, own, scenario } from './device-steps.mjs';
import { openDesktop, sources } from './installed-desktop.mjs';

// ASKERDO_MAC=A or B makes that PC a Mac to both windows: its T3 names macOS, and its folders read as /Users/ann in
// everything a page receives and go back as they are in everything it sends. Its programs still run on this PC.
function asMac({ own, home, at }) {
  const forward = text => text.replaceAll('\\\\', '/').replaceAll('\\', '/'), quoted = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const slash = '(?:\\\\\\\\|\\\\|/)', here = new RegExp(home.split(/[\\/]/).map(quoted).join(slash) + '((?:' + slash + '[^"\\\\/\\s]+)*)', 'gi');
  const read = (text, url) => {
    const seen = text.replace(here, (_, rest) => { met.paths++; return '/Users/ann' + forward(rest).replace(/^\/base(?=\/|$)/, '/.t3'); });
    if (!at.some(one => new URL(url || 'http://none').host === new URL(one).host)) return seen;
    return seen.replace(/("os":\s*)"windows"/g, (_, key) => { met.systems++; return key + '"darwin"'; });
  };
  const write = text => text.replace(/\/Users\/ann((?:\/[^"\\/\s]+)*)/g, (_, rest) =>
    JSON.stringify(home + rest.replace(/^\/\.t3(?=\/|$)/, '/base').replaceAll('/', '\\')).slice(1, -1));
  const met = window.askerdoMac = { paths: 0, systems: 0 };
  if (own) Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' });
  const data = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data').get;
  Object.defineProperty(MessageEvent.prototype, 'data', { get() {
    const value = data.call(this);
    return typeof value === 'string' && this.target instanceof WebSocket ? read(value, this.target.url) : value;
  } });
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (value) { return send.call(this, typeof value === 'string' ? write(value) : value); };
  const text = Response.prototype.text;
  Response.prototype.text = async function () { return read(await text.call(this), this.url); };
  Response.prototype.json = async function () { return JSON.parse(await this.text()); };
  const go = window.fetch;
  window.fetch = (to, init) => go(to, typeof init?.body === 'string' ? { ...init, body: write(init.body) }
    : init?.body instanceof Uint8Array ? { ...init, body: write(new TextDecoder().decode(init.body)) } : init);
}
const preload = mac => `({ contextBridge, ipcRenderer }) => {
  ${mac ? 'contextBridge.executeInMainWorld({ func: ' + asMac + ', args: [' + JSON.stringify(mac) + '] });' : ''}
  return { getConnectionCatalog: () => ipcRenderer.invoke('replay-catalog') };
}`;
// Runs in Electron's main process. The catalog holds B's sign-in to A, so it comes over IPC and never on disk.
function shell({ Electron, window }) {
  const wc = window.webContents;
  let give;
  const catalog = new Promise(done => { give = done; });
  Electron.ipcMain.handle('replay-catalog', () => catalog);
  return { view: () => wc, async tell({ catalog: saved, type, width, height }) {
    if (saved) return void give(saved);
    if (type) return void await wc.insertText(type);
    wc.setBackgroundThrottling(false);
    window.setContentSize(width, height);
    await wc.capturePage(undefined, { stayHidden: true });
    await new Promise(done => setTimeout(done, 900));
    return (await wc.capturePage(undefined, { stayHidden: true })).toPNG().toString('base64');
  } };
}

// What a person does and reads in either window. Every wait is short, since a thing that never comes is the finding.
const flat = "const flat = node => (node?.innerText ?? '').replace(/\\s+/g, ' ').trim();";
const person = {
  ...own,
  ready: async ({ box }, h) => { await h.until('message box', () => h.query(box), 60000); },
  band: Function('return async (_, h) => { ' + flat + " return { band: flat(h.query('[data-askerdo-strip]')), question: flat(h.query('[data-askerdo-line]')), notice: flat(h.query('[data-askerdo-line-notice]')) }; }")(),
  // The panel as it reads, page by page, opened if it is closed.
  panel: async (_, h) => {
    const flat = node => (node?.innerText ?? '').replace(/\s+/g, ' ').trim();
    if (!h.pane()) (await h.until('AskerDo button', () => h.query('[data-askerdo-toggle]'), 10000)).click();
    const pane = await h.until('panel', () => h.pane(), 10000), pages = {};
    const names = () => [...pane.querySelectorAll('[role=tab]')].map(n => n.getAttribute('aria-label'));
    await h.until('panel text', () => flat(pane), 5000);
    if (!names().length) return { panel: flat(pane) };
    for (const name of names()) {
      [...pane.querySelectorAll('[role=tab]')].find(n => n.getAttribute('aria-label') === name)?.click();
      await new Promise(done => setTimeout(done, 400));
      pages[name] = flat(pane);
    }
    return pages;
  },
  shut: async (_, h) => { if (h.pane()) h.query('[data-askerdo-toggle]').click(); },
  // The band's setting decides whether one press sends or Send follows. Another answer already saved ends it.
  answer: async ({ pick, ms = 8000 }, h) => {
    (await h.until('an answer button in the band', () => h.query('[data-askerdo-line-answer="' + pick + '"]'), ms)).click();
    await h.until('Send in the band', () => h.query('[data-askerdo-line-send]'), 1500).then(button => button.click(), () => {});
  },
  focus: async ({ box }, h) => { const field = await h.until('message box', () => h.query(box), 20000); field.focus(); await h.settle(); },
  submit: async (_, h) => { (await h.until('send button', () => [...document.querySelectorAll('button')].find(n => /^(Submit|Queue|Steer) message$/.test(n.getAttribute('aria-label') ?? '') && !n.disabled), 10000)).click(); },
  // The message box as it reads, and whether a message can go.
  composer: async ({ box }, h) => ({ text: (h.query(box)?.innerText ?? '').trim(),
    buttons: [...document.querySelectorAll('button')].filter(n => /message$/.test(n.getAttribute('aria-label') ?? '')).map(n => n.getAttribute('aria-label') + (n.disabled ? ' (off)' : '')) }),
  // How often a page met the Mac, and the system it takes itself to run on.
  mac: async () => ({ ...window.askerdoMac, platform: navigator.platform }),
  body: async () => document.body.innerText.replace(/\s+/g, ' '),
  // Everything this window says until it is read back: how long the band went without the track, each notice by how long
  // it stood, and any chore it gave the user.
  guard: async ({ track }) => {
    const seen = window.askerdoSeen = { gap: 0, asks: [], notices: {} }, flat = node => (node?.innerText ?? '').replace(/\s+/g, ' ').trim();
    const chore = /\bpair (it|this|again)|paired again|pairing link|reconnect (this|to)|not connected to a board|pick (it|this|the track) (back )?up|connection ended|another session holds/i;
    let last = performance.now(), gone = 0;
    clearInterval(window.askerdoGuard);
    window.askerdoGuard = setInterval(() => {
      const now = performance.now(), step = now - last;
      last = now;
      gone = flat(document.querySelector('[data-askerdo-strip]')).includes(track) ? 0 : gone + step;
      seen.gap = Math.max(seen.gap, Math.round(gone));
      for (const node of document.querySelectorAll('[data-askerdo-line-notice], [data-askerdo-line] [role=alert]')) seen.notices[flat(node)] = Math.round((seen.notices[flat(node)] ?? 0) + step);
      const ask = chore.exec(document.body.innerText)?.[0];
      if (ask && !seen.asks.includes(ask)) seen.asks.push(ask);
    }, 50);
  },
  guarded: async () => { clearInterval(window.askerdoGuard); return window.askerdoSeen; },
  // A question's card in the reply, as it reads now.
  card: async ({ id }) => [...document.querySelectorAll('[data-askerdo-board-question="' + id + '"]')].filter(n => n.getClientRects().length && !n.closest('aside'))
    .map(n => n.innerText.replace(/\s+/g, ' ').trim()).join(' | '),
  // Words started on that card and not sent.
  jot: async ({ id, words }, h) => {
    const field = await h.until('note field', () => [...document.querySelectorAll('[data-askerdo-card-place="chat"][data-askerdo-board-question="' + id + '"] textarea')].find(n => n.getClientRects().length), 15000);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, words);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await h.settle();
  },
  // The panel's own state on this device: whether it is open, where it stands, how wide and how large.
  stands: async (_, h) => {
    const pane = h.pane();
    return pane ? { open: true, tab: pane.querySelector('[role=tab][aria-selected=true]')?.getAttribute('aria-label') ?? '', width: Math.round(pane.getBoundingClientRect().width), zoom: localStorage.getItem('askerdo.panel.zoom') } : { open: false };
  },
  widen: async (_, h) => {
    const edge = await h.until('the edge of the panel', () => document.querySelector('[role=separator][aria-valuenow]'), 5000);
    for (let i = 0; i < 3; i++) { edge.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); await h.settle(); }
  },
  enlarge: async (_, h) => { h.pane().dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -120, bubbles: true, cancelable: true })); await h.settle(); },
};

// B's network: everything B has of A and of the board goes through here, so it can be lost and come back.
async function relay(url) {
  const to = Number(new URL(url).port), open = new Set();
  const server = createServer(socket => {
    const far = connect(to, '127.0.0.1');
    for (const [one, other] of [[socket, far], [far, socket]]) {
      open.add(one);
      one.on('error', () => {}).on('close', () => { open.delete(one); other.destroy(); }).pipe(other);
    }
  });
  const listen = port => new Promise((yes, no) => server.once('error', no).listen(port, '127.0.0.1', yes));
  await listen(0);
  const { port } = server.address(), here = new URL(url);
  here.port = port;
  const cut = async () => { const closed = new Promise(done => server.close(done)); for (const one of open) one.destroy(); await closed; };
  return { url: here.href, origin: here.origin, cut, mend: () => listen(port), close: () => server.listening ? cut() : undefined };
}

// `windows` false opens no client, for what the local servers answer by themselves.
export async function withTwoMachines(run, { windows = true } = {}) {
  const electron = process.argv[3], code = await sources(false);
  // Each copy of the fixture reads its checkout as it loads. B may run another T3 than A.
  const first = await import('./saved-smoke.mjs'), mine = process.argv[2];
  if (process.env.ASKERDO_OTHER_T3) process.argv[2] = process.env.ASKERDO_OTHER_T3;
  const second = await import('./saved-smoke.mjs?pc=b').finally(() => { process.argv[2] = mine; });
  let inner;
  try {
    // Both start side by side. B's stays up until A's work is done.
    const done = Promise.withResolvers(), other = Promise.withResolvers();
    const b = second.withReplay(async fixture => { other.resolve(fixture); await done.promise; }, scenario);
    b.catch(other.reject);
    try {
      await first.withReplay(async fixture => { inner = await exercise(fixture, await other.promise, code, electron, run, windows); }, scenario);
    } finally { done.resolve(); await b; }
    return inner;
  } finally { code.clean(); }
}

async function exercise(A, B, code, electron, run, withWindows) {
  const { createGuidedBoardReader, createOwnerReader } = code;
  const { threadId, project } = A, client = pc => ({ dist: process.env.ASKERDO_WEB_DIST ?? join(pc.web, 'dist'), source: resolve(pc.web, '../..') });
  const issue = async (pc, ...scopes) => (await pc.cli(['auth', 'session', 'issue', ...scopes.flatMap(s => ['--scope', s]), '--ttl', '30m', '--token-only'])).trim();
  for (const pc of [A, B]) {
    const git = (...args) => execFileSync('git', args, { cwd: pc.project, windowsHide: true, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    writeFileSync(join(pc.project, 'a.txt'), 'one\n');
    git('add', 'a.txt');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', 'commit', '-qm', 'First');
  }
  // One board. Each PC joined it by itself, so its writes carry its own name.
  let board = await startBoard({ device: 'pc-a' });
  const { code: invite } = await boardJoinCode('pc-b', { url: board.url, token: board.token });
  const joined = await boardJoin(board.url, invite, 'pc-b');
  const call = (name, input, actor) => boardCall(name, input, { ...actor, env: { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token }, direct: true });

  const access = { environmentId: A.environmentId, threadId, url: A.origin, token: await issue(A, 'orchestration:read') };
  const session = ownerOf(threadId), by = { session };
  const ws = await call('createRecord', { kind: 'workstream', name: 'Examples', description: 'Synthetic', projects: [project.replaceAll('\\', '/')] });
  const track = await call('newTrack', { workstream: ws.id, name: 'Print the poster', session }, by);
  const tasks = [];
  for (const name of ['Proof the cover', 'Trim the edges']) tasks.push(await call('createRecord', { track: track.key, name, description: 'Synthetic' }, by));
  await call('taskUpdate', { id: tasks[0].id, inHand: true }, by);

  const links = { t3: await relay(A.origin), board: await relay(board.url) };
  const servers = { A: await askerdoPc({ ...A, base: join(A.home, 'base') }, { url: board.url, token: board.token }), B: await askerdoPc({ ...B, base: join(B.home, 'base') }, { url: links.board.url, token: joined.token }) };

  // A's T3 reader, run here where A's installed helper would run it. It tells A's local server what only T3 knows.
  let host, stopReader;
  const openHelper = async () => {
    const stop = new AbortController(), first = Promise.withResolvers();
    const over = followThread({ board: { call, boardOrigin: board.url, localServer: servers.A.t3 }, selection: { environmentId: A.environmentId, threadId }, signal: stop.signal,
      directory: servers.A.files, handoffDir: join(A.home, 'kept'), read: createGuidedBoardReader(access), readOwner: createOwnerReader(access), log: () => {}, times: { offline: 1000, look: 500 },
      opened: now => { host = now; first.resolve(); } });
    over.catch(first.reject);
    stopReader = async () => { host = undefined; stop.abort(); await over.catch(() => {}); };
    await first.promise;
  };
  const closeHelper = async () => { await stopReader?.(); stopReader = undefined; };

  // B's saved connection to A, as T3 stores one after a pairing link: the standard client permissions.
  const signIn = await issue(A), id = 'bearer:' + A.environmentId + ':' + links.t3.origin;
  const catalog = JSON.stringify({ schemaVersion: 1,
    targets: [{ _tag: 'BearerConnectionTarget', environmentId: A.environmentId, label: 'PC A', connectionId: id }],
    profiles: [{ _tag: 'BearerConnectionProfile', connectionId: id, environmentId: A.environmentId, label: 'PC A', httpBaseUrl: links.t3.origin + '/', wsBaseUrl: links.t3.origin.replace('http:', 'ws:') + '/' }],
    credentials: [{ connectionId: id, credential: { _tag: 'BearerConnectionCredential', token: signIn } }],
    remoteDpopTokens: [], disabledEnvironmentIds: [], pinnedEnvironmentIds: [] });
  const windows = {}, mac = { A, B }[process.env.ASKERDO_MAC];
  const dress = pc => preload(mac && { own: mac === pc, home: mac.home, at: mac === A ? [A.origin, links.t3.origin] : [B.origin] });
  const routes = ['/question', '/record', '/settings-map', '/activity', '/since-look', '/queue'];
  const open = {
    A: async () => {
      windows.A = await openDesktop(A, { threadId, ...client(A), token: await issue(A), port: 'any', life: 1200000, name: 'a', electron, steps: person, routes,
        extend: { preload: dress(A), shell: '(' + shell + ')' } });
      await windows.A.tell({ catalog: 'null' });
    },
    B: async () => {
      windows.B = await openDesktop(B, { threadId, at: A.environmentId, peers: [links.t3.origin], ...client(B), token: await issue(B), port: 'any', life: 1200000, name: 'b', electron, steps: person, routes,
        extend: { preload: dress(B), shell: '(' + shell + ')' } });
      await windows.B.tell({ catalog });
    },
  };

  // What each PC's window can do without a page: read a file through its T3, and call its own local server with the
  // key it finds there. A refused key is read again, as the panel does.
  const T3 = pc => pc.origin.replace('http:', 'ws:') + '/ws?orchestrationProtocol=2', signIns = { A: await issue(A), B: await issue(B) }, keys = {};
  const file = async (from, path) => { const f = await wire(...(from === 'A' ? [T3(A), signIn] : [T3(B), signIns.B]), 'projects.readFile', { cwd: (from === 'A' ? A : B).project, relativePath: path, allowMissing: true });
    return f.exists === false ? null : JSON.parse(f.contents); };
  const knock = async ({ port, key: secret }, route, body) => {
    const r = await fetch('http://127.0.0.1:' + port + '/t3/' + route, { method: 'POST', headers: { origin: 't3code://app', authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, thread: threadId, environment: A.environmentId, ...body }), signal: AbortSignal.timeout(15000) });
    return { status: r.status, ...await r.json() };
  };
  const ask = async (pc, route, body) => {
    for (let i = 0; ; i++) {
      keys[pc] ??= await file(pc, '~/.askerdo/t3/panel.json');
      const r = await knock(keys[pc], route, body).catch(error => { if (i) throw error; return { status: 403 }; });
      if (r.ok || (r.status !== 403 && i <= 1) || i) return r.ok ? r.result : { failed: r.status, error: r.error };
      delete keys[pc];
    }
  };

  const thread = () => wire(A.origin.replace('http:', 'ws:') + '/ws?orchestrationProtocol=2', access.token, 'orchestration.getThreadProjection', { threadId, fields: ['runs', 'messages'] });
  const said = async (role = 'user') => (await thread()).messages.filter(m => m.role === role).map(m => m.text);
  const idle = async () => !(await thread()).runs.some(r => ['queued', 'preparing', 'starting', 'running', 'waiting'].includes(r.status));
  async function until(what, check, ms = 15000) {
    for (const end = Date.now() + ms; ; await pause(200)) {
      const value = await check();
      if (value) return value;
      if (Date.now() > end) throw new Error('Missing ' + what);
    }
  }
  const script = [], plays = row => { script.unshift(row); writeFileSync(join(A.home, 'fixture', 'script.json'), JSON.stringify(script)); };
  const send = async (pc, words) => {
    await windows[pc].step('focus', { box });
    await windows[pc].tell({ type: words });
    await windows[pc].step('submit');
    await until('the message on A: ' + words, async () => (await said()).some(t => t.includes(words)));
  };
  // The message a window of B puts in A's chat, by B's sign-in to A. The same command id is the same message.
  const post = (text, id = crypto.randomUUID()) => wire(T3(A), signIn, 'orchestration.dispatchCommand', { type: 'message.dispatch', commandId: id, messageId: id, threadId, createdBy: 'user', creationSource: 'web',
    text, attachments: [], dispatchMode: { type: 'queue_after_active' } });
  const closeBoard = () => board.close(), openBoard = async () => { board = await startBoard({ db: board.db, device: 'again', port: Number(new URL(board.url).port) }); };
  let n = 0;
  // The chat asks on its track, then tells it in the reply to a message typed on B.
  async function question(from = 'window') {
    const name = 'Sheets ' + ++n, fields = { blocking: false, kind: 'choice', because: 'It hides fingerprints.', pick: 'a', name, ask: 'Which sheets suit poster ' + n + '?', options };
    const q = await call('register', { ...fields, track: track.key, projectRepo: 'fixture', projectDir: project, session }, by);
    const words = 'What is open about poster ' + n + '?';
    plays({ when: words, say: tellBlock({ ...fields, id: q.id }) });
    await (from === 'window' ? send('B', words) : post(words));
    await until('the telling', async () => (await said('assistant')).some(t => t.includes(name)));
    await until('the turn', idle);
    await host?.refresh().catch(() => {});
    // An answer counts only for a question that was there when it was sent.
    await pause(1100);
    return { ...q, name, ask: fields.ask, letter: pick => q.id.slice(1) + pick };
  }
  async function pictures(folder, name) {
    if (!folder) return;
    mkdirSync(folder, { recursive: true });
    for (const [pc, window] of Object.entries(windows)) writeFileSync(join(resolve(folder), name + '-' + pc + '.png'), Buffer.from(await window.tell({ width: 1360, height: 880 }), 'base64'));
  }
  try {
    await Promise.all([servers.A.start(), servers.B.start()]);
    await openHelper();
    const opened = await Promise.allSettled(withWindows ? [open.A(), open.B()] : []);
    for (const { reason } of opened) if (reason) throw reason;
    await Promise.all(Object.values(windows).map(w => w.step('ready', { box })));
    return await run({ A, B, call, track, tasks, access, signIn, issue, windows, servers, closeHelper, openHelper, refresh: () => host?.refresh(), closeBoard, openBoard,
      lose: () => Promise.all(Object.values(links).map(l => l.cut())), regain: () => Promise.all(Object.values(links).map(l => l.mend())),
      panel: ask, knock, file, post, said, idle, until, send, ask: question, pictures });
  } finally {
    await Promise.allSettled(Object.values(windows).map(w => w.close()));
    await closeHelper().catch(() => {});
    await Promise.allSettled(Object.values(servers).map(s => s.stop()));
    await Promise.allSettled(Object.values(links).map(l => l.close()));
    await Promise.resolve(board.close()).catch(() => {});
    board.db.close();
  }
}
