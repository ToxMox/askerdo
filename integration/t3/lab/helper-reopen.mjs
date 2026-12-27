// Opt-in Windows lab: a main Claude chat is stopped and reopened while T3 helpers work.
// A pinned stock T3 server runs its own Claude adapter with the plugin staged from git and
// a scripted loopback model. Two paired chats each send helpers on tasks of their own track.
// The first chat's Claude process is ended and its next message reopens it. Its helpers' runs
// must stay open, their tasks must read running, and its turn must end by itself. A run closed by
// hand then opens again. One helper finishes, one is cancelled by its chat and one fails, and each
// run ends once by T3's word. The second chat is never stopped: its Claude process has to stay the
// same through its helper's result and the message after it.
// The report holds statuses, counts and synthetic ids only.
//   <pinned node.exe> integration/t3/lab/helper-reopen.mjs --isolated [plugin commit]
// TEMP must be a scratch folder outside the user profile, as every Claude lab needs.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { boardCall, startBoard } from '../../../lib/board-call.mjs';
import { withBoardReader } from '../board-session.mjs';
import { openCompanion } from '../companion.mjs';
import { observeGuidedBoard } from '../host.mjs';
import { sessionFor } from '../identity.mjs';
import { DELEGATE_OPTIONS, MODEL, saveCatalog, t3Settings } from './claude-adapter-fixture.mjs';
import { checkedClaudeParent, disableParentInstructions, forbidParentInstructions, privateClaudeRequest } from './claude-isolation.mjs';
import { listen } from './claude-lab-plugin.mjs';
import { sightings, sseFrames, wholeMessage } from './claude-notice-fixture.mjs';
import { endIfSame, endLabProcesses, pinnedPair, processTable, stagePlugin, vacantPort } from './claude-surface.mjs';
import { wire } from './wire.mjs';

const T3 = 'mcp__t3-code__', CAPS = T3 + 'orchestrator_capabilities', DELEGATE = T3 + 'delegate_task', CANCEL = T3 + 'task_cancel';
const PHASES = ['dispatch', 'reopen', 'cancel'];
const run = promisify(execFile);

