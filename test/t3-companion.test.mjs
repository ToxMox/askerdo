import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { appendInbox, inboxFile, threadBox } from '../lib/local-inbox.mjs';
import { runCommand } from '../lib/cli-commands.mjs';
import { join } from 'node:path';
import { BoardCallError, boardCall, startBoard } from '../lib/board-call.mjs';
import { questionTarget } from '../lib/question-target.mjs';
import { PROTOCOL } from '../server/paths.mjs';
import { execNode } from './helpers/run-node.mjs';
import { childEnv, quietPort, tempDir, dropTempDir } from './helpers/sandbox.mjs';
import { boardFailure, openCompanion } from '../integration/t3/companion.mjs';
import { connectThread, withBoardReader } from '../integration/t3/board-session.mjs';
import { connectionEnd, gitPath, nativeReader, stopAdvice } from '../integration/t3/native-board.mjs';
import { lastOwnerCompaction, ownerEvents, ownerWorkers } from '../integration/t3/owner-events.mjs';
import { pairedWorkers } from '../integration/t3/paired-workers.mjs';
import { refusalAdvice } from '../integration/t3/owner-rules.mjs';
import { workKey } from '../integration/t3/owner-work.mjs';
import { takeRules } from '../integration/t3/owner-hook.mjs';
import { createGuidedBoardReader } from '../integration/t3/rpc/reader.mjs';
import { createServer } from 'node:http';
import { agentContext } from '../integration/t3/agent-context.mjs';
import { claudeContext } from '../integration/t3/ui/agentContexts.ts';
import { openProject } from '../integration/t3/project-connection.mjs';
import { companionBoard } from '../integration/t3/companion-replies.mjs';
import { sessionFor } from '../integration/t3/identity.mjs';
import { choice } from '../integration/t3/lab/sample.mjs';

function desktopSnapshot(directory) {
  const selection = { threadId: 'root', environmentId: 'lab' };
  const data = {
    thread: { id: 'root', projectId: 'proj', providerInstanceId: 'one', activeProviderThreadId: 'leg',
      lineage: { rootThreadId: 'root', parentThreadId: null, relationshipToParent: null },
      forkedFrom: null, worktreePath: null, deletedAt: null, archivedAt: null },
    providerThreads: [{ id: 'leg', driver: 'codex', providerInstanceId: 'one', appThreadId: 'root',
      ownerNodeId: null, providerSessionId: 's', status: 'active',
      nativeThreadRef: { strength: 'strong', driver: 'codex', nativeId: 'n' } }],
    providerSessions: [{ id: 's', driver: 'codex', providerInstanceId: 'one', cwd: directory, status: 'running' }],
  };
  return { selection, data };
}

async function fixture(t, remote) {
  const directory = tempDir('askerdo-t3-');
  if (remote) {
    const git = (...args) => promisify(execFile)('git',args,{cwd:directory,windowsHide:true});
    await git('init','-b','main');
    await git('remote','add','origin',remote);
  }
  const board = await startBoard();
  const env = { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token };
  const call = (name, input, actor) => boardCall(name, input, { ...actor, env, direct: true });
  const { selection, data } = desktopSnapshot(directory);
  const session = sessionFor({ ...selection, board: companionBoard(board.url), projectId: data.thread.projectId, cwd: directory });
  const ws = await call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = await call('newTrack', { workstream: ws.id, name: 'Sample', session }, { session });
  const { leaseSeq, holder } = await call('trackView', { track, leaseSequence: true });
  const { requestId, ...fields } = choice;
  const q = await call('leasedWrite', { operation: 'register', track, since: holder.since, leaseSeq,
    payload: { ...fields, kind: 'choice', projectRepo: 'demo', session } }, { session });
  const config = { track, directory, leaseSeq, selection, call, read: async () => data, boardOrigin: board.url };
  const host = await openCompanion(config);
  t.after(async () => { await host.close(); await board.close(); board.db.close(); dropTempDir(directory); });
  // The door the thread's own hooks use, there only while the thread is connected.
  const door = join(directory, 'desktop', workKey(selection.threadId, directory) + '.work');
  return { host, data, door, config, env, api: board.api, db: board.db, question: () => call('show', { id: q.key }), session };
}

function grantFixture({ lifetime = 900000, lose, race } = {}) {
  const rows = new Map([['other', { sessionId: 'other', client: { label: 'another launcher' } }]]);
  let count = 0;
  async function cli(action, ...args) {
    if (action === 'list') return JSON.stringify([...rows.values()]);
    if (action === 'revoke') {
      assert.notEqual(args[0], 'other');
      rows.delete(args[0]);
      return;
    }
    assert.equal(action, 'issue');
    assert.equal(args[args.indexOf('--ttl') + 1], '15m');
    const sessionId = 'id-' + ++count;
    const row = { sessionId, method: 'bearer-access-token', scopes: [args[args.indexOf('--scope') + 1]],
      client: { label: args[args.indexOf('--label') + 1] },
      expiresAt: new Date(Date.now() + (count === 1 ? lifetime : 900000)).toISOString() };
    rows.set(sessionId, row);
    if (lose) throw new Error('reply missing');
    if (race && count === 2) rows.delete('id-1');
    return JSON.stringify({ ...row, token: 'secret-' + count });
  }
  return { cli, rows, count: () => count };
}

test('a thread with a track stays connected through short read grants until it is stopped', async t => {
  const { host, door, config, question, session } = await fixture(t);
  await host.close();
  const grants = grantFixture({ lifetime: 110000 }), paired = Promise.withResolvers(), stop = new AbortController();
  const seen = [];
  const run = connectThread({ board: { call: config.call, boardOrigin: config.boardOrigin }, directory: config.directory,
    selection: config.selection, signal: stop.signal, cli: grants.cli, log: () => {}, onPaired: paired.resolve,
    endpoint: async () => 'http://127.0.0.1:5555', ownerReader: () => async () => ({ ...await config.read(), events: [] }),
    reader: ({ token }) => {
      seen.push(token);
      return (name, input, signal, label) => { label?.('Print layout'); return config.read(); };
    } });
  try {
    await Promise.race([run, paired.promise]);
    assert.ok(seen.includes('secret-1') && seen.includes('secret-2'));
    const target = async popup => questionTarget(config.directory, config.boardOrigin, session, (await question()).id, popup);
    assert.equal((await target(true)).title, 'Print layout');
    assert.equal((await target(false)).title, undefined);
    assert.deepEqual([...grants.rows.keys()], ['other', 'id-2']);
    assert.equal(existsSync(door), true);
  } finally {
    stop.abort();
    await run;
  }
  assert.equal(existsSync(door), false);
  assert.deepEqual([...grants.rows.keys()], ['other']);
  assert.equal((await question()).status, 'open');
});

test('a thread takes over only the track its own Claude session held, its work with it, and never writes twice', async t => {
  const { host, config, data, session } = await fixture(t);
  await host.close();
  const [leg] = data.providerThreads, own = 'own-claude-session';
  leg.nativeThreadRef.nativeId = own;
  const drive = driver => { leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = driver; };
  const lease = () => config.call('trackView', { track:config.track, leaseSequence:true });
  const give = async to => {
    const at = await lease();
    await config.call('leasedWrite', { operation:'takeOverPanelTrack', track:config.track, holder:at.holder.session,
      since:at.holder.since, leaseSeq:at.leaseSeq, payload:{ session:to } }, { session:to });
  };
  // The Claude session's own task and one of its agents' tasks, both under way.
  const act = { session:own }, made = [];
  for (const name of ['Own work', 'Agent work'])
    made.push(await config.call('createRecord', { kind:'task', name, description:'Sample', intent:'Sample', track:'TR-1' }, act));
  const work = async () => {
    await config.call('taskUpdate', { id:made[0].id, inHand:true, takeOver:true, reason:'sample' }, act);
    await config.call('openRun', { tasks:[made[1].id], agentId:'agent-1', job:'sample job' }, act);
  };
  const open = async id => (await config.call('taskRuns', { task:id })).runs.filter(run => !run.ended).map(run => [run.worker, run.session]);
  let writes = 0;
  // The board commits the move and its reply never arrives.
  const lossy = async (verb, input, actor) => {
    const result = await config.call(verb, input, actor);
    if (verb !== 'takeOver') return result;
    writes++;
    throw Object.assign(new BoardCallError('no reply', { status:0 }), { mayHaveRun:true });
  };
  async function claim() {
    const grants = grantFixture(), stop = new AbortController(), paired = [];
    // A running turn is no obstacle: the thread connects from inside it.
    await connectThread({ board:{ call:lossy, boardOrigin:config.boardOrigin }, directory:config.directory, selection:config.selection,
      cli:grants.cli, endpoint:async () => 'http://127.0.0.1:5555', signal:stop.signal, times:{ first:10 },
      reader:() => () => config.read(), ownerReader:() => async () => ({ ...await config.read(), events:[], idle:false }),
      log:() => {}, onPaired:pairing => { paired.push(pairing); stop.abort(); } });
    assert.deepEqual([...grants.rows.keys()], ['other']);
    return paired;
  }
  const pairing = { session, native:own, environmentId:'lab', threadId:'root' };
  drive('claudeAgent');
  // A track another session holds stays there.
  await give('another-claude-session');
  assert.deepEqual(await claim(), [pairing]);
  assert.deepEqual([(await lease()).holder.session, writes], ['another-claude-session', 0]);
  await give(own);
  await work();
  assert.deepEqual(await claim(), [pairing]);
  assert.equal((await lease()).holder.session, session);
  assert.deepEqual(await open(made[0].id), [['session', session]]);
  assert.deepEqual(await open(made[1].id), [['agent', session]]);
  // Claiming again only pairs.
  assert.deepEqual(await claim(), [pairing]);
  assert.equal(writes, 1);
  // A board or an install that needs something first is no reason to forget the chat.
  for (const status of [400, 401, 426]) assert.equal(connectionEnd(new BoardCallError('no', { status })), 'blocked');
});

test('a thread that goes from Codex to Claude and back hears each answer once', async t => {
  const { host, config, data, session } = await fixture(t);
  await host.close();
  const [leg] = data.providerThreads, root = join(config.directory, 'pc'), box = threadBox(root, session);
  const open = driver => {
    leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = driver;
    return openCompanion({ ...config, boxOf:() => box, readOwner:async () => ({ ...data, events:[] }) });
  };
  // An answer given elsewhere, and the line this PC's local server puts in the thread's box for it.
  const answered = async name => {
    const { requestId, ...fields } = choice;
    const { holder } = await config.call('trackView', { track:config.track, leaseSequence:true });
    const { id } = await config.call('leasedWrite', { operation:'register', track:config.track, since:holder.since, leaseSeq:config.leaseSeq,
      payload:{ ...fields, name, kind:'choice', projectRepo:'demo', session } }, { session });
    await config.call('answer', { id, pick:'a' }, { user:'someone' });
    const { recentAnswers } = await config.call('trackView', { track:config.track, leaseSequence:true, recentAnswers:true });
    appendInbox(join(root, 'inbox'), session, { kind:'answer', id, seq:recentAnswers.find(row => row.question.id === id).event.seq });
    return id;
  };
  const hears = async (paired, ...ids) => {
    await paired.refresh();
    let text = '';
    for (const tool of ['one', 'two']) text += JSON.stringify(await takeRules(config.directory, { provider:'codex', event:{ cwd:config.directory,
      hook_event_name:'PostToolUse', session_id:'n', tool_use_id:tool + ids[0], turn_id:'turn' } }));
    return ids.map(id => text.split('(' + id + ')').length - 1);
  };
  let paired = await open('codex');
  t.after(() => paired.close());
  const first = await answered('First');
  assert.deepEqual(await hears(paired, first), [1]);
  for (let i = 0; box.first() !== undefined && i < 50; i++) await pause(20);
  assert.equal(box.first(), undefined, 'the plugin finds nothing Codex told');
  await paired.close();
  paired = await open('claudeAgent');
  const second = await answered('Second');
  // The plugin takes the box and tells it.
  rmSync(inboxFile(root, session));
  const third = await answered('Third');
  await paired.close();
  paired = await open('codex');
  assert.deepEqual(await hears(paired, third, second, first), [1, 0, 0]);
});

test('a local question popup finds its live T3 owner only until the pairing closes', async t => {
  const { config, host, data, env, question, session } = await fixture(t);
  await host.close();
  const sandbox = tempDir('nd-board-');
  const root = join(sandbox, '.claude', 'askerdo');
  const port = await quietPort();
  const secret = randomBytes(16).toString('hex');
  const base = 'http://127.0.0.1:' + port + '/' + secret + '/';
  mkdirSync(join(root, 'board'), { recursive:true });
  for (const [name, value] of Object.entries({ secret, port, 'notify.json':'{"enabled":false,"tray":false}' }))
    writeFileSync(join(root, 'board', name), value + '\n');
  let title = 'Cover\n proof\u202e  for print';
  const owner = await openCompanion({ ...config, directory:join(root, 't3'), readOwner:async()=>({...data,events:[]}),
    read:async (name,input,signal,label) => { label?.(title); return data; } });
  // The sandbox prevents a real tray process even with notifications enabled.
  const proc = spawn(process.execPath, ['hooks/board-server.mjs', '--root', root],
    { env:childEnv({...env,ASKERDO_SANDBOX_HOME:sandbox}), windowsHide:true });
  const closed = once(proc, 'close');
  const stream = new AbortController();
  try {
    await Promise.race([once(proc.stdout, 'data', {signal:AbortSignal.timeout(10000)}), closed]);
    const { id } = await question();
    const url = base + 'api/question-target/' + id;
    const press = (target = url) => fetch(target, {method:'POST', signal:AbortSignal.timeout(3000)});
    let reply;
    for (let i=0; i<40; i++) {
      reply = await press();
      if (reply.ok) break;
      await pause(100);
    }
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { ...config.selection, provider:'codex' });
    assert.equal((await press(url + '9')).status, 404);
    assert.equal((await fetch(url, {method:'POST', headers:{Origin:'https://example.org'}})).status, 404);
    const instance = (await press(base + 'ping')).headers.get('x-askerdo-instance');
    const response = await fetch(base + 'api/events', {
      headers:{'x-askerdo-tray':instance, 'x-askerdo-popup':'1'},
      signal:AbortSignal.any([stream.signal, AbortSignal.timeout(5000)]),
    });
    assert.equal(response.status, 200);
    const frames = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = '';
    async function nextAlert() {
      let match;
      while (!(match = /event: alert\ndata: ([^\n]+)\n\n/.exec(text))) {
        const {done,value} = await frames.read();
        assert.equal(done,false);
        text += value;
      }
      text = text.slice(match.index + match[0].length);
      return JSON.parse(match[1]);
    }
    if (process.platform === 'win32') {
      // the board sends, so what comes up here is set there
      await config.call('notifySet',{on:true,ticks:{popup:{blocking:true}},popup:{sounds:{blocking:'silent'}}},{});
      const {requestId, ...fields} = choice, input = {...fields,name:'Second sample'};
      const filed = await config.call('register',{kind:'choice',...input,track:config.track,session,projectRepo:'demo'},{session});
      let popup = await nextAlert();
      // the first question can still wait on the board for its thread's name when the popups go on
      if (popup.question === id) popup = await nextAlert();
      assert.equal(popup.kind,'blocker');
      assert.equal(popup.title,input.ask);
      assert.equal(popup.question,filed.id);
      assert.equal(popup.sound,'silent');
      assert.equal(popup.t3,'codex');
      assert.equal(popup.t3Title,'Cover proof for print');
      assert.ok(!JSON.stringify(await config.call('show',{id:filed.id})).includes(popup.t3Title));
      assert.equal(popup.card,base + 'r/' + filed.id);
      assert.ok(!('threadId' in popup) && !('environmentId' in popup));
    }
    // The next frame must be this explicit relay for the original question.
    // A duplicate notification for the newly filed question would fail here.
    const alert = {kind:'blocker',title:'Sample',card:id,blocking:true};
    title = 'Revised ' + 'x'.repeat(150);
    const sent = await fetch(base + 'api/relay', {method:'POST',body:JSON.stringify({alert})});
    assert.equal(sent.status, 204);
    const frame = await nextAlert();
    assert.equal(frame.t3, 'codex');
    assert.ok(frame.t3Title.startsWith('Revised ') && frame.t3Title.length <= 120);
    assert.deepEqual(await (await press()).json(),{...config.selection,provider:'codex'});
    assert.equal(frame.card, base + 'r/' + id);
    assert.ok(!('threadId' in frame) && !('environmentId' in frame));
    await owner.close();
    assert.equal((await press()).status, 404);
    if (process.platform === 'win32') {
      const {requestId, ...fields} = choice;
      const {track,leaseSeq} = config;
      const {holder} = await config.call('trackView',{track,leaseSequence:true});
      const filed = await config.call('leasedWrite',{operation:'register',track,leaseSeq,since:holder.since,
        payload:{...fields,name:'Disconnected sample',kind:'choice',projectRepo:'demo',session}},{session});
      const fallback = await nextAlert();
      assert.equal(fallback.card,base + 'r/' + filed.id);
      assert.equal(fallback.t3,undefined);
      assert.equal(fallback.t3Title,undefined);
    }
    for (const [driver, provider] of [['claudeAgent','claude'], ['antigravity','antigravity']]) {
      const leg = data.providerThreads[0];
      leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = driver;
      const next = await openCompanion({ ...config, directory:join(root,'t3'), readOwner:async()=>({...data,events:[]}) });
      try {
        const response = await press();
        assert.equal(response.status, 200, driver);
        assert.equal((await response.json()).provider, provider);
        leg.nativeThreadRef.nativeId += 'changed';
        assert.equal((await press()).status, 404);
      } finally { await next.close(); }
    }
  } finally {
    stream.abort();
    await owner.close();
    if (proc.exitCode === null) proc.kill();
    await closed;
  }
});

