import test from 'node:test';
import assert from 'node:assert/strict';
import { chatCheckpoint, checkpointDraft, checkpointHandoff } from '../integration/t3/ui/chatCheckpoints.ts';
import { isCheckpointAcknowledgement, matchesCheckpointDetail } from '../integration/t3/ui/checkpointDetail.ts';
import { continuityConflicts, continuityRequests } from '../integration/t3/ui/session.ts';
import { withCheckpoints } from '../integration/t3/chat-checkpoint.mjs';

const first = {
  version:1, intent:'Finish the import preview.', decisions:['Use one sheet.'],
  verification:['Totals match.'], open:['Check keyboard access.'], next:'Review focus order.',
};
const run = { threadId:'here', id:'current', ordinal:4, userMessageId:'message', providerThreadId:'codex', status:'completed' };
const row = (item = {}) => ({ visibility:'local', sourceThreadId:'here', item:{
  threadId:'here', id:'tool%2Ffrom%3Apeer', providerThreadId:'codex', runId:'current', parentItemId:null,
  type:'dynamic_tool', toolName:'askerdo.askerdo_checkpoint', status:'completed', input:first,
  output:{ note:'SECRET_VALUE' }, ...item,
} });
const select = (rows, runs = [run]) => chatCheckpoint(rows, runs, 'here', 'codex');

test('uses only the current provider, root and completed tool input, with a known local run', () => {
  for (const toolName of ['askerdo_checkpoint','askerdo.askerdo_checkpoint','mcp__askerdo__askerdo_checkpoint']) {
    const found = select([row({toolName})]);
    assert.deepEqual(found.note, first);
    assert.equal(found.turn,4);
    assert.doesNotMatch(JSON.stringify(found), /SECRET_VALUE/);
  }
  for (const invalid of [
    null, [], {}, {...row(),visibility:'shared'}, {...row(),sourceThreadId:'foreign'},
    row({id:'exposed value'}), row({threadId:'other'}), row({runId:null}), row({runId:'unknown'}),
    row({parentItemId:'child'}),row({parentItemId:undefined}),row({providerThreadId:'earlier'}),
    row({type:'assistant_message'}),row({status:'running'}),row({status:'failed'}),
    row({toolName:'mcp__other__askerdo_checkpoint'}),row({toolNonExecutionKind:'denied'}),
    row({output:{isError:true}}),row({input:{...first,extra:true}}),
  ]) assert.equal(select([invalid]),undefined);
  for (const change of [{threadId:'other'},{providerThreadId:'other'},{userMessageId:null},
    {status:'cancelled'},{status:'rolled_back'},{status:'unknown'},{status:'queued'},
    {ordinal:0},{delegatedTaskId:'child'}]) {
    assert.equal(select([row()],[{...run,...change}]),undefined, JSON.stringify(change));
  }
  assert.equal(select([row()],[]),undefined);
  assert.equal(select([row()],[run,run]),undefined);
  assert.equal(select([row(),row()]),undefined);
  assert.equal(select([row()],[{...run,status:'interrupted'}]).interrupted,true);
});

test('supersedes older proposals, treats a reset as a boundary even when its message was not loaded', () => {
  const latest = row({id:'second',input:{...first,intent:'Change import order.'}});
  const replacement = row({id:'second',input:{...first,intent:'Keep original order.'}});
  const current = select([row(), latest]);
  assert.equal(current.note.intent,latest.item.input.intent);
  assert.notEqual(select([row(),replacement]).revision,current.revision);
  assert.equal(select([row(), latest, row({id:'bad',input:{...first,next:'token: do-not-display'}})]),undefined);
  const reset = row({type:'user_message',id:'clear',createdBy:'user',freshContext:true,providerThreadId:null});
  assert.equal(select([row(),reset]), undefined);
  assert.deepEqual(select([row(),reset,latest]).note, latest.item.input);
  const boundary = {...run,id:'new',ordinal:5,freshContext:true};
  assert.equal(select([row()],[run,boundary]),undefined);
  assert.deepEqual(select([row()],[run,{...boundary,status:'rolled_back'}]).note,first);
});

test('qualifies freshness with observed events only, and invalidates the previous open preview', () => {
  const user = row({type:'user_message',id:'user',createdBy:'user',providerThreadId:null});
  const reset = row({type:'compaction',id:'reset'});
  const other = row({type:'compaction',id:'else',providerThreadId:'earlier'});
  const failed = row({type:'compaction',id:'failed',status:'failed'});
  const after = select([row(), user,user,reset,reset,other,failed, row({...user.item,id:'agent',senderThreadId:'other'})]);
  assert.equal(after.laterMessages,1);
  assert.equal(after.compactions,1);
  assert.notEqual(after.revision,select([row()]).revision);
  assert.equal(select([user,reset,row()]).laterMessages,0);
});

