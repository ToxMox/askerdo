// Shared by the desktop renderer replays: pinned T3 server and production client in a
// disposable, hidden Electron 44.10.1 driven step by step, with the companion, readers and board
// verbs from the checkout or from verified private copies of the installed board package and frontend.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativeDigest, verifyNative } from '../release/native.mjs';
import { distribution } from '../release/store.mjs';
import { readReceipt } from '../release/live.mjs';
import { watchedPins } from '../release/support-release.mjs';
import { replaySource } from './replay-source.mjs';
import { desktopPolicies } from './desktop-policies.mjs';

// Copy only the selected build out of the watched folder, which also keeps every earlier
// chunk. The build's names come from its bundle manifest and the text of its own files. The
// copy must hash to the receipt's selected digest, so a missing, extra or changed file fails.
export function activeFrontend(parent, dist, expectedRelease) {
  const root = join(parent, 'AskerDo-T3-Development');
  const direct = path => {
    if (realpathSync.native(path) !== resolve(path)) throw new Error('Refusing a redirected frontend entry');
    return path;
  };
  const stamp = () => readFileSync(direct(join(root, 'installed.json')), 'utf8');
  const before = stamp();
  const receipt = readReceipt(before);
  if (receipt.release !== expectedRelease) throw new Error('The installed frontend needs its matching replay server');
  const from = join(root, receipt.folder);
  const retained = new Set(readdirSync(direct(join(from, 'assets')), { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name));
  const names = new Set();
  const shell = folder => {
    for (const entry of readdirSync(direct(join(from, folder)), { withFileTypes: true })) {
      const name = folder ? folder + '/' + entry.name : entry.name;
      if (name === 'assets') continue;
      if (entry.isDirectory()) shell(name); else names.add(name);
    }
  };
  shell('');
  for (const row of Object.values(JSON.parse(readFileSync(direct(join(from, '.vite/manifest.json')), 'utf8'))))
    for (const name of [row.file, ...(row.css ?? []), ...(row.assets ?? [])]) names.add(name);
  for (const name of names) {
    if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) || name.split('/').includes('..') || !lstatSync(join(from, name)).isFile())
      throw new Error('Unexpected frontend file name');
    const bytes = readFileSync(direct(join(from, name)));
    mkdirSync(dirname(join(dist, name)), { recursive: true });
    writeFileSync(join(dist, name), bytes, { flag: 'wx' });
    if (/\.(?:js|css|html|json|webmanifest)$/.test(name) && name !== '.vite/manifest.json')
      for (const [word] of bytes.toString().matchAll(/[\w.-]+\.[a-z0-9]+/gi)) if (retained.has(word)) names.add('assets/' + word);
    if (name.startsWith('assets/') && retained.has(name.slice(7) + '.map')) names.add(name + '.map');
  }
  assert.equal(distribution(dist, undefined, undefined, null, receipt.release), receipt.selected, 'Private frontend copy differs');
  assert.equal(stamp(), before, 'The installed frontend changed during the copy');
  return { root, selected: receipt.selected, files: names.size };
}

// The companion, readers and board verbs, from the checkout or from a verified copy of the
// installed board package. The web build is the mounted checkout's or the installed frontend.
export async function sources(installed) {
  let copy, root = new URL('../../../', import.meta.url), dist = null, label = { companion: 'checkout', frontend: 'checkout' };
  if (installed) {
    const board = nativeDigest('board');
    const expectedRelease = replaySource(process.argv[2]).release;
    copy = mkdtempSync(join(tmpdir(), 'askerdo-renderer-installed-'));
    try {
      dist = join(copy, 'frontend');
      mkdirSync(dist);
      const { root: store, selected, files } = activeFrontend(process.env.LOCALAPPDATA, dist, expectedRelease);
      assert.equal(watchedPins(dist).board, board, 'The installed frontend expects another board package');
      cpSync(join(store, 'native', board), join(copy, 'native', board), { recursive: true });
      const pkg = verifyNative(join(copy, 'native'), 'board', board);
      root = pathToFileURL(join(pkg.path, 'host') + '/');
      label = { companion: board.slice(0, 8), executable: pkg.sha256.slice(0, 8), frontend: selected.slice(0, 8), files };
    } catch (error) {
      rmSync(copy, { recursive: true, force: true, maxRetries: 6 });
      throw error;
    }
  }
  const load = name => import(new URL(name, root).href);
  const [{ openDb }, { migrate }, { runVerb }, { goFrees }, { openCompanion }, { sessionFor }, reader, { observeDesktop }, { BoardCallError }] =
    await Promise.all(['server/db.mjs', 'server/migrate.mjs', 'server/verbs/index.mjs', 'server/verbs/questions.mjs',
      'integration/t3/companion.mjs', 'integration/t3/identity.mjs', 'integration/t3/rpc/reader.mjs', 'integration/t3/host.mjs', 'lib/board-call.mjs'].map(load));
  const freshBoard = () => { const db = openDb(':memory:'); migrate(db); return db; };
  return { freshBoard, runVerb, goFrees, openCompanion, sessionFor, observeDesktop, BoardCallError, ...reader, dist, label,
    clean: () => copy && rmSync(copy, { recursive: true, force: true, maxRetries: 6 }) };
}