test('only fresh root questions and exact user tokens reach the holder once on a paired HTTP board', async t => {
  const { host, config, data, session, question } = await fixture(t);
  await host.close();
  const run = {id:'run',threadId:'root',providerThreadId:'leg',providerInstanceId:'one',status:'running',rootNodeId:'main'};
  const p = {...data, runs:[run], messages:[], turnItems:[], nodes:[
    {id:'tool',kind:'tool_call',threadId:'root',runId:'run',parentNodeId:'main',rootNodeId:'main'},
    {id:'child',kind:'tool_call',threadId:'root',runId:'run',parentNodeId:'worker',rootNodeId:'main'}]};
  const base = {threadId:'root',providerThreadId:'leg',runId:'run',nodeId:'main',status:'completed',parentItemId:null};
  const send = (text, extra = {}, creationSource = 'web') => {
    const id = 'm' + p.messages.length;
    const item = {...base,createdBy:'user',creationSource,text};
    p.messages.push({...item,id,role:'user',streaming:false,attachments:[],createdAt:new Date().toISOString(),...extra});
    p.turnItems.push({...item,id:'user-'+id,type:'user_message',messageId:id});
  };
  const file = async ({requestId, ...fields}) => {
    const q = await config.call('register',{kind:'choice',...fields,track:config.track,session,projectRepo:'demo'},{session});
    await paired.refresh();
    return q;
  };
  send('1a', {createdAt:'2020-01-01T00:00:00Z'});
  // Sent while the helper was closed, for a wording that changes before the next one opens. Never saved.
  send('1b', {}, 'mobile');
  // Two more still wait then. T3 stamps a message again when it requeues an unread steer or promotes a queued one.
  const unread = [['steer','pending','run'],['queued_turn',undefined,'later']].map(([inputIntent,status,runId]) => {
    send('1b', {runId}, 'mobile');
    const message = p.messages.at(-1), item = p.turnItems.pop();
    Object.assign(item,{inputIntent,status,runId});
    if (status) p.turnItems.push(item);
    return {message,item};
  });
  const { requestId:_, ...worded } = choice;
  await config.call('editQuestion',{id:(await question()).key,payload:{...worded,kind:'choice',ask:'Which size now?'}},{session});
  const log = [];
  const paired = await openCompanion({...config, onActivity:event=>log.push(event),
    readOwner:async()=>({...data,events:ownerEvents(p)})});
  t.after(paired.close);
  send('1a', {senderThreadId:'child'});
  send('1a', {createdBy:'agent'});
  send('1a', {creationSource:'mobile'});
  send('1a', {senderThreadId:'child'}, 'mobile');
  send('1a', {}, 'mcp');
  for (const text of ['> 1a', '`1a`', '```\n1a\n```', 'See "1a"', '1a..', '.1a']) send(text, {}, 'mobile');
  send('1a. ', {createdBy:'agent'}, 'mobile');
  await paired.refresh();
  assert.equal((await question()).status,'open');
  assert.equal((await config.call('list',{session})).length,1);
  assert.equal((await config.call('trackView',{track:config.track})).total,0);
  assert.ok(!log.some(e=>e.startsWith('answer-')));
  for (const [i, {message,item}] of unread.entries()) {
    const at = message.createdAt = new Date().toISOString();
    message.runId = 'run';
    if (i) p.turnItems.push(item);
    Object.assign(item,{runId:'run',status:'completed',inputIntent:i ? 'promoted_queued_to_steer' : 'queued_turn',
      startedAt:at,completedAt:new Date(Date.parse(at)+1).toISOString()});
  }
  await paired.refresh();
  await paired.refresh();
  assert.equal((await question()).status,'open');
  assert.ok(!log.some(e=>e.startsWith('answer-')));
  // A phone keyboard's closing period still saves the single token.
  send('1b. ', {}, 'mobile');
  await file({...choice, name:'Second sample'});
  await file({kind:'general',name:'Audience',ask:'Who reads it?',why:'The wording depends on this.',blocking:true});
  await paired.refresh();
  assert.match((await question()).answer,/Large/);
  const two = (await config.call('list',{session})).find(q=>q.name==='Second sample');
  send(two.id+'b');
  await paired.refresh();
  await paired.refresh();
  assert.match((await config.call('show',{id:two.key})).answer,/Large/);
  assert.equal(log.filter(e=>e==='answer-recorded').length,2);
  const notices = tool => takeRules(config.directory,{provider:'codex',event:{cwd:config.directory,
    hook_event_name:'PostToolUse',session_id:'n',tool_use_id:tool,turn_id:'one'}});
  const local = await notices('sample');
  assert.doesNotMatch(JSON.stringify(local),/Large|Second sample/);
  assert.deepEqual(await notices('repeat'),{});
  // A turn that fails or is stopped keeps the answer it delivered. A withdrawn one does not.
  for (const [status,saved] of [['failed',true],['interrupted',true],['cancelled',false],['rolled_back',false]]) {
    const q = await file({...choice,name:'Ends '+status});
    const extra = {runId:'run-'+status};
    p.runs.push({...run,id:extra.runId,status});
    send(q.id+'b',extra,'mobile');
    p.turnItems.at(-1).runId = extra.runId;
    await paired.refresh();
    assert.equal((await config.call('show',{id:q.key})).status,saved ? 'answered' : 'open',status);
  }
  // T3 shows a steer as completed, then pending while it is unread, and moves it to a new turn if this one ends first.
  const steered = await file({...choice,name:'Steered size'});
  const steeredStatus = async () => (await config.call('show',{id:steered.key})).status;
  send(steered.id+'b',{},'mobile');
  const [steer, message] = [p.turnItems.at(-1), p.messages.at(-1)];
  const accepted = new Date().toISOString();
  Object.assign(steer,{inputIntent:'steer',startedAt:accepted,completedAt:accepted});
  await paired.refresh();
  assert.equal(await steeredStatus(),'open');
  // Even a long delay is not a read. An immediate steer can instead settle with its turn.
  const settled = new Date(Date.now()-60000).toISOString();
  for (const inputIntent of ['steer','promoted_queued_to_steer']) {
    const delivered = (status, completedAt, stopped) => ownerEvents({...p,runs:[{...run,status}],
      turnItems:[{...steer,inputIntent,startedAt:settled,completedAt},
        ...(stopped ? [{...base,type:'run_interrupt_request',runId:stopped}] : [])]}).some(e=>e.id===message.id && !e.waiting);
    for (const status of ['running','failed','interrupted']) {
      assert.equal(delivered(status,settled),false);
      assert.equal(delivered(status,accepted),true);
    }
    assert.equal(delivered('completed',settled),true);
    assert.equal(delivered('completed',settled,run.id),false);
    assert.equal(delivered('completed',settled,'another'),true);
    assert.equal(delivered('completed',accepted,run.id),true);
    assert.equal(delivered('completed',new Date(Date.parse(settled)-1000).toISOString()),true);
    assert.equal(delivered('completed',null),false);
  }
  Object.assign(steer,{status:'pending',completedAt:null});
  p.runs.push({...run,id:'follow-up',status:'queued'});
  message.runId = steer.runId = 'follow-up';
  Object.assign(steer,{inputIntent:'queued_turn',startedAt:null});
  await paired.refresh();
  assert.equal(await steeredStatus(),'open');
  p.runs.at(-1).status = 'running';
  Object.assign(steer,{status:'completed',startedAt:accepted,completedAt:accepted});
  const before = log.filter(e=>e==='answer-recorded').length;
  await paired.refresh();
  await paired.refresh();
  assert.equal(await steeredStatus(),'answered');
  assert.equal(log.filter(e=>e==='answer-recorded').length,before+1);
  p.runs.pop();
  // A refused Codex steer can have the same later completion as one it read.
  // The owner gets the board result on its next callback, never a new turn.
  for (const status of ['running','failed','interrupted']) {
    const name = 'Parcel '+status;
    const parcel = await file({...choice,name});
    const runId = 'parcel-'+status;
    p.runs.push({...run,id:runId,status});
    send(parcel.id+'b',{runId},'mobile');
    Object.assign(p.turnItems.at(-1),{runId,inputIntent:'steer',startedAt:settled,completedAt:accepted});
    await paired.refresh();
    await paired.refresh();
    assert.equal((await config.call('show',{id:parcel.key})).status,'answered');
    const result = (await notices(runId)).hookSpecificOutput?.additionalContext ?? '';
    assert.ok(result.includes(parcel.id) && result.includes('Large'),status);
    assert.ok(!((await notices(runId+'-again')).hookSpecificOutput?.additionalContext ?? '').includes(name));
    p.runs.pop();
  }
  const third = await file({...choice,name:'Another size'});
  // T3 can give a queued reply a fresh timestamp after the question changes on this same pairing.
  send(third.id+'b', {}, 'mobile');
  const queuedReply = p.messages.at(-1), queuedItem = p.turnItems.pop();
  await paired.refresh();
  await pause(2);
  send(third.id+'a');
  const {requestId, ...fields} = choice;
  await config.call('editQuestion',{id:third.key,payload:{...fields,kind:'choice',name:'Changed size',ask:'Which size now?'}},{session});
  await paired.refresh();
  assert.equal((await config.call('show',{id:third.key})).status,'open');
  assert.ok(log.includes('answer-unmatched'));
  queuedReply.createdAt = new Date().toISOString();
  p.turnItems.push(queuedItem);
  await paired.refresh();
  assert.equal((await config.call('show',{id:third.key})).status,'open');
  const waiting = await config.call('capture',{track:config.track,name:'Apply the answer'},{session});
  const open = [await file({...choice,name:'Waiting task',gates:[waiting.id]})];
  const { readOwnerWork, workText } = await import('../integration/t3/owner-work.mjs');
  const work = await readOwnerWork(config.directory,config.selection.threadId,config.directory);
  assert.deepEqual(work.tasks.find(row=>row.id===waiting.id).questions,[open[0].id]);
  assert.ok(workText(work).split('\n').some(line=>line.includes(waiting.id) && line.includes(open[0].id)));
  assert.ok(!JSON.stringify(work).includes(open[0].key));
  send(open[0].id+'a');
  await paired.refresh();
  // Work waits on it, and the user's own message still answers it.
  assert.equal((await config.call('show',{id:open[0].key})).status,'answered');
  const updated = await readOwnerWork(config.directory,config.selection.threadId,config.directory);
  assert.equal(updated.tasks.find(row=>row.id===waiting.id).questions,undefined);

  const row = await file({...choice,name:'Reconsider size',ask:'Which size fits the new layout?',
    revisits:[two.id],reversal:'The printed area changed.'});
  const {call,track,leaseSeq} = config;
  const {holder} = await call('trackView',{track});
  const {version} = await call('show',{id:row.key});
  assert.ok(version > 0);
  await assert.rejects(call('leasedWrite',{operation:'answer',track,leaseSeq,since:holder.since,
    payload:{id:row.key,pick:'a',shown:version}},{user:session}));
  assert.equal((await call('show',{id:row.key})).status,'open');
});