test('the draft is visibly attributed history and collides with other pending continuity drafts', () => {
  const text=checkpointDraft(first);
  assert.equal(text.split('\n').filter(line=>line.startsWith('> ')).length,5);
  for(const value of [first.intent,...first.decisions,...first.verification,...first.open,first.next])
    assert.ok(text.includes('\n> '+value));
  assert.match(text,/Model-written history/);
  assert.doesNotMatch(text,/tool%2F|SECRET|codex/);
  assert.ok(continuityConflicts.some(part => text.includes(part)));
  assert.match(continuityRequests.Checkpoint,/askerdo_checkpoint/);
  assert.doesNotMatch(checkpointDraft({...first,verification:[],open:[]}),/Reported checks|Open items/);
  assert.throws(()=>checkpointDraft({...first,next:'.\n/clear'}),/unavailable/);
});

// The real tool reply, so a wording change in the server breaks the UI check.
const toolReply = async args => (await withCheckpoints(async () => ({ result: { tools: [] } }))(
  { jsonrpc:'2.0', id:1, method:'tools/call', params:{ name:'askerdo_checkpoint', arguments:args } })).result;

test('the real tool reply is the acknowledgement as an ACP result and as Codex content', async () => {
  const valid = await toolReply(first);
  assert.equal(isCheckpointAcknowledgement(valid), true);
  assert.equal(isCheckpointAcknowledgement(valid.content), true);
  const rejected = await toolReply({ ...first, extra:true });
  assert.equal(isCheckpointAcknowledgement(rejected), false);
  assert.equal(isCheckpointAcknowledgement(rejected.content), false);
});

test('a full T3 row names one exact item that only the same note and success match', async () => {
  const ack = await toolReply(first);
  const note = { ...first, decisions:['Use one sheet.','Keep the header.'] };
  const full = (item = {}) => ({ ...row({ input:note, nodeId:'node', providerTurnId:'turn', ordinal:7,
    nativeItemRef:{ driver:'acp', nativeId:'call', strength:'weak', fingerprint:'print', ordinal:2 },
    updatedAt:'2026-12-01T10:00:00.000Z', completedAt:'2026-12-01T10:00:00.000Z', ...item }),
    sourceItemId:'tool%2Ffrom%3Apeer', position:3 });
  const fullRun = { ...run, providerInstanceId:'instance', rootNodeId:null };
  const quiet = full({ outputOmitted:true });
  delete quiet.item.output;
  const detail = select([quiet], [fullRun]).detail;
  assert.deepEqual(Object.keys(detail).sort(), ['itemId','revision','threadId']);
  assert.equal(detail.itemId, 'tool%2Ffrom%3Apeer');
  assert.deepEqual(select([full({ output:ack })], [fullRun]).detail, detail);
  for (const partial of [[row()], [row({ output:ack })], [full({ output:ack })]])
    assert.equal(select(partial, partial[0].sourceItemId ? [run] : [fullRun]).detail, undefined);
  assert.equal(select([full({ output:{ note:'SECRET_VALUE' } })], [fullRun]).detail, undefined);

  const bare = (item = {}) => full({ output:ack, ...item }).item;
  const reordered = Object.fromEntries(Object.entries(note).reverse());
  for (const item of [bare(), bare({ output:ack.content }), bare({ input:reordered }),
    bare({ updatedAt:{ epochMilliseconds:Date.parse('2026-12-01T10:00:00Z') }, completedAt:new Date('2026-12-01T10:00:00Z') })])
    assert.equal(matchesCheckpointDetail(detail, item), true);
  const rejected = await toolReply({ ...first, extra:true });
  for (const item of [bare({ input:{ ...note, next:'Review tab order.' } }),
    bare({ input:{ ...note, decisions:[...note.decisions].reverse() } }),
    bare({ updatedAt:'2026-12-01T10:00:01.000Z' }),
    bare({ updatedAt:{ epochMilliseconds:Number.MAX_SAFE_INTEGER } }),
    bare({ completedAt:{ epochMilliseconds:8_640_000_000_000_001 } }),
    bare({ updatedAt:{ epochMillis:Date.parse('2026-12-01T10:00:00Z') } }),
    bare({ nativeItemRef:{ ...quiet.item.nativeItemRef, nativeId:'other' } }),
    bare({ output:undefined, outputOmitted:true }), bare({ outputOmitted:true }), bare({ output:{ ...ack, isError:true } }),
    bare({ output:rejected }), bare({ id:'other' })])
    assert.equal(matchesCheckpointDetail(detail, item), false);
});

test('the handoff form takes a checkpoint whole or refuses it, never cutting a line or dropping a list', () => {
  const filled = checkpointHandoff(first, true);
  assert.deepEqual(filled, { state:first.intent, focus:first.next,
    context:'Decided: Use one sheet.\nChecked: Totals match.\nOpen: Check keyboard access.' });
  assert.equal(typeof checkpointHandoff(first, false), 'string');
  assert.deepEqual(checkpointHandoff({...first, decisions:[], verification:[], open:[]}, false),
    { state:first.intent, focus:first.next, context:'' });
  // 320 code points fit the tool but not the form's 400 UTF-16 units.
  assert.equal(typeof checkpointHandoff({...first, next:'\u{1F600}'.repeat(210)}, true), 'string');
  assert.equal(typeof checkpointHandoff({...first, extra:true}, true), 'string');
});
