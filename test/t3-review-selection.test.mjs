import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { reviewMinutes, reviewSelection } from '../integration/t3/ui/reviewSelection.ts';
import { reviewProjection } from './helpers/t3-review-projection.mjs';
import { guideInput, guideRequest, guideSentence } from '../integration/t3/lab/style-guide.mjs';
import { reviewRequestText } from '../integration/t3/ui/requestText.ts';

const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');
const scope = {
  environmentId: 'local_1', projectId: 'private-project', threadId: 'thread-one',
  cwd: "D:\\Work\\Private's checkout", providerThreadId: 'provider-thread:codex:native%3Aone',
};
const ui = { current: true, local: true, blocked: false, working: true, activeRunId: 'run' };
const messageText = "  Private request: don't trim the hash.\r\n  $value; 'quoted' \u202e \u2603  ";

const snapshot = (text = messageText) => reviewProjection(scope, text);

const select = data => reviewSelection(scope, data, ui);
test('the Guide shows just the sentence but binds the attached standard request to this turn', async () => {
  const {text,context} = guideInput();
  const data = snapshot(text);
  const message = data.messages[0];
  const item = data.visibleTurnItems[0].item;
  message.context = context;
  item.context = structuredClone(context);
  const current = () => reviewSelection(scope,data,ui,guideRequest);
  assert.equal(select(data),undefined);
  const selection = current();
  assert.equal(selection.styleAttached,true);
  assert.equal(selection.preview,guideSentence);
  const command = await selection.command(60);
  assert.ok(command.includes(digest(reviewRequestText(message,guideRequest,item).bindingText)));
  assert.ok(!command.includes(guideSentence) && !command.includes(guideRequest));
  item.text = ''; item.textOmitted = true;
  assert.equal(await current().command(60),command);
  message.text += ' ';
  assert.notEqual(current().key,selection.key);
  assert.notEqual(await current().command(60),command);
  item.context.records[0].text += '.';
  assert.equal(current(),undefined);
  message.context.records[0].text += '.';
  assert.equal(current(),undefined);
});
function rejects(changes) {
  for (const change of changes) {
    const data = snapshot();
    change(data);
    assert.equal(select(data), undefined, String(change));
  }
}

test('the local selector previews one web message and produces only a fixed, scoped PowerShell command', async () => {
  const data = snapshot();
  const candidate = select(data);
  assert.deepEqual(Object.keys(candidate).sort(), ['command', 'key', 'preview', 'target']);
  assert.match(candidate.key, /^[a-f0-9]{16}$/);
  assert.equal(candidate.preview, "Private request: don't trim the hash. $value; 'quoted' \u2603");
  assert.deepEqual(reviewMinutes, [15, 60, 240, 480]);
  const scopeHash = digest(JSON.stringify(['askerdo:finish-review:v2', scope.environmentId, scope.projectId,
    scope.threadId, scope.cwd, scope.providerThreadId, 'codex-account', 'run', 'message', 'session', 'native',
    'attempt:run%3A1', 'node', 'pt', 'turn', digest(messageText)]));
  for (const minutes of reviewMinutes) {
    const target = await candidate.target(minutes);
    assert.ok(Object.isFrozen(target));
    assert.deepEqual(target, {link:'t3-thread://v2/local_1/thread-one', expected:scopeHash,
      run:'run', message:'message', request:digest(messageText), minutes});
    const command = await candidate.command(minutes);
    assert.equal(command, "pwsh -NoProfile -File .\\integration\\t3\\lab\\review-turn.ps1 " +
      "-ThreadLink 't3-thread://v2/local_1/thread-one' -ExpectedScope '" + scopeHash +
      "' -RunId 'run' -MessageId 'message' -RequestHash '" + digest(messageText) + "' -Minutes " + minutes);
    assert.doesNotMatch(command, /private|checkout|native|codex-account|\$value|\r|\n/i);
  }
  for (const value of [0, 1, 16, 15.5, 600, null, '15', '15; exit']) {
    await assert.rejects(candidate.target(value), /duration/);
    await assert.rejects(candidate.command(value), /duration/);
  }
});