test('a provider change retires the old hook and the new session gets only its own notes', async t => {
  const { config, data, host, session, question } = await fixture(t);
  await host.close();
  const name = 'sample-scope';
  await config.call('profileDefine',{name,set:['dispatch.inject=off']},{session});
  await config.call('profileRule',{name,op:'add',slug:'shared',text:'Remember the orange folder.'},{session});
  await config.call('profileAdd',{record:config.track,name},{session});
  let compactedAt = 0, depth, mapFault;
  const pair = () => openCompanion({...config,call:async (...args) => {
    const view = await config.call(...args);
    return mapFault && args[0] === 'trackView' ? {...view, ...mapFault(view), review:{locked:true}} : view;
  }, readOwner:async()=>({...data,events:[],compactedAt,depth})});
  const first = await pair();
  t.after(first.close);
  const cwd = config.directory;
  const codex = () => takeRules(cwd,{provider:'codex',event:{cwd,hook_event_name:'PostToolUse',
    session_id:'n',tool_use_id:'sample',turn_id:'one'}});
  const agy = (rootConversationId='new') => takeRules(cwd,{provider:'antigravity',event:{cwd,
    hookEventName:'PreInvocation',conversationId:'new',rootConversationId,invocationNum:2,initialNumSteps:0}});
  await config.call('profileDefine',{name:'depth',set:['main.strategy=checkpoint','main.window=55','main.wrap=70']},{session});
  await config.call('profileAdd',{record:config.track,name:'depth'},{session});
  depth = {usedTokens:540,maxTokens:1000,updatedAt:Date.now()};
  // The rules come from the local server (lib/t3-rules.mjs), never a second time from here.
  assert.doesNotMatch(JSON.stringify(await codex()),/orange folder|WEATHER|after compaction|CONTEXT DEPTH/i);
  depth = {...depth,usedTokens:550,updatedAt:Date.now()};
  const {readOwnerWork} = await import('../integration/t3/owner-work.mjs');
  const reading = () => readOwnerWork(cwd,config.selection.threadId,cwd,'depth');
  const currentDepth = await reading();
  assert.equal(currentDepth.state,'current');
  assert.deepEqual(currentDepth.usage,{unit:'tokens',used:550,max:1000,percent:55});
  assert.deepEqual(currentDepth.policy,{on:true,strategy:'checkpoint',unit:'percent',window:55,wrap:70});
  const prepare = (await Promise.all([codex(),codex()])).flatMap(n=>n.hookSpecificOutput?.additionalContext ?? []);
  assert.equal(prepare.length,1);
  assert.match(prepare[0],/checkpoint/i);
  assert.deepEqual(await reading(),currentDepth);
  assert.deepEqual(await codex(),{});
  depth = {...depth,usedTokens:720,updatedAt:Date.now()};
  assert.match((await codex()).hookSpecificOutput.additionalContext,/refresh.*checkpoint/i);
  const task = await config.call('createRecord',{name:'Private heading',description:'Private description',track:config.track},{session});
  const completedAt = new Date().toISOString(), startedAt = new Date(Date.now()-1000).toISOString();
  const root = {threadId:'root',providerThreadId:'leg',nodeId:'main'};
  const item = {...root,id:'reset',type:'compaction',driver:'codex',status:'completed',startedAt,completedAt,
    providerTurnId:'turn',parentItemId:null,runId:'run',nativeItemRef:{driver:'codex',strength:'strong',nativeId:'a'}};
  const turn = {...root,id:'turn',startedAt,completedAt,status:'completed'};
  const snapshot = {...data,turnItems:[item],providerTurns:[turn],runs:[{...root,id:'run',rootNodeId:'main',
    providerInstanceId:'one',status:'running'}]};
  assert.equal(lastOwnerCompaction(snapshot),0);
  Object.assign(turn,{status:'running',completedAt:null});
  assert.equal(lastOwnerCompaction({...snapshot,turnItems:[{...item,nodeId:'nested'}]}),0);
  compactedAt = lastOwnerCompaction(snapshot);
  // The callbacks can arrive before the next background observation.
  const notices = (await Promise.all([codex(),codex()])).flatMap(n=>n.hookSpecificOutput?.additionalContext ?? []);
  assert.equal(notices.length,1);
  assert.match(notices[0],new RegExp('ready 1 .*' + task.id));
  assert.doesNotMatch(notices[0],/Private heading|Private description|CONTEXT DEPTH/);
  // A reset during a missing task list still carries a known lock. No partial assignment travels.
  for (const fault of [() => ({tasks:undefined}), () => ({readySet:[{id:'invalid'}]}),
    view => ({tasks:[...view.tasks,view.tasks[0]], total:view.total + 1, readySet:[]})]) {
    mapFault = fault;
    compactedAt++;
    const limited = (await codex()).hookSpecificOutput.additionalContext;
    assert.match(limited,/finish held/i);
    assert.doesNotMatch(limited,/Private heading|Private description|ready 1|T-\d/);
    assert.equal(await readOwnerWork(cwd,config.selection.threadId,cwd), undefined);
  }
  mapFault = undefined;
  assert.ok((await readOwnerWork(cwd,config.selection.threadId,cwd)).tasks.some(t=>t.id===task.id));
  depth = {...depth,usedTokens:560,updatedAt:Date.now()};
  assert.match((await codex()).hookSpecificOutput.additionalContext,/checkpoint/i);
  await first.refresh();
  assert.deepEqual(await codex(),{});
  assert.deepEqual(await agy(),{});
  const {key:id} = await question();
  await config.call('answer',{id,pick:'a',note:'Ocean postcard'},{user:'another-session'});
  await first.refresh();
  const incoming = (await Promise.all([codex(),codex()])).flatMap(n=>n.hookSpecificOutput?.additionalContext ?? []);
  assert.equal(incoming.length,1);
  assert.match(incoming[0],/Ocean postcard/);
  assert.ok(incoming[0].includes(choice.ask) && incoming[0].includes(choice.options[0].option));
  await config.call('profileRemove',{record:config.track,name:'depth'},{session});
  await config.call('profileDefine',{name:'meter-off',set:['main.on=off']},{session});
  await config.call('profileAdd',{record:config.track,name:'meter-off'},{session});
  data.thread.activeProviderThreadId = data.providerThreads[0].id = 'second';
  data.providerThreads[0].driver = data.providerSessions[0].driver = 'antigravity';
  data.providerThreads[0].nativeThreadRef = {driver:'antigravity',strength:'strong',nativeId:'new'};
  await assert.rejects(first.refresh());
  await first.close();
  const second = await pair();
  t.after(second.close);
  const brief = await readOwnerWork(cwd,config.selection.threadId,cwd,'worker:review');
  assert.equal(brief.enabled,false);
  assert.equal(brief.text,'');
  assert.deepEqual(await codex(),{});
  assert.deepEqual(await agy('other'),{});
  const result = rootConversationId => takeRules(cwd,{provider:'antigravity',event:{cwd,
    hookEventName:'PostToolUse',conversationId:'new',rootConversationId,stepIdx:3,
    toolCall:{id:'first',name:'run_command',args:{CommandLine:'npm test -- private-input'}}}});
  assert.deepEqual(await result('child'),{});
  assert.doesNotMatch(JSON.stringify(await agy()),/orange folder|Ocean postcard|shared context mark/);
  await config.call('profileRemove',{record:config.track,name:'meter-off'},{session});
  await second.refresh();
  const boundary = (await agy()).injectSteps[0].systemMessage.systemMessage;
  assert.match(boundary,/handoff summary/i);
  assert.doesNotMatch(boundary,/handoff_write|\/askerdo|checkpoint/i);
  assert.deepEqual(await agy(),{});
  await config.call('answer',{id,pick:'b',note:'Violet postcard',amend:true},{user:'another-session'});
  await second.refresh();
  assert.deepEqual(await result('new'),{});
  await second.refresh();
  const next = (await agy()).injectSteps[0].systemMessage.systemMessage;
  assert.match(next,/Violet postcard/);
  assert.doesNotMatch(next,/Ocean postcard/);
  assert.doesNotMatch(next,/orange folder|private-input/);
  assert.deepEqual(await result('new'),{});
  assert.deepEqual(await agy(),{});
  await config.call('openRun',{tasks:[task.id],worker:'agent',job:'Private run'},{session});
  const nativeItemRef = {driver:'antigravity',strength:'strong',nativeId:'acp-compaction:checkpoint'};
  const tool = {kind:'tool_call',id:'tool',parentNodeId:'main',rootNodeId:'main',threadId:root.threadId,
    status:'completed',providerThreadId:'second',providerTurnId:'turn',runId:'run',nativeItemRef};
  const acp = {...snapshot,nodes:[tool],providerTurns:[{...turn,providerThreadId:'second'}],
    runs:[{...snapshot.runs[0],providerThreadId:'second'}],turnItems:[{...item,nodeId:'tool',driver:'antigravity',
      providerThreadId:'second',completedAt:new Date().toISOString(),nativeItemRef}]};
  assert.equal(lastOwnerCompaction({...acp,nodes:[{...tool,parentNodeId:'child'}]}),0);
  assert.equal(lastOwnerCompaction({...acp,nodes:[{...tool,nativeItemRef:{...nativeItemRef,nativeId:'other'}}]}),0);
  compactedAt = lastOwnerCompaction(acp);
  assert.ok(compactedAt > 0);
  await result('new');
  const restored = (await agy()).injectSteps[0].systemMessage.systemMessage;
  assert.match(restored,new RegExp('assigned elsewhere[^|]*' + task.id));
  assert.doesNotMatch(restored,/in hand 1\b/);
  assert.doesNotMatch(restored,/postcard|Private run|Private heading|ready 1/);
  assert.deepEqual(await agy(),{});
  const command = {...acp, nodes:[], runs:[{...acp.runs[0],status:'completed'}],
    providerTurns:[{...acp.providerTurns[0],status:'completed',ordinal:2,completedAt:new Date().toISOString()}]};
  const receipt = {...acp.turnItems[0], nodeId:'main',completedAt:command.providerTurns[0].completedAt,
    nativeItemRef:{driver:'antigravity',strength:'weak',nativeId:'new:turn:2:compaction'}};
  command.turnItems = [receipt];
  assert.equal(lastOwnerCompaction({...command,turnItems:[{...receipt,nodeId:'child'}]}),0);
  assert.equal(lastOwnerCompaction({...command,providerTurns:[{...command.providerTurns[0],ordinal:1}]}),0);
  compactedAt = lastOwnerCompaction(command);
  assert.equal(compactedAt,Date.parse(receipt.completedAt));
  const manual = (await agy()).injectSteps[0].systemMessage.systemMessage;
  assert.ok(manual.includes(task.id));
  assert.doesNotMatch(manual,/postcard/);
  assert.deepEqual(await agy(),{});
  // A slow callback from the previous refresh must not undo a rule removal.
  await second.close();
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  let paused = false;
  depth = {...depth,usedTokens:350,updatedAt:Date.now()};
  const live = await openCompanion({...config,readOwner:async()=>({...data,events:[],compactedAt,depth}),
    async call(verb,...args) {
      const value = await config.call(verb,...args);
      if (verb === 'rulesFor' && value.record && !paused) {
        paused = true;
        started.resolve();
        await resume.promise;
      }
      return value;
    }});
  t.after(live.close);
  const older = agy();
  try {
    await Promise.race([started.promise,older.then(()=>assert.fail('Expected a pending rule read'))]);
    await config.call('profileRemove',{record:config.track,name},{session});
    await live.refresh();
    const updated = JSON.stringify(await agy());
    // The handoff window was covered by the previous wrap. A later
    // compaction and reopening the pairing must not replay it.
    assert.doesNotMatch(updated,/orange folder|shared context mark/);
  } finally { resume.resolve(); }
  assert.deepEqual(await older,{});
  assert.deepEqual(await agy(),{});
});

test('the owner catches up across inbox pages, restarts and a move of its lease without replaying historical answers', async t => {
  const { host, config, data, session, question } = await fixture(t);
  await host.close();
  const {call,track,directory:cwd} = config;
  const directory = join(cwd,'.askerdo','t3');
  const pair = () => openCompanion({...config,directory,readOwner:async()=>({...data,events:[]})});
  const hook = async () => (await takeRules(directory,{provider:'codex',event:{cwd,hook_event_name:'PostToolUse',
    session_id:'n',turn_id:'one',tool_use_id:'next'}})).hookSpecificOutput?.additionalContext ?? '';
  const { readOwnerWork } = await import('../integration/t3/owner-work.mjs');
  const retained = async () => (await readOwnerWork(directory,config.selection.threadId,cwd)).answers;
  const answer = (id,n) => call('answer',{id,pick:'b',note:'Postcard '+n+'.' + ' Check the sample order.'.repeat(18)},{user:'elsewhere'});
  await answer((await question()).key,0);
  const initial = await pair();
  await initial.close();
  const {requestId, ...fields} = choice;
  for (let n = 1; n <= 41; n++) {
    const q = await call('register',{...fields,name:'Size '+n,track,session,projectRepo:'demo',kind:'choice'},{session});
    await answer(q.key,n);
  }
  // The same hold goes on under another name and back, as a thread's move to its owner id leaves it.
  for (const [from,to] of [[session,'earlier-name'],['earlier-name',session]])
    await call('takeOver',{track,session:to,continues:from,reason:'sample'},{session:to});
  config.leaseSeq = (await call('trackView',{track,leaseSequence:true})).leaseSeq;
  const first = await pair();
  t.after(first.close);
  assert.equal(await retained(),undefined);
  const a = await hook();
  assert.match(a.slice(0,420),/20 answers.*--t3-work --work-page 1/);
  assert.deepEqual((await retained()).join('\n').match(/Postcard \d+\./g),Array.from({length:20},(_,i)=>'Postcard '+(i+1)+'.'));
  assert.ok(a.includes('Postcard 1.') && a.includes('Postcard 20.'));
  assert.doesNotMatch(a,/Postcard (0|21)\./);
  // Each recovery command also fires a hook. It must not replace the page
  // being read, even with two more deliveries waiting.
  const page = async (...args) => {
    const r = await runCommand({argv:['status','--json',...args],cwd,
      env:{HOME:cwd,USERPROFILE:cwd,T3CODE_THREAD_ID:config.selection.threadId}});
    assert.equal(r.code,0,r.stderr);
    assert.equal(await hook(),'');
    return JSON.parse(r.stdout);
  };
  await page('--t3-rules','--rules-page','1');
  let text = '', count = 0;
  for (let cursor = '1'; cursor;) {
    const part = await page('--t3-work','--work-page',cursor);
    text += part.text;
    count++;
    cursor = part.next;
  }
  assert.ok(count > 1);
  assert.deepEqual(text.match(/Postcard \d+\./g),a.match(/Postcard \d+\./g));
  const next = await hook();
  assert.ok(next.includes('Postcard 21.') && next.includes('Postcard 40.'));
  assert.equal((await retained()).length,40);
  await first.close();
  const second = await pair();
  t.after(second.close);
  assert.equal(await retained(),undefined);
  const b = await hook();
  assert.deepEqual((await retained()).join('\n').match(/Postcard \d+\./g),['Postcard 41.']);
  assert.deepEqual(b.match(/Postcard \d+\./g),['Postcard 41.']);
  assert.equal(await hook(),'');
  // An answer pressed in T3 comes as its own message, so the hook leaves it out and tells what follows.
  await second.close();
  let post = 'held', elsewhere = 'held';
  const ask = async n => (await call('register',{...fields,name:'Size '+n,track,session,projectRepo:'demo',kind:'choice'},{session}));
  const [pressed,other,far,last] = [await ask(42),await ask(43),await ask(44),await ask(45)];
  config.postsHere = () => a => a.id === pressed.id && a.pick === 'b' && !a.amended ? post : undefined;
  // Pressed on another PC, whose own window sends it.
  config.postsElsewhere = async (_,a) => a.id === far.id ? elsewhere : undefined;
  const third = await pair();
  t.after(third.close);
  await answer(pressed.key,42);
  await answer(other.key,43);
  await answer(far.key,44);
  await answer(last.key,45);
  await third.refresh();
  assert.doesNotMatch(await hook(),/Postcard/);
  post = 'sent';
  assert.deepEqual((await hook()).match(/Postcard \d+\./g),['Postcard 43.']);
  elsewhere = 'sent';
  assert.deepEqual((await hook()).match(/Postcard \d+\./g),['Postcard 45.']);
});

const linkedDetails = ['--linked','--checkout','demo at 123abcd','--scope','Inspect only. No commits or pushes.',
  '--acceptance','Report widths for the caf\u00e9 page.'];

