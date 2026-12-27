// The production web client on a private T3 server, for the replays that import it. The default uses T3's ACP
// fixture: no installed session and no real model.
import { execFile, spawn } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, SourceMap } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { replaySource } from './replay-source.mjs';

if (process.version !== 'v26.14.0' || !process.argv[2]) throw new Error('Use the pinned Node and disposable checkout');
const source = realpathSync(process.argv[2]);
const cwd = join(source, 'apps/server');
const web = join(source, 'apps/web');
const assets = join(web, 'dist/assets');
const replayPin = replaySource(source);
const { replay, bin } = replayPin;
const home = mkdtempSync(join(tmpdir(), 'askerdo-saved-'));
const project = join(home, 'sample');
const base = join(home, 'base');
const local = join(home, 'local');
const system = process.env.SystemRoot ?? '';
const env = {
  ...Object.fromEntries(['SystemRoot', 'windir', 'COMSPEC', 'PATHEXT', 'OS', 'PROCESSOR_ARCHITECTURE']
    .filter(key => process.env[key]).map(key => [key, process.env[key]])),
  HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home, APPDATA: local, LOCALAPPDATA: local,
  XDG_CONFIG_HOME: local, XDG_CACHE_HOME: local, XDG_DATA_HOME: local, T3CODE_TELEMETRY_ENABLED: 'false',
  T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: '0', T3CODE_DEV_SEED: '0', T3CODE_ENVIRONMENT_LABEL: 'Fixture',
  OTEL_SDK_DISABLED: 'true', NO_PROXY: '127.0.0.1,localhost', NO_COLOR: '1',
  PATH: [dirname(process.execPath), ...(system ? [join(system, 'System32'), system] : ['/usr/bin', '/bin'])].join(delimiter),
};
const initialHome = lstatSync(home);
const now = Date.now;
const out = text => console.log('saved client:', text);
const clean = value => value.replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:token|Bearer|[?&]key)[^\s]+/gi, '[private]');
let child, browser, tail = '';
async function cli(args) {
  try {
    return (await promisify(execFile)(process.execPath, [bin, ...args, '--base-dir', base], {
      cwd, env, windowsHide:true, timeout:65000, maxBuffer:2000000,
    })).stdout;
  } catch (error) {
    if (args[0] === 'pair' || args[0] === 'auth') throw new Error('Fixture pairing failed (' + error.code + ')');
    throw new Error('Fixture ' + args.slice(0, 2).join(' ') + ' failed (' + error.code + '): ' +
      clean((error.stderr || error.stdout || '').slice(-900)));
  }
}
// Reuse the stock ACP replay driver. Its copies of the fixture live in
// the private test home so custom tool calls never enter the T3 checkout.
function prepareReplay(scenario, folderName = 'fixture') {
  const folder = join(home, folderName);
  const driver = join(folder, 'scripts/dev-replay-agent.ts');
  const fixture = join(replayPin.fixtures, 'todo_list/registry_transcript.ndjson');
  const source = readFileSync(join(cwd, fixture), 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  const prompt = source.find(row => row.type === 'expect_outbound' && row.frame?.method === 'session/prompt');
  if (source.at(-1)?.type === 'runtime_exit') source.pop();
  const finish = source.pop();
  if (!prompt || finish?.frame?.method !== 'session/prompt') throw new Error('Replay shape changed');
  const update = (data, afterMs = 12) => ({type:'emit_inbound', afterMs, frame:{
    kind:'notification', method:'session/update', params:{sessionId:'synthetic',update:data},
  }});
  const answer = (text, delay) => update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}}, delay);
  const custom = scenario?.({ prompt, update, answer, finish });
  // A replay whose turns depend on what each device sends brings its own ACP peer.
  if (custom?.peer) {
    mkdirSync(folder);
    writeFileSync(join(folder, 'peer.cjs'), custom.peer);
    return [join(folder, 'peer.cjs')];
  }
  const frames = custom?.frames ?? [...source, finish];
  mkdirSync(dirname(driver), {recursive:true});
  mkdirSync(dirname(join(folder,fixture)), {recursive:true});
  if (custom?.compaction) {
    // Stock's dev peer drops compaction notifications. Allow this one
    // additional notification in the disposable peer only, never requests.
    const source = readFileSync(replay,'utf8');
    const needle = '  "usage_update",';
    if (source.split(needle).length !== 2) throw new Error('Replay update list changed');
    writeFileSync(driver,source.replace(needle,needle + '\n  "compaction_update",'));
  } else copyFileSync(replay,driver);
  writeFileSync(join(folder,fixture),frames.map(row => JSON.stringify(row)).join('\n')+'\n');
  if (!custom) return [driver];
  // Only the disposable replay process observes its own synthetic protocol.
  const observer = join(folder, 'observe.cjs');
  writeFileSync(observer, custom.observer);
  return ['--require', observer, driver];
}