test('only relevant identity or exact text changes invalidate the selection during hashing', async () => {
  const original = 'Confirm the selected request '.repeat(12);
  const data = snapshot(original);
  const selection = select(data);
  assert.equal(selection.key, select(structuredClone(data)).key);
  assert.ok(selection.preview.endsWith('...') && selection.preview.length <= 115);
  data.messages.push({ id: 'status', role: 'assistant', streaming: true, runId: 'run', text: 'Answer underway' });
  data.nodes.push({ id: 'reply', runId: 'run', kind: 'assistant_message', status: 'running' });
  assert.equal(select(data).key, selection.key);
  const pending = selection.command(15);
  data.messages[0].text = data.visibleTurnItems[0].item.text = original.trimEnd();
  const edited = select(data);
  assert.equal(edited.preview, selection.preview);
  assert.notEqual(edited.key, selection.key);
  assert.ok((await pending).includes(digest(original)));
  assert.ok((await edited.command(15)).includes(digest(original.trimEnd())));
  const originalCommand = edited.command(15);
  data.providerTurns[0].nativeTurnRef.nativeId = 'next';
  assert.notEqual(select(data).key, edited.key);
  assert.equal(await originalCommand, await edited.command(15));
  assert.notEqual(await originalCommand, await select(data).command(15));
});

test('restored user text, finished workers and earlier completed turns leave the same request selected', async () => {
  const data = snapshot();
  const before = select(data);
  const row = data.visibleTurnItems[0].item;
  row.text = '';
  row.textOmitted = true;
  row.providerTurnId = data.attempts[0].providerTurnId = data.nodes[0].providerTurnId = data.providerTurns[0].id;
  data.runs.push({ id: 'prior', status: 'completed', userMessageId: 'first' });
  data.messages.unshift({ id: 'first', runId: 'prior', role: 'user', text: 'Earlier private input' });
  data.subagents.push({ threadId: scope.threadId, status: 'completed',
    completionDelivery: { state: 'delivered' }, workflow: { agents: [{ state: 'completed' }] } });
  data.runtimeRequests.push({ status: 'resolved' });
  data.nodes.push({ kind: 'subagent', status: 'completed' });
  data.providerSessions[0].status = 'running';
  const current = data.messages[1];
  current.createdAt = {epochMilliseconds:3000};
  const imported = {id:'legacy',threadId:scope.threadId,runId:null,nodeId:null,role:'user',createdBy:'user',
    creationSource:'server',streaming:false,createdAt:{epochMilliseconds:1000},updatedAt:{epochMilliseconds:2000},
    text:'Private imported instruction'};
  data.messages.unshift(imported);
  assert.equal(select(data),undefined);
  data.thread.historyOrigin = 'v1_import';
  data.messages.push({...imported,id:'waiting',creationSource:'web'});
  assert.equal(select(data),undefined);
  data.messages.pop();
  const after = select(data);
  assert.equal(after.key, before.key);
  assert.equal(after.preview, before.preview);
  assert.equal(await after.command(60), await before.command(60));
});

test('a shared Codex process cannot replace the selected root run workspace', async () => {
  const data = snapshot();
  const before = select(data);
  data.providerSessions[0].cwd = 'D:\\Unrelated';
  data.checkpointScopes.push({ kind: 'manual', cwd: 'D:\\Unrelated' }, { ...data.checkpointScopes[0],
    id: 'earlier', runId: 'prior', nodeId: 'prior-node', cwd: scope.cwd.toUpperCase().replaceAll('\\', '/') + '/' });
  assert.equal(select(data).key, before.key);
  assert.equal(await select(data).command(15), await before.command(15));
  data.thread.worktreePath = scope.cwd;
  assert.equal(select(data).key, before.key);
  const posix = { ...scope, cwd: '/work/One' };
  const local = reviewProjection(posix, messageText);
  local.providerSessions[0].cwd = '/unrelated';
  assert.ok(reviewSelection(posix, local, ui));
  local.checkpointScopes.push({ ...local.checkpointScopes[0], id: 'earlier', runId: 'prior', cwd: '/work/one' });
  assert.equal(reviewSelection(posix, local, ui), undefined);
  // The process folder matches in every case below and must not help.
  rejects([
    d => { delete d.checkpointScopes; }, d => { d.checkpointScopes = []; }, d => { d.checkpointScopes.push(null); },
    d => { d.checkpointScopes.push({ ...d.checkpointScopes[0] }); },
    d => { d.checkpointScopes.push({ ...d.checkpointScopes[0], id: 'second' }); },
    d => { d.checkpointScopes.push({ ...d.checkpointScopes[0], id: 'second', runId: 'prior', cwd: 'D:\\Other' }); },
    ...Object.entries({ kind: 'manual', id: '', threadId: 'other', providerThreadId: 'other', runId: 'prior', nodeId: 'other',
      cwd: 'D:\\Other', parentScopeId: 'parent', ordinalWithinParent: 1, advancesAppRunCount: false })
      .map(([key, value]) => d => { d.checkpointScopes[0][key] = value; }),
    d => { d.providerThreads[0].status = 'idle'; }, d => { d.providerSessions[0].status = 'stopped'; },
    d => { d.providerSessions = []; }, d => { d.providerSessions[0].id = 'detached'; },
  ]);
});