test('a linked assignment survives a lost reply and lost contact without a local brief or a second run', async t => {
  const {host, config, data, session} = await fixture(t);
  await host.close();
  const home = config.directory;
  config.directory = join(home,'.askerdo','t3');
  const {call, track} = config;
  const task = await call('createRecord',{name:'Layout',description:'Check widths',track},{session});
  await call('taskUpdate',{id:task.id,note:'A private remark'},{session});
  const run = {id:'run',threadId:'root',providerThreadId:'leg',providerInstanceId:'one',rootNodeId:'main'};
  const node = {id:'dispatch',threadId:'root',parentNodeId:'main',rootNodeId:'main',runId:'run',kind:'subagent'};
  const remote = {environmentId:'private-env',threadId:'private-thread',runId:'private-run',label:'private-machine'};
  const row = {...node,childThreadId:null,remoteChild:remote,createdBy:'agent',origin:'app_owned',driver:'claudeAgent',
    status:'running',completedAt:null};
  const observe = (child = row) => {
    const assignments = [];
    const workers = ownerWorkers({...data,runs:[run],nodes:[node],subagents:[child]}, assignments);
    assert.deepEqual(assignments,[]);
    return workers;
  };
  const runs = async () => (await call('taskRuns',{task:task.id})).runs;
  const writes = [];
  let failRead = false, followUp, missingHistory;
  const pair = () => openCompanion({...config,readOwner:async () => {
      if (failRead) throw new Error('Owner read unavailable');
      const workers = followUp ? ownerWorkers({...data,runs:[run],nodes:[node,followUp],subagents:[row,followUp]}) : observe();
      return {...data,events:[],workers,assignments:[]};
    },
    async call(name,input,actor) {
      if (name === 'taskRuns' && input.task === missingHistory) throw new Error('History unavailable');
      const answer = await call(name,input,actor);
      if (input.operation === 'trackWorker' && writes.push(input) === 1) throw new Error('Reply lost');
      return answer;
    }});
  const first = await pair();
  t.after(first.close);
  const draft = await runCommand({argv:['status','--t3-rules','--role','review','--tasks',task.id,...linkedDetails],
    cwd:home,env:{HOME:home,USERPROFILE:home,T3CODE_THREAD_ID:config.selection.threadId}});
  assert.equal(draft.code,0,draft.stderr);
  // No board answers for this machine, so it counts as one without AskerDo.
  const far = () => runCommand({argv:['status','--t3-rules','--role','review','--tasks',task.id,...linkedDetails,'--machine','env-far'],
    cwd:home,env:{HOME:home,USERPROFILE:home,ASKERDO_SANDBOX_HOME:home,T3CODE_THREAD_ID:config.selection.threadId}});
  const [warned, again] = [await far(), await far()];
  assert.deepEqual([warned.stdout,again.stdout],[draft.stdout,draft.stdout],'the warning never joins the assignment');
  assert.match(warned.stderr,/Tell the user/);
  assert.equal(again.stderr,'');
  assert.match(draft.stdout,/^> A private remark$/m,'an agent with no board reads the notes here');
  assert.ok(draft.stdout.startsWith(task.id));
  assert.ok(draft.stdout.includes('COMMIT ' + task.id + ':'));
  const guidance = draft.stdout.split('\n').find(line => line.includes('CONTINUE:'));
  assert.match(guidance, /hash|commit id/i);
  assert.match(guidance, /path/i);
  for (const field of [linkedDetails[2],linkedDetails[4],linkedDetails[6],'Check widths','CONTINUE: none'])
    assert.ok(draft.stdout.includes(field),field);
  assert.equal((await runs()).length,0);
  row.prompt = 'Act as the review sub-agent for this task.\n\n' + draft.stdout;
  row.startedAt = new Date().toISOString();
  const [{id}] = observe();
  assert.deepEqual(observe()[0].tasks,[task.id]);
  assert.equal(observe({...row,status:'completed',completedAt:row.startedAt,result:'CONTINUE: Need a decision',
    remoteChild:{...remote,stoppedThere:true}})[0].how,'handed_on');
  for (const key of ['environmentId','threadId','runId']) {
    assert.notEqual(observe({...row,remoteChild:{...remote,[key]:'other'}})[0].id,id);
    assert.deepEqual(observe({...row,remoteChild:{...remote,[key]:undefined}}),[]);
  }
  await first.refresh();
  await first.refresh();
  assert.equal(writes.length,2);
  assert.equal((await runs()).length,1);
  Object.assign(row,{status:'failed',completedAt:new Date().toISOString(),result:'private timeout'});
  assert.deepEqual(observe(),[]);
  await first.refresh();
  await first.close();
  const second = await pair();
  t.after(second.close);
  await second.refresh();
  assert.equal(writes.length,2);
  assert.ok(!(await runs())[0].ended);
  remote.stoppedThere = true;
  assert.equal(observe()[0].how,'failed');
  const other = await call('createRecord',{name:'Unassigned',description:'Unrelated task',track},{session});
  const sha = 'ab'.repeat(20);
  const claim = 'COMMIT ' + task.id + ': ' + sha;
  Object.assign(row,{status:'completed',result:['private report',claim,claim,
    'COMMIT ' + other.id + ': ' + 'cd'.repeat(20),'CONTINUE: Which layout should I keep?'].join('\n')});
  assert.equal(observe({...row,resultOmitted:true})[0].how,'handed_on');
  await second.refresh();
  await second.refresh();
  await call('leasedWrite',writes[0],{session});
  const history = await runs();
  assert.deepEqual(history.map(r=>r.how),['handed_on']);
  const status = (...flags) => runCommand({argv:['status','--t3-work',...flags],
    cwd:home,env:{HOME:home,USERPROFILE:home,T3CODE_THREAD_ID:config.selection.threadId}});
  const reports = async () => {
    const reply = await status('--json');
    assert.equal(reply.code,0,reply.stderr);
    const work = JSON.parse(reply.stdout);
    assert.deepEqual(work.workerNextSteps,row.remoteChild === remote ?
      [{tasks:[task.id],run:history[0].run,text:'Which layout should I keep?'}] : undefined);
    // An open question names the read that shows an earlier reply, and the two checks that cannot.
    if (work.workerNextSteps) for (const said of [work.replyHint,(await status()).stdout])
      assert.match(said,/t3_thread_read[^]*t3_thread_search[^]*clientRequestId/);
    else assert.equal(work.replyHint,undefined);
    return work.reportedCommits;
  };
  const expected = [{task:task.id,run:history[0].run,sha,verified:false}];
  assert.deepEqual(await reports(),expected);
  const snapshot = async () => JSON.parse((await status('--json')).stdout);
  failRead = true;
  await second.refresh();
  const interrupted = await snapshot();
  assert.equal(interrupted.reportsIncomplete,true);
  assert.deepEqual(interrupted.reportedCommits,expected);
  failRead = false;
  row.resultOmitted = true;
  await second.refresh();
  const withheld = await snapshot();
  assert.equal(withheld.reportsIncomplete,true);
  assert.ok(!withheld.workerNextSteps && !withheld.reportedCommits);
  assert.match(withheld.replyHint,/t3_thread_read/);
  row.resultOmitted = false;
  await second.refresh();
  assert.ok(!(await snapshot()).reportsIncomplete);
  const follow = {...node,id:'follow'};
  const later = {...row,id:follow.id,remoteChild:{...remote,runId:'later'},result:'CONTINUE: none',
    startedAt:new Date(Date.parse(row.startedAt)+1).toISOString()};
  later.completedAt = later.startedAt;
  const prior = ownerWorkers({...data,runs:[run],nodes:[node,follow],subagents:[later,row]}).find(w => w.id === id);
  assert.ok(prior.reports.length && !prior.nextStep && !prior.unavailable);
  // Two claimed tasks leave room to check three more histories for a missed follow-up.
  const extra = [];
  for (const name of ['Margins','Spacing','Type','Colour'])
    extra.push(await call('createRecord',{track,name,description:'Check layout'},{session}));
  followUp = {...later,prompt:extra.slice(0,3).map(t=>t.id).join(', ')+' Check layout.'};
  await second.refresh();
  assert.ok(!(await snapshot()).reportsIncomplete);
  followUp.prompt = extra.map(t=>t.id).join(', ')+' Check layout.';
  await second.refresh();
  const overflow = await snapshot();
  assert.equal(overflow.reportsIncomplete,true);
  assert.deepEqual(overflow.reportedCommits,expected);
  followUp.prompt = extra[0].id+' Check layout.';
  missingHistory = extra[0].key;
  await second.refresh();
  assert.equal((await snapshot()).reportsIncomplete,true);
  followUp = missingHistory = undefined;
  await second.refresh();
  assert.ok(!(await snapshot()).reportsIncomplete);
  const text = (await status('--work-page','1')).stdout;
  assert.ok(text.includes(sha));
  assert.equal(text.split('Which layout').length,2);
  assert.match(text,/Git details unavailable/i);
  assert.doesNotMatch(JSON.stringify({writes,history,text}),/private-|private (report|footer)/);
  assert.ok(!JSON.stringify({writes,history}).includes(sha));
  assert.doesNotMatch(JSON.stringify({writes,history}),/Which layout/);
  const count = writes.length;
  await second.close();
  const third = await pair();
  t.after(third.close);
  await third.refresh();
  assert.deepEqual(await reports(),expected);
  row.remoteChild = {...remote,runId:'reused-thread'};
  await third.refresh();
  assert.equal(await reports(),undefined);
  assert.equal(writes.length,count);
  row.remoteChild = remote;
  await third.refresh();
  await call('releaseLease',{track,session},{session});
  const stale = await status('--json');
  assert.notEqual(stale.code,0);
  assert.ok(!stale.stdout.includes(sha));
  assert.equal((await call('trackView',{track})).done,0);
});