// The same isolated preload as the paired replay: the disposable server's bootstrap only.
function isolatedPreload(origin, environmentId, currentVersion, extend) {
  if (!process.isMainFrame || location.origin !== 't3code://app') return;
  const { contextBridge, ipcRenderer } = require('electron');
  const listen = () => () => {};
  const noop = async () => {};
  const disabled = async () => false;
  const empty = async () => [];
  contextBridge.exposeInMainWorld('desktopBridge', {
    getLocalEnvironmentEnabled: () => true, getHostEnvironmentId: async () => environmentId,
    getLocalEnvironmentBootstraps: () => [{ id: 'primary', label: 'Test', httpBaseUrl: origin,
      wsBaseUrl: origin.replace('http:', 'ws:') }],
    getLocalEnvironmentBearerToken: () => ipcRenderer.invoke('replay-session'),
    getConnectionCatalog: async () => null, setConnectionCatalog: async () => true,
    getClientPlatform: () => 'win32', getPreferredSystemLanguages: () => ['en-US'], getSystemLocale: () => 'en-US',
    getAppBranding: () => null, isCustomFrontend: () => true, getRelayTelemetryEnabled: () => false,
    getClientSettings: async () => ({}), setClientSettings: noop, getDatabaseMigrationProgress: async () => null,
    getWindowZoomFactor: () => 1, getWindowFullscreenState: () => false, getPrimaryPasteEnabled: () => false,
    getWslState: async () => ({ enabled: false, available: false, distro: null, distros: [], wslOnly: false, preflightError: null }),
    getUpdateState: async () => ({ enabled: false, status: 'disabled', channel: currentVersion.includes('-nightly.') ? 'nightly' : 'stable', currentVersion,
      releaseNotes: [], omittedReleaseCount: 0, availableVersion: null, downloadedVersion: null }),
    getSnapShotState: async () => null, listPendingSnapShots: empty, setSnapShotShortcutSuppressed: noop,
    onWindowFullscreenStateChange: listen, onMenuAction: listen, onQuitShortcut: listen, onUpdateState: listen,
    onTrackpadScrollBegin: listen, onTrackpadScrollEnd: listen, onNotificationBadgeClear: listen,
    onSnapShotEvent: listen, onSshPasswordPrompt: listen, onSshPasswordPromptSettled: listen,
    revealWindow: noop, setNotificationBadge: noop, setTheme: noop, pasteAsText: disabled, openExternal: disabled,
    ...extend?.({ contextBridge, ipcRenderer }),
  });
}

