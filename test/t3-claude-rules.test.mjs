import assert from 'node:assert/strict';
import { refusalAdvice } from '../integration/t3/owner-rules.mjs';
import test from 'node:test';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { openCompanion } from '../integration/t3/companion.mjs';
import { companionBoard } from '../integration/t3/companion-replies.mjs';
import { sessionFor } from '../integration/t3/identity.mjs';
import { runNode } from './helpers/run-node.mjs';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';

const root = resolve(import.meta.dirname, '..');

// Synthetic T3 rows. The companion, board and the reader's process are the real ones.
async function lab(t) {
  const home = tempDir('askerdo-t3-'), project = join(home, 'project');
  mkdirSync(project);
  const board = await startBoard();
  const env = { ASKERDO_BOARD_URL:board.url, ASKERDO_BOARD_TOKEN:board.token };
  const call = (verb, input, actor) => boardCall(verb, input, { ...actor, env, direct:true });
  const leg = { id:'leg', driver:'claudeAgent', providerInstanceId:'claudeAgent', appThreadId:'root', ownerNodeId:null,
    providerSessionId:'s', status:'active', nativeThreadRef:{ strength:'strong', driver:'claudeAgent', nativeId:'native' } };
  const data = { thread:{ id:'root', projectId:'proj', providerInstanceId:'claudeAgent', activeProviderThreadId:'leg',
    lineage:{ rootThreadId:'root', parentThreadId:null, relationshipToParent:null }, forkedFrom:null, worktreePath:null,
    deletedAt:null, archivedAt:null }, providerThreads:[leg],
    providerSessions:[{ id:'s', driver:'claudeAgent', providerInstanceId:'claudeAgent', cwd:project, status:'running' }] };
  const readOwner = Object.assign(async () => ({ ...data, events:[] }), { reset:async () => ({ ...data }) });
  const selection = { environmentId:'lab', threadId:'root' };
  const session = sessionFor({ ...selection, board:companionBoard(board.url), projectId:'proj', cwd:project });
  const ws = await call('createRecord', { kind:'workstream', name:'Examples', description:'Synthetic' });
  const { key:track } = await call('newTrack', { workstream:ws.id, name:'Rules', session }, { session });
  const { leaseSeq } = await call('trackView', { track, leaseSequence:true });
  const directory = join(home, '.askerdo', 't3');
  mkdirSync(join(home, '.askerdo'), { mode:0o700 });
  const host = await openCompanion({ directory, selection, read:async () => data, readOwner, track, leaseSeq, boardOrigin:board.url,
    call });
  t.after(async () => { await host.close(); await board.close(); board.db.close(); dropTempDir(home); });
  return { call, data, home, leg, project, track };
}

test('a paired Claude owner reads its track rules for its own session, never after the lease moves', async t => {
  const { call, home, project, track } = await lab(t);
  const holder = (await call('trackView', { track, leaseSequence:true })).holder.session;
  await call('profileDefine', { name:'paired', set:['dispatch.stateNote=off'] }, { session:holder });
  await call('profileRule', { name:'paired', op:'add', slug:'owner-line', text:'Paired owner line.', for:'session' }, { session:holder });
  await call('profileAdd', { record:track, name:'paired' }, { session:holder });
  const rules = async (native, thread = 'root', at = { home, project }) => {
    const { stdout } = await runNode([join(root, 'integration/t3/claude-brief.mjs')], { cwd:at.project,
      env:{ HOME:at.home, USERPROFILE:at.home, SystemRoot:process.env.SystemRoot },
      input:JSON.stringify({ thread, session:native, cwd:at.project, parent:true, rules:true }) });
    return stdout ? JSON.parse(stdout).block : undefined;
  };
  const mine = await rules('native');
  assert.match(mine.session.text, /Paired owner line/);
  assert.equal(mine.values['dispatch.stateNote'], false);
  assert.doesNotMatch(mine.agents.text, /Paired owner line/);
  // The owner gets the refusal advice once, as Codex and Antigravity do; its workers never.
  const told = text => text.split(refusalAdvice).length - 1;
  assert.deepEqual([told(mine.session.text), told(mine.agents.text)], [1, 0]);
  assert.equal(told((await rules('native')).session.text), 1);
  // Another session, a delegate, another thread: nothing.
  for (const [native, thread] of [['other', 'root'], ['native', 'thread:delegated-task:local%3Aa'], ['native', 'sibling']])
    assert.equal(await rules(native, thread), undefined);
  // A setting changed on the track reaches the next read.
  await call('profileDefine', { name:'paired', set:['dispatch.stateNote=on'] }, { session:holder });
  assert.equal((await rules('native')).values['dispatch.stateNote'], true);
  // Another session takes the track. The pairing reads nothing from then on.
  await call('releaseLease', { track, session:holder }, { session:holder });
  await call('acquireLease', { track, session:'other' }, { session:'other' });
  assert.equal(await rules('native'), undefined);
  // On a second pairing, T3 replaces the chat's native session: neither one reads.
  const next = await lab(t);
  assert.ok((await rules('native', 'root', next)).text);
  next.data.providerThreads[0] = { ...next.leg, nativeThreadRef:{ ...next.leg.nativeThreadRef, nativeId:'next' } };
  for (const native of ['native', 'next']) assert.equal(await rules(native, 'root', next), undefined);
});
