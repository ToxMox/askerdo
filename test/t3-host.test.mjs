import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { observeDesktop, observeGuidedBoard, observeReviewRequest } from '../integration/t3/host.mjs';
import { armRequestReview } from '../integration/t3/provider/review.mjs';
import { withBoardReader } from '../integration/t3/board-session.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { text as streamText } from 'node:stream/consumers';
import { reviewDigest, reviewRegistration, stageReview } from '../integration/t3/release/review.mjs';
import { clientFlags } from '../integration/t3/provider/review-client.mjs';
import { openSelectedReview, reviewArguments } from '../integration/t3/provider/review-host.mjs';
import { scopeDigest } from '../integration/t3/ui/view.ts';
import { guideInput, guideRequest } from '../integration/t3/lab/style-guide.mjs';
import { reviewRequestText } from '../integration/t3/ui/requestText.ts';
import { tempDir } from './helpers/sandbox.mjs';
import { createGuidedBoardReader, createOwnerReader, createT3ReviewReader } from '../integration/t3/rpc/reader.mjs';
import { addTurn } from './helpers/t3-turn.mjs';
import { compactedCount, compactionEnd, freshnessCases, turnStart } from './helpers/usage-freshness.mjs';

const scope = {
  board: 'sample', environmentId: 'lab', projectId: 'project', threadId: 'root',
  cwd: '/work', instance: 'one', providerThreadId: 'leg',
};
function projection(driver = 'codex') {
  return {
    thread: {
      id: 'root', projectId: 'project', providerInstanceId: 'one', activeProviderThreadId: 'leg',
      lineage: { rootThreadId: 'root', parentThreadId: null, relationshipToParent: null },
      forkedFrom: null, worktreePath: null, deletedAt: null, archivedAt: null, title: 'private-sentinel',
    },
    providerThreads: [{
      id: 'leg', driver, providerInstanceId: 'one', appThreadId: 'root', ownerNodeId: null,
      providerSessionId: 'session', status: 'active',
      nativeThreadRef: { strength: 'strong', driver, nativeId: 'native' },
    }],
    providerSessions: [{
      id: 'session', driver, providerInstanceId: 'one', cwd: '/work', status: 'running', lastError: 'private-sentinel',
    }],
  };
}

const inFlight = () => addTurn(projection());
const request = { ...scope, runId: 'run' };

async function localReader(t, select = data => data) {
  const traffic = [];
  const server = createServer((req, res) => {
    traffic.push([req.url, req.headers.authorization]);
    if (req.url === '/.well-known/t3/environment') {
      res.end(JSON.stringify({ environmentId: 'lab', orchestrationProtocolVersion: 2 }));
    } else res.end(JSON.stringify({ authenticated: true, sessionMethod: 'bearer-access-token',
      permissions: ['orchestration:read'] }));
  });
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const options = { url: 'http://127.0.0.1:' + server.address().port,
    environmentId: 'lab', token: 'synthetic', threadId: 'root', runId: 'run' };
  const method = 'orchestration.getThreadProjection';
  const identity = ['providerThreads', 'providerSessions'];
  const fields = [...identity, 'runs', 'attempts', 'nodes', 'providerTurns', 'runtimeRequests'];
  const query = { threadId: 'root', fields };
  const rows = () => ({ ...inFlight(), messages: [], turnItems: [] });
  let data;
  const requested = [];
  t.mock.method(globalThis, 'WebSocket', function () {
    const socket = new EventTarget();
    socket.close = () => {};
    socket.send = message => {
      const { id, tag, payload } = JSON.parse(message);
      // T3's answer to a read it does not have.
      if (tag !== method && !reader.family) return socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
        _tag: 'Exit', requestId: id, exit: { _tag: 'Failure', cause: [{ _tag: 'Die', defect: 'Unknown request tag: ' + tag }] } }) }));
      if (tag !== method) return socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
        _tag: 'Exit', requestId: id, exit: { _tag: 'Success', value: reader.family } }) }));
      requested.push(payload);
      const scoped = payload.fields.includes('checkpointScopes') ? {
        checkpointScopes: [{ kind: 'root_run', id: 'scope', threadId: 'root', runId: data.runs[0].id,
          nodeId: 'node', cwd: data.providerSessions[0].cwd, parentScopeId: null, providerThreadId: 'leg',
          ordinalWithinParent: 0, advancesAppRunCount: true }], ...data,
      } : data;
      socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
        _tag: 'Exit', requestId: id, exit: { _tag: 'Success', value: select(scoped, payload.fields) },
      }) }));
    };
    queueMicrotask(() => socket.dispatchEvent(new Event('open')));
    return socket;
  });
  const reader = { options, traffic, method, query, fields, identity, requested, rows() { return data = rows(); } };
  return reader;
}

const selectedFields = (data, fields) => Object.fromEntries(
  Object.entries(data).map(([key, value]) => [key, Array.isArray(value) && !fields.includes(key) ? [] : value]));

// T3 returns every delegate result a chat ever received unless the read accepts the trimmed copy.
test('the owner of a long chat stays readable after a thousand delegate results', async t => {
  const reader = await localReader(t, (data, fields) => {
    const value = selectedFields(data, fields);
    if (reader.requested.at(-1).acceptPrunedOffWindowMessages !== true) return value;
    return { ...value, messages: value.messages.filter(m => !m.delegatedCompletion) };
  });
  const data = reader.rows();
  data.subagents = [];
  data.messages = Array.from({ length: 1100 }, (_, i) => ({ id: 'result-' + i, threadId: 'root', runId: 'old-' + i,
    role: 'user', createdBy: 'agent', creationSource: 'server', streaming: false, text: 'x'.repeat(4000),
    attachments: [], delegatedCompletion: { parentRunId: 'old-' + i, generation: 1, taskIds: ['task-' + i] } }));
  const owner = createOwnerReader(reader.options);
  assert.deepEqual((await owner()).workers, []);

  // a read with messages lists an agent of an earlier turn only while it works. A read of agents alone lists every
  // one with its whole report, or the one it names.
  const early = { threadId: 'root', runId: 'old-1', parentNodeId: 'old-node', createdBy: 'agent', origin: 'app_owned', driver: 'codex',
    status: 'running', startedAt: new Date(1000).toISOString(), completedAt: null, prompt: 'T-1 Check.', result: null };
  const all = Array.from({ length: 1200 }, (_, i) => ({ ...early, id: 'early-' + i, childThreadId: 'child-' + i,
    ...(i && { status: 'completed', completedAt: new Date(2000).toISOString(), result: 'x'.repeat(5000) }) }));
  Object.defineProperty(data, 'subagents', { enumerable: true, get() {
    const { fields, subagentId } = reader.requested.at(-1);
    return all.filter(row => fields.includes('messages') ? row.status === 'running' : !subagentId || row.id === subagentId);
  } });
  const [{ id, how }] = (await owner()).workers;
  assert.equal(how, 'running');
  Object.assign(all[0], { status: 'completed', completedAt: new Date(2000).toISOString(), result: 'Done.' });
  assert.deepEqual((await owner()).workers, []);
  assert.deepEqual((await owner.agents([id])).map(row => [row.id, row.how]), [[id, 'finished']]);
  assert.equal((await owner.agents()).length, 1200);
});

// the read of what an agent waits on is an extra. A T3 without it keeps the reader and its agents.
test('a T3 that refuses the read of what an agent waits on only leaves the wait unknown', async t => {
  const reader = await localReader(t, selectedFields), owner = createOwnerReader(reader.options), data = reader.rows();
  const agent = { threadId: 'root', runId: data.runs[0].id, parentNodeId: 'node', rootNodeId: 'node', createdBy: 'agent', origin: 'app_owned',
    driver: 'codex', status: 'running', startedAt: new Date().toISOString(), completedAt: null, prompt: 'T-1 Check.' };
  data.subagents = [{ ...agent, id: 'near', childThreadId: 'child' },
    { ...agent, id: 'far', childThreadId: null, remoteChild: { environmentId: 'other', threadId: 'far-child', runId: 'far-run', label: 'Studio' } }];
  data.nodes.push(...['near', 'far'].map(id => ({ ...data.nodes[0], id, kind: 'subagent', parentNodeId: 'node' })));
  const seen = async () => (await owner()).workers.map(row => [row.how, row.waits]);
  assert.deepEqual(await seen(), [['running', 'unread'], ['running', 'unread']]);
  assert.deepEqual(await seen(), [['running', 'unread'], ['running', 'unread']]);
  reader.family = { threads: [{ id: 'child', pendingRuntimeRequest: { kind: 'command' } }] };
  assert.deepEqual((await seen())[0], ['running', 'approval']);
});

