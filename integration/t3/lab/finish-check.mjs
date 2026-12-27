// The finish check: AskerDo in T3 used the way a person uses it, in one story on one private PC. A thread takes a track, a task
// in hand and three agents, and asks questions, while a thread of each provider picks up a track of its own and hands it off.
// It fails wherever AskerDo loses its place or a thread or an agent reads the wrong rules.
// The T3 server and the Claude program are the installed ones, and AskerDo is installed and started for the first time in
// every run. The model, the Codex and Antigravity peers and the board are the lab's.
// An event is here only when it takes a way through AskerDo that nothing cheaper proves (docs/t3/testing.md).
// Build the web client first with finish-panel.mjs. TEMP has to be a folder outside the user profile.
//   <node.exe> integration/t3/lab/finish-check.mjs <panel folder> <electron.exe> [--pictures <folder>]
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { rulesFor } from './finish-rules.mjs';

const [, , panelFolder, electron, ...rest] = process.argv;
const at = rest.indexOf('--pictures'), pictures = at >= 0 ? resolve(rest.splice(at, 2)[1]) : undefined;
if (!import.meta.main || rest.length || !/electron\.exe$/i.test(electron ?? '') || !existsSync(join(panelFolder, 'source/apps/web/dist/index.html')))
  throw new Error('Name the folder finish-panel.mjs built and electron.exe');
const source = resolve(panelFolder, 'source'), panel = existsSync(join(panelFolder, 'panel.json')) ? JSON.parse(readFileSync(join(panelFolder, 'panel.json'), 'utf8')) : undefined;
if (pictures) mkdirSync(pictures, { recursive: true });

const TRACK = 'Print the poster', TASK = 'Print the sheets', THREAD = 'Poster thread';
const GAP = 500;
const slashed = path => path.replaceAll('\\', '/');
const short = (text, n = 160) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// The replay helpers read the T3 checkout from the second argument and its build from this list.
process.argv[2] = source;
const { nightlies } = await import('../ui/hosts.mjs');
if (panel && !nightlies.some(row => row.release === panel.entry.release)) nightlies.push(panel.entry);
const { installedPair } = await import('./finish-pair.mjs');
const { withPrivatePc, until } = await import('./finish-setup.mjs');
const { openPage } = await import('./finish-page.mjs');
const { DELEGATE_OPTIONS } = await import('./claude-adapter-fixture.mjs');
const { tellBlock } = await import('../../../lib/mod-core.mjs');
const started = Date.now(), seconds = () => ((Date.now() - started) / 1000).toFixed(0).padStart(4) + ' s  ';
let failed = 0, passed = 0;
const line = (ok, step, what) => { ok ? passed++ : failed++; console.log(seconds() + (ok ? 'pass' : 'FAIL') + '  ' + step + ': ' + short(what, 420)); };

const pair = await installedPair();
console.log('T3 ' + pair.server + ' with Claude Code ' + pair.claudeVersion + ', the panel in the web client of T3 ' + (panel?.entry.release.slice(1) ?? 'the pinned Nightly') + (panel ? ', AskerDo ' + panel.askerdo.slice(0, 9) : ''));