async function freePort() {
  const socket = createServer();
  await new Promise((yes, no) => socket.once('error', no).listen(0, '127.0.0.1', yes));
  const { port } = socket.address();
  await new Promise(yes => socket.close(yes));
  return port;
}
function frames(stack) {
  const maps = new Map();
  for (const line of stack.split('\n').slice(0, 15)) {
    const match = /assets\/([\w-]+\.js):(\d+):(\d+)/.exec(line);
    if (!match) continue;
    const file = join(assets, match[1] + '.map');
    if (!existsSync(file)) continue;
    if (!maps.has(file)) maps.set(file, new SourceMap(JSON.parse(readFileSync(file, 'utf8'))));
    const loc = maps.get(file).findEntry(+match[2]-1, +match[3]-1);
    if (loc?.originalSource) out(basename(loc.originalSource) + ' ' + (loc.originalLine+1) + ' ' + (loc.name ?? ''));
  }
}

// Each exercise gets the ID of the newly created thread, never a caller-supplied
// target or server URL. The optional scenario changes only the private fixture.
export async function withReplay(run, scenario, alternate) {
  if (child) throw new Error('Replay already started');
  try {
    mkdirSync(join(base, 'userdata'), { recursive: true });
    mkdirSync(project);
    mkdirSync(local);
    return await start(run, scenario, alternate);
  } finally {
    await (await browser)?.close().catch(() => {});
    await stopServer();
    const last = lstatSync(home, { throwIfNoEntry: false });
      if (last?.isDirectory() && initialHome.dev === last.dev && initialHome.ino === last.ino &&
        dirname(resolve(home)) === resolve(tmpdir()) && basename(home).startsWith('askerdo-saved-'))
      // Windows can hold a file of a stopped program for a while. That says nothing about the panel.
      for (let i = 0; i < 8 && existsSync(home); i++) try { rmSync(home, { recursive: true, force: true }); } catch { await pause(700); }
  }
}

async function serve(port, origin) {
  const runtime = join(base, 'userdata/server-runtime.json');
  // Left by a server this replay stopped. The wait below is for the new one's.
  rmSync(runtime, { force: true });
  child = spawn(process.execPath, [bin, 'serve', '--base-dir', base, '--port', String(port),
    '--host', '127.0.0.1', '--no-browser'], { cwd, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr.on('data', chunk => { tail = (tail + chunk).slice(-3000); });
  // The source server loads TypeScript and its dependencies before creating
  // the private runtime file. This outer budget covers only a cold start.
  const opening = now();
  const deadline = opening + 180000;
  while (!existsSync(runtime)) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Test server exited before startup: ' + clean(tail));
    if (now() > deadline) throw new Error('Timed out waiting for the test server runtime file');
    await pause(125);
  }
  const owner = JSON.parse(readFileSync(runtime, 'utf8'));
  if (owner.pid !== child.pid || owner.origin !== origin || owner.devUrl) throw new Error('Unexpected test server');
  const { environmentId } = await (await fetch(origin + '/.well-known/t3/environment', {
    signal: AbortSignal.timeout(15000), redirect: 'error',
  })).json();
  if (!environmentId) throw new Error('Missing fixture environment');
  out('isolated replay server ready after ' + (now() - opening) + ' ms');
  return environmentId;
}

async function stopServer() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  // Its own name: `child` is the next server once this one is started again.
  const old = child;
  await new Promise(resolve => {
    old.once('exit', resolve);
    old.kill('SIGTERM');
    setTimeout(() => old.kill('SIGKILL'), 5000).unref();
  });
}