// Hidden window driven step by step by the parent over IPC. Only fixed scripts from
// this file run in the renderer; replies carry their results and request counts.
function steppedDesktop(config, permissions, extend) {
  const fs = require('node:fs');
  const { extname, join } = require('node:path');
  const { app, BrowserWindow, ipcMain, protocol } = Electron;
  const token = process.env.ASKERDO_REPLAY_SESSION;
  delete process.env.ASKERDO_REPLAY_SESSION;
  const { origin, route, dist, routes } = config;
  // A helper that starts again takes a new port, so a long run allows every one but T3's own.
  const broker = url => config.anyPort ? url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.origin !== origin : config.brokers.includes(url.origin);
  const sent = { reads: 0, acts: 0 };
  const quit = code => { try { process.send({ exit: code }); } catch {} app.exit(code); };
  process.on('uncaughtException', () => quit(1));
  process.on('unhandledRejection', () => quit(1));
  for (const name of ['appData', 'userData', 'sessionData', 'logs', 'crashDumps'])
    app.setPath(name, join(__dirname, name));
  app.commandLine.appendSwitch('disable-background-networking');
  registerDesktopSchemePrivilegesSync();
  app.whenReady().then(async () => {
    if (process.versions.electron !== '44.10.1' || !token) throw new Error();
    const csp = makeDesktopContentSecurityPolicy({ scheme: DESKTOP_PRODUCTION_SCHEME });
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
      '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
      '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.json': 'application/json' };
    protocol.handle(DESKTOP_PRODUCTION_SCHEME, request => {
      const url = new URL(request.url);
      if (url.host !== 'app' || request.method !== 'GET') return new Response(null, { status: 403 });
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const type = mime[extname(file)];
      if (!type || !/^(?:assets\/)?[\w.-]+$/.test(file)) return new Response(null, { status: 404 });
      const path = join(dist, file);
      if (!fs.lstatSync(path, { throwIfNoEntry: false })?.isFile()) return new Response(null, { status: 404 });
      return new Response(fs.readFileSync(path), { headers: {
        'Content-Type': type, 'Content-Security-Policy': csp, 'Cache-Control': 'no-store' } });
    });
    const window = new BrowserWindow({ width: 1360, height: 920, show: false, webPreferences: {
      preload: join(__dirname, 'preload.cjs'), sandbox: true, webSecurity: true,
      contextIsolation: true, nodeIntegration: false, spellcheck: false,
    } });
    permissions(window);
    const wc = window.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    const more = extend?.({ Electron, window, config });
    wc.on('will-navigate', event => event.preventDefault());
    ipcMain.handle('replay-session', event => {
      if (event.sender !== wc || event.senderFrame !== wc.mainFrame ||
          !event.senderFrame.url.startsWith('t3code://app/')) throw new Error();
      return token;
    });
    const { installMainWindowRemoteRequestHeaderPolicy } = require('./headers.cjs');
    installMainWindowRemoteRequestHeaderPolicy(wc.session, {
      desktopOrigin: 't3code://app', mainWebContentsId: wc.id, isDevelopment: false,
    });
    wc.session.webRequest.onBeforeRequest(({ url: raw }, done) => {
      const url = new URL(raw);
      const client = url.protocol === 't3code:' && url.host === 'app';
      const replay = [origin, ...config.peers].some(one => url.origin === one || url.origin === one.replace('http:', 'ws:'));
      const actions = broker(url) && (config.anyPort || routes.includes(url.pathname));
      // A check can hold the panel's reads back, as a busy PC does, and let them go.
      const pass = () => url.pathname === '/t3/read' && Date.now() < (window.holdReads ?? 0) ? setTimeout(pass, 50) : done({ cancel: !(client || replay || actions) });
      pass();
    });
    wc.session.webRequest.onSendHeaders(details => {
      const url = new URL(details.url);
      if (details.method !== 'POST' || !broker(url)) return;
      if (url.pathname === '/t3/read') sent.reads++;
      // Every press on a question card. Not the later word that T3 took its message.
      if (/^\/t3\/(answer|change|snooze|drop|undo)$/.test(url.pathname)) sent.acts++;
    });
    process.on('message', async ({ id, code, view, tell }) => {
      if (code === null) { window.destroy(); return quit(0); }
      try { process.send({ id, value: tell ? await more.tell(tell) : await (view ? more.view(view) : wc).executeJavaScript(code), sent }); }
      catch (error) { process.send({ id, error: String(error?.message ?? error).slice(0, 160), sent }); }
    });
    await window.loadURL('t3code://app/#/' + route);
    if (window.isVisible()) throw new Error();
    process.send({ ready: true });
  }).catch(() => quit(1));
}

// Shared by every renderer step: fixed selectors over the mounted pane only.
export const helpers = `
  const query = selector => document.querySelector(selector);
  const until = async (label, check, timeout = 16000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const match = check(); if (match) return match; await new Promise(r => setTimeout(r, 40)); }
    throw new Error('Missing ' + label);
  };
  const pane = () => query('aside[aria-label="AskerDo"]');
  const row = id => pane()?.querySelector('[data-askerdo-board-question="' + id + '"]');
  const named = (container, test) => [...container.querySelectorAll('button')].find(node =>
    node.getClientRects().length && test((node.getAttribute('aria-label') || node.textContent).replace(/\\s+/g, ' ').trim()));
  const settle = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  // One question as the reader sees it: open with its answers, or settled with what became of it.
  const card = id => {
    const r = row(id);
    if (!r) return { present: false };
    if (r.hasAttribute('data-askerdo-settled')) return { present: false, settled: r.innerText };
    const send = r.querySelector('[data-askerdo-send]');
    return { present: true, visible: !!r.getClientRects().length, text: r.innerText,
      options: [...r.querySelectorAll('[data-askerdo-option]')].map(o => o.dataset.askerdoOption),
      picked: r.querySelector('[data-askerdo-option][aria-pressed="true"]')?.dataset.askerdoOption ?? null,
      send: !send ? 'none' : send.disabled || send.getAttribute('aria-disabled') === 'true' ? 'disabled' : 'enabled' };
  };`;