test('an assigned T3 delegate puts its task in hand once and hands it back across a helper restart', async t => {
  const { host, config, data, session } = await fixture(t);
  await host.close();
  const { call, track, leaseSeq } = config;
  const task = await call('createRecord',{name:'Layout',description:'Check widths',track},{session});
  const run = {id:'run',threadId:'root',providerThreadId:'leg',providerInstanceId:'one',rootNodeId:'main',status:'completed'};
  const node = {id:'dispatch',threadId:'root',parentNodeId:'main',rootNodeId:'main',runId:'run',kind:'subagent'};
  const row = {...node,childThreadId:'worker',createdBy:'agent',origin:'app_owned',driver:'antigravity',status:'running',completedAt:null,
    title:'Read held task',prompt:'Act as the test sub-agent for this task.\n\n'+task.id+' Check the private footer.'};
  // A prepared dispatch to another child rides along. The brief filter must never pass it on.
  const prepNode = {...node,id:'prepared-dispatch'};
  const prepRow = {...row,...prepNode,childThreadId:'prepped',title:'Prepared',
    prompt:'Act as the test sub-agent for this task.\n\nCheck the layout.\nRules in force (AskerDo rev abc)'};
  const snapshot = assignments => ownerWorkers({...data, runs:[run], nodes:[node,prepNode],
    subagents:[row,{...prepRow,startedAt:row.startedAt}]},assignments);
  const briefRows = [];
  const createBriefs = async options => {
    const briefs = await pairedWorkers(options);
    return { update: rows => (briefRows.push(...rows), briefs.update(rows)), close: briefs.close,
      get closed() { return briefs.closed; } };
  };
  await call('profileDefine',{name:'workers',set:['dispatch.inject=on']},{session});
  for (const [slug,audience,text] of [['test','agents:test','Check the silver button.'],
    ['other','agents:design','Check the pink button.'],['owner','session','Check the orange button.']])
    await call('profileRule',{name:'workers',op:'add',slug,for:audience,text},{session});
  await call('profileAdd',{record:track,name:'workers'},{session});
  const readOwner = async () => {
    const assignments = [];
    return {...data,events:[],workers:snapshot(assignments),assignments};
  };
  readOwner.child = async id => {
    assert.equal(id,row.childThreadId);
    const active = {status:'running',completedAt:null,providerThreadId:'leg'};
    const driver = row.driver;
    return {thread:{...data.thread,id,createdBy:'agent',creationSource:'mcp',
      lineage:{parentThreadId:'root',relationshipToParent:'subagent'}},
      providerThreads:[{...data.providerThreads[0],driver,appThreadId:id,contextUsage:{usedTokens:100},
        updatedAt:new Date().toISOString(),nativeThreadRef:{strength:'strong',nativeId:'delegate',driver}}],
      providerSessions:[{...data.providerSessions[0],driver}],
      runs:[{...active,id:'first',threadId:id,ordinal:1,activeAttemptId:'a'}],
      attempts:[{...active,id:'a',runId:'first'}],
      providerTurns:[{...active,id:'turn',runAttemptId:'a',startedAt:row.startedAt}]};
  };
  let lost = false, request;
  const pair = () => openCompanion({...config, readOwner, createBriefs,
    async call(name, input, actor) {
      const answer = await call(name,input,actor);
      if (!lost && input.operation === 'trackWorker') {
        request = input;
        lost = true;
        throw new Error('Reply lost');
      }
      return answer;
    }});
  const first = await pair();
  t.after(first.close);
  row.startedAt = new Date().toISOString();
  // A prepared prompt stays an assignment for the guard, marked so no second brief is sent.
  // Claude keeps skipping it, and every invalid shape stays out.
  const prepared = {...row,prompt:row.prompt+'\nRules in force (AskerDo rev abc)'};
  for (const driver of ['antigravity','codex','claudeAgent']) {
    const injected = [];
    ownerWorkers({...data,runs:[run],nodes:[node],subagents:[{...prepared,driver}]},injected);
    assert.deepEqual(injected.map(r => [r.driver,r.prepared,r.threadId,r.nodeId]),
      driver === 'claudeAgent' ? [] : [[driver,true,'worker','dispatch']]);
  }
  for (const changed of [{promptOmitted:true}, {remoteChild:{}}, {workflow:{}}, {parentNodeId:'nested'},
    {status:'completed',completedAt:row.startedAt}]) {
    const injected = [];
    ownerWorkers({...data,runs:[run],nodes:[node],subagents:[{...prepared,...changed}]},injected);
    assert.deepEqual(injected,[]);
  }
  const twice = [];
  ownerWorkers({...data,runs:[run],nodes:[node],subagents:[prepared,{...prepared,id:'again'}]},twice);
  assert.deepEqual(twice,[],'an ambiguous child thread is no assignment');
  let childReads = 0;
  const direct = await pairedWorkers({directory:config.directory,seen:{threadId:'root',projectId:data.thread.projectId,
    cwd:config.directory},readChild:async () => { childReads++; },rules:async () => 'Brief',current:() => true});
  twice.length = 0;
  ownerWorkers({...data,runs:[run],nodes:[node],subagents:[prepared]},twice);
  await direct.update(twice);
  assert.equal(childReads,0,'the brief reader refuses a prepared row');
  direct.close();
  for (const changed of [{origin:'provider_native'}, {workflow:{}}, {remoteChild:{}}, {createdBy:'user'}, {parentNodeId:'nested'}])
    assert.deepEqual(ownerWorkers({...data,runs:[run],nodes:[node],subagents:[{...row,...changed}]}),[]);
  assert.ok(!JSON.stringify(snapshot()).includes('private footer'));
  assert.equal(snapshot()[0].missingNote,true);
  assert.equal(snapshot()[0].missingSize,true);
  assert.ok(!ownerWorkers({...data,runs:[run],nodes:[node],subagents:[{...row,
    prompt:task.id+' Report in at most 100 words.'}]})[0].missingSize);
  for (const prompt of [task.id+' This is a read-only review.', task.id+' Update review-state.md.'])
    assert.ok(!ownerWorkers({...data,runs:[run],nodes:[node],subagents:[{...row,prompt}]})[0].missingNote);
  await first.refresh();
  assert.ok(lost);
  await first.refresh();
  const childNotice = async () => (await takeRules(config.directory,{provider:'antigravity',event:{
    cwd:config.directory,hookEventName:'PreInvocation',conversationId:'delegate',invocationNum:2,initialNumSteps:0}}))
    .injectSteps?.[0]?.systemMessage?.systemMessage;
  const received = await childNotice();
  assert.ok(received?.includes(task.id));
  assert.doesNotMatch(received,/silver button|orange button|pink button|private footer/);
  assert.equal(await childNotice(),undefined);
  assert.ok((await readOwner()).assignments.some(r => r.prepared && r.threadId === 'prepped'));
  assert.deepEqual([...new Set(briefRows.map(r => r.threadId))],['worker']);
  const notice = async () => (await takeRules(config.directory,{provider:'codex',event:{
    cwd:config.directory,hook_event_name:'PostToolUse',session_id:'n',turn_id:'one',tool_use_id:'dispatch'}}))
    .hookSpecificOutput?.additionalContext ?? '';
  const warnings = await Promise.all([notice(),notice()]);
  assert.equal(warnings.filter(text=>text.includes(task.id) && text.includes('-state.md')).length,1);
  assert.doesNotMatch(warnings.join(''),/private footer|report length/);
  const { readOwnerWork } = await import('../integration/t3/owner-work.mjs');
  const assignment = async () => {
    const status = await readOwnerWork(config.directory,config.selection.threadId,config.directory);
    const item = status.tasks.find(t=>t.id === task.id);
    assert.ok(!JSON.stringify(item).includes(session));
    assert.doesNotMatch(JSON.stringify(item),/private-holder|private footer|Antigravity/);
    return item;
  };
  assert.equal((await assignment()).leadWorker,'worker');
  const runs = async () => (await call('taskRuns',{task:task.id})).runs;
  assert.equal((await runs()).length,1);
  await first.close();
  Object.assign(row,{status:'completed',completedAt:new Date().toISOString(),promptOmitted:true,result:'CONTINUE: private handoff'});
  const second = await pair();
  t.after(second.close);
  await second.refresh();
  await call('leasedWrite',request,{session});
  await assert.rejects(call('leasedWrite',{...request,leaseSeq:leaseSeq+1},{session}));
  const history = await runs();
  assert.deepEqual(history.map(r=>r.how),['handed_on']);
  // The run is named by the job it was sent on, never by its provider alone.
  assert.equal(history[0].job,'Read held task');
  assert.ok(!JSON.stringify(history).includes('private'));
  assert.equal((await assignment()).leadWorker,undefined);
  const brief = await readOwnerWork(config.directory,config.selection.threadId,config.directory,'worker:test',task.id);
  assert.match(brief.text,/handed on/);
  assert.match(brief.text,new RegExp('previous agent on ' + task.id,'i'));
  assert.doesNotMatch(brief.text,/private handoff/);
  assert.equal((await call('trackView',{track})).done,0);
  await second.close();

  await call('profileRemove',{record:track,name:'workers'},{session});
  await call('profileDefine',{name:'short',set:['dispatch.inject=off','dispatch.stateNote=off','dispatch.outputRule=on']},{session});
  await call('profileAdd',{record:track,name:'short'},{session});
  const other = await call('newTrack',{workstream:'WS-1',name:'Separate',hold:false},{session});
  const foreign = await call('createRecord',{name:'Other layout',description:'Check height',track:other.key},{session:'planner'});
  const third = await pair();
  t.after(third.close);
  Object.assign(node,{id:'citation'});
  Object.assign(row,{...node,startedAt:new Date().toISOString(),completedAt:null,status:'running',result:null,
    promptOmitted:false,prompt:'Check the private footer. Related work: '+task.id+' and '+foreign.id+'.'});
  assert.deepEqual(snapshot()[0].tasks,[]);
  await third.refresh();
  const missed = await Promise.all([notice(),notice()]);
  assert.equal(missed.filter(s=>s.includes(task.id) && /board run/.test(s)).length,1);
  assert.doesNotMatch(missed.join(''),/private footer/);
  assert.ok(!missed.join('').includes(foreign.id));
  await third.refresh();
  assert.equal(await notice(),'');
  assert.equal((await runs()).length,1);
  Object.assign(node,{id:'assigned'});
  Object.assign(row,{...node,prompt:task.id+' Check the private footer.'});
  await third.refresh();
  const size = await notice();
  assert.ok(size.includes(task.id) && /report length/.test(size));
  assert.doesNotMatch(size,/-state\.md|private footer/);
  Object.assign(row,{status:'completed',completedAt:new Date().toISOString()});
  await third.refresh();
  assert.equal((await runs()).length,2);
  // The worker can already be running in T3 when a different board
  // session holds its task. Warn the parent once without naming that session.
  await call('openRun',{tasks:[task.id],worker:'session'},{session:'private-holder'});
  Object.assign(node,{id:'conflict'});
  Object.assign(row,{...node,status:'running',completedAt:null,startedAt:new Date().toISOString()});
  await third.refresh();
  Object.assign(row,{status:'completed',completedAt:new Date().toISOString()});
  await third.refresh();
  assert.equal((await assignment()).leadWorker,'other-session');
  const conflict = await Promise.all([notice(),notice()]);
  assert.equal(conflict.filter(text=>text.includes(task.id) && /another session/i.test(text)).length,1);
  assert.doesNotMatch(conflict.join(''),/private-holder|private footer|report length/);
  await third.refresh();
  assert.equal(await notice(),'');
  assert.equal((await runs()).length,3);
  assert.doesNotMatch([...warnings,...conflict,size].join(''),/most five/);
  // Over the board's five-task limit: no run on any subset, one advisory without labels or prompt.
  const labels = [task.id,'T-9001','T-9002','T-9003','T-9004','T-9005'];
  Object.assign(node,{id:'oversize'});
  Object.assign(row,{...node,status:'running',completedAt:null,startedAt:new Date().toISOString(),
    prompt:labels.join(', ')+'. Check the private footer.'});
  assert.equal(snapshot()[0].tasks.length,6);
  await third.refresh();
  const oversize = await Promise.all([notice(),notice()]);
  assert.equal(oversize.filter(text=>/\b6\b/.test(text) && /most five/.test(text)).length,1);
  assert.doesNotMatch(oversize.join(''),/T-\d|private footer/);
  await third.refresh();
  assert.equal(await notice(),'');
  assert.equal((await runs()).length,3);
  await third.close();

  // The Claude mod reads only the exact child session's task context.
  await call('profileRemove',{record:track,name:'short'},{session});
  await call('profileAdd',{record:track,name:'workers'},{session});
  const assigned = await call('createRecord',{name:'Inspect',description:'Compare two widths',track},{session});
  const home = config.directory;
  const fourth = await openCompanion({...config,directory:join(home,'.askerdo','t3'),readOwner,createBriefs:pairedWorkers});
  t.after(fourth.close);
  const thread = 'thread:delegated-task:local%3Aexample';
  Object.assign(node,{id:'claude'});
  Object.assign(row,{...node,childThreadId:thread,driver:'claudeAgent',status:'running',completedAt:null,
    startedAt:new Date().toISOString(),prompt:'Act as the test sub-agent for this task.\n\n'+assigned.id+' Inspect'});
  await fourth.refresh();
  const readBrief = async (child = thread, native = 'delegate', cwd = home, parent = false, dispatched) => {
    const script = fileURLToPath(new URL('../integration/t3/claude-brief.mjs',import.meta.url));
    const { stdout } = await execNode([script],{cwd:home,
      env:{HOME:home,USERPROFILE:home,SystemRoot:process.env.SystemRoot},
      input:JSON.stringify({thread:child,session:native,cwd,parent,dispatched})});
    return stdout ? JSON.parse(stdout).text : undefined;
  };
  assert.equal(await readBrief(thread+'x'),undefined);
  assert.equal(await readBrief(thread,'delegate',join(home,'.askerdo')),undefined);
  assert.equal(await readBrief(thread,'wrong'),undefined);
  const answers = (await Promise.all([readBrief(),readBrief()])).filter(Boolean);
  assert.equal(answers.length,1);
  assert.ok(answers[0].includes(assigned.id) && answers[0].includes('silver button'));
  assert.doesNotMatch(answers[0],/orange button|pink button|private footer/);
  await fourth.refresh();
  assert.equal(await readBrief(),undefined);
  await fourth.close();
  const leg = data.providerThreads[0];
  leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = 'claudeAgent';
  const root = await openCompanion({...config,directory:join(home,'.askerdo','t3'),readOwner});
  t.after(root.close);
  const parentWarning = (native = leg.nativeThreadRef.nativeId) => readBrief('root',native,home,true);
  assert.equal(await parentWarning(),undefined);
  Object.assign(node,{id:'refused-again'});
  Object.assign(row,{...node,startedAt:new Date().toISOString(),prompt:task.id+' Check the private footer.'});
  await root.refresh();
  row.status = 'completed';
  row.completedAt = new Date().toISOString();
  await root.refresh();
  assert.equal(await parentWarning('other'),undefined);
  assert.equal(await readBrief(),undefined);
  const parentWarnings = (await Promise.all([parentWarning(),parentWarning()])).filter(Boolean);
  assert.equal(parentWarnings.length,1);
  assert.ok(parentWarnings[0].includes(task.id) && /another session/i.test(parentWarnings[0]));
  assert.doesNotMatch(parentWarnings[0],/private-holder|private footer|button|most five/);
  assert.equal(await parentWarning(),undefined);
  Object.assign(node,{id:'oversize-claude'});
  Object.assign(row,{...node,status:'running',completedAt:null,startedAt:new Date().toISOString(),
    prompt:labels.join(', ')+'. Check the private footer.'});
  await root.refresh();
  const parentOversize = (await Promise.all([parentWarning(),parentWarning()])).filter(Boolean);
  assert.equal(parentOversize.length,1);
  assert.match(parentOversize[0],/\b6\b[^]*most five/);
  assert.doesNotMatch(parentOversize[0],/T-\d|private footer/);
  assert.equal(await parentWarning(),undefined);
  await root.close();

  // A dispatch hint alone brings the roster read and the brief forward.
  let reads = 0, gate;
  const counted = Object.assign(async () => {
    reads++;
    const answer = await readOwner();
    await gate;
    return answer;
  }, {child:readOwner.child});
  const woken = await openCompanion({...config,directory:join(home,'.askerdo','t3'),readOwner:counted,createBriefs:pairedWorkers});
  t.after(woken.close);
  Object.assign(node,{id:'short'});
  Object.assign(row,{...node,status:'running',completedAt:null,startedAt:new Date().toISOString(),
    prompt:'Act as the test sub-agent for this task.\n\n'+assigned.id+' Inspect'});
  const wake = (native = leg.nativeThreadRef.nativeId, thread = 'root') => readBrief(thread,native,home,true,true);
  const settled = async count => {
    for (let i = 0; i < 100 && reads < count; i++) await new Promise(resolve => setTimeout(resolve,10));
    await new Promise(resolve => setTimeout(resolve,100));
    return reads;
  };
  const opened = reads;
  await wake('other');
  await wake(undefined,'elsewhere');
  await parentWarning();
  assert.equal(await settled(opened),opened);
  const before = (await call('taskRuns',{task:assigned.id})).runs.length;
  // Hold the first pass open. Hints during it share one trailing pass.
  let release;
  gate = new Promise(resolve => { release = resolve; });
  try {
    assert.equal(await wake(),undefined);
    // An ordinary ten-second poll must not satisfy this check.
    assert.equal(await settled(opened+1),opened+1);
    await Promise.all([wake(),wake(),wake()]);
    assert.equal(reads,opened+1);
  } finally {
    release();
  }
  assert.equal(await settled(opened+2),opened+2);
  assert.equal((await call('taskRuns',{task:assigned.id})).runs.length,before+1);
  let early;
  for (let i = 0; i < 20 && !early; i++) early = await readBrief();
  assert.ok(early?.includes(assigned.id) && early.includes('silver button'));
  // Once the pairing closes, a late hint finds no descriptor.
  await woken.close();
  assert.equal(await wake(),undefined);
  assert.equal(await settled(reads),opened+2);
});