function model(home, chats, helpers) {
  const isolation = { rejected:0, keys:new Set() }, state = { failed:'' };
  const usage = { input_tokens:900, output_tokens:5 };
  const say = text => ({ stop:'end_turn', usage, block:{ type:'text', text } });
  const use = (id, name, input) => ({ stop:'tool_use', usage, block:{ type:'tool_use', id, name, input } });
  const result = (body, id) => body.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).find(c => c?.type === 'tool_result' && c.tool_use_id === id);
  async function root(chat, body, tools) {
    const phase = [...PHASES].reverse().find(p => sightings(body.messages, chat.prompts[p]).total) ?? 'start';
    chat.requests.push({ phase, named:[...new Set(JSON.stringify(body.messages.at(-1)).match(/T-\d+/g) ?? [])] });
    const call = (id, name, input) => result(body, id) ? undefined : tools.includes(name) || result(body, 'toolu_search') ? use(id, name, input) :
      use('toolu_search', 'ToolSearch', { query:'select:' + [CAPS, DELEGATE, CANCEL].join(',') });
    if (phase === 'dispatch') {
      const caps = call('toolu_caps', CAPS, {});
      if (caps) return caps;
      for (const helper of chat.helpers) {
        const step = call('toolu_' + helper.name, DELEGATE, { mode:'async', task:helper.task.id + ' Count the sample. ' + helper.mark,
          title:helper.task.id + ' helper ' + helper.name, target:{ providerInstanceId:'claudeAgent', model:MODEL, options:DELEGATE_OPTIONS } });
        if (step) return step;
        const made = result(body, 'toolu_' + helper.name);
        if (made.is_error) state.failed ||= 'delegate refused';
        helper.taskId ??= /"taskId\\*":\\*"([^"\\]+)/.exec(JSON.stringify(made.content))?.[1];
      }
      // Every helper has its run before this turn's own stop check.
      if (!chat.sent) { await chat.dispatched(); chat.sent = true; }
      return say('Helpers sent.');
    }
    if (phase === 'cancel') {
      const step = call('toolu_cancel', CANCEL, { taskId:chat.helpers.find(h => h.how === 'cancelled').taskId });
      if (step) return step;
      if (result(body, 'toolu_cancel').is_error) state.failed ||= 'cancel refused';
    }
    return say('Ready.');
  }
  const server = createServer((req, res) => {
    if (req.headers.authorization || req.headers['x-api-key'] !== 'synthetic-unused') {
      isolation.keys.add('invalid'); res.writeHead(403).end(); return;
    }
    isolation.keys.add('synthetic-unused');
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', async () => {
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch {}
      if (!privateClaudeRequest(body, home, process.env.USERPROFILE)) { isolation.rejected++; res.writeHead(403).end(); return; }
      if (!(req.method === 'POST' && /^\/v1\/messages(\?|$)/.test(req.url))) { res.writeHead(404).end(); return; }
      const tools = Array.isArray(body.tools) ? body.tools.map(t => t?.name).filter(Boolean) : [];
      const first = JSON.stringify(body.messages?.[0] ?? '');
      const chat = tools.includes('Read') && chats.find(c => first.includes(c.start));
      const helper = tools.includes('Read') && !chat && helpers.find(h => first.includes(h.mark));
      let reply;
      try {
        if (chat) reply = await root(chat, body, tools);
        else if (helper) {
          helper.working.resolve();
          reply = await helper.gate.promise;
          if (reply === 'fail') {
            res.writeHead(400, { 'content-type':'application/json' }).end(JSON.stringify({ type:'error', error:{ type:'invalid_request_error', message:'Synthetic failure' } }));
            return;
          }
        } else reply = say('ok');
      } catch (error) { state.failed ||= String(error?.message ?? error).slice(0, 200); reply = say('Lab stopped.'); }
      const id = 'msg_reopen_' + randomBytes(4).toString('hex');
      if (body.stream) res.writeHead(200, { 'content-type':'text/event-stream' }).end(sseFrames(body.model, reply, id));
      else res.writeHead(200, { 'content-type':'application/json' }).end(JSON.stringify(wholeMessage(body.model, reply, id)));
    });
  });
  return { server, state, isolation, say };
}