export const steps = {
  open: async (_, h) => {
    const strip = await h.until('composer strip', () => h.query('[data-askerdo-strip]'), 40000);
    if (!h.pane()) strip.querySelector('[data-askerdo-toggle]').click();
    const pane = await h.until('pane', () => h.pane());
    return (await h.until('paired connection', () => pane.querySelector('[data-askerdo-connection="paired"]'), 30000)).dataset.askerdoConnection;
  },
  // One of the four views. A page such as Help covers the tabs until its way back is pressed.
  view: async ({ name }, h) => {
    const tab = () => [...h.pane().querySelectorAll('[role=tab]')].find(n => n.getAttribute('aria-label') === name);
    if (!tab()) (await h.until('way back', () => h.named(h.pane(), t => t.startsWith('Back to ')))).click();
    (await h.until(name + ' tab', tab)).click();
    await h.until(name, () => tab()?.getAttribute('aria-selected') === 'true');
    await h.settle();
    return name;
  },
  // Handoff or Help, which cover the tabs. The narrow header keeps them in a menu.
  page: async ({ name }, h) => {
    const region = () => [...h.pane().querySelectorAll('section[aria-label="' + name + '"]')].find(n => n.getClientRects().length);
    if (region()) return;
    const button = h.pane().querySelector('[data-askerdo-page="' + name.toLowerCase() + '"]');
    if (button?.getClientRects().length) button.click();
    else {
      (await h.until('More', () => h.named(h.pane(), t => t === 'More'))).click();
      (await h.until(name + ' in the menu', () => [...document.querySelectorAll('[role=menuitem]')].find(n => n.textContent.trim() === name))).click();
    }
    await h.until(name + ' page', region);
  },
  // A long list keeps a question on one line until it is pressed.
  show: async ({ id }, h) => {
    const shown = () => h.row(id)?.getClientRects().length;
    if (!shown()) await steps.view({ name: 'Questions' }, h);
    const line = () => h.pane().querySelector('[data-askerdo-question-row="' + id + '"] > button[aria-expanded="false"]');
    await h.until('question ' + id, () => shown() || line(), 30000);
    if (!shown()) line().click();
    await h.until('card ' + id, shown);
    return h.card(id);
  },
  press: async ({ id, pick }, h) => {
    (await h.until(id + pick, () => h.row(id)?.querySelector('[data-askerdo-option="' + pick + '"]:not(:disabled)'))).click();
    await h.settle();
    return h.card(id);
  },
  note: async ({ id, value }, h) => {
    const field = await h.until('note for ' + id, () => h.row(id)?.querySelector('textarea'));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await h.settle();
    return field.value;
  },
  save: async ({ id }, h) => {
    (await h.until('send ' + id, () => h.row(id)?.querySelector('[data-askerdo-send]'))).click();
    await h.settle();
    return h.card(id);
  },
  // Answered, put aside or withdrawn. A press here leaves its receipt where the question stood.
  gone: async ({ id, timeout }, h) => {
    await h.until('retired ' + id, () => { const c = h.card(id); return !c.present && !/^Saving$/m.test(c.settled ?? ''); }, timeout);
    return h.card(id);
  },
  // Kept on the card, to go out with the other held answers in one message.
  hold: async ({ id }, h) => {
    (await h.until('hold ' + id, () => h.row(id) && h.named(h.row(id), t => t === 'Queue answer'))).click();
    await h.until('held ' + id, () => h.named(h.row(id), t => t === 'Unqueue'));
  },
  together: async ({ count }, h) => {
    const bar = await h.until(count + ' held answers', () => h.pane().querySelector('[data-askerdo-held="' + count + '"]'));
    h.named(bar, t => t.startsWith('Send')).click();
    await h.settle();
  },
  // Reopens an answer from its receipt, or from the Answered list once the board lists it there.
  change: async ({ id }, h) => {
    await steps.view({ name: 'Questions' }, h);
    const button = () => {
      const row = h.row(id);
      if (row) return h.named(row, t => t === 'Change');
      const list = h.pane().querySelector('[data-askerdo-target="answered"][aria-expanded="false"]');
      if (list) list.click(); else h.pane().querySelector('[data-askerdo-question-row="' + id + '"] > button[aria-expanded="false"]')?.click();
    };
    (await h.until('change ' + id, button, 20000)).click();
    await h.until('open answer ' + id, () => h.card(id).present);
    return h.card(id);
  },
  // Snooze on the card, then one of its times. It leaves a receipt with the way back.
  snooze: async ({ id, task }, h) => {
    (await h.until('snooze', () => h.named(h.row(id), t => t === 'Snooze'))).click();
    const menu = await h.until('snooze times', () => h.row(id).querySelector('[data-askerdo-snooze]'));
    if (task) {
      const field = menu.querySelector('select');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(field, task);
      field.dispatchEvent(new Event('change', { bubbles: true }));
    } else h.named(menu, t => t === 'Tomorrow').click();
    await h.settle();
  },
  wake: async ({ id }, h) => {
    await steps.view({ name: 'Questions' }, h);
    // Once the board lists it, a sleeping question is one line under Asleep until it is opened.
    const button = () => {
      h.pane().querySelector('[data-askerdo-question-row="' + id + '"] > button[aria-expanded="false"]')?.click();
      return h.row(id) && h.named(h.row(id), t => t === 'Wake it now');
    };
    (await h.until('wake ' + id, button, 20000)).click();
    await h.until('woken ' + id, () => h.card(id).present, 20000);
  },
  // Snapshot only, without waiting.
  peek: async ({ id }, h) => h.card(id),
};