test('a paired owner finds the only ready task and its gated successor beyond the visible map', async t => {
  const {host,config,session,db,data,question} = await fixture(t);
  await host.close();
  const {runVerb} = await import('../server/verbs/index.mjs');
  const {track,directory:home} = config;
  const seed = (verb,input) => runVerb(db,verb,input,{session});
  const task = name => seed('createRecord',{name,track,description:'Private fixture detail'}).id;
  const ready = task('Check the order'), later = task('Send the proof');
  const busy = Array.from({length:500},(_,i)=>task('Sample '+i));
  seed('openRun',{tasks:busy,worker:'agent',job:'Private assignment'});
  db.stmt("UPDATE runs SET heard = '2020-01-01T00:00:00Z' WHERE ended IS NULL").run();
  seed('addEdge',{task:later,on:ready,reason:'Use the result'});
  const gate = await question();
  seed('editQuestion',{id:gate.id,addGate:[later]});
  const built = task('Build the sample');
  seed('commitLink',{repo:'sample',sha:'c'.repeat(40),task:built,via:'manual',at:new Date().toISOString(),added:3,removed:0});
  seed('editRecord',{id:built,status:'done'});
  seed('settingsSet',{key:'review.tasks',value:1,at:'track',record:track});
  const planned = seed('createRecord',{name:'Inspect sample',description:'Check the work',track,labels:['review']}).id;
  seed('editQuestion',{id:gate.id,addGate:[planned]});
  const view = await config.call('trackView',{track},{session});
  const {describeTrack} = await import('../integration/t3/panel.mjs');
  assert.ok(!describeTrack(view,session).map.rows.some(row=>row.id === ready));
  let compactedAt = 0;
  const directory = join(home,'.askerdo','t3');
  // An older board has no review ledger. Its track view still says when one is due.
  let changeDepth = false;
  const call = async (name,...args) => {
    if (name !== 'coverage') return config.call(name,...args);
    if (!changeDepth) throw new Error('Unknown verb');
    const ledger = await config.call(name,...args);
    assert.equal(ledger.due,true);
    seed('settingsSet',{key:'review.depth',value:'off',at:'track',record:track});
    return ledger;
  };
  // T3 records no reset here. The provider's own trace, added for the holder, is enough.
  const paired = await openCompanion({...config,call,directory,readOwner:async()=>({...data,events:[],compactedAt:0}),
    watchResets:read=>async()=>({...await read(),compactedAt})});
  t.after(paired.close);
  const read = (...args) => runCommand({argv:['status','--t3-work','--json',...args],cwd:home,
    env:{HOME:home,USERPROFILE:home,T3CODE_THREAD_ID:config.selection.threadId}});
  const result = await read();
  assert.equal(result.code,0,result.stderr);
  const work = JSON.parse(result.stdout);
  assert.deepEqual(work.tasks.filter(t=>t.state === 'ready').map(t=>t.id),[ready]);
  assert.equal(work.truncated,false);
  const successor = work.tasks.find(t=>t.id === later);
  assert.deepEqual(successor.after,[ready]);
  assert.deepEqual(successor.questions,[gate.id]);
  assert.equal(work.firstReady,ready);
  assert.equal(work.coverage,undefined);
  assert.equal(work.reviewDue,true);
  assert.equal(work.reviewAdvice,undefined);
  assert.equal(work.reviewPlanned,planned);
  assert.deepEqual(work.toReview,[built]);
  // The planned review still waits on a question.
  assert.equal(work.reviewHint,undefined);
  assert.ok(result.stdout.indexOf('"reviewDue"') < result.stdout.indexOf('"tasks"'));
  assert.ok(work.tasks.some(t=>t.leadWorker === 'worker' && t.state === 'unconfirmed'));
  assert.match(work.ownershipHint,/unconfirmed/i);
  assert.match(work.ownershipHint,/takeover|reassign/i);
  assert.ok(result.stdout.indexOf(work.ownershipHint) < result.stdout.indexOf('"tasks"'));
  assert.ok(result.stdout.indexOf('--work-page 1') >= 0 && result.stdout.indexOf('--work-page 1') < 500);
  assert.ok(!result.stdout.includes(session) && !result.stdout.includes(gate.key));
  assert.doesNotMatch(result.stdout,/Private fixture detail|Private assignment/);
  const page = async cursor => {
    const r = await read('--work-page',cursor);
    assert.equal(r.code,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  const first = await page('1');
  assert.ok(first.next);
  assert.ok(first.text.includes(work.ownershipHint));
  assert.ok(first.text.split('\n').some(line => /review due/i.test(line) && line.includes(built)));
  assert.ok(first.text.split('\n').some(line => /planned/i.test(line) && line.includes(planned)));
  let last = first, text = first.text;
  while (last.next) {
    assert.ok(last.page < first.total);
    last = await page(last.next);
    text += last.text;
  }
  assert.ok(text.split('\n').some(line=>line.startsWith(later+' ') && line.includes(gate.id) && line.includes(ready)));
  assert.doesNotMatch(text,/To review/);
  seed('openRun',{worker:'session',tasks:[ready]});
  assert.match((await page(first.next)).changed,/changed/);
  const current = await config.call('trackView',{track},{session});
  assert.ok(!describeTrack(current,session).map.rows.some(row=>row.id === ready));
  compactedAt = Date.now();
  const resultOfReset = await takeRules(directory,{provider:'codex',event:{cwd:home,hook_event_name:'PostToolUse',
    session_id:data.providerThreads[0].nativeThreadRef.nativeId,turn_id:'one',tool_use_id:'after-reset'}});
  const restored = resultOfReset.hookSpecificOutput?.additionalContext ?? '';
  assert.ok(restored.includes(ready),"recover this chat's task outside the map");
  assert.match(restored,/assigned elsewhere[^|]*500/i);
  assert.match(restored,/review due[^|]*\b1\b/i);
  assert.ok(restored.split('|').some(part => /planned/i.test(part) && part.includes(planned)));
  assert.doesNotMatch(restored,/Private assignment|Private fixture|Sample 499/);
  assert.ok(!restored.includes(session));
  // The existing review covers just the original work. All six later
  // tasks must be discoverable even though the notice shows five labels.
  seed('reviewCovers',{review:planned,tasks:[built]});
  const laterCode = Array.from({length:6},(_,i)=>{
    const id = task('Later change '+i);
    seed('commitLink',{repo:'sample',sha:String(i+1).repeat(40),task:id,via:'manual',at:new Date().toISOString(),added:1,removed:0});
    seed('editRecord',{id,status:'done'});
    return id;
  });
  const partial = JSON.parse((await read()).stdout);
  assert.deepEqual(partial.unplannedReviewTasks.toSorted(),laterCode.toSorted());
  assert.ok(partial.reviewAdvice.includes(planned) && !partial.reviewAdvice.includes(built));
  const wholeList = (await page('1')).text;
  assert.ok(laterCode.every(id=>wholeList.includes(id)));
  // A new task takes each old number. Review still applies to the original work.
  const future = { session, now: new Date(Date.now() + 50 * 86400000).toISOString() };
  for (const id of [built,...laterCode]) {
    const fresh = runVerb(db,'capture',{name:'Later assignment '+id,track},future);
    assert.equal(fresh.id,id);
  }
  const reused = JSON.parse((await read()).stdout);
  assert.equal(reused.reviewDue,true);
  assert.deepEqual(reused.toReview,[]);
  assert.equal(reused.unlistedReviews,7);
  assert.equal(reused.reviewAdvice,undefined);
  const heading = (await page('1')).text.split('\n').find(line => /review due/i.test(line));
  assert.ok(/\b7\b/.test(heading) && !/T-\d+/.test(heading));
  changeDepth = true;
  const disabled = JSON.parse((await read()).stdout);
  assert.equal(disabled.reviewDue,undefined);
  assert.equal(disabled.reviewAdvice,undefined);
  assert.equal(disabled.reviewPlanned,undefined);
  assert.equal(disabled.coverage.due,false);
  assert.equal(disabled.coverage.reviewOff,true);
});

test('main chat manages its track over HTTP, retries once and cannot cover a sibling task', async t => {
  const repo = 'example.org/team/sample';
  const { host, config, data, session, db } = await fixture(t,'https://' + repo + '.git');
  await host.close();
  const { track, call, leaseSeq } = config;
  const { holder } = await call('trackView',{track});
  const write = (request, seq = leaseSeq) => call('leasedWrite', { operation:'trackTask', track, leaseSeq:seq,
    since:holder.since, payload:{session,request,repo:'example'} },{session});
  const add = {action:'add',requestId:'first',name:'Check layout',description:'Review small widths',kind:'look'};
  const events = [];
  const home = config.directory;
  config.directory = join(home,'.askerdo','t3');
  const status = (thread = config.selection.threadId, cwd = home, json = true) => runCommand({
    argv:['status','--t3-work',...(json ? ['--json'] : [])], cwd, env:{HOME:home,USERPROFILE:home,T3CODE_THREAD_ID:thread},
  });
  let candidate = {runId:'current'}, unavailable = false;
  const readOwner = async()=>{
    if (unavailable) throw new Error('Owner events unavailable');
    return {...data,events,candidate};
  };
  readOwner.reset = async()=>({...data,latestCall:events.at(-1)});
  let outsideCover;
  const boardCall = async (verb,...args) => {
    const result = await config.call(verb,...args);
    if (outsideCover && verb === 'taskBlock' && result.covers)
      return {...result,covers:{...result.covers,tasks:[...result.covers.tasks,{id:outsideCover}]}};
    return result;
  };
  const paired = await openCompanion({...config, call:boardCall, readOwner});
  t.after(paired.close);
  const submit = async task => {
    const saved = await write(task);
    await paired.refresh();
    return saved;
  };
  const first = await submit(add);
  unavailable = true;
  await paired.refresh();
  unavailable = false;
  candidate = {runId:'side-question'};
  await paired.refresh();
  assert.equal((await write(add)).already,true);
  await assert.rejects(write({...add,name:'Changed'}));
  await assert.rejects(write({...add,requestId:'moved'},leaseSeq+1));
  const task = '@first';
  const update = {action:'update',requestId:'steps',task,priority:'high',addSteps:['Check narrow width']};
  await write(update);
  await write(update);
  candidate = {runId:'current'};
  assert.equal((await submit({action:'take',requestId:'take',task})).id,first.id);
  const cli = await status();
  assert.equal(cli.code,0,cli.stderr);
  const work = JSON.parse(cli.stdout);
  assert.equal(work.tasks[0].id,first.id);
  assert.equal(work.tasks[0].checks[0].n,1);
  assert.equal(work.tasks[0].leadWorker,'owner');
  assert.equal(work.ownershipHint,undefined);
  const plain = await status(undefined,undefined,false);
  assert.equal(plain.code,0,plain.stderr);
  assert.ok(plain.stdout.split('\n').some(line=>line.startsWith(first.id+' ') && /this thread/i.test(line)));
  assert.ok(!plain.stdout.includes(session));
  assert.ok(!cli.stdout.includes(session) && !cli.stdout.includes(add.description));
  assert.notEqual((await status('another')).code,0);
  assert.notEqual((await status(undefined,config.directory)).code,0);
  assert.equal(work.questionHint,undefined);
  // A question on this chat's running task names the gate and the answer surface,
  // never its text, and never singles out another task to continue.
  const owned = await call('createRecord',{name:'Owned count',description:'Taken here',track},{session});
  assert.equal((await submit({action:'take',requestId:'take-owned',task:owned.id})).id,owned.id);
  const spare = await call('createRecord',{name:'Spare count',description:'Ready work',track},{session});
  const elsewhere = await call('createRecord',{name:'Other count',description:'Held elsewhere',track},{session});
  const peer = {session:'other-session'};
  await call('openRun',{tasks:[elsewhere.id],worker:'session'},peer);
  const gate = async (id, who) => (await call('register',{...choice,requestId:undefined,kind:'choice',
    name:'Gate '+id,ask:'Which private slip for '+id+'?',session:who.session,track,projectRepo:'demo',gates:[id]},who));
  const own = await gate(owned.id,{session}), theirs = await gate(elsewhere.id,peer);
  await paired.refresh();
  const gated = JSON.parse((await status()).stdout);
  assert.ok(gated.questionHint.includes(owned.id+' waits for '+own.id) && !gated.questionHint.includes(first.id));
  assert.match(gated.questionHint,/Questions.*status --t3-work/);
  assert.match(gated.questionHint,/--role.*agent/);
  // Help says a role brief is not the owner's own read.
  const help = (await runCommand({argv:['status','--help'],cwd:home,env:{HOME:home,USERPROFILE:home}})).stdout;
  assert.match(help,/--t3-rules:[^\n]*owner/);
  assert.match(help,/--role [^\n]*agent/);
  // An owner that adds task labels to its own rules read is sent back to its own reads, not to a brief.
  assert.match(help,/--t3-rules:[^\n]*--t3-work/);
  const labelled = await runCommand({argv:['status','--t3-rules','--tasks',owned.id],cwd:home,
    env:{HOME:home,USERPROFILE:home,T3CODE_THREAD_ID:config.selection.threadId}});
  assert.notEqual(labelled.code,0);
  assert.match(labelled.stderr,/status --t3-work/);
  assert.doesNotMatch(labelled.stderr,/--role review/);
  assert.equal(gated.firstReady,spare.id);
  assert.ok(gated.readyHint && !gated.readyHint.includes(spare.id));
  const shown = (await status(undefined,undefined,false)).stdout;
  assert.ok(shown.startsWith(gated.questionHint) && /First ready task .*readiness only/.test(shown));
  const paged = await runCommand({argv:['status','--t3-work','--work-page','1'],cwd:home,
    env:{HOME:home,USERPROFILE:home,T3CODE_THREAD_ID:config.selection.threadId}});
  assert.ok(paged.stdout.includes(gated.questionHint));
  assert.doesNotMatch(shown,/private slip/);
  for (const said of [gated.questionHint,gated.readyHint]) {
    assert.ok(!said.includes(theirs.id) && !said.includes(elsewhere.id+' waits') && !/private slip/.test(said));
    assert.ok(!said.includes(spare.id+' waits') && !/independent work[^.]*T-/.test(said));
  }
  await call('answer',{id:own.key,pick:'a'},{user:'elsewhere'});
  for (const [done,who] of [[owned,{session}],[spare,{session}],[elsewhere,peer]])
    await call('taskUpdate',{id:done.id,status:'dropped',note:'Fixture'},who);
  await paired.refresh();
  const cleared = JSON.parse((await status()).stdout);
  assert.equal(cleared.questionHint,undefined);
  assert.equal(cleared.readyHint,undefined);
  const rules = async (role, tasks, page, extra = []) => {
    const result = await runCommand({ argv:['status','--t3-rules','--json',...(role ? ['--role',role] : []),
      ...(page ? ['--rules-page',page] : []),
      ...(tasks ? ['--tasks',tasks] : []),...extra],
      cwd:home, env:{HOME:home,USERPROFILE:home,T3CODE_THREAD_ID:config.selection.threadId} });
    if (result.code) throw new Error(result.stderr);
    return JSON.parse(result.stdout);
  };
  const original = await rules();
  assert.match(original.text, /WEATHER/);
  // The owner alone learns that T3 joins an unfenced tree.
  assert.match(original.text, /trees[^.]*fenced/);
  const pageOf = cursor => rules(undefined,undefined,cursor);
  const start = await pageOf('1');
  assert.ok(start.next);
  const pages = [start];
  while (pages.at(-1).next) {
    assert.ok(pages.length < start.total);
    pages.push(await pageOf(pages.at(-1).next));
  }
  assert.equal(pages.map(p => p.text).join(''),original.text);
  await assert.rejects(rules('review',undefined,'1'));
  const name = 'private-setup';
  await call('profileDefine',{name:'style',set:['contract.custom=["Remember the blue notebook."]']},{session});
  await call('profileAdd',{record:'default',name:'style'},{session});
  await call('profileDefine',{name,set:['agent.on=off']},{session});
  for (const [slug,audience,text] of [['host','session','Provide a lavender summary.'],
    ['jobs','agents','Include the plum result.'],['review','agents:review','Check the apricot output.'],
    ['screen','agents:look','Check the peach display.']])
    await call('profileRule',{name,op:'add',slug,for:audience,text},{session});
  await call('profileAdd',{record:track,name},{session});
  const rootRules = await rules();
  assert.notEqual(rootRules.revision,original.revision);
  assert.match((await pageOf(start.next)).changed,/page 1 again/);
  assert.match(rootRules.text,/lavender/);
  assert.match(rootRules.text,/blue notebook/);
  assert.ok(rootRules.text.includes(refusalAdvice));
  assert.doesNotMatch(rootRules.text,/plum|apricot|private-setup/);
  const reviewer = await rules('Review');
  assert.ok(!reviewer.text.includes(refusalAdvice));
  assert.match(reviewer.text,/plum/);
  assert.match(reviewer.text,/apricot/);
  assert.doesNotMatch(reviewer.text,/lavender|blue notebook|private-setup|WEATHER|fenced/);
  assert.doesNotMatch((await rules('test')).text,/apricot/);
  assert.doesNotMatch(reviewer.text,/peach/);
  const assigned = await rules('review',first.id);
  for (const part of ['plum','apricot','peach',add.description,update.addSteps[0]]) assert.ok(assigned.text.includes(part),part);
  assert.doesNotMatch(assigned.text,/lavender|blue notebook|private-setup/);
  await assert.rejects(rules(undefined,first.id));
  await assert.rejects(rules('review',[first.id,first.id].join(',')));
  const long = await call('createRecord',{track,name:'Review reference material',
    description:'Check the evidence.\n'.repeat(390)+'Check the appendix.'},{session});
  const part = await rules('review',long.id,'1');
  assert.ok(part.next);
  const rest = await rules('review',long.id,part.next);
  assert.match(rest.text,/appendix/);
  const draftFor = (tasks, page, extra = linkedDetails) => rules('review',tasks,page,extra);
  await call('decide',{tasks:[first.id],projectRepos:[repo],title:'Layout limits',words:'Keep the header only.',
    body:'The old layout broke. Other context.'},{session});
  await call('decide',{tasks:[first.id],projectRepos:[repo],title:'Use navy',words:'A private aside.',confirmed:true},{session});
  const pairIds = [first.id,long.id].join(',');
  const draft = await draftFor(pairIds);
  assert.equal(draft.linked,true);
  assert.match(draft.text,/Keep the header only/);
  assert.match(draft.text,/old layout broke/);
  assert.match(draft.text,/Use navy/);
  assert.doesNotMatch(draft.text,/private aside/);
  assert.ok(draft.text.includes(update.addSteps[0]));
  assert.doesNotMatch(draft.text,/plum|apricot|lavender|blue notebook|private-setup|cli\.mjs/);
  assert.ok(!draft.text.includes(session) && !draft.text.includes(home));
  const {tasksOfDispatch} = await import('../lib/mod-core.mjs');
  assert.deepEqual(tasksOfDispatch({prompt:draft.text}),[first.id,long.id]);
  const head = await draftFor(pairIds,'1');
  assert.ok(head.next);
  assert.equal(head.text + (await draftFor(pairIds,head.next)).text,draft.text);
  assert.match((await draftFor(pairIds,head.next,[...linkedDetails.slice(0,-1),'Different requirements'])).changed,/page 1 again/);
  for (const invalid of [linkedDetails.slice(0,-2), linkedDetails.slice(1), [...linkedDetails,'extra'],
    [...linkedDetails,'--scope','do more']]) await assert.rejects(draftFor(first.id,undefined,invalid));
  await assert.rejects(rules('review',first.id,part.next));
  await call('editRecord',{id:long.id,status:'dropped'},{session});
  await call('profileDefine',{name:'quiet',set:['dispatch.inject=off']},{session});
  await call('profileAdd',{record:track,name:'quiet'},{session});
  const quiet = await rules('review',first.id);
  assert.equal(quiet.enabled,false);
  assert.ok(quiet.text.includes(add.description));
  assert.doesNotMatch(quiet.text,/plum|apricot|peach/);
  assert.ok((await draftFor(first.id)).text.includes(add.description));
  await call('profileRemove',{record:track,name:'quiet'},{session});
  assert.doesNotMatch(JSON.stringify(await status()),/lavender|apricot|blue notebook/);
  const hook = async (extra = {}) => {
    const script = fileURLToPath(new URL('../integration/t3/owner-hook.mjs',import.meta.url));
    const { stdout } = await execNode([script,config.directory,'codex'],{input:JSON.stringify({cwd:home,hook_event_name:'PostToolUse',session_id:'n',
      tool_use_id:'read',turn_id:'first',...extra})});
    return JSON.parse(stdout);
  };
  assert.deepEqual(await hook({session_id:'sibling'}),{});
  assert.deepEqual(await hook({agent_id:'child'}),{});
  const notices = await Promise.all([hook(),hook({tool_use_id:'other'})]);
  const texts = notices.flatMap(n => n.hookSpecificOutput?.additionalContext ?? []);
  assert.ok(![rootRules.text,add.description,session].some(text => texts.join().includes(text)));
  await paired.refresh();
  assert.deepEqual(await hook(),{});
  await call('profileDefine',{name:'portable',set:['contract.weather=off','contract.alias=privatealias']},{session});
  await call('profileAdd',{record:'default',name:'portable'},{session});
  await paired.refresh();
  assert.equal((await rules('Review')).revision,reviewer.revision);
  assert.deepEqual(await hook(),{});
  await call('profileRemove',{record:'default',name:'portable'},{session});
  await paired.refresh();
  await call('profileRemove',{record:track,name},{session});
  await call('profileRemove',{record:'default',name:'style'},{session});
  assert.equal((await rules()).revision,original.revision);
  await paired.refresh();
  await write({action:'release',requestId:'leave',task});
  const other = {session:'other-session'};
  const held = await call('openRun',{tasks:[first.id],job:'Private review',agentId:'unrelated-worker'},other);
  await assert.rejects(rules('review',first.id), error => {
    assert.ok(error.message.includes(first.id) && error.message.includes('run ' + held.run.run));
    assert.doesNotMatch(error.message,/other-session|Private review|unrelated-worker|lavender|plum/);
    return true;
  });
  await call('endRun',{run:held.run.run,how:'finished'},other);
  assert.ok((await rules('review',first.id)).text.includes(add.description));
  await write({action:'commit',requestId:'link',task,sha:'a'.repeat(40),at:'2026-01-01T00:00:00Z'});
  const {run} = await call('openRun',{tasks:[first.id],job:'Inspect spacing',agentId:'hidden-worker-id'},{session});
  await call('endRun',{run:run.run,how:'handed_on',continueLine:'CONTINUE: final width check'},{session});
  const completion = {action:'complete',requestId:'done',task,doneSteps:[1],note:'Checked both widths'};
  await submit(completion);
  assert.equal((await write(completion)).already,true);
  const git = async (...args) => (await promisify(execFile)('git',args,{cwd:home,windowsHide:true})).stdout.trim();
  writeFileSync(join(home,'layout.js'),'export const width = 32;\n');
  await git('add','--','layout.js');
  await git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false',
    'commit','-m','Private layout commit');
  const sha = await git('rev-parse','HEAD');
  const stats = { repo, via:'manual', added:12, removed:2, at:new Date().toISOString() };
  await call('commitLink',{...stats,task:first.id,sha,added:1,removed:0},{session});
  await call('commitLink',{...stats,sha:'b'.repeat(40)},{session});
  await call('commitLink',{...stats,repo:'example',sha:'d'.repeat(40)},{session});
  const unreviewed = JSON.parse((await status()).stdout);
  assert.deepEqual(unreviewed.toReview,[first.id]);
  // Finished code below the threshold waits for a review without making one due.
  assert.ok(!('reviewDue' in unreviewed));
  assert.equal(unreviewed.reviewAdvice,undefined);
  const pending = (await status(undefined,undefined,false)).stdout;
  assert.ok(pending.split('\n').some(line => /to review/i.test(line) && line.includes(first.id)));
  assert.doesNotMatch(pending,/Review due/);
  await call('settingsSet',{key:'review.tasks',value:1,at:'track',record:track});
  const dueText = (await status(undefined,undefined,false)).stdout;
  assert.equal(dueText.match(/review due/gi)?.length,1);
  assert.doesNotMatch(dueText,/review not due/i);
  const advice = JSON.parse((await status()).stdout).reviewAdvice;
  assert.ok(advice.includes(first.id) && dueText.includes(advice));
  assert.match(advice,/request.*review/);
  assert.deepEqual(unreviewed.coverage.code.map(t=>[t.id,t.covered,t.added,t.removed]),[[first.id,false,1,0]]);
  assert.deepEqual(unreviewed.coverage.unlinked,[{sha:'b'.repeat(12),covered:false}]);
  assert.ok(!JSON.stringify(unreviewed.coverage).includes(session) && !JSON.stringify(unreviewed.coverage).includes(repo));
  const station = await write({action:'add',requestId:'station',kind:'review',name:'Review layout',description:'Read the changes'});
  assert.equal(JSON.parse((await status()).stdout).reviewAdvice,undefined);
  const ws = await call('createRecord',{kind:'workstream',name:'Other',description:'Out of scope'});
  const sibling = await call('newTrack',{workstream:ws.id,name:'Other'});
  const foreign = await call('createRecord',{name:'Other work',description:'Keep untouched',track:sibling.key});
  const wide = await call('createRecord',{name:'Review every track',description:'Project words',track,reviewScope:'project'},{session});
  assert.match((await rules('review',wide.id)).text,/Project words/);
  assert.match((await draftFor(station.id)).text,/waiting/i);
  // Both views lead to the review's own brief and never print its description.
  const pointed = async (id = station.id) => {
    const found = JSON.parse((await status()).stdout);
    const text = (await status(undefined,undefined,false)).stdout;
    assert.doesNotMatch(JSON.stringify(found) + text,/Read the changes|Project words/);
    if (found.reviewHint) {
      assert.ok(text.split('\n').includes(found.reviewHint));
      const [,tasks] = found.reviewHint.match(/cli\.mjs" status --t3-rules --role review --tasks (\S+) /);
      assert.equal(tasks,id);
      const section = found.reviewHint.match(/"(What each task[^"]+)"/)[1];
      const brief = (await rules('review',tasks)).text;
      assert.ok(brief.includes(section) && brief.indexOf(section) < brief.search(/Read the changes|Project words/));
    } else assert.doesNotMatch(text,/--role review/);
    return !!found.reviewHint;
  };
  // The project-wide review is ready and the track's own waits on it.
  assert.equal(JSON.parse((await status()).stdout).firstReady,wide.id);
  assert.equal(await pointed(wide.id),true);
  await call('editRecord',{id:wide.id,status:'dropped'},{session});
  assert.equal(await pointed(),true);
  // One brief takes at most five labels.
  const { workText } = await import('../integration/t3/owner-work.mjs');
  const many = workText({...work,reviewBriefs:['T-11','T-12','T-13','T-14','T-15','T-16']});
  assert.match(many,/--tasks T-11,T-12,T-13,T-14,T-15\s.*T-16\b/);
  assert.match(many,/--rules-page 1\b/);
  await write({action:'take',requestId:'hold-review',task:station.id});
  assert.equal(await pointed(),true);
  await write({action:'release',requestId:'free-review',task:station.id});
  for (const [actor,worker] of [[other,'session'],[{session},'agent']]) {
    const taken = await call('openRun',{tasks:[station.id],job:'Review elsewhere',worker},actor);
    assert.equal(await pointed(),false);
    if (actor === other) await assert.rejects(draftFor(station.id),/in hand/);
    await call('endRun',{run:taken.run.run,how:'finished'},actor);
  }
  const review = {action:'review',requestId:'read',task:station.id,covers:[first.id],note:'Checked the change'};
  await assert.rejects(rules('review',first.id));
  await assert.rejects(rules('review',[station.id,foreign.id].join(',')));
  await assert.rejects(draftFor([station.id,foreign.id].join(',')));
  assert.ok((await draftFor(station.id)).text.includes(add.name));
  assert.match((await rules('review',station.id)).text,/Read the changes/);
  // The brief names each covered task, whether or not the track view lists it as finished code.
  const briefNames = async (id, ...tasks) => {
    const lines = (await rules('review',id)).text.split('\n');
    for (const task of tasks)
      assert.ok(lines.some(line => new RegExp('\\b' + task + '\\b').test(line) && line.includes(add.name)),task);
  };
  await briefNames(station.id,first.id);
  // With review depth off the board keeps no finished list, but the review still reads the task.
  await call('profileDefine',{name:'unhurried',set:['review.depth=off']},{session});
  await call('profileAdd',{record:track,name:'unhurried'},{session});
  assert.deepEqual((await call('trackView',{track})).finished,[]);
  await briefNames(station.id,first.id);
  // A review may cover another track's task, and its brief still opens.
  outsideCover = foreign.id;
  await briefNames(station.id,first.id);
  outsideCover = undefined;
  await call('profileRemove',{record:track,name:'unhurried'},{session});
  await assert.rejects(write({...update,requestId:'edit',task:foreign.id}));
  await assert.rejects(write({...add,requestId:'wrong',after:[foreign.id]}));
  const {requestId,...fields} = choice;
  for (const blocked of [first.id,foreign.id]) {
    await assert.rejects(call('leasedWrite',{operation:'registerGated',track,leaseSeq,since:holder.since,
      payload:{...fields,kind:'choice',session,gates:[blocked]}},{session}),/open on the held track/);
  }
  await assert.rejects(write({...review,session:'someone'}));
  assert.equal(db.stmt('SELECT count(*) AS n FROM covers').get().n,0);
  await write(review);
  assert.equal(db.stmt('SELECT count(*) AS n FROM covers').get().n,1);
  await write({action:'complete',requestId:'finish',task:station.id});
  const covered = JSON.parse((await status()).stdout);
  assert.deepEqual(covered.toReview,[]);
  assert.equal(covered.coverage.code[0].by,station.id);
  const view = await call('trackView',{track});
  assert.deepEqual([view.done,view.total,view.reviewsDone],[2,2,1]);
  assert.equal((await call('trackView',{track:sibling.key})).done,0);
  const active = await write({...add,kind:'task',requestId:'active'});
  const late = {...add,name:'Check the final layout',kind:'task',requestId:'late',last:'Only the final layout needs this check.'};
  const asked = await submit(late);
  assert.match(asked.id,/^Q/);
  assert.equal((await write(late)).id,asked.id);
  const take = {action:'take',requestId:'take-late',task:'@late'};
  const placement = await call('show',{id:asked.id});
  await call('answer',{id:placement.key,pick:placement.pick},{user:session});
  const after = await call('trackView',{track});
  assert.equal(after.total,4);
  assert.ok(after.tasks.find(row=>row.name===late.name).waitsOn.some(w=>w.includes(active.id)));
  const move = {action:'move',task:'@late',requestId:'reorder',note:'Archive defines the final layout',
    removeAfter:[active.id],before:['@active']};
  const waiting = async id => (await call('trackView',{track})).tasks.find(t=>t.id===id).waitsOn;
  const placedId = after.tasks.find(row=>row.name===late.name).id;
  await assert.rejects(write({...move,before:[foreign.id]}));
  await assert.rejects(write({...move,after:['@active']}));
  await assert.rejects(write({...move,removeAfter:undefined}));
  // The first removal succeeds, the second is absent. Both must roll back.
  await assert.rejects(write({...move,before:undefined,removeBefore:['@active']}));
  assert.ok((await waiting(placedId)).some(w=>w.includes(active.id)));
  assert.equal((await submit(move)).id,placedId);
  assert.ok((await waiting(active.id)).some(w=>w.includes(placedId)));
  const moved = JSON.parse((await status()).stdout).tasks.find(t=>t.id===active.id);
  assert.deepEqual(moved.after,[placedId]);
  assert.equal((await write(move)).already,true);
  await write({...move,requestId:'restore',removeAfter:undefined,before:undefined,
    removeBefore:[active.id],after:['@active']});
  await write({...take,action:'update',note:'Recorded'});
  // A placement answered from the CLI or Claude keeps its original task reference.
  const remote = await write({...late,name:'Obsolete check',requestId:'elsewhere'});
  const q = await call('show',{id:remote.id});
  const placed = await call('answer',{id:q.key,pick:q.pick},{user:session});
  const amended = await write({action:'update',requestId:'two-steps',task:'@elsewhere',addSteps:['Check A','Check B']});
  assert.equal(amended.id,placed.placement.created.id);
  const remove = {action:'drop',requestId:'retire',task:'@elsewhere',doneSteps:[1],strikeSteps:[{step:2,why:'No second layout'}]};
  await assert.rejects(write({...remove,doneSteps:[1,2]}));
  assert.equal((await submit(remove)).id,amended.id);
  assert.equal(db.stmt('SELECT status FROM records WHERE label = ?').get(amended.id).status,'dropped');
  assert.ok((await write({...remove,strikeSteps:[{why:'No second layout',step:2}]})).already);
  // A delegate result can reach the model before the next poll. Keep
  // the existing check only during that delivery on the original request.
  assert.equal((await submit({action:'take',requestId:'hold-active',task:active.id})).id,active.id);
  const gates = [];
  for (const name of ['First delivery choice','Second delivery choice']) {
    const q = await call('leasedWrite',{operation:'registerGated',track,leaseSeq,since:holder.since,
      payload:{...fields,name,kind:'choice',session,projectRepo:repo,gates:[active.id]}},{session});
    gates.push(q.key);
  }
  await paired.refresh();
  await hook();
  for (const [i,id] of gates.entries()) {
    await call('answer',{id,pick:'b',note:'Delivery '+i},{user:'elsewhere'});
    await paired.refresh();
    const answer = (await hook()).hookSpecificOutput.additionalContext;
    assert.ok(answer.includes('Delivery '+i));
    assert.equal(answer.includes(active.id),i === 1);
  }
  for (const task of [active.id,'@late'])
    await write({action:'complete',requestId:'end'+task.replace('@',''),task});
  // An explicit list can hold a finished task with no code and one an earlier review covered.
  const recheck = await write({action:'add',requestId:'recheck',kind:'review',name:'Review again',description:'Read both tasks'});
  await write({action:'review',requestId:'reread',task:recheck.id,covers:[first.id,active.id],note:'Read both tasks'});
  const listed = (await call('trackView',{track})).finished.map(row=>row.id);
  assert.ok(![first.id,active.id].some(id=>listed.includes(id)));
  await briefNames(recheck.id,first.id,active.id);
  await write({action:'complete',requestId:'end-recheck',task:recheck.id});
  await call('finishTrack',{track,outcome:'Layout checked'},{session});
  await paired.refresh().catch(() => {});
  assert.notEqual((await status()).code,0);
  assert.deepEqual(await hook(),{});
  assert.equal((await call('trackView',{track})).state,'done');
  await assert.rejects(write({...add,requestId:'closed'}));
});

test('desktop restart rechecks the listener and renewal respects revocation, expiry and lost replies', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const selection = { environmentId: 'env', threadId: 'selected' };
  const input = { threadId: selection.threadId, fields: ['providerThreads', 'providerSessions'] };
  const project = read => read('orchestration.getThreadProjection', input);
  for (const scenario of ['lost', 'revoked', 'refused', 'racing', 'expired', 'restart']) {
    const grants = grantFixture({ lose: scenario === 'lost', race: scenario === 'racing' });
    let port = 5000, verified = 0;
    const endpoint = async () => {
      if (!port) throw Object.assign(new Error(), { code: 'T3_OFFLINE' });
      verified = port;
      return 'http://127.0.0.1:' + port;
    };
    const run = withBoardReader({ selection, endpoint, cli: grants.cli, signal: new AbortController().signal,
      reader: ({ url, token }) => async () => {
        assert.equal(url, 'http://127.0.0.1:' + verified);
        if (['refused', 'revoked'].includes(scenario) && !grants.rows.has('id-1')) throw new Error('T3 metadata unavailable');
        return token;
      } }, async read => {
      await assert.rejects(read('orchestration.getThreadProjection', { ...input, threadId: 'other' }));
      assert.equal(grants.count(), 0);
      assert.equal(await project(read), 'secret-1');
      if (['refused', 'revoked'].includes(scenario)) grants.rows.delete('id-1');
      t.mock.timers.tick((scenario === 'expired' ? 16 : scenario === 'refused' ? 1 : 14) * 60000);
      if (scenario === 'restart') {
        port = 0;
        await assert.rejects(project(read), { code: 'T3_OFFLINE' });
        port = 5010;
        assert.deepEqual(await Promise.all([project(read), project(read)]), ['secret-2', 'secret-2']);
        assert.equal(verified, port);
      } else if (scenario === 'expired') assert.equal(await project(read), 'secret-2', 'a grant that ran out while the PC slept is replaced');
      else {
        await project(read).catch(() => {});
        // Whatever wraps the first answer, the next read says the same.
        await project(read);
      }
    });
    if (['expired', 'restart'].includes(scenario)) await run;
    else {
      const error = await run.then(() => assert.fail(scenario), e => e);
      // Only a grant gone before its own deadline was the user's doing, which no retry may undo.
      const mine = ['refused', 'revoked', 'racing'].includes(scenario);
      assert.match(error.message, mine ? /revoked/ : /access ended|connection unavailable/i);
      assert.equal(connectionEnd(error), mine ? 'refused' : 'failed');
    }
    assert.equal(grants.count(), ['racing', 'expired', 'restart'].includes(scenario) ? 2 : 1);
    assert.deepEqual([...grants.rows.keys()], ['other']);
  }
  // The native broker pins a new loopback socket to each grant. The first
  // projection after rotation must already use the replacement socket.
  const grants = grantFixture();
  const label = 'AskerDo board ' + 'a'.repeat(32);
  const broker = nativeReader(label, async request => {
    if (request === 'list') return JSON.parse(await grants.cli('list'));
    if (request.startsWith('revoke ')) return grants.cli('revoke', request.slice(7));
    assert.equal(request,'issue');
    const grant = JSON.parse(await grants.cli('issue','--ttl','15m','--scope','orchestration:read','--label',label));
    return {grant,port:5000 + grants.count()};
  });
  const visited = [];
  await withBoardReader({...broker,selection,signal:new AbortController().signal,
    reader: ({token}) => async () => { visited.push([broker.endpoint(),token]); }}, async read => {
    await project(read);
    t.mock.timers.tick(14 * 60000);
    await project(read);
  });
  assert.deepEqual(visited, [1,1,2].map(i => ['http://127.0.0.1:' + (5000+i),'secret-' + i]));
  assert.deepEqual([...grants.rows.keys()], ['other']);
});