async function lab(ref, cleanup) {
  const since = Date.now() - 2000, clock = Date.now(), marks = {};
  const at = name => { marks[name] = Math.round((Date.now() - clock) / 1000); };
  assert.equal(process.platform, 'win32');
  assert.match(process.version, /^v26\./);
  const pair = await pinnedPair(join(process.env.LOCALAPPDATA, 'Programs/t3code'),
    process.env.ASKERDO_CLAUDE_FIXTURE_EXE || join(process.env.USERPROFILE, '.local/bin/claude.exe'),
    exe => execFileSync(exe, ['--version'], { encoding:'utf8', env:{ SystemRoot:process.env.SystemRoot }, windowsHide:true }).trim().split(/\s/)[0]);
  const { app, archive, claude } = pair;
  const git = execFileSync(join(process.env.SystemRoot, 'System32/where.exe'), ['git.exe'], { encoding:'utf8' }).split(/\r?\n/)[0].trim();
  const home = mkdtempSync(join(checkedClaudeParent(tmpdir()), 'askerdo-claude-adapter-'));
  const helperFor = (name, how) => ({ name, how, mark:'Helper ' + randomUUID(), gate:Promise.withResolvers(), working:Promise.withResolvers() });
  const chatFor = (name, helpers) => ({ name, helpers, start:'Reopen check ' + randomUUID(), requests:[],
    prompts:Object.fromEntries(PHASES.map(p => [p, 'Go on (' + p + '). Fixture ' + randomUUID()])) });
  const chats = [chatFor('one', [helperFor('a', 'finished'), helperFor('b', 'cancelled'), helperFor('c', 'failed')]),
    chatFor('two', [helperFor('d', 'finished')])];
  const helpers = chats.flatMap(c => c.helpers);
  let child, ep, board, outside = 0;
  const sink = createServer((req, res) => { outside++; res.writeHead(403).end(); });
  sink.on('connect', (req, socket) => { outside++; socket.destroy(); });
  try {
    const project = join(home, 'project'), base = join(home, '.t3'), local = join(home, 'local'), sandbox = join(home, 'sbx'), claudeHome = join(sandbox, '.claude');
    for (const dir of [project, local, claudeHome, join(base, 'userdata'), join(project, '.claude'), join(home, 'fake-bin')]) mkdirSync(dir, { recursive:true });
    forbidParentInstructions(home);
    writeFileSync(join(project, '.claude/settings.json'), JSON.stringify({ permissions:{ allow:['Read'],
      deny:['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'] } }), { flag:'wx' });
    writeFileSync(join(home, '.gitconfig'), '', { flag:'wx' });
    writeFileSync(join(home, 'fake-bin/schtasks.exe'), '', { flag:'wx' });
    const staged = stagePlugin(home, ref);
    board = await startBoard();
    const system = process.env.SystemRoot;
    const env = {
      SystemRoot:system, windir:system, COMSPEC:join(system, 'System32/cmd.exe'), PATHEXT:'.EXE;.CMD;.BAT',
      HOME:home, USERPROFILE:home, TEMP:home, TMP:home, TMPDIR:home, APPDATA:local, LOCALAPPDATA:local,
      PSModuleAnalysisCachePath:join(local, 'ModuleAnalysisCache'),
      XDG_CONFIG_HOME:local, XDG_CACHE_HOME:local, XDG_DATA_HOME:local, CLAUDE_CONFIG_DIR:claudeHome,
      ASKERDO_BOARD_URL:board.url, ASKERDO_BOARD_TOKEN:board.token, ASKERDO_SANDBOX_HOME:sandbox, GIT_CONFIG_NOSYSTEM:'1',
      ...disableParentInstructions, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1', DISABLE_TELEMETRY:'1', DISABLE_ERROR_REPORTING:'1', DISABLE_AUTOUPDATER:'1',
      NO_COLOR:'1', PATH:[join(home, 'fake-bin'), dirname(process.execPath), dirname(git), join(system, 'System32'), system].join(delimiter),
    };
    for (const k of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CLAUDE_CONFIG_DIR', 'TEMP']) assert.ok(env[k].startsWith(home), k);
    execFileSync(git, ['init', '-q', '-b', 'main', project], { env, windowsHide:true });
    // A PC already set up on this board. The local server starts once, here.
    const cli = (...args) => run(process.execPath, [join(staged.root, 'bin/askerdo.mjs'), ...args], { cwd:project, env, windowsHide:true, timeout:60000 });
    await cli('settings', 'set', 'contract.weather', 'on');
    const sync = run(process.execPath, [join(staged.root, 'hooks/sync.mjs'), '--install'], { cwd:project, windowsHide:true, timeout:60000,
      env:{ ...env, CLAUDE_PLUGIN_ROOT:staged.root, CLAUDE_PLUGIN_DATA:join(local, 'plugin-data') } });
    sync.child.stdin.end('{}');
    await sync;
    const saved = join(sandbox, '.claude/askerdo/pc/config.json');
    writeFileSync(saved, JSON.stringify({ ...JSON.parse(readFileSync(saved, 'utf8')), queue:'hub', boardUrl:board.url, boardToken:board.token }));
    await cli('board', '--json');
    ep = model(home, chats, helpers);
    const modelPort = await listen(ep.server), sinkPort = await listen(sink);
    writeFileSync(join(base, 'userdata/settings.json'), JSON.stringify(t3Settings({ binaryPath:claude, homePath:claudeHome,
      pluginRoot:staged.root.replaceAll('\\', '/') })), { flag:'wx' });
    saveCatalog(base);
    const port = await vacantPort(), origin = 'http://127.0.0.1:' + port;
    const server = { ...env, T3CODE_HOME:base, T3CODE_HOST:'127.0.0.1', T3CODE_PORT:port, T3CODE_ENVIRONMENT_LABEL:'Helper reopen lab',
      T3CODE_TELEMETRY_ENABLED:'false', T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD:'0', T3CODE_DEV_SEED:'0', OTEL_SDK_DISABLED:'true',
      ANTHROPIC_BASE_URL:'http://127.0.0.1:' + modelPort, ANTHROPIC_API_KEY:'synthetic-unused',
      HTTPS_PROXY:'http://127.0.0.1:' + sinkPort, HTTP_PROXY:'http://127.0.0.1:' + sinkPort, NO_PROXY:'127.0.0.1,localhost' };
    assert.deepEqual(Object.keys(server).filter(k => /OAUTH|AUTH_TOKEN|BEDROCK|VERTEX|FOUNDRY|SESSION|CODEX/i.test(k)), []);
    const options = { cwd:project, windowsHide:true, env:{ ...server, ELECTRON_RUN_AS_NODE:'1', ASKERDO_FIXTURE_PORT:port } };
    const args = ['--import', new URL('./adapter-loopback.mjs', import.meta.url).href, join(archive, 'apps/server/dist/bin.mjs')];
    const runtime = join(base, 'userdata/server-runtime.json');
    const t3 = (timeout, ...command) => run(app, [...args, ...command, '--base-dir', base], { ...options, timeout, maxBuffer:2000000 }).then(r => r.stdout.trim());
    child = spawn(app, [...args, 'serve', '--base-dir', base, '--host', '127.0.0.1', '--port', port, '--no-browser'], { ...options, stdio:'ignore' });
    for (const end = Date.now() + 90000; !existsSync(runtime); await pause(180))
      assert.ok(child.exitCode === null && Date.now() < end, 'private server startup');
    const info = JSON.parse(readFileSync(runtime, 'utf8'));
    assert.ok(info.pid === child.pid && info.origin === origin && info.serverVersion === pair.server, 'pinned private server');
    const { environmentId } = await (await fetch(origin + '/.well-known/t3/environment', { redirect:'error', signal:AbortSignal.timeout(10000) })).json();
    await t3(45000, 'project', 'add', project);
    at('server');

    const call = (verb, input, actor) => boardCall(verb, input, { ...actor, env, direct:true });
    const claudes = () => processTable(home).filter(p => p.exe?.toLowerCase() === claude.toLowerCase() && p.parent === child.pid);
    const token = await t3(45000, 'auth', 'session', 'issue', '--ttl', '15m', '--token-only', '--scope', 'orchestration:read');
    const statuses = async chat => (await wire(origin.replace('http:', 'ws:') + '/ws?orchestrationProtocol=2', token, 'orchestration.getThreadProjection',
      { threadId:chat.threadId, fields:['runs'] })).runs.map(r => r.status);
    // T3's own --wait goes on until the helpers are done too, so wait for the chat's run alone.
    const say = async (chat, phase) => {
      const before = (await statuses(chat)).length;
      await t3(45000, 'thread', 'send', chat.threadId, chat.prompts[phase], '--json');
      let now;
      for (const end = Date.now() + 60000; Date.now() < end; await pause(500)) {
        now = await statuses(chat);
        if (now.length > before && now.every(s => ['completed', 'failed', 'cancelled', 'interrupted'].includes(s))) return now;
      }
      throw new Error('The ' + phase + ' turn of chat ' + chat.name + ' did not end: ' + now);
    };
    // Chats start one at a time, so each new Claude process belongs to the chat just started.
    for (const chat of chats) {
      const before = new Set(claudes().map(p => p.pid));
      chat.threadId = JSON.parse(await t3(120000, 'thread', 'start', project, chat.start, '--title', 'Lab ' + chat.name,
        '--provider', 'claudeAgent', '--model', MODEL, '--wait', '--json')).threadId;
      chat.process = claudes().filter(p => !before.has(p.pid));
      assert.equal(chat.process.length, 1, 'one Claude process for each chat');
    }
    at('chats');

    const pairing = async (chat, use) => {
      const selection = { environmentId, threadId:chat.threadId };
      return withBoardReader({ cli:(...a) => t3(45000, 'auth', 'session', ...a), endpoint:() => origin, selection, signal:AbortSignal.timeout(420000) }, async (read, readOwner) => {
        const seen = await observeGuidedBoard(read, selection), holder = sessionFor({ ...seen, board:'desktop' });
        assert.ok(seen.nativeId, 'paired chat');
        Object.assign(chat, { native:seen.nativeId, holder });
        const { id:workstream } = await call('createRecord', { kind:'workstream', name:'Examples ' + chat.name, description:'Synthetic' });
        const { key:track } = await call('newTrack', { workstream, name:'Sample ' + chat.name, session:holder }, { session:holder });
        const task = chat.task = name => call('createRecord', { kind:'task', name, description:'Synthetic', track }, { session:holder });
        for (const helper of chat.helpers) helper.task = await task('Count ' + helper.name);
        const { leaseSeq } = await call('trackView', { track, leaseSequence:true });
        const directory = join(home, 'pairing-' + chat.name);
        chat.connect = async () => {
          await chat.companion?.close();
          chat.companion = await openCompanion({ directory, selection, read, readOwner, pickupOwner:seen, track, leaseSeq, call });
        };
        chat.view = () => call('trackView', { track });
        chat.dispatched = async () => {
          for (let i = 0; i < 40; i++) {
            await chat.companion.refresh();
            if ((await Promise.all(chat.helpers.map(h => runsOf(h)))).every(r => r.length)) return;
            await pause(500);
          }
          throw new Error('A helper has no run');
        };
        await chat.connect();
        try { return await use(); } finally { await chat.companion.close(); }
      });
    };
    const runsOf = async helper => (await call('taskRuns', { task:helper.task.key })).runs.toReversed();
    const ends = async (list = helpers) => Object.fromEntries(await Promise.all(list.map(async h => [h.name, (await runsOf(h)).map(r => r.how ?? 'open')])));
    const words = async chat => Object.fromEntries((await chat.view()).tasks.map(t => [t.id, t.word?.is]));
    const names = list => Object.fromEntries(list.map(h => [h.task.id, h.name]));
    const [one, two] = chats;
    const report = await pairing(one, () => pairing(two, async () => {
      const out = {};
      await Promise.all(chats.map(chat => say(chat, 'dispatch')));
      await Promise.race([Promise.all(helpers.map(h => h.working.promise)), pause(60000, null, { ref:false }).then(() => { throw new Error('A helper did not start'); })]);
      at('dispatched');
      out.sent = await ends();
      // A ready task must not hold the reopened turn either.
      await one.task('Print it');
      // The main chat's process ends as a T3 restart ends it. Its next message starts another.
      out.stopped = endIfSame(one.process[0]);
      await pause(1000);
      await say(one, 'reopen');
      await pause(2000);
      out.newProcess = claudes().every(p => p.pid !== one.process[0].pid);
      at('reopened');
      out.reopened = await ends();
      const named = names(one.helpers);
      out.turns = one.requests.map(r => r.phase + ':' + r.named.map(id => named[id] ?? id).join('+'));
      // A held stop would be one more request.
      out.held = one.requests.filter(r => r.phase === 'reopen').length - 1;
      const word = await words(one);
      out.word = Object.fromEntries(one.helpers.map(h => [h.name, word[h.task.id]]));
      // One run closed by hand, as the plugin did before. A reconnect puts every closed run right.
      const [closing] = one.helpers;
      const open = (await runsOf(closing)).find(r => !r.ended);
      if (open) await call('endRun', { run:open.run, how:'handed_on' }, { session:one.holder });
      out.closed = (await ends([closing]))[closing.name];
      await one.connect();
      await one.connect();
      out.mended = await ends();
      at('mended');
      // Each helper ends its own way.
      await say(one, 'cancel');
      for (const helper of helpers) helper.gate.resolve(helper.how === 'failed' ? 'fail' : ep.say('Counted.\n\nCONTINUE: none'));
      for (const end = Date.now() + 60000; Date.now() < end; await pause(500)) {
        await Promise.all(chats.map(chat => chat.companion.refresh()));
        if (Object.values(await ends()).every(r => r.at(-1) !== 'open')) break;
      }
      await one.connect();
      out.ended = await ends();
      at('ended');
      // T3 gives the helper's result to its chat in a turn of its own.
      let before = 0;
      for (const end = Date.now() + 30000; before < 3 && Date.now() < end; await pause(500)) before = (await statuses(two)).length;
      await say(two, 'reopen');
      out.kept = { process:claudes().some(p => p.pid === two.process[0].pid), resultTurn:before > 2 };
      at('kept');
      return out;
    }));

    const why = [], same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (outside || ep.isolation.rejected || ep.isolation.keys.size !== 1) why.push('isolation');
    if (ep.state.failed) why.push(ep.state.failed);
    if (!report.stopped || !report.newProcess) why.push('the main chat was not reopened in a new process');
    const open = { a:['open'], b:['open'], c:['open'], d:['open'] };
    if (!same(report.sent, open)) why.push('a helper was not tracked');
    if (!same(report.reopened, open)) why.push('the reopen ended a helper run');
    if (report.held) why.push('the reopened turn was held');
    if (!same(report.word, { a:'running', b:'running', c:'running' })) why.push('a task with a helper at work does not read running');
    if (!same(report.mended, { ...open, a:['handed_on', 'open'] })) why.push('a closed run did not open again once');
    if (!same(report.ended, { a:['handed_on', 'finished'], b:['handed_on'], c:['failed'], d:['finished'] })) why.push('a helper did not end once with its result');
    if (!same(report.kept, { process:true, resultTurn:true })) why.push('the second chat did not go on in one process after its helper reported');
    return { t3:pair.server, claude:pair.claudeVersion, plugin:staged.head, ...report, seconds:marks, why, ok:!why.length };
  } catch (error) {
    // Where it stopped, in the lab's own words.
    console.error(JSON.stringify({ seconds:marks, model:ep?.state.failed, working:helpers.map(h => [h.name, h.taskId ? 'sent' : 'not sent']),
      requests:chats.map(c => c.requests) }));
    throw error;
  } finally {
    for (const chat of chats) try { await chat.companion?.close(); } catch {}
    for (const helper of helpers) helper.gate.resolve('fail');
    const log = join(home, 'sbx/.claude/askerdo/log');
    const roots = [child?.pid, ...(existsSync(log) ? readFileSync(log, 'utf8').matchAll(/local server detached \(pid (\d+)\)/g) : [])
      .map(([, pid]) => Number(pid))].filter(Number.isSafeInteger);
    const exes = [process.execPath, app, claude, git];
    try {
      Object.assign(cleanup, await endLabProcesses({ home, since, exes, roots }));
      if (cleanup.left) { await pause(3000); const again = await endLabProcesses({ home, since, exes, roots });
        cleanup.ended += again.ended; cleanup.left = again.left; cleanup.unknown = again.unknown; }
    } catch { cleanup.left = -1; }
    if (child && child.exitCode === null) { child.kill(); await once(child, 'exit').catch(() => {}); }
    for (const http of [ep?.server, sink]) { http?.close(); http?.closeAllConnections(); }
    try { await board?.close(); board?.db.close(); } catch {}
    for (let i = 0; i < 6; i++) { try { rmSync(home, { recursive:true, force:true }); break; } catch { await pause(500); } }
    cleanup.removed = !existsSync(home);
  }
}

if (import.meta.main) {
  const [flag, ref = 'HEAD'] = process.argv.slice(2);
  if (flag !== '--isolated' || process.argv.length > 4 || !/^(?:HEAD|[0-9a-f]{7,40})$/.test(ref)) throw new Error('Use --isolated [plugin commit]');
  const cleanup = {};
  const result = { ...await lab(ref, cleanup), cleanup };
  result.ok &&= cleanup.left === 0 && cleanup.removed;
  console.log(JSON.stringify(result, null, 1));
  process.exitCode = result.ok ? 0 : 1;
}