test('unsaved, remote, paused, transitioning or superseded views never offer the command', () => {
  const data = snapshot();
  assert.equal(reviewSelection(null, data, ui), undefined);
  assert.equal(reviewSelection(scope, null, ui), undefined);
  for (const patch of [{ current: false }, { local: false }, { blocked: true }, { working: false }, { activeRunId: 'previous' },
    ...Object.keys(ui).map(key => ({ [key]: undefined }))])
    assert.equal(reviewSelection(scope, data, { ...ui, ...patch }), undefined);
  for (const field of ['threadId', 'projectId', 'cwd', 'providerThreadId'])
    assert.equal(reviewSelection({ ...scope, [field]: 'different' }, data, ui), undefined);
  rejects([
    d => { d.thread.lineage.parentThreadId = 'parent'; }, d => { d.thread.lineage.workflowStep = {}; },
    d => { d.thread.delegatedFrom = {}; }, d => { d.thread.forkedFrom = {}; }, d => { d.thread.archivedAt = {}; },
    d => { d.thread.handoff = {}; }, d => { d.thread.snoozedUntil = {}; }, d => { d.thread.settledAt = {}; },
    d => { d.thread.modelSelection = { instanceId: 'incoming' }; }, d => { d.providerThreads[0].driver = 'claude'; },
    d => { d.providerThreads[0].goal = {}; }, d => { d.providerSessions[0].status = 'waiting'; },
    d => { d.visibleTurnItems[0].item.deferredWork = { deferredTurn: true }; },
  ]);
});

test('reject queued, amended, ambiguous or inaccessible requests even when the run ID still matches', () => {
  rejects([
    d => { d.runs.push({ id: 'next', status: 'queued' }); }, d => { d.runs[0].explicitQueue = true; },
    d => { d.runs[0].restartContinuationOfRunId = 'old'; }, d => { d.runs[0].contextHandoffId = 'new'; },
    d => { d.runs[0].sourcePlanRef = {}; }, d => { d.runs[0].delegatedTaskId = 'task'; },
    d => { d.messages.push({ ...d.messages[0], id: 'steer' }); }, d => { d.messages[0].streaming = true; },
    d => { d.messages.push({ role: 'user', runId: null }); }, d => { d.messages[0].creationSource = 'mobile'; },
    d => { d.messages[0].context = {}; }, d => { d.messages[0].senderThreadId = 'other'; },
    d => { d.messages[0].attachments.push({}); }, d => { d.messages[0].text = 'edited'; },
    d => { d.visibleTurnItems[0].visibility = 'inherited'; }, d => { d.visibleTurnItems = []; },
    d => { d.visibleTurnItems[0].item.inputIntent = 'queued_turn'; },
    d => { d.visibleTurnItems[0].item.inputIntent = 'steer'; },
    d => { d.visibleTurnItems[0].item.inputIntent = 'promoted_queued_to_steer'; },
    d => { d.visibleTurnItems[0].item.context = {}; }, d => { d.visibleTurnItems[0].item.status = 'pending'; },
    d => { d.visibleTurnItems[0].item.providerTurnId = 'other'; },
    d => { d.visibleTurnItems[0].item.text = ''; },
  ]);
  assert.equal(select(snapshot(' \n\t')), undefined);
  assert.equal(select(snapshot('\uD800')), undefined);
});

