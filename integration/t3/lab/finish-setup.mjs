// One private PC for a part of the finish check: the installed T3 with its real Claude program, AskerDo's plugin as
// committed, the compiled helper, the local server that connects threads, and a scratch board. Only the model, the
// Codex peer and the web client's window are the lab's own. Everything lives in one folder that goes at the end.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { boardCall, startBoard } from '../../../lib/board-call.mjs';
import { MODEL, WINDOW, saveCatalog, t3Settings } from './claude-adapter-fixture.mjs';
import { checkedClaudeParent, disableParentInstructions, forbidParentInstructions } from './claude-isolation.mjs';
import { listen } from './claude-lab-plugin.mjs';
import { endLabProcesses, stagePlugin, vacantPort } from './claude-surface.mjs';
import { scriptedModel } from './finish-model.mjs';
import { installedPair } from './finish-pair.mjs';
import { AGY } from './owner-finish-fixture.mjs';
import { buildController } from './native-controller-fixture.mjs';
import { wire } from './wire.mjs';

const run = promisify(execFile);
const CODEX = 'gpt-6-luna', GEMINI = 'gemini-test-low';
const running = ['queued', 'preparing', 'starting', 'running', 'waiting'];

export async function until(what, check, limit = 60000, every = 150) {
  for (const end = Date.now() + limit; ; await pause(every)) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('Never saw ' + what);
  }
}