test('owner reset reports only fresh usage from the current main provider turn', async t => {
  const { options, rows, requested } = await localReader(t, selectedFields);
  const owner = createOwnerReader(options);
  const now = Date.now();
  const iso = at => new Date(at).toISOString();
  const usage = { usedTokens: 50_000, maxTokens: 200_000, note: 'private' };
  function active(driver) {
    const data = rows();
    const leg = data.providerThreads[0];
    const turn = data.providerTurns[0];
    leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = turn.nativeTurnRef.driver = driver;
    turn.startedAt = iso(now - 10_000);
    if (driver === 'codex') turn.tokenUsage = { ...usage, updatedAt: iso(now - 1_000) };
    else Object.assign(leg, { contextUsage: usage, updatedAt: iso(now - 1_000) });
    return data;
  }
  for (const driver of ['codex', 'antigravity']) {
    active(driver);
    const before = requested.length;
    const result = await owner.reset();
    assert.deepEqual(result.depth, { usedTokens: 50_000, maxTokens: 200_000, updatedAt: now - 1_000 }, driver);
    assert.equal(requested.length, before + 1);
    assert.ok(!JSON.stringify(result).includes('private'));
  }
  const cases = {
    'no usage': d => { delete d.providerTurns[0].tokenUsage; },
    'stale': d => { d.providerTurns[0].tokenUsage.updatedAt = iso(now - 200_000); },
    'before the turn': d => { d.providerTurns[0].tokenUsage.updatedAt = iso(now - 20_000); },
    'over the window': d => { d.providerTurns[0].tokenUsage.usedTokens = 300_000; },
    'invalid count': d => { d.providerTurns[0].tokenUsage.usedTokens = '50000'; },
    'second running run': d => { d.runs.push({ ...d.runs[0], id: 'other' }); },
    'other active run': d => { d.thread.activeRunId = 'other'; },
    'delegate thread': d => { Object.assign(d.thread.lineage, { parentThreadId: 'parent', relationshipToParent: 'subagent' }); },
    'delegated run': d => { d.runs[0].delegatedTaskId = 'task'; },
    'tool turn': d => { d.providerTurns[0].nodeId = 'tool'; },
    'other attempt': d => { d.providerTurns[0].runAttemptId = 'earlier'; },
    'other native thread': d => { d.providerTurns[0].nativeThreadRef = { nativeId: 'elsewhere' }; },
    'weak native identity': d => { d.providerThreads[0].nativeThreadRef.strength = 'weak'; },
    'wrong session': d => { d.providerSessions[0].driver = 'antigravity'; },
    'stopped session': d => { d.providerSessions[0].status = 'stopped'; },
    'claude leg': d => {
      const leg = d.providerThreads[0];
      leg.driver = leg.nativeThreadRef.driver = d.providerSessions[0].driver = 'claudeAgent';
    },
    'compacted after the reading': d => {
      d.turnItems.push({ id: 'compact', type: 'compaction', status: 'completed', parentItemId: null, threadId: 'root',
        runId: 'run', nodeId: 'node', providerThreadId: 'leg', providerTurnId: 'pt', driver: 'codex',
        nativeItemRef: { strength: 'strong', driver: 'codex', nativeId: 'c1' },
        startedAt: iso(now - 800), completedAt: iso(now - 500) });
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    change(active('codex'));
    const result = await owner.reset();
    assert.equal(result.depth, undefined, name);
    assert.equal(result.thread.id, 'root', name);
  }
  // ACP can publish the old count with a new timestamp after a reset.
  const data = active('antigravity');
  const poll = await owner();
  assert.equal(poll.geminiCount, usage.usedTokens);
  assert.equal(poll.depth, undefined, 'a poll count cannot trigger a mark');
  cases['compacted after the reading'](data);
  const item = data.turnItems[0];
  item.driver = item.nativeItemRef.driver = 'antigravity';
  item.beforeTokenCount = usage.usedTokens;
  data.providerThreads[0].updatedAt = iso(now - 100);
  assert.equal((await owner.reset()).depth, undefined);
  data.providerThreads[0].contextUsage = { ...usage, usedTokens: 500 };
  assert.equal((await owner.reset()).depth.usedTokens, 500);
});

test('the owner reader applies the shared usage freshness table', async t => {
  const { options, rows } = await localReader(t, selectedFields);
  const owner = createOwnerReader(options);
  const now = Date.now();
  const iso = at => new Date(now + at).toISOString();
  for (const c of freshnessCases) for (const [driver, current] of Object.entries(c.drivers)) {
    const data = rows();
    const leg = data.providerThreads[0];
    const turn = data.providerTurns[0];
    leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = turn.nativeTurnRef.driver = driver;
    turn.startedAt = iso(c.start ?? turnStart);
    const usage = { usedTokens: c.tokens, maxTokens: 10_000 };
    if (driver === 'codex') turn.tokenUsage = { ...usage, updatedAt: iso(c.at) };
    else Object.assign(leg, { contextUsage: usage, updatedAt: iso(c.at) });
    if (c.compacted) data.turnItems.push({ id: 'compact', type: 'compaction', status: 'completed', parentItemId: null,
      threadId: 'root', runId: 'run', nodeId: 'node', providerThreadId: 'leg', providerTurnId: 'pt', driver,
      nativeItemRef: { strength: 'strong', driver, nativeId: 'c1' }, beforeTokenCount: compactedCount,
      startedAt: iso(compactionEnd - 300), completedAt: iso(compactionEnd) });
    const { depth } = await owner.reset();
    assert.equal(depth?.usedTokens, current ? c.tokens : undefined, driver + ': ' + c.name);
  }
});

// T3 v0.1.16's ACP adapter stamps a new turn's leg with the turn start and
// the previous count, and stamps it again at each session information update.
test('an Antigravity count carried into a new turn is not current until the leg changes again', async t => {
  const { options, rows } = await localReader(t, selectedFields);
  const owner = createOwnerReader(options);
  const now = Date.now();
  const iso = at => new Date(at).toISOString();
  const data = rows();
  const leg = data.providerThreads[0];
  const turn = data.providerTurns[0];
  leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = turn.nativeTurnRef.driver = 'antigravity';
  turn.startedAt = iso(now - 10_000);
  Object.assign(leg, { contextUsage: { usedTokens: 7_000, maxTokens: 10_000 }, updatedAt: turn.startedAt,
    nativeMetadata: { title: 'Sample' } });
  assert.equal((await owner.reset()).depth, undefined);
  // The same count stamped later is indistinguishable from a repeated
  // measurement, so it stays current until the two-minute cutoff.
  Object.assign(leg, { updatedAt: iso(now - 9_999), nativeMetadata: { title: 'Sample', updatedAt: iso(now) } });
  assert.deepEqual((await owner.reset()).depth, { usedTokens: 7_000, maxTokens: 10_000, updatedAt: now - 9_999 });
  // Codex stamps its turn usage only when it measures, so the start is a valid time.
  leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = turn.nativeTurnRef.driver = 'codex';
  turn.tokenUsage = { usedTokens: 7_000, maxTokens: 10_000, updatedAt: turn.startedAt };
  assert.equal((await owner.reset()).depth.updatedAt, now - 10_000);
});

test('the foreground package responds to its pinned project and web request once, including a new process', async t => {
  const { options, rows } = await localReader(t, selectedFields);
  const directory = realpathSync.native(tempDir('askerdo-t3-', t));
  const cwd = join(directory, 'Sample');
  const userFolder = join(directory, 'home');
  const config = join(userFolder,'hooks.json');
  mkdirSync(userFolder);
  mkdirSync(cwd);
  const install = stageReview(join(directory, 'local'), reviewDigest());
  const hook = reviewRegistration(install);
  const request = 'Private test instruction';
  const data = rows();
  // The process belongs to an unrelated chat for this entire exchange.
  data.providerSessions[0].cwd = join(directory, 'Unrelated');
  data.checkpointScopes = [{ kind:'root_run',id:'scope',threadId:'root',providerThreadId:'leg',
    get runId() { return data.runs[0].id; },nodeId:'node',cwd,parentScopeId:null,ordinalWithinParent:0,advancesAppRunCount:true }];
  data.thread.modelSelection = data.runs[0].modelSelection = { instanceId: 'one' };
  data.messages = [{ threadId:'root', id:'message', runId:'run', nodeId:'node', createdBy:'user', creationSource:'web',
    role:'user', text:request, attachments:[], streaming:false }];
  data.subagents = [];
  const session = JSON.stringify({ method:'bearer-access-token',scopes:['orchestration:read'],token:options.token,
    expiresAt:new Date(Date.now()+60_000).toISOString() });
  const textDigest = createHash('sha256').update(request).digest('hex');
  // Model a newly copied Guide command independently of the implementation.
  const target = createHash('sha256').update(JSON.stringify([
    'askerdo:finish-review:v2','lab','project','root',cwd,'leg','one','run','message',
    'session','native','attempt','node','pt','turn',textDigest,
  ])).digest('hex');
  const selection = reviewArguments(['--url',options.url,'--thread','t3-thread://v2/lab/root','--scope',
    target,'--run','run','--message','message','--request',textDigest,'--minutes','15']);
  const arm = async (changes = {}) => {
    const client = await openSelectedReview({ selection:{...selection,...changes},session,install,hook,userFolder,
      signal:new AbortController().signal,inspect:()=>({ fresh:true,authorized:true,intent:'continue',
        interrupted:false,handoff:false,waitingForUser:false }) });
    t.after(client.close);
    return client;
  };
  const invoke = async (turn = 'turn') => {
    const child = spawn(process.execPath,[...clientFlags(install.folder),join(install.folder,'review-client.mjs'),install.publicPin],
      {cwd,windowsHide:true,timeout:60000,env:{SystemRoot:process.env.SystemRoot ?? ''}});
    const pending = Promise.all([once(child,'close'),streamText(child.stdout),streamText(child.stderr)]);
    child.stdin.end(JSON.stringify({hook_event_name:'Stop',session_id:'native',turn_id:turn,cwd,stop_hook_active:false}));
    const [[code], result, errors] = await pending;
    assert.equal(code,0,errors);
    return JSON.parse(result);
  };
  await assert.rejects(arm());
  writeFileSync(config,JSON.stringify(hook));
  await assert.rejects(arm({expected:await scopeDigest({...scope,cwd})}));
  await assert.rejects(arm({expected:'0'.repeat(64)}));
  await assert.rejects(arm({textDigest:'1'.repeat(64)}));
  for (const [row,key,value] of [[data.checkpointScopes[0],'cwd',data.providerSessions[0].cwd],
    [data.checkpointScopes[0],'nodeId','other'],[data.providerThreads[0],'status','idle'],
    [data.providerSessions[0],'status','stopped'],[data.providerSessions[0],'id','detached']]) {
    const previous = row[key];
    row[key] = value;
    await assert.rejects(arm(),undefined,key);
    row[key] = previous;
  }
  const first = await arm();
  writeFileSync(config,'{}');
  assert.deepEqual(await invoke(),{});
  assert.equal(await first.done,'unavailable');
  writeFileSync(config,JSON.stringify(hook));
  const second = await arm();
  data.messages.push({...data.messages[0],id:'later',text:'Stop.'});
  assert.deepEqual(await invoke(),{});
  assert.equal(await second.done,'unavailable');
  data.messages.pop();
  const active = await arm();
  assert.equal((await invoke()).decision,'block');
  active.close();
  assert.equal(await active.done,'used');
  await assert.rejects(arm());
  assert.deepEqual(await invoke(),{});
  assert.deepEqual(readdirSync(cwd),[]);
  assert.deepEqual(readdirSync(join(install.folder,'pending')),[]);

  // A different ordinary request uses the owner's existing grant. It must
  // withdraw on changed input, completed work, cancellation and replay.
  data.thread.activeRunId = 'next';
  for (const row of [...data.nodes,...data.messages,...data.attempts]) row.runId = 'next';
  data.runs[0].id = 'next';
  data.providerTurns[0].nativeTurnRef.nativeId = 'next-turn';
  const grant = { ...JSON.parse(session), sessionId:'grant', expiresAt:new Date(Date.now()+840000).toISOString() };
  let outstanding = false;
  await withBoardReader({ selection:{environmentId:'lab',threadId:'root'},signal:new AbortController().signal,
    endpoint:()=>options.url, cli(action,...args) {
      if (action === 'issue') {
        assert.equal(outstanding,false);
        grant.client = {label:args[args.indexOf('--label')+1]};
        outstanding = true;
        return JSON.stringify(grant);
      }
      if (action === 'list') return JSON.stringify(outstanding ? [grant] : []);
      assert.equal(action,'revoke');
      outstanding = false;
      return Promise.resolve();
    } }, async (read, owner) => {
    const seen = await observeGuidedBoard(read,{ ...scope, cwd });
    assert.equal((await owner()).candidate,undefined);
    data.nodes.push({...data.nodes[0],id:'cmd',parentNodeId:'node',kind:'tool_call',status:'completed'});
    const {candidate} = await owner();
    assert.deepEqual(candidate,{runId:'next',userMessageId:'message',textDigest});
    // A switch counts only between Antigravity legs, so a Codex request after a bound switch stays refused.
    const bindSwitch = () => {
      const run = data.runs[0];
      run.contextHandoffId = 'handoff';
      data.contextTransfers = [{id:'transfer',type:'provider_handoff',status:'consumed',createdBy:'user',sourceThreadId:'root',
        targetThreadId:'root',targetRunId:run.id,sourceProviderInstanceId:'two',targetProviderInstanceId:run.providerInstanceId,
        resolution:{strategy:'portable_context',contextHandoffId:'handoff'}}];
      data.turnItems.push({id:'handoff-item',threadId:'root',runId:run.id,type:'handoff',contextHandoffId:'handoff',
        toProviderThreadId:run.providerThreadId,toProviderInstanceId:run.providerInstanceId});
      return () => { run.contextHandoffId = null; data.contextTransfers = []; data.turnItems.pop(); };
    };
    const unbind = bindSwitch();
    assert.equal((await owner()).candidate,undefined);
    unbind();
    assert.deepEqual((await owner()).candidate,candidate);
    // Imported messages remain runless after a new request starts. The
    // owner and the independent Stop read must pin only the new input.
    const review = () => observeReviewRequest(owner.review(candidate), {...seen,...candidate}, AbortSignal.timeout(3000));
    data.thread.historyOrigin = 'v1_import';
    data.messages[0].createdAt = '2026-01-02T00:00:00.000Z';
    const prior = {id:'imported',threadId:'root',role:'user',createdBy:'user',creationSource:'server',
      streaming:false,runId:null,nodeId:null,text:'Private imported instruction',attachments:[],
      createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'};
    data.messages.unshift(prior);
    assert.deepEqual((await owner()).candidate,candidate);
    assert.equal((await review()).turnId,'next-turn');
    for (const change of [{creationSource:'web'}, {creationSource:'mobile'}, {createdBy:'agent'},
      {threadId:'foreign'}, {updatedAt:data.messages[1].createdAt}, {nodeId:'node'}, {streaming:true},
      {createdAt:undefined}, {runId:undefined}, {runId:'unknown'}, {linkedSender:{}}]) {
      data.messages[0] = {...prior,...change};
      const rejected = await owner();
      assert.equal(rejected.candidate,undefined);
      assert.equal(rejected.deferredCandidate,undefined);
      await assert.rejects(review());
    }
    data.messages[0] = prior;
    delete data.thread.historyOrigin;
    assert.equal((await owner()).candidate,undefined);
    await assert.rejects(review());
    data.messages.shift();
    // A send awaiting assignment pauses the check. If the user cancels
    // it, the owner can recover the same confirmed request. If the input
    // instead joins this run, it is a steer and must discard the request.
    for (const creationSource of ['web','mobile']) {
      const waiting = {...prior,creationSource,id:'pending',createdAt:'2026-01-03T00:00:00.000Z',
        updatedAt:'2026-01-03T00:00:00.000Z',text:'Private pending input'};
      data.messages.push(waiting);
      const paused = await owner();
      assert.equal(paused.candidate,undefined);
      assert.deepEqual(paused.deferredCandidate,candidate);
      assert.ok(!JSON.stringify(paused).includes(waiting.text));
      await assert.rejects(review());
      data.messages.pop();
      assert.deepEqual((await owner()).candidate,candidate);
      assert.equal((await review()).turnId,'next-turn');
      data.messages.push(waiting);
      waiting.runId = candidate.runId;
      assert.equal((await owner()).deferredCandidate,undefined);
      assert.equal((await owner()).candidate,undefined);
      await assert.rejects(review());
      data.messages.pop();
    }
    // Files bind by id and kind, never by name. A changed file, a guest or
    // any other context leaves the request out.
    {
      const input = data.messages[0], file = {type:'image',id:'file-1',name:'Private name.png'};
      const chip = {kind:'image',contextId:'chip-1',attachmentId:'file-1'};
      const filed = {...input,text:input.text+' ![Private label](t3-context://v1/image/chip-1)',attachments:[file],
        context:{version:1,records:[chip]}};
      data.messages[0] = filed;
      const held = await owner(), filedReview = pick => observeReviewRequest(owner.review(pick), {...seen,...pick}, AbortSignal.timeout(3000));
      assert.equal(held.candidate.userMessageId,'message');
      assert.doesNotMatch(JSON.stringify(held),/Private|file-1|chip-1/);
      assert.equal((await filedReview(held.candidate)).turnId,'next-turn');
      data.messages[0] = {...filed,creationSource:'mobile'};
      const fromPhone = (await owner()).candidate;
      assert.equal((await filedReview(fromPhone)).turnId,'next-turn');
      await assert.rejects(filedReview(held.candidate));
      data.messages[0] = {...data.messages[0],context:{...filed.context,guest:{}}};
      assert.equal((await owner()).candidate,undefined);
      data.messages[0] = filed;
      await assert.rejects(filedReview({...candidate,textDigest:createHash('sha256').update(filed.text).digest('hex')}));
      data.messages[0] = {...filed,attachments:[{...file,id:'file-2'}],context:{version:1,records:[{...chip,attachmentId:'file-2'}]}};
      await assert.rejects(filedReview(held.candidate));
      for (const change of [{context:{...filed.context,guest:{}}},{context:{version:1,records:[chip,{kind:'skill',contextId:'chip-2'}]}},
        {context:undefined},{attachments:[file,file]},{text:'![Private label](t3-context://v1/image/chip-1)'}]) {
        data.messages[0] = {...filed,...change};
        assert.equal((await owner()).candidate,undefined,JSON.stringify(change));
      }
      data.messages[0] = input;
    }
    // Stock T3 delivers an async delegate's result as a server-created
    // user-role message on the original root. It can arrive while claimed.
    const taskIds = ['child'];
    const delivery = {generation:1, messageId:'notice', taskIds};
    const cohort = data.runs[0].delegatedCompletion = {disposition:'open', nextGeneration:2, delivery};
    const child = {id:'child', runId:'next', threadId:'root', childThreadId:'other', origin:'app_owned',
      createdBy:'agent', status:'completed', completionDelivery:{state:'claimed', observedByRunId:null}};
    const notice = {threadId:'root', runId:'next', nodeId:'node', id:'notice', role:'user', createdBy:'agent',
      creationSource:'server', streaming:false, attachments:[], text:'Private result',
      delegatedCompletion:{parentRunId:'next', generation:1, taskIds}};
    data.subagents.push(child);
    const inspect = () => observeReviewRequest(owner.review(candidate), {...seen,...candidate}, AbortSignal.timeout(3000));
    assert.deepEqual((await owner()).deferredCandidate,candidate);
    data.messages.push(notice);
    const delivering = await owner();
    assert.deepEqual(delivering.deferredCandidate,candidate);
    assert.equal(delivering.candidate,undefined);
    await assert.rejects(inspect());
    cohort.delivery = null;
    child.completionDelivery.state = 'delivered';
    assert.deepEqual((await owner()).candidate,candidate);
    assert.equal((await inspect()).turnId,'next-turn');
    child.completionDelivery = {state:'acknowledged', observedByRunId:'next'};
    assert.equal((await inspect()).turnId,'next-turn');
    child.completionDelivery.observedByRunId = 'foreign';
    await assert.rejects(inspect());
    // A result this run read itself never gets a notice. One read elsewhere,
    // delivered without its notice, or unfinished stays unaccounted for.
    data.messages.pop();
    child.completionDelivery = {state:'acknowledged', observedByRunId:'next'};
    assert.deepEqual((await owner()).candidate,candidate);
    assert.equal((await inspect()).turnId,'next-turn');
    for (const [row,generation] of [[{completionDelivery:{state:'acknowledged',observedByRunId:'foreign'}},2],
      [{completionDelivery:{state:'delivered',observedByRunId:null}},2],[{status:'failed'},2],[{},3]]) {
      data.subagents[0] = {...child,...row};
      cohort.nextGeneration = generation;
      assert.equal((await owner()).candidate,undefined,JSON.stringify(row));
      await assert.rejects(inspect(),undefined,JSON.stringify(row));
    }
    data.subagents[0] = child;
    cohort.nextGeneration = 2;
    data.messages.push(notice);
    child.completionDelivery = {state:'delivered', observedByRunId:null};
    for (const patch of [{createdBy:'user'},{creationSource:'web'},{streaming:true},{nodeId:'other'},
      {delegatedCompletion:{...notice.delegatedCompletion,taskIds:['unknown']}}]) {
      data.messages[1] = {...notice,...patch};
      assert.equal((await owner()).candidate,undefined);
      await assert.rejects(inspect());
    }
    data.messages[1] = notice;
    // A linked worker has no local child thread. Its result arrives in the
    // same envelope, alone or beside a local one, once its remote end stopped.
    const remoteChild = {environmentId:'mac', threadId:'far-thread', runId:'far-run', label:'Studio', stoppedThere:true};
    const linked = {...child, id:'linked', childThreadId:null, remoteChild,
      completionDelivery:{state:'delivered', observedByRunId:null}};
    data.subagents.push(linked);
    for (const ids of [['linked'], ['child','linked']]) {
      const result = {...notice, delegatedCompletion:{...notice.delegatedCompletion, taskIds:ids}};
      data.messages[1] = result;
      cohort.delivery = null;
      assert.deepEqual((await owner()).candidate,candidate);
      const seenReview = await inspect();
      assert.equal(seenReview.turnId,'next-turn');
      assert.ok(!/far-thread|far-run|Studio/.test(JSON.stringify([await owner(),seenReview])));
      data.subagents[1] = {...linked, completionDelivery:{state:'acknowledged', observedByRunId:'next'}};
      assert.equal((await inspect()).turnId,'next-turn');
      // A claimed result defers Stop until its delivery is settled.
      data.subagents[1] = {...linked, completionDelivery:{state:'claimed', observedByRunId:null}};
      assert.equal((await owner()).candidate,undefined);
      await assert.rejects(inspect());
      cohort.delivery = {...delivery, taskIds:ids};
      const claimed = await owner();
      assert.equal(claimed.candidate,undefined);
      assert.deepEqual(claimed.deferredCandidate,candidate);
      await assert.rejects(inspect());
      cohort.delivery = null;
      for (const patch of [{status:'failed'},{status:'running'},{childThreadId:undefined},{childThreadId:'other'},
        {workflow:{agents:[]}},{origin:'provider_native'},{createdBy:'user'},{threadId:'foreign'},{runId:'foreign'},
        {remoteChild:null},{completionDelivery:{state:'delivered',observedByRunId:'foreign'}},
        ...[{stoppedThere:false},{stoppedThere:undefined},{stoppedThere:'true'},{environmentId:' '},{threadId:''},
          {runId:undefined},{label:undefined}].map(change => ({remoteChild:{...remoteChild,...change}}))]) {
        data.subagents[1] = {...linked,...patch};
        const refused = await owner();
        assert.equal(refused.candidate,undefined,JSON.stringify(patch));
        assert.equal(refused.deferredCandidate,undefined,JSON.stringify(patch));
        await assert.rejects(inspect(),undefined,JSON.stringify(patch));
      }
      data.subagents[1] = linked;
      // A user message during the wait still replaces the original request.
      data.messages.push({...data.messages[0],id:'linked-steer'});
      assert.equal((await owner()).deferredCandidate,undefined);
      await assert.rejects(inspect());
      data.messages.pop();
    }
    // A follow-up reuses the remote thread with a fresh remote run and local
    // row. Only that row's own return counts, whichever run dispatched the first.
    const envelope = (generation,taskIds) => ({...notice, id:'notice-'+generation,
      delegatedCompletion:{parentRunId:'next', generation, taskIds}});
    const followup = {...linked, id:'followup', remoteChild:{...remoteChild,runId:'far-run-2'}};
    const firstNotice = data.messages[1];
    for (const sameRun of [true,false]) {
      const label = sameRun ? 'same owner run' : 'later owner run';
      const first = {...linked, runId:sameRun ? 'next' : 'earlier',
        completionDelivery:{state:'acknowledged', observedByRunId:sameRun ? 'next' : 'earlier'}};
      const generation = sameRun ? 2 : 1;
      const earlier = sameRun ? [envelope(1,['linked'])] : [];
      const settle = (row,ids) => {
        data.subagents.splice(1,Infinity,first,row);
        data.messages.splice(1,Infinity,...earlier,...(ids ? [envelope(generation,ids)] : []));
        Object.assign(cohort,{nextGeneration:generation+1, delivery:null});
      };
      settle(followup,['followup']);
      assert.deepEqual((await owner()).candidate,candidate,label);
      assert.equal((await inspect()).turnId,'next-turn',label);
      // The old confirmed return cannot fill in for a missing or pending one.
      for (const ids of [undefined,['linked'],['linked','followup']]) {
        settle(followup,ids);
        const refused = await owner();
        assert.equal(refused.candidate,undefined,label+ids);
        assert.equal(refused.deferredCandidate,undefined,label+ids);
        await assert.rejects(inspect(),undefined,label+ids);
      }
      const pending = {...followup, status:'running', completionDelivery:undefined,
        remoteChild:{...followup.remoteChild,stoppedThere:undefined}};
      settle(pending,['followup']);
      assert.equal((await owner()).candidate,undefined,label);
      await assert.rejects(inspect(),undefined,label);
      // Before any new envelope, the request stays known while Stop waits.
      settle(pending);
      if (sameRun) cohort.nextGeneration = generation;
      else delete data.runs[0].delegatedCompletion;
      await assert.rejects(inspect(),undefined,label);
      const leg = data.providerThreads[0];
      leg.driver = 'claudeAgent';
      const waiting = await owner();
      assert.equal(waiting.candidate,undefined,label);
      assert.deepEqual(waiting.deferredCandidate,candidate,label);
      // The same state with the new worker gone no longer waits.
      data.subagents.pop();
      assert.deepEqual((await owner()).candidate,candidate,label);
      leg.driver = 'codex';
      assert.equal((await inspect()).turnId,'next-turn',label);
      data.runs[0].delegatedCompletion = cohort;
    }
    data.subagents.splice(1,Infinity,linked);
    data.messages.splice(1,Infinity,firstNotice);
    Object.assign(cohort,{nextGeneration:2, delivery:null});
    data.subagents.pop();
    data.messages[1] = notice;
    data.messages.push({...data.messages[0],id:'actual-steer'});
    const steered = await owner();
    assert.equal(steered.candidate,undefined);
    await assert.rejects(inspect());
    data.messages.pop();
    cohort.reopenedAfterStop = true;
    assert.equal((await owner()).candidate,undefined);
    data.messages.pop();
    data.subagents.pop();
    delete data.runs[0].delegatedCompletion;
    // A lost connection can leave no cohort or result message to check.
    const lost = {...linked, status:'failed', remoteChild:{...remoteChild,stoppedThere:undefined},
      completionDelivery:{state:'disposed'}};
    data.subagents.push(lost);
    await assert.rejects(inspect());
    data.thread.activeRunId = null;
    data.runs[0].status = 'completed';
    assert.equal((await owner()).idle,false);
    lost.remoteChild.stoppedThere = true;
    assert.equal((await owner()).idle,true);
    data.runs[0].status = 'running';
    data.thread.activeRunId = 'next';
    await inspect();
    data.subagents.pop();
    const at = Date.now();
    data.turnItems.push({id:'touched',threadId:'root',runId:'next',nodeId:'cmd',parentItemId:null,
      type:'dynamic_tool',providerThreadId:data.thread.activeProviderThreadId,toolName:'t3-code-direct.delegate_task',
      status:'completed',completedAt:new Date(at).toISOString(),input:{task:'private-sentinel'}});
    Object.assign(data.turnItems.at(-1),{status:'running',completedAt:null});
    const open = await owner.reset();
    assert.equal(open.latestCall,undefined);
    assert.ok(!JSON.stringify(open).includes('private-sentinel'));
    Object.assign(data.turnItems.at(-1),{status:'completed',completedAt:new Date(at).toISOString()});
    const signal = await owner.reset();
    assert.deepEqual(signal.latestCall,{id:'touched',at});
    const original = {type:'user_message',id:'input',messageId:'message',runId:'next',threadId:'root',
      providerThreadId:data.thread.activeProviderThreadId,nodeId:'node',parentItemId:null,status:'completed',
      createdBy:'user',creationSource:'mobile',text:'private-sentinel phone input'};
    data.turnItems.push(original);
    const phone = await owner.reset();
    assert.equal(phone.questionTurn?.source,'mobile');
    assert.match(phone.questionTurn.stamp,/^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(phone).includes('private-sentinel'));
    original.creationSource = 'web';
    assert.equal((await owner.reset()).questionTurn.source,'web');
    original.scheduledTaskId = 'schedule';
    assert.equal((await owner.reset()).questionTurn,undefined);
    delete original.scheduledTaskId;
    data.turnItems.push({...original,id:'other',messageId:'steer'});
    assert.equal((await owner.reset()).questionTurn,undefined);
    data.turnItems.pop();
    original.nodeId = 'child';
    assert.equal((await owner.reset()).questionTurn,undefined);
    data.turnItems.pop();
    assert.ok(!JSON.stringify(signal).includes('private-sentinel'));
    // A dispatch can prompt a roster check. It cannot become a board command.
    const dispatch = data.turnItems.at(-1);
    Object.assign(dispatch, { toolName:'t3-code-direct.delegate_task', input:{task:'private-sentinel worker brief'} });
    const hint = await owner.reset();
    assert.deepEqual(hint.latestCall, { id:dispatch.id, at });
    assert.ok(!JSON.stringify(hint).includes('private-sentinel'));
    assert.deepEqual((await owner()).events, []);
    dispatch.output = { isError:true };
    assert.equal((await owner.reset()).latestCall, undefined);
    delete dispatch.output;
    // agy's dispatch carries T3's own server name, which counts only on an Antigravity leg.
    dispatch.toolName = 't3-code.delegate_task';
    assert.equal((await owner.reset()).latestCall, undefined);
    const driver = data.providerThreads[0].driver;
    data.providerThreads[0].driver = 'antigravity';
    assert.deepEqual((await owner.reset()).latestCall, { id:dispatch.id, at });
    data.providerThreads[0].driver = driver;
    data.turnItems.pop();
    data.thread.activeRunId = null;
    const gap = await owner();
    assert.equal(gap.candidate,undefined);
    assert.deepEqual(gap.deferredCandidate,candidate);
    data.messages.push({role:'user',runId:'next',id:'steer'});
    assert.equal((await owner()).deferredCandidate,undefined);
    data.messages.pop();
    data.thread.activeRunId = 'another';
    const different = await owner();
    assert.equal(different.candidate,undefined);
    assert.equal(different.deferredCandidate,undefined);
    delete data.thread.activeRunId;
    assert.deepEqual((await owner()).candidate,candidate);
    data.runs.push({...data.runs[0],id:'concurrent'});
    assert.equal((await owner()).candidate,undefined);
    data.runs.pop();
    const leg = data.providerThreads[0];
    leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = 'claudeAgent';
    assert.deepEqual((await owner()).candidate,candidate);
    data.runtimeRequests.push({status:'pending'});
    assert.equal((await owner()).candidate,undefined);
    assert.deepEqual((await owner()).deferredCandidate,candidate);
    data.runtimeRequests.pop();
    lost.remoteChild.stoppedThere = false;
    data.subagents.push(lost);
    assert.deepEqual((await owner()).deferredCandidate,candidate);
    data.subagents.pop();
    data.subagents.push({threadId:data.thread.id,status:'running'});
    assert.deepEqual((await owner()).deferredCandidate,candidate);
    data.subagents.pop();
    assert.deepEqual((await owner()).candidate,candidate);
    // A user send queued behind the request defers it by run status alone:
    // the text holds no pause word, and the same run once completed does not.
    for (const driver of ['claudeAgent','antigravity']) {
      leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = driver;
      assert.deepEqual((await owner()).candidate,candidate);
      const queued = {...data.runs[0],id:'queued',status:'queued',userMessageId:'later'};
      data.runs.push(queued);
      data.messages.push({...data.messages[0],id:'later',runId:'queued',text:'Also check the second order'});
      const deferred = await owner();
      assert.equal(deferred.candidate,undefined);
      assert.deepEqual(deferred.deferredCandidate,candidate);
      queued.status = 'completed';
      assert.deepEqual((await owner()).candidate,candidate);
      data.runs.pop();
      data.messages.pop();
      assert.deepEqual((await owner()).candidate,candidate);
    }
    // The first request after an Antigravity switch onto a fresh native session counts once bound;
    // Claude, a mixed thread, a returned or reused session and any loose binding refuse it.
    leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = 'antigravity';
    const old = {...leg,id:'old',providerInstanceId:'two',providerSessionId:'old-session',status:'idle',
      nativeThreadRef:{...leg.nativeThreadRef,nativeId:'native-old'}};
    data.providerThreads.push(old);
    data.runs.push({...data.runs[0],id:'earlier',providerThreadId:'old',providerInstanceId:'two',userMessageId:'earlier',status:'completed'});
    const earlier = data.runs.at(-1);
    const rebind = bindSwitch();
    const [transfer] = data.contextTransfers, handoffItem = data.turnItems.at(-1);
    assert.deepEqual((await owner()).candidate,candidate);
    const refused = async (label, change, undo) => {
      change();
      assert.equal((await owner()).candidate,undefined,label);
      undo();
    };
    for (const change of [{type:'portable_fork'},{status:'pending'},{createdBy:'system'},{targetRunId:'other'},
      {targetThreadId:'foreign'},{sourceThreadId:'foreign'},{targetProviderInstanceId:'two'},{sourceProviderInstanceId:'one'},
      {resolution:{contextHandoffId:'other'}}])
      await refused(JSON.stringify(change),() => { data.contextTransfers = [{...transfer,...change}]; },() => { data.contextTransfers = [transfer]; });
    await refused('second transfer',() => data.contextTransfers.push({...transfer,id:'again'}),() => data.contextTransfers.pop());
    await refused('no transfers field',() => delete data.contextTransfers,() => { data.contextTransfers = [transfer]; });
    await refused('item on another leg',() => { handoffItem.toProviderThreadId = 'old'; },() => { handoffItem.toProviderThreadId = 'leg'; });
    await refused('second item',() => data.turnItems.push({...handoffItem,id:'again'}),() => data.turnItems.pop());
    await refused('phone switch',() => { data.messages[0].creationSource = 'mobile'; },
      () => { data.messages[0].creationSource = 'web'; });
    await refused('steered pause',() => data.messages.push({...data.messages[0],id:'pause'}),() => data.messages.pop());
    for (const driver of ['claudeAgent','codex']) {
      await refused(driver,() => { leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = driver; },
        () => { leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = 'antigravity'; });
      await refused('from ' + driver,() => { old.driver = old.nativeThreadRef.driver = driver; },
        () => { old.driver = old.nativeThreadRef.driver = 'antigravity'; });
    }
    await refused('resumed native session',() => { old.nativeThreadRef.nativeId = 'native'; },() => { old.nativeThreadRef.nativeId = 'native-old'; });
    await refused('unknown earlier session',() => { old.nativeThreadRef.strength = 'weak'; },() => { old.nativeThreadRef.strength = 'strong'; });
    await refused('leg used before',() => { earlier.providerThreadId = 'leg'; },() => { earlier.providerThreadId = 'old'; });
    assert.deepEqual((await owner()).candidate,candidate);
    rebind();
    data.runs.pop();
    data.providerThreads.pop();
    leg.driver = leg.nativeThreadRef.driver = data.providerSessions[0].driver = 'codex';
  });
  assert.equal(outstanding,false);
});

test('the private finish reader independently checks the reviewed Guide chip and its content digest', async t => {
  const {options,method,query,fields,rows} = await localReader(t);
  const data = rows();
  const {text,context} = guideInput();
  data.thread.modelSelection = data.runs[0].modelSelection = {instanceId:'one'};
  data.subagents = [];
  const message = {threadId:'root',id:'message',runId:'run',nodeId:'node',createdBy:'user',creationSource:'web',
    role:'user',text,context,attachments:[],streaming:false};
  data.messages = [message];
  const input = {...query,fields:[...fields,'messages','subagents']};
  const select = raw => createT3ReviewReader({...options,userMessageId:'message',
    textDigest:createHash('sha256').update(raw).digest('hex')});
  const read = select(reviewRequestText(message,guideRequest).bindingText);
  const safe = await read(method,input);
  assert.ok(!JSON.stringify(safe).includes(guideRequest));
  assert.deepEqual(safe.subagents,[]);
  await assert.rejects(select(text)(method,input));
  context.records[0].text += '\nDifferent instruction.';
  await assert.rejects(read(method,input));
  // Even a matching digest chosen by a modified renderer cannot extend the host allowlist.
  const forged = reviewRequestText(message,context.records[0].text).bindingText;
  await assert.rejects(select(forged)(method,input));
  context.records[0].text = guideRequest;
  message.context.records.push(structuredClone(message.context.records[0]));
  await assert.rejects(read(method,input));
  message.context.records.pop();
  assert.deepEqual(await read(method,input),safe);
});

test('a withdrawn message returns its root scope only to the request still running', async t => {
  const text = 'Private work instruction', later = '2026-01-01T00:00:02Z';
  let saved;
  const records = asked => asked.join() === 'providerThreads,providerSessions,runs,checkpointScopes';
  const { options, rows, fields, method, requested } = await localReader(t, (data, asked) =>
    selectedFields(records(asked) ? { ...saved, messages:[], turnItems:[] } : data, asked));
  const review = createT3ReviewReader({ ...options, userMessageId:'message',
    textDigest:createHash('sha256').update(text).digest('hex') });
  const owner = createOwnerReader(options);
  function prepare(change) {
    const data = rows();
    data.thread.modelSelection = data.runs[0].modelSelection = { instanceId:'one' };
    Object.assign(data.runs[0], { ordinal:1, startedAt:'2026-01-01T00:00:00Z' });
    data.messages = [{ threadId:'root', id:'message', runId:'run', nodeId:'node', createdBy:'user', creationSource:'web',
      role:'user', text, attachments:[], streaming:false }];
    data.subagents = [];
    // A shared provider process can report some other chat's folder.
    data.providerSessions[0].cwd = '/unrelated';
    data.checkpointScopes = [];
    const gone = { ...data.runs[0], id:'pause', ordinal:2, rootNodeId:'pause-node', activeAttemptId:'pause-attempt',
      userMessageId:'pause-message', status:'cancelled', startedAt:null, completedAt:later };
    const scope = { kind:'root_run', id:'scope', threadId:'root', providerThreadId:'leg', runId:'pause', nodeId:'pause-node',
      cwd:'/work', parentScopeId:null, ordinalWithinParent:0, advancesAppRunCount:true };
    saved = structuredClone({ thread:data.thread, providerThreads:data.providerThreads, providerSessions:data.providerSessions,
      runs:[data.runs[0], gone], checkpointScopes:[scope] });
    change?.(saved, data);
  }
  const { board, ...selected } = { ...request, userMessageId:'message' };
  const stop = () => observeReviewRequest(review, selected);
  prepare();
  assert.equal((await stop()).turnId, 'turn');
  const snapshot = await owner();
  assert.equal(snapshot.codexWorkspace.cwd, '/work');
  assert.ok(!JSON.stringify(snapshot).includes(text));
  // An ordinary read with its own scope needs no second request.
  prepare((_, data) => { data.checkpointScopes = [{ ...saved.checkpointScopes[0], runId:'run', nodeId:'node' }]; });
  requested.length = 0;
  await stop();
  assert.equal(requested.length, 1);

  const refused = {
    'delivered pause': s => { s.runs[1].startedAt = later; },
    'interrupted pause': s => { s.runs[1].status = 'interrupted'; },
    'start not reported': s => { delete s.runs[1].startedAt; },
    'request finished between reads': s => { s.runs[0].status = 'completed'; s.runs[0].completedAt = later; },
    'pause still queued': s => { s.runs[1].status = 'queued'; s.runs[1].completedAt = null; },
    'another message queued since': s => s.runs.push({ ...s.runs[1], id:'next', ordinal:3, status:'queued', completedAt:null }),
    'withdrawn run still shown': (s, data) => data.runs.push({ ...s.runs[1] }),
    'restart continuation': s => { s.runs[1].restartContinuationOfRunId = 'run'; },
    'older cancelled run': s => { s.runs[1].ordinal = 0; },
    'unknown run': s => { s.checkpointScopes[0].runId = 'unrelated'; },
    'unmatched root node': s => { s.checkpointScopes[0].nodeId = 'unrelated'; },
    'second root': s => s.checkpointScopes.push({ ...s.checkpointScopes[0], id:'other' }),
    'no scope': s => { s.checkpointScopes = []; },
    'scope on another leg': s => { s.checkpointScopes[0].providerThreadId = 'other'; },
    'message for another leg': s => { s.runs[1].providerThreadId = 'other'; },
    'provider switch': s => { s.thread.activeProviderThreadId = 'other'; },
    'other conversation': s => { s.thread.id = 'other'; },
    'moved checkout': s => { s.thread.worktreePath = '/other'; },
    'newer started run': s => s.runs.push({ ...s.runs[0], id:'next', ordinal:3 }),
    'request ended': s => { s.runs[0].status = 'interrupted'; s.runs[0].completedAt = later; },
    'rollback': s => { s.thread.rollbackRequestId = 'rollback'; },
  };
  for (const [name, change] of Object.entries(refused)) {
    prepare(change);
    await assert.rejects(stop(), name);
    await assert.rejects(owner(), name);
  }
  // The owner can still save what a finished request left. Stop cannot use it.
  prepare((s, data) => { for (const run of [s.runs[0], data.runs[0]]) Object.assign(run, { status:'completed', completedAt:later }); });
  assert.equal((await owner()).codexWorkspace.cwd, '/work');
  await assert.rejects(stop());
  // The reader reports the folder T3 saved. The host still compares it.
  prepare(s => { s.checkpointScopes[0].cwd = '/other'; });
  await assert.rejects(stop());
  await assert.rejects(observeGuidedBoard(async () => owner(), { environmentId:'lab', threadId:'root', cwd:'/work' }));
});

test('a board-free review checks one web request and the separate worker projection without exporting content', async t => {
  const { options, method, query, fields, rows, requested } = await localReader(t);
  const text = 'Private work instruction';
  const textDigest = createHash('sha256').update(text).digest('hex');
  const config = { ...options, userMessageId: 'message', textDigest };
  const { board, ...selected } = { ...request, userMessageId: 'message' };
  const input = { ...query, fields: [...fields, 'messages', 'subagents'] };
  const read = createT3ReviewReader(config);
  for (const other of [fields, [...fields, 'messages'], [...input.fields, 'turnItems']])
    await assert.rejects(read(method, { ...input, fields: other }));
  await assert.rejects(read(method, input, AbortSignal.abort()));
  assert.deepEqual(requested, []);
  const prepare = () => {
    const data = rows();
    data.thread.modelSelection = data.runs[0].modelSelection = { instanceId: 'one' };
    data.messages = [{ threadId: 'root', id: 'message', runId: 'run', nodeId: 'node', createdBy: 'user', creationSource: 'web',
      role: 'user', text, attachments: [], streaming: false }];
    data.subagents = [{ threadId: 'root', status: 'completed', prompt: 'Private agent work',
      result: 'Private result', workflow: { agents: [{ state: 'completed', prompt: 'Private workflow' }] },
      completionDelivery: { state: 'acknowledged' } }];
    return data;
  };
  prepare();
  const snapshot = await read(method, input);
  assert.deepEqual(requested, [{ ...input, fields:[...input.fields,'checkpointScopes'],
    acceptPrunedOffWindowMessages:true }]);
  const shared = prepare();
  shared.checkpointScopes = [{kind:'root_run',id:'root-scope',threadId:'root',providerThreadId:'leg',
    runId:'run',nodeId:'node',cwd:'/work',parentScopeId:null,ordinalWithinParent:0,advancesAppRunCount:true}];
  shared.providerSessions[0].cwd = '/unrelated';
  assert.equal((await observeReviewRequest(read, selected)).turnId,'turn');
  shared.providerSessions[0].cwd = '/work';
  for (const key of ['cwd','runId','nodeId']) {
    const root = shared.checkpointScopes[0], previous = root[key];
    root[key] = '/other';
    await assert.rejects(observeReviewRequest(read, selected));
    root[key] = previous;
  }
  prepare();
  assert.deepEqual(snapshot.subagents, [{ status: 'completed' }]);
  assert.ok(!JSON.stringify(snapshot).includes(textDigest));
  assert.doesNotMatch(JSON.stringify(snapshot), /private|messages|turnItems|prompt"|result"/i);
  assert.deepEqual(await observeReviewRequest(read, selected), {
    nativeId: 'native', turnId: 'turn', providerSessionId: 'session', attemptId: 'attempt',
    nodeId: 'node', providerTurnId: 'pt',
  });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const arm = () => armRequestReview({ db, read, scope: selected, signal: new AbortController().signal,
    until: Date.now() + 60_000, inspect: () => ({ fresh: true, authorized: true, intent: 'continue',
      interrupted: false, handoff: false, waitingForUser: false }) });
  const stop = { hook_event_name: 'Stop', session_id: 'native', turn_id: 'turn', cwd: '/work', stop_hook_active: false };
  const changed = await arm();
  prepare().messages[0].text += ' changed while the turn was running';
  assert.deepEqual(await changed.stop(stop), {});
  const whileBusy = prepare();
  const tool = { ...whileBusy.nodes[0], id: 'tool', kind: 'tool_call', parentNodeId: 'node', countsForRun: false,
    providerTurnId: whileBusy.providerTurns[0].id,
    nativeItemRef: { driver: 'codex', strength: 'strong', nativeId: 'call_123', extra: 'Private data' },
    command: 'Private command', arguments: 'Private input' };
  whileBusy.nodes.push(tool);
  assert.doesNotMatch(JSON.stringify(await read(method, input)), /private|command|arguments/i);
  await assert.rejects(observeReviewRequest(read, selected), /other work/);
  delete tool.countsForRun;
  await assert.rejects(arm(), /unavailable/);
  tool.countsForRun = false;
  const incomplete = await arm();
  assert.deepEqual(await incomplete.stop(stop), {});
  assert.equal(incomplete.status(), 'unavailable');
  const active = await arm();
  tool.status = 'completed';
  assert.equal((await active.stop(stop)).decision, 'block');
  for (const change of [
    data => { data.messages[0].nodeId = 'other'; },
    data => { data.runs[0].explicitQueue = true; },
    data => { data.thread.rollbackRequestId = 'pending'; },
    data => { data.thread.settledOverride = 'settled'; },
    data => { data.messages[0].creationSource = 'mobile'; },
    data => { data.messages[0].text += '.'; },
    data => { data.messages[0].context = { records: [{}] }; },
    data => { data.messages.push({ ...data.messages[0], id: 'other', runId: 'waiting' }); },
    data => { data.messages.push({ ...data.messages[0], id: 'steer' }); },
    data => { data.runs[0].queueHeld = true; },
    data => { data.runs.push({ id: 'prior', status: 'completed', userMessageId: 'message' }); },
    data => { data.attempts.push({ id: 'pending', runId: 'other', status: 'pending' }); },
    data => { data.nodes.push({ kind: 'hook', runId: 'other', status: 'running' }); },
    data => { delete data.subagents; },
    data => { data.subagents[0].threadId = 'other'; },
    data => { data.subagents[0].status = 'waiting'; },
    data => { data.subagents[0].workflow.agents[0].state = 'queued'; },
    data => { data.subagents[0].workflow.agents[0].state = 'running'; },
    data => { delete data.subagents[0].workflow.agents; },
    data => { data.subagents[0].completionDelivery.state = 'claimed'; },
  ]) {
    change(prepare());
    await assert.rejects(observeReviewRequest(read, selected), /Cannot bind/, String(change));
  }
});

test('a timed board uses only the selected Codex root workspace through sharing and idle detach', async t => {
  const cwd = realpathSync.native(tempDir('askerdo-t3-', t));
  const { options, rows, identity, method, requested, fields } = await localReader(t, (data, names) => {
    const slice = Object.fromEntries(Object.entries(data).map(([key, value]) =>
      [key, Array.isArray(value) && !names.includes(key) ? [] : value]));
    if (names.includes('checkpointScopes')) mutate(slice);
    return slice;
  });
  let mutate = () => {};
  const input = { threadId: 'root', fields: identity };
  const selection = { threadId: 'root', environmentId: 'lab' };
  const reset = () => {
    const data = rows();
    data.providerThreads[0].status = 'idle';
    data.providerSessions[0].id = 'previous-session';
    data.checkpointScopes = [{ kind: 'manual', cwd: 'private-sentinel' }, {
      kind: 'root_run', id: 'private-sentinel-scope', threadId: 'root', runId: 'private-sentinel-run', nodeId: 'private-sentinel-node',
      cwd, parentScopeId: null, providerThreadId: 'leg', ordinalWithinParent: 0, advancesAppRunCount: true,
    }];
    return data;
  };
  const read = createGuidedBoardReader(options);
  assert.throws(() => createGuidedBoardReader({ ...options, threadId: '' }), /specific/);
  for (const patch of [{ threadId: 'other' }, { fields }, { fields: [...identity, 'checkpointScopes'] }])
    await assert.rejects(read(method, { ...input, ...patch }), /selected/);
  assert.deepEqual(requested, []);
  reset();
  const result = await read(method, input);
  assert.deepEqual(requested, [{ ...input, fields: [...identity, 'checkpointScopes'] }]);
  assert.deepEqual(result.idleWorkspace, { cwd, threadId: 'root', providerThreadId: 'leg' });
  assert.doesNotMatch(JSON.stringify(result), /private-sentinel|checkpointScopes/);
  const titles = [];
  const popup = await read(method, input, undefined, title => titles.push(title));
  assert.deepEqual(titles,['private-sentinel']);
  assert.deepEqual(popup,result);
  const saved = await observeGuidedBoard(read, selection);
  assert.equal(saved.cwd, cwd);
  assert.equal(saved.providerSessionId, 'session');
  await assert.rejects(observeDesktop(read, selection), /missing or ambiguous/);
  // Starting a queued message marks the same saved conversation not loaded, detached or not.
  const starting = reset();
  starting.providerThreads[0].status = 'not_loaded';
  assert.deepEqual(await observeGuidedBoard(read, selection), saved);
  const attached = starting.providerSessions[0], unrelated = { ...attached };
  for (const status of ['ready', 'stopped']) {
    Object.assign(attached, { id:'session', cwd, status });
    assert.deepEqual(await observeGuidedBoard(read, selection), saved);
    await assert.rejects(observeDesktop(read, selection), /provider thread mismatch/);
  }
  const { nativeThreadRef } = starting.providerThreads[0];
  starting.providerThreads[0].nativeThreadRef = null;
  await assert.rejects(observeGuidedBoard(read, selection));
  starting.providerThreads[0].nativeThreadRef = nativeThreadRef;
  attached.status = 'error';
  await assert.rejects(observeGuidedBoard(read, selection));
  Object.assign(attached, unrelated);
  reset();

  for (const change of [
    d => { d.checkpointScopes = []; },
    d => { d.checkpointScopes.push({ ...d.checkpointScopes[1] }); },
    d => { d.checkpointScopes[1].cwd = 'relative'; },
    d => { d.messages = [{ text: 'unexpected' }]; },
    ...Object.entries({ cwd: '', threadId: 'other', providerThreadId: 'old', parentScopeId: 'nested',
      id: null, nodeId: '', runId: null, advancesAppRunCount: false, ordinalWithinParent: 1 })
      .map(([key, val]) => d => { d.checkpointScopes[1][key] = val; }),
  ]) {
    reset();
    mutate = change;
    await assert.rejects(read(method, input), /metadata unavailable/, String(change));
  }
  mutate = () => {};
  // A shared process can report a different project's folder.
  const shared = reset();
  const session = shared.providerSessions[0];
  session.id = 'session';
  session.cwd = join(cwd, 'other');
  assert.equal((await observeGuidedBoard(read, selection)).cwd, cwd);
  const owner = createOwnerReader(options);
  for (const inspect of [owner,owner.reset]) {
    const snapshot = await inspect();
    assert.equal((await observeGuidedBoard(async()=>snapshot, selection)).cwd,cwd);
    assert.ok(!JSON.stringify(snapshot).includes('private-sentinel'));
  }
  await assert.rejects(observeGuidedBoard(read, { ...selection, cwd:session.cwd }));
  shared.providerThreads[0].status = 'active';
  const second = { ...shared.checkpointScopes[1], id:'scope2', runId:'run2', nodeId:'node2' };
  if (process.platform === 'win32') second.cwd = cwd.toUpperCase().replaceAll('\\','/');
  shared.checkpointScopes.push(second);
  shared.providerThreads[0].status = 'idle';
  session.id = 'previous-session';
  assert.equal((await observeGuidedBoard(read, selection)).cwd,cwd);
  session.id = 'session';
  shared.providerThreads[0].status = 'active';
  session.cwd = cwd;
  for (const patch of [{ cwd: join(cwd,'other') }, { providerThreadId:'other' },
    { threadId:'other' }, { parentScopeId:'parent' }, { runId:null }]) {
    shared.checkpointScopes[2] = { ...second, ...patch };
    await assert.rejects(observeGuidedBoard(read, selection));
  }
  shared.checkpointScopes.pop();
  session.status = 'error';
  for (const change of [
    d => { d.providerThreads[0].status = 'active'; },
    d => { d.providerThreads[0].ownerNodeId = 'child'; },
    d => { d.providerThreads[0].nativeThreadRef.strength = 'weak'; },
    d => { d.providerThreads[0].driver = 'claudeAgent'; },
    d => { d.providerSessions[0].id = 'session'; d.providerSessions[0].status = 'failed'; },
  ]) {
    change(reset());
    const count = requested.length;
    await assert.rejects(observeGuidedBoard(read, selection));
    assert.equal(requested.length, count + 1);
  }
});

test('withdrawing a foreground board cancels the actual identity read before it can use the token', async t => {
  const controller = new AbortController();
  const traffic = [];
  const closed = Promise.withResolvers();
  const server = createServer((req, res) => {
    traffic.push([req.url, req.headers.authorization]);
    res.on('close', closed.resolve);
    // A slow descriptor response must not hold up a foreground withdrawal.
    controller.abort();
  });
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const read = createGuidedBoardReader({ threadId: 'root', url: 'http://127.0.0.1:' + server.address().port,
    environmentId: 'lab', token: 'synthetic', timeoutMs: 30000 });
  const query = { threadId: 'root', fields: ['providerThreads', 'providerSessions'] };
  const request = signal => read('orchestration.getThreadProjection', query, signal);
  await assert.rejects(request(AbortSignal.abort()), { message: 'T3 metadata unavailable' });
  assert.deepEqual(traffic, []);
  let timer;
  try {
    await Promise.race([
      Promise.all([assert.rejects(request(controller.signal), { message: 'T3 metadata unavailable' }), closed.promise]),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Identity read still open')), 5000); }),
    ]);
  } finally { clearTimeout(timer); }
  assert.deepEqual(traffic, [['/.well-known/t3/environment', undefined]]);
});

test('only an open main thread of its own connects, on the provider session it names', async () => {
  const seen = change => {
    const data = projection();
    change?.(data);
    return observeGuidedBoard(async () => data, { environmentId: 'lab', threadId: 'root', projectId: 'project', cwd: '/work' });
  };
  assert.equal((await seen()).nativeId, 'native');
  const cases = [
    [p => p.thread, { projectId: 'other', worktreePath: '/other', deletedAt: 'then', archivedAt: 'then',
      forkedFrom: {}, delegatedFrom: {}, workflowRun: {}, lineage: undefined }],
    [p => p.thread.lineage, { parentThreadId: 'parent', relationshipToParent: 'subagent', sideChat: true, workflowStep: true }],
    [p => p.providerThreads[0], { appThreadId: 'other', ownerNodeId: 'child', providerInstanceId: 'other', status: 'closed' }],
    [p => p.providerThreads[0].nativeThreadRef, { driver: 'other', strength: 'weak' }],
    [p => p.providerSessions[0], { cwd: '/other', driver: 'other', providerInstanceId: 'other' }],
  ];
  for (const [target, patch] of cases) for (const [field, value] of Object.entries(patch))
    await assert.rejects(seen(data => { target(data)[field] = value; }), /Cannot bind/, field);
  await assert.rejects(seen(data => { data.providerThreads.push({ ...data.providerThreads[0], id: 'again' }); }), /ambiguous native/);
});