test('a thread connects once, and only to the lease it was given', async t => {
  const { host, door, config, session } = await fixture(t);
  await assert.rejects(openCompanion(config), /locked/);
  await host.close();
  assert.equal(existsSync(door), false);
  const row = await config.call('trackView', { track: config.track, leaseSequence: true });
  assert.deepEqual([row.holder.session, row.leaseSeq], [session, config.leaseSeq]);
  await assert.rejects(openCompanion({ ...config, leaseSeq: row.leaseSeq + 1 }), /assignment/);
});

test('a board restart closes the door, recovers the same pairing and never retries a write', { timeout: 60000 }, async t => {
  const { config, host, door, question, api, env } = await fixture(t);
  await host.close();
  t.mock.timers.enable({ apis: ['setInterval'] });
  const events = [];
  let writes = 0, change = Promise.withResolvers();
  const paired = await openCompanion({ ...config, readOwner: async () => ({ ...await config.read(), events: [] }), async call(name, input, actor) {
    if (name === 'leasedWrite') writes++;
    return config.call(name, input, actor);
  }, onActivity(event) {
    events.push(event);
    change.resolve(event);
  }, onRetire: () => change.resolve('ended') });
  async function tick() {
    change = Promise.withResolvers();
    t.mock.timers.tick(10000);
    return change.promise;
  }
  const port = api.server.address().port;
  const disconnect = () => new Promise(resolve => {
    api.server.close(resolve);
    api.server.closeAllConnections();
  });
  try {
    assert.equal(existsSync(door), true);
    await disconnect();
    assert.equal(await tick(), 'board-offline');
    assert.equal(existsSync(door), false);
    await api.listen(port);
    assert.equal(await tick(), 'board-restored');
    assert.equal(existsSync(door), true);
    assert.equal(writes, 0);
    assert.equal((await question()).status, 'open');
    await disconnect();
    assert.equal(await tick(), 'board-offline');
    env.ASKERDO_BOARD_TOKEN = 'invalid';
    await api.listen(port);
    assert.equal(await tick(), 'board-access');
    await paired.close();
    assert.equal(existsSync(door), false);
    assert.equal(events.filter(e => e === 'board-restored').length, 1);
    const incompatible = protocol => new BoardCallError('private', { status: 426, data: { protocol } });
    assert.equal(boardFailure(incompatible(PROTOCOL - 1)), 'update-board');
    assert.equal(boardFailure(incompatible(PROTOCOL + 1)), 'update-pc');
    assert.equal(boardFailure(incompatible('unknown')), 'board-version');
    assert.equal(boardFailure(Object.assign(new Error('T3 unavailable'), { status: 0 })), undefined);
  } finally {
    await paired.close();
    // The board's keepalive predates the mock, so only the real clearInterval in the fixture's close can stop it.
    t.mock.timers.reset();
  }
});