// `real` runs the providers' own models instead of the scripted ones (real-words.mjs): { claude: the folder of the saved test
// login, codex: { exe, home }, antigravity: { exe, signedIn } }. One folder is then the whole profile, as on a person's PC (so no sandbox home beside it), and providers may reach the internet.
// `peer` is the port of another private PC this one may link to.
// `hooks` registers AskerDo's hooks for the scripted providers, in one folder that is the whole profile too.
export async function withPrivatePc(use, { real, peer, hooks } = {}) {
  const since = Date.now() - 2000, pair = await installedPair(), { app, archive, claude } = pair;
  const install = await buildController('board');
  const git = execFileSync(join(process.env.SystemRoot, 'System32/where.exe'), ['git.exe'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
  const home = mkdtempSync(join(checkedClaudeParent(tmpdir()), 'askerdo-packaged-'));
  const model = scriptedModel(home), board = await startBoard();
  // Nothing in this PC may reach the internet. A program that tries lands here.
  let outside = 0;
  const sink = createServer((req, res) => { outside++; res.writeHead(403).end(); });
  sink.on('connect', (req, socket) => { outside++; socket.destroy(); });
  const own = { t3: undefined, servers: new Set() }, links = [], whole = !!(real || hooks);
  const at = (...parts) => join(home, ...parts);
  try {
    const project = at('project'), base = at('.t3'), local = at('local'), sandbox = whole ? home : at('sandbox'), claudeHome = join(sandbox, '.claude'), root = join(claudeHome, 'askerdo');
    for (const dir of [project, local, at('codex'), join(base, 'userdata'), join(project, '.claude'), join(root, 'pc'), join(root, 'board'),
      at('.claude/askerdo/pc'), at('.claude/askerdo/board')]) mkdirSync(dir, { recursive: true });
    // The window looks for the local server's door in the home folder, and the sandbox writes it beside its store.
    mkdirSync(at('.askerdo/t3'), { recursive: true, mode: 0o700 });
    symlinkSync(at('.askerdo/t3'), join(root, 't3'), 'junction');
    // A thread's inbox is one folder on a real PC, which the helper reads and the local server writes.
    mkdirSync(join(root, 'inbox'), { recursive: true });
    if (!whole) symlinkSync(join(root, 'inbox'), at('.claude/askerdo/inbox'), 'junction');
    forbidParentInstructions(home);
    const { executable, digest } = install(home), plugin = stagePlugin(home), secret = randomBytes(16).toString('hex');
    const [t3Port, serverPort] = [await vacantPort(), await vacantPort()];
    const modelUrl = 'http://127.0.0.1:' + await listen(model.server), proxy = 'http://127.0.0.1:' + await listen(sink);
    const origin = 'http://127.0.0.1:' + t3Port, runtime = join(base, 'userdata/server-runtime.json'), stand = at('stand-in.json');
    // The helper reads the profile's own store, the plugin and the local server the sandbox's.
    for (const store of new Set([root, at('.claude/askerdo')])) writeFileSync(join(store, 'pc/config.json'), JSON.stringify({ boardUrl: board.url, boardToken: board.token, queue: 'hub' }), { flag: 'wx' });
    writeFileSync(join(root, 'board/secret'), secret + '\n');
    writeFileSync(join(root, 'board/port'), serverPort + '\n');
    writeFileSync(join(root, 'board/notify.json'), JSON.stringify({ enabled: false, tray: false }));
    writeFileSync(stand, JSON.stringify({ helper: { command: executable, digest }, runtime }));
    // Claude's launcher drops NODE_OPTIONS, and the plugin may start the local server by itself, so Claude's settings carry it.
    const seams = '--import=' + new URL('./finish-seams.mjs', import.meta.url).href;
    writeFileSync(join(project, '.claude/settings.json'), JSON.stringify({ env: { NODE_OPTIONS: seams }, permissions: { allow: ['Bash', 'Read', 'Agent', 'mcp__askerdo', 'mcp__t3-code'] } }));
    writeFileSync(join(project, 'poster.txt'), 'One poster.\n');
    writeFileSync(at('.gitconfig'), '[user]\n\tname = Test\n\temail = test@example.invalid\n[core]\n\tautocrlf = false\n');

    const system = process.env.SystemRoot;
    const env = { SystemRoot: system, windir: system, COMSPEC: join(system, 'System32/cmd.exe'), PATHEXT: '.EXE;.CMD;.BAT',
      HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home, APPDATA: local, LOCALAPPDATA: local, PSModuleAnalysisCachePath: join(local, 'ModuleAnalysisCache'),
      XDG_CONFIG_HOME: local, XDG_CACHE_HOME: local, XDG_DATA_HOME: local, CLAUDE_CONFIG_DIR: claudeHome,
      ASKERDO_ROOT: root, ...(!whole && { ASKERDO_SANDBOX_HOME: sandbox }), ...(hooks && { CODEX_HOME: at('codex') }), FINISH_STAND_IN: stand, NODE_OPTIONS: seams, GIT_CONFIG_NOSYSTEM: '1',
      ...disableParentInstructions, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1',
      ...(real && { HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2), CLAUDE_SECURESTORAGE_CONFIG_DIR: real.claude, ...(real.codex && { CODEX_HOME: real.codex.home }) }),
      NO_COLOR: '1', NO_PROXY: '127.0.0.1,localhost', PATH: [dirname(process.execPath), dirname(git), join(system, 'System32'), system].join(delimiter) };
    for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CLAUDE_CONFIG_DIR', 'TEMP', 'ASKERDO_ROOT', ...(whole ? [] : ['ASKERDO_SANDBOX_HOME'])]) assert.ok(env[key].startsWith(home), key);
    const askerdo = join(plugin.root, 'bin/askerdo.mjs');
    const cli = (...argv) => run(process.execPath, [askerdo, ...argv], { cwd: project, env, windowsHide: true, timeout: 60000 }).then(r => r.stdout.trim());
    for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-qm', 'First'], ['worktree', 'add', '-q', '-b', 'side', at('side')]])
      execFileSync(git, args, { cwd: project, env, windowsHide: true, stdio: 'ignore' });

    // The local server as the plugin starts it on a PC. `stop` ends it in order, `kill` as a crash would.
    async function serve() {
      const url = 'http://127.0.0.1:' + serverPort + '/' + secret, answers = () => fetch(url + '/local/state').then(r => r.ok, () => false);
      // The plugin may have started one by itself. Here that one ends with the Claude that asked for it, while on a PC
      // Windows starts it and it stays, so it makes way for one that does.
      let child, over;
      do {
        if (await answers()) await fetch(url + '/stop', { method: 'POST' }).catch(() => {});
        await until('the port to be free', async () => !await answers());
        child = spawn(process.execPath, [join(plugin.root, 'hooks/board-server.mjs'), '--root', root], { cwd: home, env, stdio: 'ignore', windowsHide: true });
        own.servers.add(child);
        const mine = child;
        over = once(mine, 'exit').then(() => own.servers.delete(mine));
        await until('the local server', async () => mine.exitCode !== null || await answers());
        await pause(300);
      } while (child.exitCode !== null);
      await until('the local server address', () => existsSync(join(root, 'board/local.json')));
      if (!whole) copyFileSync(join(root, 'board/local.json'), at('.claude/askerdo/board/local.json'));
      return { async stop() { await fetch(url + '/stop', { method: 'POST' }).catch(() => {}); await Promise.race([over, pause(15000).then(() => child.kill())]); await over; } };
    }
    let server;
    // A PC already set up, so the reply style and the rules reach the thread as they do on a real one. T3 starts beside it.
    const instance = join(base, 'userdata/providers/antigravity', createHash('sha256').update('antigravity').digest('hex'));
    if (hooks) for (const dir of [instance, at('.askerdo'), at('.gemini')]) mkdirSync(dir, { recursive: true });
    const setUp = (async () => {
      server = await serve();
      await cli('settings', 'set', 't3Connect', 'on');
      await run(process.execPath, [join(plugin.root, 'hooks/sync.mjs'), '--install'], { cwd: project, windowsHide: true, timeout: 60000,
        env: { ...env, CLAUDE_PLUGIN_ROOT: plugin.root, CLAUDE_PLUGIN_DATA: join(local, 'plugin-data') } });

      if (!hooks) return;
      const targets = Object.keys(JSON.parse(await cli('hooks', 'status', '--json')).user).filter(name => !['claude', 'codex-stop', 'antigravity'].includes(name));
      // Each provider's hooks are one file, so one provider's go in one after another.
      await Promise.all(['codex', 'antigravity'].map(async provider => {
        for (const target of targets.filter(name => name.startsWith(provider)))
          await cli('hooks', 'install', target, JSON.parse(await cli('hooks', 'install', target, '--json')).approval);
      }));
    })();
    setUp.catch(() => {});
    if (real) await setUp;
    if (real?.codex) {
      // Codex signs in from its own test folder. Its settings are written anew for each run.
      for (const name of ['config.toml', 'hooks.json']) rmSync(join(real.codex.home, name), { force: true });
    }
    for (const file of ['finish-codex.mjs', 'finish-antigravity.mjs', 'finish-peer.mjs']) copyFileSync(new URL('./' + file, import.meta.url), at('codex', file));
    writeFileSync(at('codex/codex.cmd'), '@echo off\r\nif "%~1"=="--version" (echo codex-cli 0.177.4) else (node.exe "%~dp0finish-codex.mjs")\r\n');
    writeFileSync(at('codex/agy.cmd'), '@echo off\r\nif "%~1"=="usage" exit /b 1\r\nset T3_ACP_AGENT_VERSION=' + AGY + '\r\nnode.exe "%~dp0finish-antigravity.mjs"\r\n');
    const settings = t3Settings({ binaryPath: claude, homePath: claudeHome, pluginRoot: plugin.root.replaceAll('\\', '/'), window: WINDOW, compact: true });
    const variable = (name, value) => ({ name, value, sensitive: false });
    settings.backgroundCompactionEnabled = true;
    settings.providerInstances.codex = { driver: 'codex', enabled: true, usageAccess: 'denied',
      environment: [variable('ASKERDO_FINISH_MODEL', modelUrl), variable('ASKERDO_FINISH_CODEX', CODEX), variable('ASKERDO_FINISH_TOOLS', fileURLToPath(new URL('../style-server.mjs', import.meta.url)))],
      config: { binaryPath: at('codex/codex.cmd'), homePath: at('codex'), customModels: [CODEX] } };
    if (!real) settings.providerInstances.antigravity = { driver: 'antigravity', enabled: true, usageAccess: 'denied',
      environment: [variable('ASKERDO_FINISH_MODEL', modelUrl), variable('ASKERDO_FINISH_ANTIGRAVITY', GEMINI), variable('ASKERDO_FINISH_TOOLS', fileURLToPath(new URL('../style-server.mjs', import.meta.url)))],
      config: { binaryPath: at('codex/agy.cmd') } };
    if (real) settings.providerInstances.codex = { driver: 'codex', enabled: !!real.codex, usageAccess: 'denied', environment: [],
      config: { binaryPath: real.codex?.exe ?? 'codex', homePath: real.codex?.home ?? at('codex'), customModels: [] } };
    if (real?.antigravity) {
      // T3 keeps a settings folder and a sign-in of its own, so its private copy is signed out. This agy gets T3's folder with
      // the PC's sign-in: a home that links the user's `.gemini` for it alone, where agy loads and changes nothing else.
      const agyHome = at('agy-home');
      mkdirSync(agyHome);
      for (const [name, target] of [['.gemini', real.antigravity.signedIn], ['.claude', claudeHome], ['.askerdo', at('.askerdo')]]) { mkdirSync(target, { recursive: true }); links.push(join(agyHome, name)); symlinkSync(target, join(agyHome, name), 'junction'); }
      writeFileSync(at('agy-home/agy.cmd'), ['@echo off', 'if "%~1"=="usage" exit /b 1', 'set "USERPROFILE=' + agyHome + '"', 'set "AGY_CLI_FORCE_FILE_TOKEN_STORAGE="', 'set "AGY_ACP_FORCE_FILE_STORAGE="', 'set "SSH_CONNECTION="', 'set "NODE_OPTIONS="', 'set "ASKERDO_ROOT=' + join(agyHome, '.claude/askerdo') + '"',
        '"' + real.antigravity.exe + '" %*', ''].join('\r\n'));
      settings.providerInstances.antigravity = { driver: 'antigravity', enabled: true, usageAccess: 'denied', environment: [], config: { binaryPath: at('agy-home/agy.cmd') } };
      // T3 has run Antigravity once on a person's PC, so setup finds its folder.
      mkdirSync(join(base, 'userdata/providers/antigravity', createHash('sha256').update('antigravity').digest('hex')), { recursive: true });
      mkdirSync(at('.gemini'), { recursive: true });
    }
    writeFileSync(join(base, 'userdata/settings.json'), JSON.stringify(settings), { flag: 'wx' });
    if (real?.codex || real?.antigravity) {
      const { approval } = JSON.parse(await cli('t3', 'setup', '--json')), done = JSON.parse(await cli('t3', 'setup', approval, '--json'));
      assert.ok(done.check.confirmed, 'The private PC is not set up: ' + JSON.stringify([done.check.problems, done.kept]));
    }
    saveCatalog(base);
    const options = { cwd: home, windowsHide: true, env: { ...env, T3CODE_HOME: base, T3CODE_HOST: '127.0.0.1', T3CODE_PORT: t3Port, T3CODE_ENVIRONMENT_LABEL: 'Finish check',
      T3CODE_TELEMETRY_ENABLED: 'false', T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: '0', T3CODE_DEV_SEED: '0', OTEL_SDK_DISABLED: 'true', CODEX_HOME: real?.codex?.home ?? at('codex'),
      ...(!real && { ANTHROPIC_BASE_URL: modelUrl, ANTHROPIC_API_KEY: 'synthetic-unused', HTTP_PROXY: proxy, HTTPS_PROXY: proxy }), ELECTRON_RUN_AS_NODE: '1', ASKERDO_FIXTURE_PORT: t3Port, ...(peer && { ASKERDO_FIXTURE_PEER: peer }) } };
    const args = ['--import', new URL('./finish-loopback.mjs', import.meta.url).href, join(archive, 'apps/server/dist/bin.mjs')];
    const t3 = (...command) => run(app, [...args, ...command, '--base-dir', base], { ...options, timeout: 180000, maxBuffer: 4000000 }).then(r => r.stdout.trim());
    async function openT3() {
      rmSync(runtime, { force: true });
      const child = own.t3 = spawn(app, [...args, 'serve', '--base-dir', base, '--host', '127.0.0.1', '--port', t3Port, '--no-browser'], { ...options, stdio: 'ignore' });
      await until('the private T3 to start', () => { assert.equal(child.exitCode, null, 'The private T3 stopped'); return existsSync(runtime); }, 90000);
      return (await fetch(origin + '/.well-known/t3/environment')).json();
    }
    async function closeT3() {
      const done = once(own.t3, 'exit');
      own.t3.kill();
      await done;
    }
    const [{ environmentId }] = await Promise.all([openT3(), setUp]);
    const issue = (...scope) => t3('auth', 'session', 'issue', '--ttl', '30m', '--token-only', ...scope.flatMap(one => ['--scope', one]));
    const [added, read, operate, web] = await Promise.all([t3('project', 'add', project), issue('orchestration:read'), issue('orchestration:operate'), issue()]);
    const endpoint = origin.replace('http:', 'ws:') + '/ws?orchestrationProtocol=2';
    const startThread = async (title, text) => JSON.parse(await t3('thread', 'start', project, text, '--title', title, '--provider', 'claudeAgent', '--model', MODEL, '--wait', '--json')).threadId;
    // As the composer starts one: any provider, with full access and the reasoning asked for.
    const [, projectId] = /Added project ([a-f0-9-]{36}) /.exec(added) ?? [];
    async function launch(title, text, instanceId, model, options) {
      const { threadId } = await wire(endpoint, operate, 'orchestration.launchThread', { commandId: crypto.randomUUID(), projectId, title, creationSource: 'web',
        modelSelection: { instanceId, model, ...(options && { options }) }, runtimeMode: 'full-access', interactionMode: 'default', workspaceStrategy: { type: 'root' },
        initialMessage: { messageId: crypto.randomUUID(), text, attachments: [] } });
      return threadId;
    }
    const projection = (threadId, ...fields) => wire(endpoint, read, 'orchestration.getThreadProjection', { threadId, fields });
    const dispatch = (type, threadId, more) => wire(endpoint, operate, 'orchestration.dispatchCommand', { type, commandId: crypto.randomUUID(), threadId, ...more });
    const busy = async threadId => (await projection(threadId, 'runs')).runs.some(row => running.includes(row.status));
    const actor = { env: { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token }, direct: true };
    const call = (verb, input, session = 'planner') => boardCall(verb, input, { ...actor, session });
    await use({ home, project, side: at('side'), pair, origin, t3, environmentId, model, askerdo, cli, call, startThread, launch, projection, dispatch, busy, web, codex: CODEX, antigravity: GEMINI, claudeModel: MODEL,
      closeT3, openT3, stopServer: () => server.stop(), startServer: async () => { server = await serve(); },
      // One call through the panel's own door to the local server, undefined while the server is away.
      panel: async (route, thread, body) => {
        try {
          const { v, port, key } = JSON.parse(readFileSync([join(root, 't3'), at('.askerdo/t3'), at('sandbox/.askerdo/t3')].map(dir => join(dir, 'panel.json')).find(existsSync), 'utf8'));
          const reply = await fetch('http://127.0.0.1:' + port + '/t3/' + route, { method: 'POST', body: JSON.stringify({ ...body, v, thread, environment: environmentId }),
            headers: { origin: 't3code://app', authorization: 'Bearer ' + key, 'content-type': 'application/json' }, signal: AbortSignal.timeout(5000) });
          return (await reply.json()).result;
        } catch { return undefined; }
      },
      connections: async () => JSON.parse(await cli('t3', 'connections', '--json')).connections ?? [],
      log: () => existsSync(join(root, 'log')) ? readFileSync(join(root, 'log'), 'utf8') : '', outside: () => outside });
  } finally {
    for (const child of own.servers) child.kill();
    const log = join(home, whole ? '' : 'sandbox', '.claude/askerdo/log');
    const detached = existsSync(log) ? [...readFileSync(log, 'utf8').matchAll(/local server detached \(pid (\d+)\)/g)].map(([, pid]) => Number(pid)) : [];
    await endLabProcesses({ home, since, exes: [process.execPath, app, claude, git], roots: [own.t3?.pid, ...detached].filter(Number.isSafeInteger) }).catch(() => {});
    if (own.t3?.exitCode === null) own.t3.kill();
    for (const one of [model.server, sink]) { one.close(); one.closeAllConnections(); }
    await board.close();
    board.db.close();
    // Each link goes first and by itself. If one stays, so does the folder, and nothing behind it is ever removed.
    for (const link of links) unlinkSync(link);
    for (let i = 0; i < 8 && existsSync(home); i++) { try { rmSync(home, { recursive: true, force: true }); } catch { await pause(700); } }
    if (existsSync(home)) console.log('A folder is still in use and stays: ' + home);
  }
}