// What every connected chat's page asks its companion for. A replay names the rest it allows.
const panelRoutes = ['/panel', '/project', '/project-act', '/answer', '/confirm', '/visibility'];
// extend adds to the private shell only: preload returns more bridge entries, and shell gets the
// main process and returns view(name), the contents a step runs in, and tell(value).
// port is the helper's, a list of them where a replay opens several chats, or 'any'. life is how long the window may run.
// peers are the other private T3 servers this window may reach, and at is the environment of a chat on one of them.
export async function openDesktop({ home, origin, environmentId }, { threadId, dist, token, port, name, electron: binary, steps: own = steps,
  routes = [], extend = {}, life = 240000, peers = [], at = environmentId, source = process.argv[2] }) {
  const root = join(home, 'electron-' + name);
  const file = name => join(root, name);
  mkdirSync(root, { mode: 0o700 });
  for (const name of ['appData', 'userData', 'sessionData', 'logs', 'crashDumps', 'local', 'tmp']) mkdirSync(file(name));
  const { policy, permission, headers } = await desktopPolicies();
  const config = { origin, anyPort: port === 'any', brokers: port === 'any' ? [] : [port].flat().map(one => 'http://127.0.0.1:' + one), dist, routes: [...panelRoutes, ...routes], peers,
    route: encodeURIComponent(at) + '/' + encodeURIComponent(threadId) };
  writeFileSync(file('headers.cjs'), headers);
  const args = [origin, environmentId, replaySource(source).release.slice(1)];
  writeFileSync(file('preload.cjs'), '(' + isolatedPreload + ')(' + [...args.map(a => JSON.stringify(a)), extend.preload].join() + ');');
  writeFileSync(file('main.cjs'), ["const Electron = require('electron');", policy,
    '(' + steppedDesktop + ')(' + JSON.stringify(config) + ', function(window) { ' + permission + ' }, ' + extend.shell + ');'].join('\n'));
  const electron = spawn(resolve(binary), ['--user-data-dir=' + file('userData'), file('main.cjs')], {
    windowsHide: true, cwd: root, timeout: life, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: { SystemRoot: process.env.SystemRoot, USERPROFILE: root, HOME: root, LOCALAPPDATA: file('local'),
      APPDATA: file('appData'), TEMP: file('tmp'), TMP: file('tmp'), ASKERDO_REPLAY_SESSION: token },
  });
  const closed = new Promise(done => electron.once('close', done));
  const pending = new Map();
  let next = 0, sent = { reads: 0, acts: 0 };
  const ready = new Promise((yes, no) => {
    electron.on('message', message => {
      if (message.ready) return yes();
      if ('exit' in message) return no(new Error('Electron exited ' + message.exit));
      sent = message.sent;
      const call = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) call?.no(new Error(message.error)); else call?.yes(message.value);
    });
    electron.once('close', () => no(new Error('Electron closed')));
  });
  await ready;
  const send = message => new Promise((yes, no) => {
    const id = ++next;
    pending.set(id, { yes, no });
    electron.send({ id, ...message });
  });
  const step = (name, args = {}, view) => send({ view, code: '(async args => {' + helpers + '\nconst h = { query, until, pane, row, named, card, settle };\n' +
      'const steps = { view: ' + steps.view + ', page: ' + steps.page + ' };\nreturn await (' + own[name] + ')(args, h); })(' + JSON.stringify(args) + ')' });
  return { step, tell: value => send({ tell: value }), sent: () => ({ ...sent }),
    async close() { if (electron.connected) electron.send({ code: null }); await closed; } };
}