async function start(run, scenario, alternate) {
  const disabled = ['codex', 'claudeAgent', 'cursor', 'muse', 'pi', 'opencode', 'antigravity'];
  const providerInstances = Object.fromEntries(disabled.map(driver => [driver, {
    driver, enabled: false, ...(driver === 'codex' ? { config: { binaryPath: join(home, 'no-real-provider') } } : {}),
  }]));
  const instanceId = 'devReplay', model = 'todo-list';
  // T3 knows Copilot by its file name, and it is the one that takes no message while it works. So an answer waits in the queue.
  const commandPath = join(home, 'copilot.exe');
  copyFileSync(process.execPath, commandPath);
  providerInstances.devReplay = { displayName: 'Replay (dev)', driver: 'acpRegistry',
    config: { source: 'local', commandPath, commandArgs: prepareReplay(scenario) } };
  if (alternate) providerInstances.switchReplay = { displayName: 'Replay (alternate)', driver: 'acpRegistry',
    config: { source: 'local', commandPath, commandArgs: prepareReplay(alternate, 'alternate') } };
  writeFileSync(join(base, 'userdata/settings.json'), JSON.stringify({
    defaultModelSelection: { instanceId, model }, providerInstances, enableProviderUpdateChecks: false,
  }), { flag: 'wx' });
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const environmentId = await serve(port, origin);
  await cli(['project', 'add', project]);
  let started;
  for (let attempt = 0; ; attempt++) {
    try {
      started = await cli(['thread', 'start', project, 'Start', '--title', 'Synthetic layout',
        '--provider', instanceId, '--model', model, '--wait', '--json']);
      break;
    } catch (error) {
      if (!error.message.includes('not advertised') || attempt >= 6) throw error;
      await pause(1000);
    }
  }
  const { threadId } = JSON.parse(started);
  if (!threadId) throw new Error('Missing replay fixture');
  out('saved replay ready');
  return run({ cli, home, project, web, origin, environmentId, threadId,
    openPage: () => openPage(origin, environmentId, threadId),
    openDevice: options => openDevice(origin, environmentId, threadId, options),
    stopServer, startServer: () => serve(port, origin) });
}

async function pairingUrl(origin, label) {
  const url = /https?:\/\/\S+\/pair#token=\S+/.exec(await cli(['pair', '--label', label]))?.[0];
  if (!url || new URL(url).origin !== origin) throw new Error('Unexpected fixture pairing URL');
  return url;
}

// One more device on the same chat: its own profile and sign-in. `dist` serves another web build,
// such as the unpatched one, from the server's own address.
async function openDevice(origin, environmentId, threadId, { label, dist, ...profile }) {
  const { chromium } = createRequire(join(web, 'package.json'))('playwright');
  // The launch itself is kept, since devices open side by side. Chromium takes a page the replay
  // hands it for a public one and would refuse its socket to this PC.
  browser ??= chromium.launch({ env, args: ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets'] });
  const context = await (await browser).newContext({ serviceWorkers: 'block', ...profile });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!dist) return route.continue();
    const file = resolve(dist, '.' + decodeURIComponent(url.pathname));
    if (file.startsWith(resolve(dist)) && lstatSync(file, { throwIfNoEntry: false })?.isFile()) return route.fulfill({ path: file });
    return route.request().isNavigationRequest() ? route.fulfill({ path: join(dist, 'index.html') }) : route.continue();
  });
  const page = await context.newPage();
  const chat = origin + '/' + encodeURIComponent(environmentId) + '/' + encodeURIComponent(threadId);
  await page.goto(await pairingUrl(origin, label), { waitUntil: 'domcontentloaded' });
  await page.waitForURL(url => !url.pathname.startsWith('/pair'), { timeout: 30000 });
  await page.goto(chat, { waitUntil: 'domcontentloaded' });
  return { page, chat, close: () => context.close() };
}