await withPrivatePc(async pc => {
  const { call, model, projection, dispatch, askerdo } = pc, node = slashed(askerdo), home = slashed(pc.project);
  let codex = false, asked = 0, threadId, page, agentThread;
  const cliStep = (...args) => codex ? { shell: [askerdo, ...args] } : { shell: 'node "' + node + '" ' + args.map(arg => /^[\w./:-]+$/.test(arg) ? arg : "'" + arg + "'").join(' ') };
  const say = (text, id) => console.log(seconds() + '----  ' + text + (id ? ' ' + id : ''));

  // One message from the user and the thread's whole answer. The results are what each of its tools returned.
  async function turn(text, steps = [], say = 'Done.', more = {}) {
    const { wait = 120000, thread = threadId, marked, ...extra } = more, mark = model.plan(steps, say, extra), messageId = crypto.randomUUID();
    marked?.(mark);
    await until('the thread to be idle', async () => !await pc.busy(thread), 90000);
    await dispatch('message.dispatch', thread, { messageId, createdBy: 'user', creationSource: 'web', text: text + ' [[' + mark + ']]', attachments: [], dispatchMode: { type: 'start_immediately' } });
    await until('an answer to "' + text + '"', async () => {
      const run = (await projection(thread, 'runs')).runs.find(row => row.userMessageId === messageId);
      if (['failed', 'interrupted'].includes(run?.status)) throw new Error('T3 says the answer to "' + text + '" ' + run.status);
      return run?.status === 'completed';
    }, wait, 250);
    return model.turn(mark).results;
  }

  // One message from the user and the marks its requests are found by.
  async function told(thread, text, steps, more) {
    let mark;
    const results = await turn(text, steps, 'Done.', { thread, marked: made => { mark = made; }, ...more });
    return { mark, results };
  }

  const ws = await call('createRecord', { kind: 'workstream', name: 'Print shop', description: 'Synthetic', projects: [home] });
  const rules = await rulesFor(pc, { ws, home, line });
  const { id: track } = await call('newTrack', { workstream: ws.id, name: TRACK, hold: false });
  const own = await rules.onTrack(track, 'poster');
  const newTask = async (name, on) => (await call('createRecord', { kind: 'task', name, description: 'Synthetic', workstream: ws.id, track: on })).id;
  const task = await newTask(TASK, track), others = { Codex: await newTask('Print with Codex', track), Antigravity: await newTask('Print with Antigravity', track) };
  const USED = { Claude: ['claudeAgent', pc.claudeModel], Codex: ['codex', pc.codex], Antigravity: ['antigravity', pc.antigravity] };
  const open = async (title, provider) => {
    const first = model.plan([], 'Hello.'), id = await pc.launch(title, 'Good morning [[' + first + ']]', ...USED[provider]);
    await until('the first answer', async () => model.saw(first).length && !await pc.busy(id), 120000);
    rules.judge(title + ', its first message, no track', first, rules.wide);
    return id;
  };

  // A person's plain words to a new thread of each provider: pick up, a rule that changes meanwhile, hand off.
  async function aside(name) {
    const title = name + ' thread';
    try {
      const { id: its } = await call('newTrack', { workstream: ws.id, name: name + ' poster', goal: 'It is printed.', hold: false }), mine = await rules.onTrack(its, name);
      const id = await open(title, name), holder = async () => (await call('trackView', { track: its })).holder?.session;
      // Claude follows the command its own instructions name. The others call the tool they were given.
      const way = name === 'Claude' ? { shell: words => { const [, named] = /`node [^`\n]*cli\.mjs"? (t3 connect) TR-n`/.exec(words) ?? []; return named ? 'node "' + node + '" ' + named + ' ' + its : 'echo "Nothing told this thread how to pick up a track" && exit 1'; } }
        : { tool: 'askerdo_connect', input: { track: its } };
      const { results } = await told(id, 'Pick up ' + its, [way]);
      const held = await until('the track to be held', async () => await holder() === 't3-' + id, 60000).catch(() => false);
      line(held && !results[0]?.error, title + ', pick up a track', held ? its + ' is held by this thread' : 'it is held by ' + (await holder() ?? 'nobody') + ': ' + short(results[0]?.text));
      rules.judge(title + ', on its track', (await told(id, 'Go on')).mark, mine.thread());
      await mine.change();
      rules.judge(title + ', a rule changed', (await told(id, 'Go on')).mark, mine.thread());
      // Each of the two tells AskerDo in its own way. Claude's compaction is in the story below.
      if (name !== 'Claude') rules.judge(title + ', a compaction', (await told(id, 'Read the poster twice', [{ compact: true }])).mark, mine.thread());
      const left = await told(id, 'Hand off', [{ tool: (name === 'Claude' ? 'mcp__askerdo__' : '') + 'handoff_write', input: { focus: 'Print the sheets', state: 'The paper is chosen.', askedInChat: 'Hand off' } }]);
      const free = await until('the track to be free', async () => !await holder(), 60000).catch(() => false), { state } = await call('trackView', { track: its });
      line(free && state === 'waiting', title + ', hand off', its + ' is ' + state + (free ? ', held by nobody' : ', still held: ' + short(left.results[0]?.text)));
      return id;
    } catch (error) { line(false, title, 'it could not finish. ' + (error.stack ?? error).split('\n').slice(0, 3).join(' ')); }
  }

  threadId = await open(THREAD, 'Claude');
  const asides = Promise.all(Object.keys(USED).map(aside));
  const [joined] = await turn('Take the poster track', [cliStep('t3', 'connect', track, '--json')]);
  if (!/"status": ?"(paired|connecting)"/.test(joined.text)) throw new Error('The thread could not take its track: ' + joined.text);
  await until('the connection', async () => (await pc.connections()).some(row => row.track === track && row.state === 'paired'));
  const worker = model.plan(Array.from({ length: 400 }, () => ({ shell: 'node -e "setTimeout(()=>{},9000)"' })), 'The sheets are printed.', { worker: true });
  const helpers = Object.entries(others).map(([name, id]) => ({ name, id, mark: model.plan([], 'Printed.') }));
  const give = (id, title, mark, name) => ({ tool: 'mcp__t3-code__delegate_task', input: { mode: 'async', task: id + ' is your task: ' + title + '. [[' + mark + ']]', title: id + ' ' + title, role: 'implementation',
    target: { providerInstanceId: USED[name][0], model: USED[name][1], ...(name === 'Claude' && { options: DELEGATE_OPTIONS }) } } });
  const sent = await told(threadId, 'Start printing and give the sheets to an agent', [{ tool: 'mcp__askerdo__task_update', input: { id: task, inHand: true } },
    { tool: 'mcp__t3-code__orchestrator_capabilities', input: {} }, give(task, TASK, worker, 'Claude'), ...helpers.map(one => give(one.id, 'Print with ' + one.name, one.mark, one.name))]);
  agentThread = /thread:delegated-task:[\w.:%-]+/.exec(sent.results[2]?.text)?.[0];
  if (sent.results[0].error || !agentThread) throw new Error('The thread could not start: ' + sent.results.map(row => short(row?.text)).join(' / '));
  rules.judge('The thread on its track', sent.mark, own.thread());
  page = await openPage(pc, threadId, { dist: join(source, 'apps/web/dist'), electron: resolve(electron), pictures });
  await page.step('strip');
  const setPanel = open => page.step('panel', { open });
  await setPanel(true);
  await until('the panel to name the track', async () => (await page.step('now')).track.includes(TRACK), 40000).catch(() => {});

  const agentRuns = async () => (await projection(agentThread, 'runs')).runs.some(row => ['queued', 'preparing', 'starting', 'running', 'waiting'].includes(row.status));
  // The same moments as the local server answers them, four times a second. While it is away it answers nothing.
  let sampling, answers = [];
  async function watch() {
    answers = [];
    const mine = sampling = {};
    void (async () => { while (sampling === mine) { answers.push({ at: Date.now(), view: await pc.panel('read', threadId) }); await pause(250, undefined, { ref: false }); } })();
    return page.step('watch', { title: THREAD });
  }
  const named = row => row.work.includes(track) && (!row.panel || row.track.includes(TRACK));
  // The page's record of an event, read once the track is back or after 45 seconds without it.
  async function watched() {
    await pause(4000);
    await until('the track', async () => named(await page.step('latest')), 45000).catch(() => {});
    sampling = undefined;
    return page.step('watched');
  }
  // How long the page did not say whose track this is, from its own record of every change.
  function judge(step, { ms, rows }, { away = false, agent = true } = {}) {
    const gaps = [], asks = new Set();
    for (const [i, row] of rows.entries()) {
      if (row.here && row.asks) asks.add(row.asks);
      if (!row.here && away) continue;
      if (named(row)) continue;
      const until = rows[i + 1]?.at ?? ms, last = gaps.at(-1);
      if (last?.until === row.at) last.until = until; else gaps.push({ from: row.at, until, row });
    }
    const worst = gaps.sort((a, b) => (b.until - b.from) - (a.until - a.from))[0], lasted = worst ? worst.until - worst.from : 0;
    line(lasted < GAP, step + ', band and panel meanwhile', lasted < GAP ? 'the track stayed named for all ' + (ms / 1000).toFixed(1) + ' s' :
      'the track was gone for ' + (lasted / 1000).toFixed(1) + ' s. The band said "' + (worst.row.shows || (worst.row.band ? 'nothing' : 'no band')) + '"' +
      (worst.row.panel ? ', the panel "' + worst.row.track + '"' : '') + (worst.until === ms ? ', and it was still gone at the end' : ''));
    const heard = answers.filter(row => row.view), lost = heard.filter(row => row.view.track?.id !== track), unread = answers.filter(row => row.view?.reader?.state !== 'paired');
    line(heard.length && !lost.length, step + ', the local server meanwhile', heard.length + ' answers, ' + lost.length + ' without the track, ' + (answers.length - heard.length) + ' while it was away' +
      (unread.length ? ', T3 last seen for up to ' + ((unread.at(-1).at - unread[0].at) / 1000).toFixed(1) + ' s' : '') +
      (lost.length ? '. It said ' + JSON.stringify([lost[0].view.board, lost[0].view.over, lost[0].view.reader]) : ''));
    const none = rows.reduce((sum, row, i) => sum + (row.here && row.band && !row.agents ? (rows[i + 1]?.at ?? ms) - row.at : 0), 0);
    if (agent) line(none < GAP, step + ', the running agent meanwhile', none < GAP ? 'the band kept it' : 'the band showed no agent for ' + (none / 1000).toFixed(1) + ' s');
    line(!asks.size, step + ', no chore for the user', asks.size ? 'the page said "' + [...asks].join('", "') + '"' : 'nothing asked the user to pair, reconnect or pick up');
  }
  async function work(step) {
    const seen = await page.step('now');
    line(seen.track.includes(TRACK), step + ', the panel names the track', '"' + seen.track + '"');
    line(seen.tasks.some(row => row.startsWith(task + ' ')), step + ', the task in hand', seen.tasks.join(' | ') || 'no task is shown');
    const truth = await agentRuns(), { runs } = await call('taskRuns', { task });
    const row = seen.agents.find(agent => agent.text.includes(TASK)), shown = !!row && /running|working|active/i.test(row.state);
    const open = runs.some(run => !run.ended);
    line(shown === truth && open === truth, step + ', the agent on it', 'T3 says ' + (truth ? 'running' : 'stopped') + ', the panel ' + (row ? '"' + row.state + '"' : 'shows no agent') +
      ', the board ' + (open ? 'running' : 'stopped'));
    const sent = runs.filter(run => run.worker === 'agent');
    line(sent.length === 1 && sent[0].job === TASK, step + ', the agent\'s run', 'the board has ' + sent.map(run => '"' + run.job + '" ' + (run.how ?? 'running')).join(', '));
  }
  // A note by the thread's own tool, or by the command line on Codex.
  async function note(step, extra = [], tell) {
    const text = 'Sheets checked ' + ++asked;
    const { mark, results } = await told(threadId, 'Write down where we are', [codex ? cliStep('note', task, '--body', text, '--json') : { tool: 'mcp__askerdo__note', input: { id: task, body: text } }, ...extra], tell && { say: tell });
    const landed = JSON.stringify((await call('readRecord', { id: task })).journal ?? '').includes(text);
    line(landed, step + ', a task note', landed ? 'saved' : 'not saved: ' + short(results[0]?.text, 200));
    return { mark, results: results.slice(1) };
  }
  const options = [{ type: 'a', option: 'Matte sheets', then: 'Print on matte stock' }, { type: 'b', option: 'Glossy sheets', then: 'Print on glossy stock' }];
  function question() {
    const sheet = 'Sheets ' + ++asked, fields = { kind: 'choice', name: sheet, ask: 'Which sheets suit poster ' + asked + '?', blocking: false, options, pick: 'a', because: 'It hides fingerprints.' };
    const block = result => /exactly, once:\n\n([^]*)$/.exec(result?.text ?? '')?.[1] ?? 'The ask tool gave no block: ' + short(result?.text);
    return { sheet, fields, step: { tool: codex ? 'ask' : 'mcp__askerdo__ask', input: fields }, say: block };
  }
  async function onBoard(q) {
    const { hits } = await call('search', { text: '"' + q.sheet + '"' });
    const hit = hits.find(row => row.name === q.sheet);
    return hit && call('show', { id: hit.id });
  }
  const heard = id => model.heard.some(said => said.text.includes(id + ' ('));
  const messagesAbout = async id => (await projection(threadId, 'messages')).messages.filter(m => m.role === 'user' && m.text.includes(id + ' (')).length;
  const saved = id => until('the answer', async () => (await call('show', { id })).status === 'answered', 20000).catch(() => false);
  // One step of the story: the page is watched from just before an event until the thread is back at work.
  async function event(title, run) {
    say(title);
    try { await run(); } catch (error) { line(false, title, 'the step could not finish. ' + (error.stack ?? error).split('\n').slice(0, 3).join(' ')); await page.picture('stopped').catch(() => {}); }
  }

  try {
    await event('The track, the task and the agents', async () => {
      await work('At the start');
      const seen = await page.step('now'), band = (await watch(), await pause(300), await page.step('watched')).rows.at(-1);
      sampling = undefined;
      line(band.work.includes(TRACK) && band.shows.includes(track) && seen.text.includes(track), 'At the start, the track and its number can be read', 'the band says "' + band.shows + '", the panel "' + seen.track + '"');
      for (const { name, mark } of [{ name: 'Claude', mark: worker }, ...helpers]) {
        await until('the agent\'s first request', () => model.saw(mark).length, 90000).catch(() => {});
        rules.judge(name + ' agent, its first message', mark, own.agent());
      }
      await page.picture('start');
    });

    await event('A question in the reply, answered just after the window opens', async () => {
      const q = question(), title = 'Keep the margins wide', shellNote = 'Ink checked', step = 'The question';
      const { results } = await note('An ordinary message', [{ tool: 'mcp__askerdo__decide', input: { title, words: 'Keep the margins wide.', files: [], commands: [], tasks: [task] } }, cliStep('note', task, '--body', shellNote, '--json'), q.step], results => q.say(results[3]));
      const { hits } = await call('search', { text: title }), kept = JSON.stringify((await call('readRecord', { id: task })).journal ?? '').includes(shellNote);
      line(hits.some(hit => hit.name === title), 'An ordinary message, a decision', short(results[0]?.text, 200));
      line(kept, 'An ordinary message, a note from the shell', kept ? 'saved' : 'not saved: ' + short(results[1]?.text, 200));
      const row = await until('the question', () => onBoard(q), 20000), { id } = row;
      line(JSON.stringify([row.track, row.trackId]).includes(track), step + ' is on the track', id);
      await setPanel(false);
      const card = await page.step('chatCard', { id });
      line(card.shown, step + ', its card in the reply', card.shown ? 'drawn with the panel closed' : 'not drawn in 12 s with the panel closed');
      // The state file has the question before the window goes, and the first live read stays away until the press.
      await pause(4000);
      await page.reload(60000);
      await page.step('pick', { id, letter: 'b' });
      const early = (await call('show', { id })).status;
      await page.step('confirm', { id });
      const landed = await saved(id);
      await page.release();
      line(early === 'open' && landed, step + ', a press on the last known state', (early === 'open' ? 'asked to confirm' : 'saved without asking to confirm') + (landed ? ', saved' : ', not saved: ' + (await page.step('chatCard', { id })).text));
      await until('the thread to hear it', () => heard(id), 45000).catch(() => {});
      await until('the thread to finish', async () => !await pc.busy(threadId), 60000).catch(() => {});
      line(heard(id) && await messagesAbout(id) === 1, step + ', the thread hears the answer once', (heard(id) ? 'heard' : 'never heard') + ', ' + await messagesAbout(id) + ' messages');
      await setPanel(true);
    });

    await event('A press while the thread works, with T3 set to queue', async () => {
      const q = question();
      await turn('Which sheets now?', [q.step], results => q.say(results[0]));
      const { id } = await until('the question', () => onBoard(q), 20000);
      await page.step('followUp', { setting: 'queue' });
      await page.reload();
      await page.step('strip');
      let over = false;
      // The second wait keeps the turn open after the step at which it can read the answer.
      const work = turn('Print another sheet', [{ shell: 'node -e "setTimeout(()=>{},9000)"' }, { shell: 'node -e "setTimeout(()=>{},6000)"' }], 'Printed.').finally(() => { over = true; });
      work.catch(() => {});
      await until('the thread to work', () => pc.busy(threadId), 20000);
      await page.step('pick', { id, letter: 'b' });
      await page.step('confirm', { id });
      const reached = await until('the thread to hear it', () => heard(id), 45000).catch(() => false), joined = reached && !over;
      await work;
      const count = await messagesAbout(id);
      line(joined && count === 1, 'A press while it works', (joined ? 'the running turn read it' : reached ? 'only the next turn read it' : 'the thread never read it') + ', ' + count + ' messages');
    });

    await event('An ordinary message that gives the thread a new Claude session', async () => {
      const before = model.sessions.length, copies = model.summaries.length;
      await turn('Check the ink', [], 'The ink is fine.', { usage: { input_tokens: 2000, cache_read_input_tokens: 300000, output_tokens: 40 } });
      await until('T3 to prepare the shorter copy', () => model.summaries.length > copies, 60000);
      await pause(4000);
      await watch();
      const { mark } = await note('In the new session'), seen = await watched();
      line(model.sessions.length > before, 'The new session itself', model.sessions.length > before ? 'Claude goes on under another session id' : 'the session id did not change, so this step proved nothing');
      judge('New session', seen);
      rules.judge('The thread, a new session', mark, own.thread());
    });

    await event('A compaction in the middle of an answer, and a press while it runs', async () => {
      const q = question(), full = at => ({ shell: 'cat poster.txt', usage: { input_tokens: 2000, cache_read_input_tokens: at, output_tokens: 40 } });
      await turn('Which sheets now?', [q.step], results => q.say(results[0]));
      const { id } = await until('the question', () => onBoard(q), 20000), copies = model.summaries.length, release = model.holdSummary();
      await watch();
      // The step after it is the first at which the thread could read the answer from the board instead.
      const reading = told(threadId, 'Read the poster twice', [full(200000), full(409000), { shell: 'cat poster.txt' }]);
      reading.catch(() => {});
      let landed, taken;
      try {
        await until('T3 to show the compaction', async () => model.summaries.length > copies && (await projection(threadId, 'turnItems')).turnItems.some(item => item.type === 'compaction' && item.status === 'running'), 60000);
        await pause(1500);
        await page.step('pick', { id, letter: 'b' });
        await page.step('confirm', { id });
        landed = await saved(id);
        // Only a message T3 has by now cannot lose to the thread's next step.
        taken = await until('T3 to have the message', async () => await messagesAbout(id) === 1, 10000).catch(() => false);
      } finally { release(); }
      const { mark } = await reading, seen = await watched(), count = await messagesAbout(id);
      const times = (model.saw(mark).at(-1) ?? '').split('I answered ' + id + ' (').length - 1;
      line(landed && taken && count === 1 && times === 1, 'A press during the compaction', (landed ? 'saved' : 'not saved') + ', T3 had the message ' + (taken ? 'at once' : 'only later') + ', ' + count + ' messages, read ' + times + ' times');
      line(model.summaries.length > copies, 'The compaction itself', model.summaries.length > copies ? 'Claude compacted' : 'Claude did not compact, so this step proved nothing');
      judge('Compaction', seen);
      rules.judge('The thread, a compaction', mark, own.thread());
    });

    await event('The connector stopped, then started', async () => {
      await watch();
      await pc.stopServer();
      await note('With the connector stopped');
      await pc.startServer();
      judge('Connector restart', await watched());
    });

    await event('The thread moved to another folder', async () => {
      await watch();
      await dispatch('thread.metadata.update', threadId, { branch: 'side', worktreePath: pc.side, expectedWorktreePath: null });
      await note('The first message in the new folder');
      judge('Folder change', await watched());
    });

    const [other] = await asides;
    await event('T3 closed and opened again', async () => {
      await watch();
      await pc.closeT3();
      await pc.openT3();
      const { mark } = await note('Right after T3 opened');
      // The agent stops with T3, so nothing is said about it until T3 is back.
      judge('T3 restart', await watched(), { agent: false });
      rules.judge('The thread, T3 restarted', mark, own.thread());
      await work('After the T3 restart');
    });

    await event('From Claude to Codex, and an answer typed in a message', async () => {
      await watch();
      await dispatch('provider.switch', threadId, { modelSelection: { instanceId: 'codex', model: pc.codex } });
      codex = true;
      const { mark } = await note('The first message to Codex');
      judge('Switch to Codex', await watched());
      rules.judge('The thread, now Codex', mark, own.thread());
      const q = question(), step = 'A typed answer';
      await turn('Which sheets now?', [q.step], async () => {
        const row = await until('the question', () => onBoard(q), 25000).catch(() => undefined);
        return row ? tellBlock({ ...q.fields, id: row.id }) : 'The question is not on the board.';
      });
      const { id } = await until('Codex\'s question', () => onBoard(q), 20000), token = id.slice(1) + 'b';
      await turn(token);
      line(await saved(id), step + ' is saved', short((await call('show', { id })).answer, 60));
      // Another thread and back, where the page reads everything again.
      await page.step('go', { to: encodeURIComponent(pc.environmentId) + '/' + encodeURIComponent(other), title: 'Claude thread' });
      await watch();
      await page.step('go', { to: encodeURIComponent(pc.environmentId) + '/' + encodeURIComponent(threadId), title: THREAD });
      judge('Coming back from another thread', await watched(), { away: true, agent: false });
      const drawn = await page.step('settled', { id, token });
      line(drawn.cards === 1 && !drawn.send && drawn.text.includes('Glossy sheets'), step + ', its card in the reply', drawn.cards + ' drawn' + (drawn.send ? ', and it can still be sent' : '') + ': ' + short(drawn.text));
      line(drawn.receipts.length === 1, step + ', the receipt on the message', drawn.receipts.length + ': ' + drawn.receipts.join(' | '));
      await page.picture('end');
    });
  } finally {
    sampling = undefined;
    await asides;
    if (process.env.ASKERDO_FINISH_LOG) console.log('log   ' + pc.log().split('\n').slice(-60).join('\nlog   '));
    if (model.refused.length || model.strange.length || pc.outside()) console.log('lab   refused ' + model.refused.length + ', surprised ' + model.strange.join('; ') + ', outside ' + pc.outside());
    await page.close();
    say('Clearing away');
  }
}, { hooks: true });
console.log('====  ' + passed + ' passed, ' + failed + ' failed in ' + Math.round((Date.now() - started) / 1000) + ' s');
process.exitCode = failed ? 1 : 0;
