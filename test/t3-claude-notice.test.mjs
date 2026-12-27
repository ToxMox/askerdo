import assert from 'node:assert/strict';
import test from 'node:test';
import { stepReports } from '../lib/step-reports.mjs';
import { delegateGuard } from '../lib/delegate-guard.mjs';
import { blockOf } from '../server/rules-block.mjs';
import { rulesBlock } from '../server/verbs/profile-rules.mjs';
import { ownerRules } from '../integration/t3/owner-rules.mjs';

test('a T3 Claude delegate gives one tool its own reminder while other sessions and disabled guards stay quiet', async () => {
  for (const id of [undefined, '', 'thread:root', 'thread:delegated-task:']) assert.equal(delegateGuard(id), undefined);
  const a = delegateGuard('thread:delegated-task:command%3Amcp%3Aa');
  const b = delegateGuard('thread:delegated-task:command%3Amcp%3Ab');
  const policy = () => ({ on:true, soft:4000, hard:8000, remind:1000 });
  const report = a.start();
  const calls = [a.capture()(policy), a.capture()(policy)];
  b.start()({ input_tokens:50 });
  report({ input_tokens:3000, cache_read_input_tokens:1500 });
  assert.equal((await Promise.all(calls)).filter(Boolean).length, 1);
  assert.equal(await b.capture()(policy), undefined);
  a.start()({ input_tokens:4800 });
  assert.equal(await a.capture()(policy), undefined);
  a.start()({ input_tokens:8000 });
  assert.equal(await a.capture()(() => ({ ...policy(), on:false })), undefined);
  const old = a.capture();
  a.end();
  assert.equal(await old(policy), undefined);
  a.start()({ input_tokens:4500 });
  assert.ok(await a.capture()(policy));

  const stop = () => a.handback({ background_tasks:[{ id:'own', status:'running' }] }, async () => false);
  a.background('own');
  const late = stop();
  a.end();
  a.background('own');
  assert.equal(await late, '');
  assert.equal((await Promise.all([stop(), stop()])).filter(Boolean).length, 1);
});

test('a T3 Claude delegate takes the worker rules for its stock role, never the session lines', () => {
  const rows = [{ text:'Session only', source:'s', for:'session' }, { text:'Every worker', source:'w' },
    { text:'Reviewers read seams', source:'r', role:'review' }, { text:'Testers stay quick', source:'t', role:'test' }];
  const r = { record:'D:/p', inject:true, rows, session:blockOf('D:/p', rows, 'this session'),
    agents:blockOf('D:/p', rows.filter(x => !x.for && !x.role), 'its agents') };
  const brief = (text, rules = r) => { const g = delegateGuard('thread:delegated-task:x'); g.brief(text); g.brief('later'); return g.rules(rules); };
  const review = brief('[T3 Code: the agent in T3 thread "t" sent this message, not the user.]\n\nAct as the review sub-agent for this task.\n\nCheck it.');
  assert.match(review, /Every worker/);
  assert.match(review, /Reviewers read seams/);
  assert.doesNotMatch(review, /Session only|Testers/);
  const plain = brief('Check it. Act as the review sub-agent for this task.\n\n');
  assert.match(plain, /Every worker/);
  assert.doesNotMatch(plain, /Session only|Reviewers/);
  assert.equal(brief('Act as the test sub-agent for this task.\n\nGo.', { ...r, inject:false }), '');
  // Read by its thread, its task's rules are resolved already.
  assert.equal(brief('Go.', { ...r, agent:true, text:r.agents.text }), r.agents.text);
});

test('a T3 Claude delegate takes its paired owner brief without repeating the worker rules it holds', async () => {
  const s = (value) => ({ value, profile:'fixture', record:'default' });
  const eff = { record:'D:/p', settings:{ 'tests.policy':s('off'), 'tests.pinWording':s(true), 'dispatch.stateNote':s(true),
    'dispatch.outputRule':s(true), 'agent.soft':s(400000), 'agent.on':s(true), 'dispatch.inject':s(true) },
    lines:[{ slug:'w', text:'Every worker', ...s() }, { slug:'r', text:'Reviewers read seams', role:'review', ...s() }] };
  const paired = ownerRules(eff, 'TR-1', 'worker:implementation', [{ text:'T-5 (thing)\nIntent: do it', labels:['review'] }],
    [{ task:'T-5', runs:[] }]).text;
  // a worker keeps its task current from its shell, in a form every provider's shell opens.
  assert.match(paired, /node "\$HOME\/\.claude\/askerdo\/cli\.mjs" task update T-5 --check-done/);
  const role = 'Act as the implementation sub-agent for this task.\n\nGo.';
  const g = delegateGuard('thread:delegated-task:x');
  g.brief(role);
  assert.match(g.rules(rulesBlock(eff)), /Every worker/);
  let reads = 0, release;
  const read = (thread) => { reads++; assert.equal(thread, 'thread:delegated-task:x'); return new Promise(ok => { release = ok; }); };
  const pending = g.assignment(read);
  assert.equal(await g.assignment(read), '');
  release(paired);
  const told = await pending;
  assert.equal(reads, 1);
  assert.ok(told.includes('TR-1') && told.includes('Reviewers read seams'));
  assert.doesNotMatch(told, /Every worker|Final response/);
  assert.ok(told.endsWith(paired.slice(paired.indexOf('What each task'))));
  assert.equal(await g.assignment(async () => undefined), '');
  assert.equal(await g.assignment(async () => 'Also T-6.'), 'Also T-6.');
  const fresh = delegateGuard('thread:delegated-task:y');
  fresh.brief(role);
  assert.equal(await fresh.assignment(async () => paired), paired);
  const carried = delegateGuard('thread:delegated-task:z');
  carried.brief('Go.\n\n' + paired);
  assert.equal(await carried.assignment(() => assert.fail('read')), '');
  carried.brief('Check the next assignment.');
  assert.equal(await carried.assignment(async () => 'Follow-up task.'), 'Follow-up task.');
});

test('a quick tool waits for its step only, including when another worker ends first', async () => {
  const reports = stepReports();
  assert.equal(reports.capture('A'), undefined);
  const first = reports.start('A');
  const second = reports.start('B');
  const pending = reports.capture('A');
  let released = false;
  const done = pending().then(ok => { released = ok; });
  second(true);
  await Promise.resolve();
  assert.equal(released, false);
  first(true);
  await done;
  assert.equal(released, true);
  assert.equal(reports.capture('A'), undefined);
  assert.equal(await pending(), true);
});

test('aborted, superseded, and slow reports cannot block later work', async () => {
  for (const limit of [0, -1, 0.5, 251]) assert.throws(() => stepReports(limit));
  const reports = stepReports(5);
  const old = reports.start(undefined);
  const wait = reports.capture(undefined);
  const current = reports.start(undefined);
  old(true);
  assert.equal(await wait(), false);
  const result = reports.capture(undefined)();
  current(false);
  assert.equal(await result, false);
  const late = reports.start('A');
  const sibling = reports.capture('A');
  const sibling2 = reports.capture('A');
  assert.equal(sibling(), sibling2());
  assert.equal(await sibling(), false);
  late(true);
  assert.equal(reports.capture('A'), undefined);
  assert.equal(await sibling2(), false);
  const next = reports.start('A');
  const nextRead = reports.capture('A');
  next(true);
  assert.equal(await nextRead(), true);
});