test('pending approvals, worker or workflow activity and uncertain native associations veto selection', () => {
  rejects([
    d => { d.runtimeRequests = [{ status: 'pending' }]; }, d => { d.subagents = [{ threadId: scope.threadId, status: 'running' }]; },
    d => { d.providerThreads[0].pendingBackgroundTasks.push({}); },
    d => { d.nodes.push({ kind: 'subagent', status: 'waiting' }); }, d => { d.nodes.push({ kind: 'tool_call', status: 'running' }); },
    d => { d.subagents = [{ threadId: scope.threadId, status: 'failed', remoteChild: { stoppedThere:false } }]; },
    d => { d.subagents = [{ threadId: scope.threadId, status: 'completed', workflow: { agents: [{ state: 'running' }] } }]; },
    d => { d.subagents = [{ threadId: scope.threadId, status: 'completed', completionDelivery: { state: 'claimed' } }]; },
    d => { d.subagents = [{ threadId: scope.threadId, status: 'completed', workflow: null }]; },
    d => { d.subagents = [{ threadId: scope.threadId, status: 'completed', completionDelivery: null }]; },
    d => { d.attempts[0].nativeThreadId = null; }, d => { d.attempts[0].reason = 'retry'; },
    d => { d.attempts[0].providerTurnId = 'mismatch'; }, d => { d.providerTurns[0].nativeTurnRef.strength = 'weak'; },
    d => { d.providerTurns[0].status = 'completed'; }, d => { d.providerTurns[0].promptDropped = true; },
    ...['runs', 'nodes', 'attempts', 'providerTurns', 'providerThreads', 'providerSessions', 'messages', 'visibleTurnItems']
      .map(key => d => { d[key].push({ ...d[key][0] }); }),
    ...['subagents', 'runtimeRequests', 'nodes', 'messages', 'providerTurns'].map(key => d => { delete d[key]; }),
  ]);
});

test('ordinary direct tool calls keep the preview stable while any other work withdraws it', () => {
  const data = snapshot();
  const before = select(data);
  const tool = { ...data.nodes[0], id:'tool', kind:'tool_call', parentNodeId:'node', countsForRun:true };
  data.nodes.push(tool);
  assert.equal(select(data).key, before.key);
  const nativeItemRef = { driver:'codex', strength:'strong', nativeId:'call_123' };
  const direct = { ...tool, countsForRun:false, providerTurnId:data.providerTurns[0].id, nativeItemRef };
  data.nodes[1] = direct;
  assert.equal(select(data).key, before.key);
  for (const patch of [{ providerTurnId:null }, { countsForRun:undefined }, { parentNodeId:'other' },
    { nativeItemRef:{ ...nativeItemRef, strength:'weak' } }, { nativeItemRef:{ ...nativeItemRef, driver:'other' } },
    { nativeItemRef:{ ...nativeItemRef, nativeId:'' } }]) {
    data.nodes[1] = { ...direct, ...patch };
    assert.equal(select(data), undefined);
  }
  for (const patch of [{ parentNodeId:'subagent' }, { rootNodeId:'other' }, { threadId:'other' },
    { providerTurnId:'wrong' }, { providerThreadId:'other' }, { runId:'earlier' }, { countsForRun:false }]) {
    data.nodes[1] = { ...tool, ...patch };
    assert.equal(select(data), undefined);
  }
});

test('stock run IDs with encoded colons must belong to the selected thread', async () => {
  const current = { ...scope, threadId:'thread:project:one' };
  for (const [value, valid] of [
    ['run:thread:thread%3Aproject%3Aone:ordinal:1', true],
    ['run:thread:thread%3Aproject%3Aother:ordinal:1', false],
    ['run:thread:thread%3Aproject%3Aone:ordinal:0', false],
    ['run:thread:thread%3Aproject%3Aone:ordinal:12%20', false],
    ['run:thread:thread:project:one:ordinal:1', false],
    ['run:thread:wrong:ordinal:1', false],
  ]) {
    const data = reviewProjection(current, messageText);
    data.checkpointScopes[0].runId = data.runs[0].id = data.nodes[0].runId = data.attempts[0].runId = data.messages[0].runId =
      data.visibleTurnItems[0].item.runId = value;
    const match = reviewSelection(current, data, { ...ui, activeRunId:value });
    assert.equal(Boolean(match),valid);
    if (valid) assert.ok((await match.command(15)).includes("-RunId '" + value + "'"));
  }
});

test('invalid shell identifiers cannot enter a command, even when all references agree', () => {
  for (const value of ['', '-Flag', 'bad%3Aid', "id';exit", 'id/name', 'id\n', 'id\u202e', 'a'.repeat(1025)]) {
    const data = snapshot();
    assert.equal(reviewSelection({ ...scope, environmentId: value }, data, ui), undefined);
    data.runs[0].userMessageId = data.messages[0].id = data.visibleTurnItems[0].item.messageId = value;
    assert.equal(select(data), undefined);
    const run = snapshot();
    run.checkpointScopes[0].runId = run.runs[0].id = run.nodes[0].runId = run.attempts[0].runId = run.messages[0].runId =
      run.visibleTurnItems[0].item.runId = value;
    assert.equal(reviewSelection(scope, run, { ...ui, activeRunId: value }), undefined);
  }
});