test('T3 restart suspends the same pairing through idle detach, revocation ends it', async t => {
  const { config, host, door, data, question } = await fixture(t);
  await host.close();
  const server = createServer((req, res) => {
    if (req.url === '/.well-known/t3/environment')
      return res.end(JSON.stringify({ environmentId: 'lab', orchestrationProtocolVersion: 2 }));
    res.writeHead(401).end();
  });
  const listen = port => new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  await listen(0);
  const port = server.address().port;
  t.after(() => server.close());
  const read = createGuidedBoardReader({ threadId: 'root', url: 'http://127.0.0.1:' + port, environmentId: 'lab', token: 'fixture' });
  await new Promise(resolve => server.close(resolve));
  let online = true;
  const events = [];
  const paired = await openCompanion({ ...config, readOwner: async () => ({ ...data, events: [] }), read: (...args) => online ? config.read(...args) : read(...args),
    onActivity: event => events.push(event) });
  t.after(() => paired.close());
  online = false;
  await assert.rejects(paired.refresh(), { code: 'T3_OFFLINE' });
  assert.equal(existsSync(door), false);
  assert.equal(events.filter(event => event === 't3-offline').length, 1);
  data.providerThreads[0].status = 'idle';
  data.idleWorkspace = { threadId: 'root', providerThreadId: 'leg', cwd: config.directory };
  data.providerSessions = [];
  online = true;
  await paired.refresh();
  assert.ok(events.includes('t3-restored'));
  assert.equal(existsSync(door), true);
  assert.equal((await question()).status, 'open');
  await listen(port);
  online = false;
  await assert.rejects(paired.refresh(), /assignment unavailable/);
  assert.equal(existsSync(door), false);
  online = true;
  await assert.rejects(paired.refresh(), /retired/);
});

test('a board identity must exclude credentials, query parameters, fragments and demo data', async () => {
  for (const boardOrigin of ['https://u:p@example.invalid/', 'https://example.invalid/?device=test',
    'https://example.invalid/#test', 'http://example.invalid/', 'invalid']) {
    await assert.rejects(openCompanion({ boardOrigin }), /board identity/);
  }
});

test('a Codex chat hears what changed around its work once', async t => {
  const { host, config, data } = await fixture(t);
  await host.close();
  const { call, directory: cwd } = config;
  const connected = await openCompanion({ ...config, readOwner: async () => ({ ...data, events: [] }) });
  t.after(connected.close);
  await call('noteRecord', { id: config.track, text: 'Copper lantern is ready.' }, { session: 'other-session' });
  // Only the project's own clock has moved on.
  const ahead = Date.now() + 21000, clock = t.mock.method(Date, 'now', () => ahead);
  await connected.refresh();
  clock.mock.restore();
  await pause(300);
  const hook = async id => (await takeRules(cwd, { provider: 'codex', event: { cwd, hook_event_name: 'PostToolUse',
    session_id: 'n', turn_id: 'run', tool_use_id: id } })).hookSpecificOutput?.additionalContext ?? '';
  assert.match(await hook('one'), /Copper lantern is ready/);
  assert.doesNotMatch(await hook('two'), /Copper lantern/);
});

test('a chat with no track keeps its connection to itself and ends when its session changes', async t => {
  const { host, config } = await fixture(t);
  await host.close();
  let seen = await config.read();
  const retired = Promise.withResolvers();
  const open = await openProject({ directory: config.directory, selection: config.selection, read: async () => seen, onRetire: retired.resolve,
    call: config.call, boardOrigin: config.boardOrigin });
  t.after(open.close);
  await assert.rejects(openCompanion(config), error => /already has/.test(stopAdvice(error, true)) && connectionEnd(error) === 'failed');
  seen = structuredClone(seen);
  seen.providerThreads[0].nativeThreadRef.nativeId = 'other';
  await assert.rejects(open.refresh());
  assert.equal((await retired.promise).end, 'follow', 'a new session is followed');
});

test('a Claude chat shows how full its running agents are from Claude\'s own transcripts', async t => {
  const native = 'made-up-session', home = tempDir('askerdo-t3-');
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  t.after(() => { if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before; dropTempDir(home); });
  const folder = join(home, 'projects', 'made-up', native, 'subagents');
  mkdirSync(folder, { recursive: true });
  const at = Date.parse('2026-01-02T03:04:05Z'), time = new Date(at).toISOString();
  const line = row => JSON.stringify({ timestamp: time, ...row }) + '\n';
  const reply = (model, used) => line({ type: 'assistant', message: { model, content: [{ type: 'text', text: 'Quiet meadow' }],
    usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: used - 1002, output_tokens: 9 } } });
  const chatModel = 'claude-opus-5-6', agents = { one: join(folder, 'agent-a1.jsonl'), two: join(folder, 'agent-a2.jsonl') };
  writeFileSync(join(home, 'projects', 'made-up', native + '.jsonl'), reply(chatModel, 90000));
  // A long tool result sits before the last reply, and a line is still being written after it.
  writeFileSync(agents.one, reply(chatModel, 50000) + line({ type: 'user', message: { content: 'x'.repeat(600000) } }) +
    reply(chatModel, 180000) + '{"type":"assistant","mess');
  writeFileSync(agents.two, reply('claude-sonnet-5-6', 20000) + line({ type: 'user', message: { content: 'y'.repeat(600000) } }));
  const digest = id => createHash('sha256').update(JSON.stringify(['native', id])).digest('hex');
  const ofAgent = ({ rows }, id) => rows.find(row => row.agent === digest(id));
  const contexts = agentContext({ session: native });
  let read = await contexts();
  assert.equal(read.chat, chatModel);
  assert.deepEqual(ofAgent(read, 'a1'), { agent: digest('a1'), used: 180000, model: chatModel, at });
  assert.equal(ofAgent(read, 'a2').used, 20000);
  assert.ok(!JSON.stringify(read).includes('Quiet meadow'));
  // The ring fills toward the point where this chat's Claude compacts by itself.
  const chat = { usedTokens: 90000, maxTokens: 1000000, autoCompactThreshold: 360000 };
  const ring = claudeContext(ofAgent(read, 'a1'), read.chat, chat);
  assert.deepEqual([ring.used / ring.limit, ring.compacts], [.5, true]);
  const unknown = claudeContext(ofAgent(read, 'a2'), read.chat, null);
  assert.ok(unknown.used && !unknown.limit && unknown.why);
  // Only what was added is read, and a compaction empties the ring.
  appendFileSync(agents.two, reply('claude-sonnet-5-6', 350000) + line({ type: 'system', subtype: 'compact_boundary',
    compactMetadata: { trigger: 'auto', preTokens: 351000, postTokens: 30000 } }));
  const ahead = Date.now() + 5000, clock = t.mock.method(Date, 'now', () => ahead);
  read = await contexts();
  clock.mock.restore();
  assert.deepEqual([ofAgent(read, 'a2').used, ofAgent(read, 'a2').compactedAt], [30000, 351000]);
});

// Without Apple's tools, a Mac's own git opens a window that offers to install them.
test('on a Mac the reader finds an installed Git and never the one that asks to be installed', () => {
  const path = present => gitPath({ platform: 'darwin', env: { PATH: '/usr/bin:/bin' }, node: '/Users/a/.askerdo/AskerDo-T3/node/node', exists: file => present.includes(file) });
  assert.match(path(['/usr/bin/git', '/usr/local/bin/git']), /^\/usr\/local\/bin:/);
  assert.ok(!path(['/usr/bin/git']).split(':').includes('/usr/bin'));
});