async function openPage(origin, environmentId, threadId) {
  if (browser) throw new Error('Fixture client already open');
  const { chromium } = createRequire(join(web, 'package.json'))('playwright');
  const paired = await pairingUrl(origin, 'saved-client');
  browser = await chromium.launch({ env });
  const page = await browser.newPage({ viewport: { width: 1360, height: 880 }, serviceWorkers: 'block' });
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    return route.abort();
  });
  const visit = async () => {
    try {
      await page.goto(paired, { waitUntil: 'domcontentloaded' });
    } catch {
      throw new Error('Fixture could not pair the production UI');
    }
    await page.locator('[data-sidebar-row]').first().waitFor({ timeout: 30000 });
    const url = origin + '/' + encodeURIComponent(environmentId) + '/' + encodeURIComponent(threadId);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
  };
  return { page, visit };
}

// The release runs this on the exact build it publishes: a saved thread opens, loads the shipped chat chunk and
// draws the band and the panel.
if (import.meta.main) await withReplay(async ({ openPage }) => {
  const { page, visit } = await openPage();
  const errors = [];
  let loaded;
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  page.on('console', msg => {
    if (msg.type() === 'error' && /React error|TypeError|ReferenceError|too many re-renders/i.test(msg.text())) errors.push(msg.text());
  });
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (/^\/assets\/ChatView-[\w-]+\.js$/.test(path))
      loaded = response.body().then(body => readFileSync(join(assets, basename(path))).equals(body), () => false);
  });
  await visit().catch(error => { throw new Error(errors.length ? 'The saved thread did not open: ' + clean(errors[0].slice(0, 900)) : error.message); });
  for (const width of [1360, 880]) {
    await page.setViewportSize({ width, height: 880 });
    await page.locator('[data-askerdo-strip]').first().waitFor({ timeout: 30000 }).catch(() => errors.push('The band is missing at ' + width + ' px'));
  }
  // The panel too, with every tab, since a PC that builds this for a new T3 runs no other check that draws it.
  if (!errors.length) try {
    await page.setViewportSize({ width: 1360, height: 880 });
    await page.getByRole('button', { name: 'AskerDo workspace and activity' }).click();
    const panel = page.getByRole('complementary', { name: 'AskerDo' });
    for (const name of ['Questions', 'Tracks', 'Activity', 'Now']) {
      await panel.getByRole('tab', { name: new RegExp('^' + name) }).click();
      await panel.getByRole('tab', { name: new RegExp('^' + name), selected: true }).waitFor({ timeout: 30000 });
    }
    // A colour T3 renamed leaves its class without a rule, and nothing else notices.
    const pale = await panel.evaluate(root => {
      const rules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules].map(rule => rule.cssText)).join('\n');
      const names = new Set([root, ...root.querySelectorAll('*')].flatMap(el => [...el.classList]));
      const used = [...names].filter(name => /^(bg|text|border)-(background|border|card|foreground|muted|popover|primary|accent)(-foreground)?(\/\d+)?$/.test(name));
      return used.length ? used.filter(name => !rules.includes('.' + CSS.escape(name))) : ['every colour'];
    });
    if (pale.length) errors.push('T3 has no colour for ' + pale.join(', '));
    const [room, box] = await Promise.all([panel.boundingBox(), page.locator('[data-chat-composer-main-surface]').first().boundingBox()]);
    if (!(room?.width > 200 && room.height > 400 && box?.width > 200)) errors.push('The panel has no room beside the chat');
  } catch (error) { errors.push('The panel did not open: ' + error.message); }
  const body = await page.locator('body').innerText();
  const broken = errors[0] ?? /Minified React error #\d+|Something went wrong|too many re-renders/i.exec(body)?.[0];
  if (broken) frames(broken);
  if (broken) throw new Error('The saved thread did not draw: ' + clean(broken.slice(0, 900)));
  if (!await loaded) throw new Error('The page did not load the chat chunk of this build');
  out('saved thread opened with its band and panel');
});
