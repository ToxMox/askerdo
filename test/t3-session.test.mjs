import assert from 'node:assert/strict';
import test from 'node:test';
import { agentRequestLabel, agentRoster, activityHistory, workCount, planSignal, contextReading, handoffReading,
  continuityRequests, continuityConflicts, cutoffFromNow, handoffReservation } from '../integration/t3/ui/session.ts';
import { createHash } from 'node:crypto';
import { activeStep, agentList, foldCrews, groupAgents, splitAgents, withAway } from '../integration/t3/ui/agents.ts';
import { linkedCommits, linkedCommitLimit } from '../integration/t3/ui/linkedCommits.ts';

test('a child request can outlive its run and takes no extra agent, task or question slot', () => {
  const current = { runId:'mine', status:'completed' };
  const plan = { runId:'mine', status:'active', steps:[{status:'pending'}] };
  const input = { current, plan, settled:true, working:false, background:false, approvals:0, inputs:0 };
  const activity = activityHistory([], 'mine', [], false, current,
    [{ taskId:'PRIVATE', kind:'subagent', needsUserAction:true }]);
  assert.equal(activity.pending, undefined);
  const check = signal => handoffReading({ signal, activity, agents:0 }, false, 0);
  const clear = planSignal(input);
  assert.equal(check(clear).reason, 'unfinished');
  for (const [childRequest, label] of [['approval','Agent needs approval'], ['user_input','Agent needs input']]) {
    const signal = planSignal({...input, childRequest});
    assert.equal(agentRequestLabel(signal), label);
    assert.deepEqual(signal, { ...clear, childRequest, unfinished:false });
    const read = check(signal);
    assert.equal(read.reason, 'agent');
    assert.equal(read.needsInput, true);
    assert.equal(read.running, false);
    assert.equal(read.workers, 0);
    assert.equal(read.background, 0);
    assert.equal(handoffReading({ signal }, false, 1).reason, 'agent');
    for (const parent of [{inputs:1}, {approvals:1,inputs:1}]) {
      const both = planSignal({...input, ...parent, childRequest, background:true});
      assert.equal(both.waiting, parent.approvals ? 'approval' : 'input');
      assert.equal(check(both).reason, 'input');
      assert.equal(check(both).running, true);
      assert.equal(agentRequestLabel(both), label);
    }
    const pending = {commands:0,monitors:1,other:0,awaited:0,needsAction:1};
    const mixed = handoffReading({signal,activity:{...activity,pending}},false,0);
    assert.equal(mixed.reason, 'input');
    assert.equal(mixed.background,1);
  }
  for (const childRequest of [null, undefined, 'waiting', 'auth_refresh', {text:'PRIVATE'}]) {
    const signal = planSignal({...input,childRequest});
    assert.deepEqual(signal, clear);
    assert.equal(agentRequestLabel(signal), null);
  }
  const waiting = handoffReading({signal:clear,activity,roster:{active:1,groups:[{status:'waiting',count:1}]}},false,0);
  assert.equal(waiting.reason,'working');
  assert.equal(waiting.needsInput,false);
});

test('handoff review distinguishes idle, uncertain, failed and unfinished from genuinely active sessions', () => {
  const signal = { previous:false, unfinished:true, open:2, waiting:null, background:false };
  const run = { status:'completed', work:{commands:2,edits:1,tools:0}, issues:0, compactions:1, settling:false };
  const activity = { run, partial:true };
  const check = (extra = {}, active = false, blocking = 0) =>
    handoffReading({ signal, activity, agents:0, working:false, ...extra }, active, blocking);
  assert.equal(check().reason, 'unfinished');
  assert.equal(check().partial, true);
  assert.equal(check({ signal:{ ...signal, unfinished:false } }).reason, 'quiet');
  assert.equal(check({ signal:{ ...signal, previous:true } }).reason, 'quiet');
  assert.equal(check({}, false, 1).reason, 'questions');
  assert.equal(check({ agents:null }).reason, 'unknown');
  assert.equal(check({ signal:undefined }).reason, 'unknown');
  assert.equal(check({ activity:{partial:true} }).reason, 'unknown');
  for (const status of ['failed','cancelled','interrupted'])
    assert.equal(check({ activity:{run:{ ...run,status }} }).reason, 'stopped');
  for (const status of ['queued','starting','preparing','running','waiting'])
    assert.equal(check({ activity:{run:{ ...run,status }} }).reason, 'working');
  for (const extra of [{working:true},{agents:2},{roster:{active:2}},{signal:{...signal,background:true}},
    {activity:{run:{...run,settling:true}}}])
    assert.equal(check(extra).reason, 'working');
  const pending = {commands:2,monitors:1,other:0,needsAction:0,awaited:2};
  assert.equal(check({activity:{pending,run}}).background, 3);
  assert.equal(check({activity:{pending,run}}).reason, 'working');
  assert.equal(check({activity:{pending:{...pending,needsAction:1},run}}).reason, 'input');
  assert.equal(check({}, true).reason, 'working');
  assert.equal(check({compacting:true}).reason, 'compacting');
  for (const waiting of ['approval', 'input']) {
    const reading = check({working:true, signal:{ ...signal, waiting }});
    assert.equal(reading.needsInput, true);
    assert.equal(reading.reason, 'input');
  }
  assert.ok(continuityRequests.Handoff.includes('approval'));
  assert.ok(continuityRequests.Checkpoint.includes('continue'));
  assert.ok(continuityRequests.Continue.includes('permission'));
  for (const request of Object.values(continuityRequests)) assert.doesNotMatch(request, /PRIVATE|https?:|Bearer/);
});

test('a reservation is explicit, sequential, bounded and separate from an ordinary handoff', () => {
  const now = Date.UTC(2024, 0, 1);
  const original = continuityRequests.Handoff;
  assert.match(original, /Leave any transfer of ownership or new thread for my approval\.$/);
  for (const count of [1, 2, 3]) {
    const { request, error, zone, deadline } = handoffReservation(count, '2024-06-15T17:00', now);
    assert.equal(error, null);
    assert.ok(request.startsWith('Reserve up to ' + count + ' new, empty T3 ' +
      (count === 1 ? 'thread' : 'threads') + ' for this request.'));
    assert.ok(request.includes((count + 1) + ' threads in all including this one.'));
    assert.ok(request.includes('2024-06-15 17:00 ' + zone + ' (' + new Date(deadline).toISOString().replace('.000Z','Z') + ')'));
    assert.match(request, /only at the outset.*Never add replacements.*Leave unused threads empty and intact/);
    assert.match(request, /One shared cutoff.*Check before reserving and before each start.*start nothing new.*settle safely/);
    assert.match(request, /recover the original reservations\. Never repeat the batch/);
    assert.match(request, /Check for an unsent draft.*rejects a used thread or changed checkout/);
    assert.match(request, /leave the handoff waiting\. Never substitute a normal message/);
    assert.match(request, /Continue the authorized work unattended/);
    assert.match(request, /anything independent of a pending decision/);
    assert.match(request, /Only one thread may own the track.*verify the correct track, owner and results/);
    assert.match(request, /verify a clean checkpoint.*remaining limits.*Only then may you start the next reserved thread.*Confirm the new owner/);
    assert.match(request, /Compaction uses no handoffs. The last thread may keep working until the cutoff/);
    assert.match(request, /another handoff is needed with no reservation left, save the checkpoint and stop/);
    assert.match(request, /done, paused, blocked.*shared cutoff.*All other approvals still apply/);
    assert.doesNotMatch(request, /PRIVATE|https?:|Bearer|TR-\d|permission to access|no parallel work|subagents/i);
  }
  assert.equal(continuityRequests.Handoff, original);
});

test('cutoff shortcuts set a single local minute without extending a shared allowance', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const now = new Date('2027-06-15T21:12:59.999').getTime();
    for (const [hours, expected] of [[2, '2027-06-15T23:12'], [4, '2027-06-16T01:12'], [8, '2027-06-16T05:12']]) {
      const selected = cutoffFromNow(hours, now);
      assert.equal(selected, expected);
      const original = handoffReservation(1, selected, now);
      assert.ok(original.deadline <= now + hours * 3_600_000);
      assert.equal(handoffReservation(3, selected, now + 70_000, original.zone).deadline, original.deadline);
    }
    const beforeSpring = new Date('2024-03-10T00:30').getTime();
    assert.equal(cutoffFromNow(2, beforeSpring), '2024-03-10T03:30');
    const beforeFall = new Date('2024-11-03T00:30').getTime();
    const repeated = handoffReservation(1, cutoffFromNow(2, beforeFall), beforeFall);
    assert.match(repeated.error, /occurs twice/);
    assert.equal(repeated.request, null);
    for (const hours of [-1, 0, 1, 2.5, NaN, Infinity]) assert.equal(cutoffFromNow(hours, now), '');
    assert.equal(cutoffFromNow(4, NaN), '');
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('reservation drafts fail closed on invalid counts, malformed local input and expired cutoffs', () => {
  const date = '2024-06-15T17:00';
  const at = new Date(date).getTime();
  const invalid = (...args) => {
    const result = handoffReservation(...args);
    assert.ok(result.error);
    assert.equal(result.request, null);
    assert.equal(result.deadline, null);
  };
  for (const n of [0, -1, 1.5, 4, Infinity, NaN, '2', null]) invalid(n, date, at - 1);
  for (const text of ['', null, {}, '2024-02-30T17:00', '2024-01-01T24:00', '2024-13-01T17:00',
    date + ':01', date + 'Z', date + '-05:00', date + '\nPRIVATE']) invalid(1, text, 0);
  for (const now of [at, at + 1, NaN, Infinity]) invalid(1, date, now);
  assert.equal(handoffReservation(1, date, at - 1).deadline, at);
});

test('a local cutoff has one exact instant across daylight saving gaps, repeats and half-hour shifts', () => {
  const previous = process.env.TZ;
  const at = local => handoffReservation(3, local, Date.UTC(2024, 0, 1));
  try {
    process.env.TZ = 'America/New_York';
    assert.match(at('2024-03-10T02:15').error, /does not exist/);
    assert.match(at('2024-11-03T01:30').error, /occurs twice/);
    assert.match(at('2024-03-10T03:00').request, /03:00 America\/New_York \(2024-03-10T07:00:00Z\)/);
    assert.match(at('2024-11-03T02:00').request, /02:00 America\/New_York \(2024-11-03T07:00:00Z\)/);
    const intent = at('2024-06-15T17:00');
    process.env.TZ = 'America/Chicago';
    const moved = handoffReservation(3, '2024-06-15T17:00', intent.deadline, intent.zone);
    assert.equal(moved.request, null);
    assert.match(moved.error, /zone changed/);
    assert.ok(at('2024-06-15T17:00').deadline > intent.deadline);
    process.env.TZ = 'Australia/Lord_Howe';
    assert.match(at('2024-04-07T01:45').error, /occurs twice/);
    assert.match(at('2024-10-06T02:15').error, /does not exist/);
    assert.equal(at('2024-10-06T02:30').deadline, Date.UTC(2024, 9, 5, 15, 30));
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('composer guards recognize different counts and cutoffs, partial edits and ordinary handoff conflicts', () => {
  const conflicts = draft => continuityConflicts.some(marker => draft.includes(marker));
  assert.equal(conflicts('Keep my draft. Reserve up to 3 places. Omit secrets.'), false);
  for (const request of Object.values(continuityRequests)) {
    assert.ok(conflicts(request));
    assert.ok(conflicts(request.slice(request.indexOf('. ') + 2)));
    assert.ok(conflicts(request.slice(0, request.lastIndexOf('. '))));
  }
  for (const count of [1, 2, 3]) {
    const { request } = handoffReservation(count, '2024-06-15T17:00', 0);
    assert.ok(conflicts('Keep my draft\n\n' + request));
    for (const part of request.split('\n\n').slice(0, 3)) assert.ok(conflicts(part));
    assert.ok(conflicts(request.replace(/^Reserve[^.]+\./, 'Please reserve two.').replace(/Stop by [^.]+\./, 'Stop earlier.')));
  }
});

test('all context meters distinguish provider estimates, displayed rounding and missing capacity', () => {
  const data = { usedTokens: 360000, maxTokens: 1000000, autoCompactThreshold: 400000 };
  assert.deepEqual(contextReading(data), { pct: 36, warn: true, gap: 40000, target: 400000, capacity: 1000000 });
  assert.equal(contextReading({ ...data, usedTokens: 359999 }).warn, false);
  assert.equal(contextReading({ usedTokens: 8499, maxTokens: 10000 }).warn, false);
  assert.equal(contextReading({ usedTokens: 8500, maxTokens: 10000 }).warn, true);
  assert.equal(contextReading({ usedTokens: 100, maxTokens: 0 }).pct, null);
  assert.equal(contextReading({ usedTokens: 100, autoCompactThreshold: 90 }).gap, -10);
  assert.equal(contextReading({ usedTokens: 0 }, true).warn, true);
  assert.deepEqual(contextReading(null), { pct: null, warn: false, gap: null, target: null, capacity: null });
});

test('the visible T3 roster retains live and total counts, shows active first and never falls back to prompts', () => {
  const row = (status, sortTimeMs, subagent, childShell = null) => ({
    active: status === 'running', status, sortTimeMs, subagent, childShell,
    rawSubagent: { prompt: 'PRIVATE' }, key: 'PRIVATE', stopTarget: 'PRIVATE',
  });
  const overview = {
    totalCount: 6, liveCount: 2,
    rows: [
      row('idle', 1, { title: 'Old' }), row('completed', 2, { title: 'Old' }),
      row('idle', 4, { prompt: 'PRIVATE', result: 'PRIVATE' }),
      row('completed', 9, null, { title: 'Finished review', modelSelection: { model: 'Mini' } }),
      row('running', 3, { title: '  Check labels ', model: 'Astra' }),
    ],
    workflowMemberDescendants: new Map([['PRIVATE', [row('running', 1, { title: 'Child' })]]]),
  };
  const roster = agentRoster(overview, '2 working · 2 done · 2 idle');
  assert.equal(roster.total, 6);
  assert.equal(roster.active, 2);
  assert.deepEqual(roster.recent.map(a => a.title), ['Check labels', 'Child', 'Finished review', 'Agent']);
  assert.equal(roster.recent[2].model, 'Mini');
  assert.deepEqual(roster.additional.map(a => a.status), ['completed']);
  assert.doesNotMatch(JSON.stringify(roster), /PRIVATE/);
  assert.equal(agentRoster({ ...overview, totalCount: 0 }, ''), undefined);
});

test('the roster prefers a safe executed model and falls back to requested or shell metadata', () => {
  function read(executedModel, model='Requested', shell='Shell') {
    const row = { status:'completed', active:false, sortTimeMs:1, subagent:{ executedModel, model, prompt:'PRIVATE' },
      childShell:{ title:'Review', modelSelection:{model:shell} } };
    const roster = agentRoster({totalCount:1, liveCount:0, rows:[row], workflowMemberDescendants:new Map()}, 'Done');
    assert.doesNotMatch(JSON.stringify(roster), /PRIVATE/);
    return roster.recent[0].model;
  }
  assert.equal(read('  openai/gpt-6.3-astra  '), 'openai/gpt-6.3-astra');
  assert.equal(read('Claude 4.6 (Fast)'), 'Claude 4.6 (Fast)');
  for (const value of [undefined, null, '', '  ', 'a'.repeat(101), 'https://example.org/PRIVATE', 'C:/PRIVATE',
    '/PRIVATE', 'Bearer PRIVATE', 'x\nPRIVATE', 'model\u202ePRIVATE', {content:'PRIVATE'}]) assert.equal(read(value), 'Requested');
  assert.equal(read(undefined, '  '), 'Shell');
  assert.equal(read(undefined, null, null), null);
});

test('linked workers differ by machine and provider, with a plain Remote fallback and no raw ids', () => {
  const ids = { environmentId:'PRIVATE_ENV', threadId:'PRIVATE_THREAD', runId:'PRIVATE_RUN', title:'PRIVATE title' };
  const worker = (remoteChild, driver = 'codex', more = {}) => ({ status:'running', active:true, sortTimeMs:1, childShell:null,
    subagent:{ id:'PRIVATE_AGENT', threadId:'PRIVATE_PARENT', origin:'app_owned', title:'Review labels', model:'Astra',
      driver, remoteChild, ...more } });
  const read = (...rows) => {
    const roster = agentRoster({ rows, totalCount:rows.length, liveCount:rows.length, workflowMemberDescendants:new Map() }, 'Running');
    assert.doesNotMatch(JSON.stringify(roster), /PRIVATE/);
    return [...roster.recent, ...roster.additional ?? []];
  };
  const [first, second] = read(worker({...ids, label:' Studio '}), worker({...ids, label:'Build box'}, 'claudeAgent'));
  assert.deepEqual([first.source, first.machine, first.provider, first.model], ['Remote','Studio','Codex','Astra']);
  const { machine, provider, ...rest } = second;
  assert.deepEqual([machine, provider], ['Build box','Claude']);
  assert.deepEqual(rest, (({ machine, provider, ...same }) => same)(first));
  for (const label of [undefined, null, 7, '', '  ', 'PRIVATE_ENV', 'PRIVATE_THREAD', 'PRIVATE_RUN', 'PRIVATE_AGENT',
    '01234567-89ab-cdef-0123-456789abcdef', 'https://example.org/PRIVATE', 'Studio\u202ePRIVATE']) {
    const [row] = read(worker({...ids, label}, undefined, {driver:undefined}));
    assert.equal(row.source, 'Remote');
    assert.ok(!('machine' in row) && !('provider' in row));
  }
  for (const driver of ['', 'PRIVATE_DRIVER', 'constructor'])
    assert.equal(read(worker({label:'Studio'}, driver))[0].provider, undefined);
  assert.equal(read(worker({label:'Studio'.repeat(15)}))[0].machine.length, 40);
  assert.equal(read(worker(ids, 'codex', {title:'PRIVATE_THREAD'}))[0].title, 'Agent');
  // A local worker keeps its line as it was.
  const [local] = read(worker(undefined));
  assert.equal(local.source, 'T3');
  assert.ok(!('machine' in local) && !('provider' in local));

  // Only a complete T3 dispatch can be matched to its task, and never from the serialized roster.
  const parent = 'PRIVATE_PARENT', label = 'Studio';
  const linked = (remote = {}, more = {}, row = {}) => ({
    ...worker({...ids, label, ...remote}, 'codex', {createdBy:'agent', childThreadId:null, ...more}), ...row });
  const matched = (rows, threadId = parent) => {
    const roster = agentRoster({ rows, totalCount:rows.length, liveCount:rows.length, workflowMemberDescendants:new Map() },
      'Running', { threadId, kind:null, shells:[], requestOf:() => null });
    assert.doesNotMatch(JSON.stringify(roster), /PRIVATE|dispatch/);
    return roster.recent.map(row => row.dispatch?.());
  };
  const key = (...remote) => JSON.stringify([parent, 'PRIVATE_AGENT', ...remote]);
  assert.deepEqual(matched([linked(), linked({environmentId:'PRIVATE_ENV_2'}), linked({threadId:'PRIVATE_THREAD_2'}),
    linked({runId:'PRIVATE_RUN_2'})]), [key('PRIVATE_ENV','PRIVATE_THREAD','PRIVATE_RUN'),
    key('PRIVATE_ENV_2','PRIVATE_THREAD','PRIVATE_RUN'), key('PRIVATE_ENV','PRIVATE_THREAD_2','PRIVATE_RUN'),
    key('PRIVATE_ENV','PRIVATE_THREAD','PRIVATE_RUN_2')]);
  assert.deepEqual(matched([worker(undefined)]), [key()]);
  assert.deepEqual(matched([linked()], 'PRIVATE_OTHER'), [undefined]);
  for (const name of ['environmentId', 'threadId', 'runId'])
    for (const value of [undefined, null, 7, '', '  ', ' PRIVATE_ID', 'PRIVATE_ID '])
      assert.deepEqual(matched([linked({[name]:value})]), [undefined], `${name} ${JSON.stringify(value)}`);
  for (const value of [undefined, null, 7]) assert.deepEqual(matched([linked({label:value})]), [undefined]);
  for (const more of [{createdBy:undefined}, {createdBy:'user'}, {origin:'provider_native'}, {workflow:{}}, {id:''}, {id:' PRIVATE_AGENT'},
    {threadId:'PRIVATE_OTHER'}, {childThreadId:undefined}, {childThreadId:''}, {childThreadId:'PRIVATE_CHILD'}, {remoteChild:{}}])
    assert.deepEqual(matched([linked({}, more)]), [undefined], JSON.stringify(more));
  for (const row of [{active:false}, {status:'completed'}, {workflowGroup:{}}])
    assert.deepEqual(matched([linked({}, {}, row)]), [undefined], JSON.stringify(row));

  // A linked row opens its remote thread while active and after it ends.
  const opened = (rows, threadId = parent, nested = []) => {
    const total = rows.length + nested.length;
    const roster = agentRoster({ rows, totalCount:total, liveCount:total, workflowMemberDescendants:new Map([['PRIVATE', nested]]) },
      'Running', { threadId, kind:null, shells:[], requestOf:() => null });
    assert.doesNotMatch(JSON.stringify(roster), /PRIVATE|"linked"/);
    return [...roster.recent, ...roster.additional ?? []].map(row => row.linked?.());
  };
  const target = { parentThreadId:parent, nodeId:'PRIVATE_AGENT', environmentId:'PRIVATE_ENV',
    threadId:'PRIVATE_THREAD', runId:'PRIVATE_RUN' };
  for (const status of ['running', 'waiting', 'completed', 'failed', 'interrupted', 'cancelled'])
    assert.deepEqual(opened([linked({}, {}, {status, active:['running', 'waiting'].includes(status)})]), [target], status);
  const ended = {status:'completed', active:false};
  assert.deepEqual(opened(Array.from({length:5}, (_, i) => linked({threadId:'PRIVATE_THREAD_' + i}, {}, ended))),
    Array.from({length:5}, (_, i) => ({...target, threadId:'PRIVATE_THREAD_' + i})));
  assert.deepEqual(opened([worker(undefined)]), [undefined]);
  assert.deepEqual(opened([linked()], 'PRIVATE_OTHER'), [undefined]);
  for (const row of [linked({runId:undefined}), linked({label:null}), linked({}, {createdBy:'user'}), linked({}, {workflow:{}}),
    linked({}, {origin:'provider_native'}), linked({}, {childThreadId:'PRIVATE_CHILD'}), linked({}, {}, {workflowGroup:{}})]) {
    assert.deepEqual(opened([row]), [undefined]);
    // An invalid claim on the same remote thread still makes it ambiguous.
    assert.deepEqual(opened([linked(), row]), [undefined, undefined]);
  }
  for (const other of [linked({runId:'PRIVATE_RUN_2'}), linked({}, {id:'PRIVATE_AGENT_2'}), linked({}, {threadId:'PRIVATE_OTHER'})]) {
    assert.deepEqual(opened([linked(), {...other, ...ended}]), [undefined, undefined]);
    assert.deepEqual(opened([linked()], parent, [other]), [undefined, undefined]);
    assert.deepEqual(opened([linked(), other, linked()]), [undefined, undefined, undefined]);
  }
  assert.deepEqual(opened([linked(), linked()]), [target, target]);
  // The request signal comes from the live child shell, so a linked worker
  // after four ordinary workers still needs a visible row.
  const busy = agentRoster({rows:[...Array.from({length:4}, () => worker(undefined)), linked()],
    totalCount:5,liveCount:5,workflowMemberDescendants:new Map()}, 'Running',
    {threadId:parent,kind:null,shells:[],requestOf:()=>null});
  assert.deepEqual(busy.additional.map(row=>row.linked?.()), [target]);
  assert.deepEqual(opened([linked(), linked({environmentId:'PRIVATE_ENV_2'})]), [target, {...target, environmentId:'PRIVATE_ENV_2'}]);

  // T3 can call a linked worker ended before its own machine confirms it.
  const settle = (rows, extra = {}) => {
    const roster = agentRoster({ rows, totalCount:rows.length, liveCount:rows.filter(row => row.active).length,
      workflowMemberDescendants:new Map(), ...extra }, 'T3 summary',
      { threadId:parent, kind:null, shells:[], requestOf:() => null });
    assert.doesNotMatch(JSON.stringify(roster), /PRIVATE|"linked"|"dispatch"/);
    const all = [...roster.recent, ...roster.additional ?? []];
    return { roster, all };
  };
  const over = (status, remote = {}, more = {}) => linked(remote, { status, result:`COMMIT T-5: ${'ab'.repeat(20)}`, ...more },
    { status, active:false, completedAt:{epochMilliseconds:9}, updatedAt:{epochMilliseconds:8} });
  for (const status of ['completed', 'failed', 'interrupted', 'cancelled']) {
    for (const stoppedThere of [undefined, false, null, 'true', 1]) {
      const { roster, all:[row] } = settle([over(status, {stoppedThere})]);
      assert.deepEqual([row.status, row.ended, row.updated], ['unconfirmed', null, 8], `${status} ${stoppedThere}`);
      assert.deepEqual(row.linked(), target);
      assert.deepEqual([row.dispatch, row.reportedCommits], [undefined, undefined]);
      assert.deepEqual(roster.groups, [{status:'unconfirmed', count:1}]);
      assert.equal(roster.summary, '1 unconfirmed');
    }
    // Beside a confirmed end, the summary counts each worker once under its shown status.
    assert.equal(settle([linked(), over(status), over(status, {stoppedThere:true})]).roster.summary,
      `1 running, 1 unconfirmed, 1 ${status}`);
    const { roster, all:[row] } = settle([over(status, {stoppedThere:true})]);
    assert.deepEqual([row.status, row.ended, roster.summary], [status, 9, 'T3 summary']);
    // A row too incomplete to open still cannot claim an end.
    const [old] = settle([over(status, {runId:undefined})]).all;
    assert.deepEqual([old.status, old.linked], ['unconfirmed', undefined]);
    assert.equal(settle([{...worker(undefined), status, active:false}]).all[0].status, status);
  }
  // The resolved status decides activity. An idle label does not hide a missing end.
  assert.equal(settle([linked()]).all[0].status, 'running');
  assert.equal(settle([over('completed')], {statuses:['running']}).all[0].status, 'running');
  assert.equal(settle([over('completed')], {statuses:['idle']}).all[0].status, 'unconfirmed');

  // Only an explicit line in a settled, unambiguous linked result is a reported commit.
  const sha = 'ab'.repeat(20), long = 'cd'.repeat(32);
  const report = `COMMIT T-5: ${sha}`;
  const done = (result, more = {}, remote = {}, row = {}) => linked({stoppedThere:true, ...remote},
    {status:'completed', result, ...more}, {...ended, ...row});
  const reported = (rows, threadId = parent, extra = {}) => {
    const roster = agentRoster({ rows, totalCount:rows.length, liveCount:0, workflowMemberDescendants:new Map(), ...extra },
      'Done', { threadId, kind:null, shells:[], requestOf:() => null });
    assert.doesNotMatch(JSON.stringify(roster), /PRIVATE/);
    return [...roster.recent, ...roster.additional ?? []].map(row => row.reportedCommits);
  };
  const claim = {task:'T-5', sha};
  assert.deepEqual(reported([done(`PRIVATE prose\r\n${report.replace(sha, sha.toUpperCase())}  \r\n${report}\nCOMMIT T-6: ${sha}\n` +
    `COMMIT T-5: ${long}\nCONTINUE: none`)]), [[claim, {task:'T-6', sha}, {task:'T-5', sha:long}]]);
  for (const text of ['', `T-5: ${sha}`, `I made ${report}`, `${report} verified`, `- ${report}`, `> ${report}`, ` ${report}`,
    `\`${report}\``, `**${report}**`, report.toLowerCase(), `COMMIT t-5: ${sha}`, `COMMIT T-05: ${sha}`, `COMMIT T-0: ${sha}`,
    `COMMIT K-5: ${sha}`, `COMMIT T-5 ${sha}`, `COMMIT T-5:\n${sha}`, `COMMIT T-5: ${sha.slice(1)}`, `${report}a`,
    `COMMIT T-5: ${'g'.repeat(40)}`, `COMMIT T-5: ${'0'.repeat(40)}`, `COMMIT T-5: ${'0'.repeat(64)}`,
    '```\n' + report + '\n```', '~~~~text\n~~~\n' + report, '````\n```\n' + report + '\n````'])
    assert.deepEqual(reported([done(text)]), [undefined], text);
  assert.deepEqual(reported([done('```sh\ngit log\n```\n' + report)]), [[claim]]);
  // A row's own id is never a commit, whatever its case.
  for (const more of [{id:sha}, {runId:sha}, {parentNodeId:sha}, {providerThreadId:sha.toUpperCase()}, {providerInstanceId:sha},
    {nativeTaskRef:sha}, {nativeTaskRef:{nativeId:sha}}])
    assert.deepEqual(linkedCommits(parent, done(report, more).subagent), [], JSON.stringify(more));
  for (const name of ['environmentId', 'threadId', 'runId'])
    assert.deepEqual(linkedCommits(parent, done(report, {}, {[name]:sha.toUpperCase()}).subagent), [], name);
  assert.deepEqual(linkedCommits(sha, done(report, {threadId:sha}).subagent), []);
  // The limit counts unique pairs. One more entry says the list is incomplete.
  const many = count => Array.from({length:count}, (_, i) => `COMMIT T-${i + 1}: ${sha}`).join('\n');
  assert.equal(linkedCommitLimit, 20);
  assert.equal(reported([done(many(20) + '\n' + many(20))])[0].length, 20);
  for (const count of [21, 60]) assert.equal(reported([done(many(count))])[0].length, 21);
  for (const row of [done(report, {}, {stoppedThere:false}), done(report, {}, {stoppedThere:undefined}), done(report, {}, {stoppedThere:'true'}),
    done(report, {}, {runId:undefined}), done(report, {createdBy:'user'}), done(report, {childThreadId:'PRIVATE_CHILD'}),
    done(report, {resultOmitted:true}), done(undefined), done(null), done({text:report}), done([report]),
    done(report, {status:'running'}), done(report, {status:'failed'}), done(report, {status:undefined}),
    done(report, {}, {}, {status:'failed'}), done(report, {}, {}, {active:true}), done(report, {}, {}, {workflowGroup:{}})])
    assert.deepEqual(reported([row]), [undefined], JSON.stringify(row));
  assert.deepEqual(reported([done(report)], 'PRIVATE_OTHER'), [undefined]);
  assert.deepEqual(reported([done(report)], parent, {statuses:['running']}), [undefined]);
  assert.deepEqual(reported([done(report), done(report, {}, {runId:'PRIVATE_RUN_2'})]), [undefined, undefined]);
  // Stock T3 keeps one row per remote thread. A follow-up arrives as that row with a new node and run.
  const followUp = done(report, {id:'PRIVATE_AGENT_2'}, {runId:'PRIVATE_RUN_2'});
  assert.deepEqual(opened([followUp]), [{...target, nodeId:'PRIVATE_AGENT_2', runId:'PRIVATE_RUN_2'}]);
  assert.deepEqual(reported([followUp]), [[claim]]);
  // startedAt is the request time, so it cannot choose between two assignments.
  const timed = (row, start, end) => ({...row, startedAt:{epochMilliseconds:start}, completedAt:{epochMilliseconds:end}});
  const both = [timed(done(report), 10, 20), timed(followUp, 30, 40)];
  assert.deepEqual([opened(both), reported(both)], [[undefined, undefined], [undefined, undefined]]);
  assert.deepEqual(reported(Array.from({length:5}, (_, i) => done(report, {}, {threadId:'PRIVATE_THREAD_' + i}))),
    Array.from({length:5}, () => [claim]));
});

function requestingChild(id = 'PRIVATE_CHILD', title = 'Review keyboard focus') {
  const parent = 'PRIVATE_PARENT';
  const shell = { id, creationSource:'mcp', title:'PRIVATE shell copied from prompt', archivedAt:null, deletedAt:null,
    lineage:{rootThreadId:parent, parentThreadId:parent, relationshipToParent:'subagent'},
    providerInstanceId:'PRIVATE_INSTANCE', activeProviderThreadId:'PRIVATE_LEG', activityRunStatus:'waiting',
    modelSelection:{instanceId:'PRIVATE_INSTANCE',model:'Astra'},
    pendingRuntimeRequest:{kind:'execute_command', createdAt:{epochMilliseconds: 120}, id:'PRIVATE_REQUEST'},
    pendingBackgroundTasks:[{taskId:'PRIVATE_TASK', description:'PRIVATE',command:'PRIVATE'}] };
  const agent = { id:'PRIVATE_AGENT', origin:'app_owned', title, childThreadId:id, threadId:parent, providerThreadId:null,
    providerInstanceId:shell.providerInstanceId, prompt:'PRIVATE', result:'PRIVATE', nativeTaskRef:'PRIVATE' };
  return { active:true, status:'waiting', sortTimeMs:5, childShell:shell, parentThreadId:parent,
    childThreadId:id, subagent:agent };
}

function requestRoster(rows, overrides = {}) {
  const more = overrides.nested ?? [];
  const all = [...rows, ...more];
  const roster = agentRoster({ rows, totalCount:all.length, liveCount:all.filter(row => row.active).length,
    workflowMemberDescendants:new Map([['PRIVATE', more]]) }, 'T3 activity', {
    threadId:'PRIVATE_PARENT', kind:'approval', shells:all.map(row => row.childShell).filter(Boolean),
    requestOf:() => 'approval', ...overrides,
  });
  assert.doesNotMatch(JSON.stringify(roster), /PRIVATE/);
  return roster;
}

test('a named request outranks the latest four agents without changing counts or exposing child metadata', () => {
  const waiting = requestingChild();
  const others = Array.from({length:5}, (_, i) => ({...requestingChild('PRIVATE_' + i, 'Other ' + i),
    status:'running',sortTimeMs:10 + i}));
  const roster = requestRoster([...others, waiting], {
    requestOf: shell => shell === waiting.childShell ? 'approval' : null,
  });
  assert.equal(roster.active, 6);
  assert.equal(roster.total, 6);
  assert.deepEqual(roster.groups, [{status:'running', count:5}, {status:'waiting', count:1}]);
  assert.deepEqual(roster.recent.map(w => w.title), ['Review keyboard focus','Other 4','Other 3','Other 2']);
  assert.equal(roster.recent[0].request, 'approval');
  assert.equal(roster.recent[0].requestedAt, 120);
  assert.ok(roster.recent.slice(1).every(w => !w.request));
  assert.equal(roster.additional, undefined);
  const allWaiting = requestRoster([...others, waiting]);
  assert.equal(allWaiting.additional.length, 2);
  assert.ok(allWaiting.additional.every(w => w.request === 'approval'));
  assert.equal(requestRoster([waiting], {requestOf:()=>null}).recent[0].request, undefined);
  assert.equal(requestRoster([waiting], {requestOf:()=>'user_input'}).recent[0].request, undefined);
});

test('T3 can still report a user-only wait after completion without reviving stale card metadata', () => {
  const row = requestingChild();
  const input = { kind:'user_input', requestOf:()=>'user_input' };
  Object.assign(row.childShell.pendingRuntimeRequest, { kind:'user_input', blocking:false });
  const running = requestRoster([row], input).recent[0];
  assert.equal(running.request, 'user_input');
  assert.equal(running.requestedAt, 120);
  assert.equal(running.nonblocking, true);
  Object.assign(row, { status:'completed', active:false });
  row.childShell.activityRunStatus = null;
  const after = requestRoster([row], input);
  assert.equal(after.active, 0);
  assert.equal(after.recent[0].request, 'user_input');
  assert.equal(after.recent[0].status, 'completed');
  assert.equal(after.recent[0].requestedAt, undefined);
  assert.equal(after.recent[0].nonblocking, undefined);
  row.childShell.pendingRuntimeRequest = null;
  assert.equal(requestRoster([row], input).recent[0].request, 'user_input');
});

test('ambiguous, retired and unlinked shells leave the family alert unattributed', () => {
  const row = requestingChild();
  const shell = row.childShell;
  const generic = roster => assert.ok(roster.recent.every(w => !w.request && !w.requestedAt));
  generic(requestRoster([row], { shells:[] }));
  generic(requestRoster([row], { shells:[{...shell}] }));
  generic(requestRoster([row], { shells:[shell,shell] }));
  generic(requestRoster([row], { nested:[{...row}] }));
  generic(requestRoster([row], { threadId:'PRIVATE_OTHER' }));
  for (const change of [{parentThreadId:'PRIVATE_OTHER'}, {childThreadId:'PRIVATE_OTHER'}, {workflowGroup:{}}])
    generic(requestRoster([{...row,...change}]));
  for (const change of [{threadId:'PRIVATE_OTHER'}, {childThreadId:'PRIVATE_OTHER'}, {remoteChild:{}},
    {providerInstanceId:'PRIVATE_OTHER'}, {providerThreadId:'PRIVATE_OTHER'}, {origin:'provider_native'}])
    generic(requestRoster([{...row,subagent:{...row.subagent,...change}}]));
  for (const change of [{archivedAt:{}}, {deletedAt:{}}, {creationSource:'provider'}, {modelSelection:{instanceId:'PRIVATE_OTHER'}},
    ...[{rootThreadId:'PRIVATE_OTHER'}, {parentThreadId:'PRIVATE_OTHER'}, {relationshipToParent:'fork'},
      {sideChat:true}, {workflowStep:true}].map(delta => ({lineage:{...shell.lineage,...delta}}))])
    generic(requestRoster([{...row,childShell:{...shell,...change}}]));
});

test('nested agent requests keep only safe supplied titles, never prompt-derived shell labels', () => {
  const root = requestingChild();
  const nested = requestingChild('PRIVATE_NESTED', 'Second review');
  nested.parentThreadId = nested.childShell.lineage.parentThreadId = nested.subagent.threadId = root.childThreadId;
  const visible = child => requestRoster([root], {nested:[child],
    requestOf: shell => shell === child.childShell ? 'approval' : null}).recent[0];
  assert.equal(visible(nested).title, 'Second review');
  for (const title of [null, '', '   ', 'PRIVATE_NESTED', 'PRIVATE_LEG', 'PRIVATE_PARENT', 'PRIVATE_INSTANCE',
    'PRIVATE_AGENT', 'PRIVATE_REQUEST', 'https://example.org/PRIVATE',
    'Bearer PRIVATE', 'C:\\work\\PRIVATE', 'Read /Users/PRIVATE', 'Read ~/PRIVATE', 'Review\u202ePRIVATE', '01234567-89ab-cdef-0123-456789abcdef']) {
    const item = visible({...nested, subagent:{...nested.subagent,title}});
    assert.equal(item.title, 'Agent');
    assert.equal(item.request, 'approval');
  }
  const route = 'Fix GET /users/me and /home/';
  assert.equal(visible({...nested, subagent:{...nested.subagent,title:route}}).title, route);
  assert.equal(visible({...nested,subagent:null}).title, 'Agent');
});

const one = (type, id, overrides = {}, source = "thread", visibility = "local") => ({
  visibility, sourceThreadId: source, item: {
    id, type, threadId: "thread", runId: "run", status: "completed", ...overrides,
    title: "PRIVATE", summary: "PRIVATE", prompt: "PRIVATE", input: "PRIVATE", output: "PRIVATE",
  },
});

test('the agent list keeps its order and nesting, leaves unknown facts out and never hides who needs the user', () => {
  const time = n => ({ epochMilliseconds: n });
  const row = (key, start, depth = 0, more = {}) => ({ key, depth, status:'running', active:true, startedAt:time(start), updatedAt:time(99),
    completedAt:null, childShell:null, rawSubagent:{ prompt:'PRIVATE' }, stopTarget:{ kind:'thread', input:{ threadId:'PRIVATE' } },
    subagent:{ id:'PRIVATE_' + key, threadId:'PRIVATE_ROOT', origin:'provider_native', title:'Agent ' + key, driver:'claudeAgent', prompt:'PRIVATE' }, ...more });
  const read = (rows, more = {}) => agentList({ rows, workflowMemberDescendants:new Map() }, { environmentId:'PRIVATE_HERE', here:'This PC',
    root:'PRIVATE_ROOT', shells:[], requestOf:() => null, providers:new Map(), ...more });
  // T3 moves the busiest agent first. The list stays in starting order with each helper under its own parent.
  const early = [row('b', 2), row('b1', 3, 1), row('a', 1), row('a1', 4, 1)], late = [row('a', 1), row('a1', 4, 1), row('b', 2), row('b1', 3, 1)];
  const agents = read(early);
  assert.deepEqual(agents.map(a => [a.name, a.depth]), [['Agent a', 0], ['Agent a1', 1], ['Agent b', 0], ['Agent b1', 1]]);
  assert.deepEqual(read(late).map(a => a.name), agents.map(a => a.name));
  assert.doesNotMatch(JSON.stringify(agents), /PRIVATE/);
  for (const fact of ['calls', 'model', 'effort', 'branch', 'background', 'ended', 'offline']) assert.equal(agents[0][fact], undefined);

  // Two built-in agents with one name each find their own row in AskerDo's ledger.
  const twins = read(['one', 'two'].map(key => row(key, 1, 0, { subagent:{ origin:'provider_native', title:'Same', nativeTaskRef:{ nativeId:'PRIVATE_' + key } } })));
  const ledger = ['two', 'one'].map(key => createHash('sha256').update(JSON.stringify(['native', 'PRIVATE_' + key])).digest('hex'));
  assert.deepEqual(twins.map(a => ledger.indexOf(createHash('sha256').update(a.ledger()).digest('hex'))), [1, 0]);
  assert.doesNotMatch(JSON.stringify(twins), /PRIVATE/);

  // A finished parent stays above a helper that still runs, and a helper without a task joins its parent's.
  const { live, finished } = splitAgents(read([row('a', 1, 0, { status:'completed', active:false, completedAt:time(5) }), row('a1', 2, 1),
    row('c', 3, 0, { status:'completed', active:false, completedAt:time(6) })]), 100);
  assert.deepEqual([live.map(a => a.name), finished.map(a => a.name)], [['Agent a', 'Agent a1'], ['Agent c']]);
  const groups = groupAgents(agents, 'task', a => a.name === 'Agent b' ? { id:'one', name:'One' } : undefined, ['one']);
  assert.deepEqual(groups.map(g => [g.key, g.agents.length]), [['one', 2], ['', 2]]);

  // Past twenty the rest fold to one line, and an agent that waits for the user stays in sight.
  const crowd = read(Array.from({ length:24 }, (_, i) => row('x' + i, i))).map((a, i) => i === 22 ? { ...a, request:'approval' } : a);
  const lines = foldCrews(crowd, new Set()), rest = lines.find(l => l.rest);
  assert.ok(lines.length < 12);
  assert.ok(lines.some(l => l.agent?.request));
  assert.equal(lines.filter(l => l.agent).length + rest.rest.length, 24);
  assert.equal(foldCrews(crowd, new Set([rest.key])).filter(l => l.agent).length, 24);

  // T3 lists no run it does not follow. Each shows at work and then finished, and never beside its agent's own running row.
  const run = (id, status, more) => ({ id, thread:id, title:id, driver:'codex', at:1, status, tasks:['T-1'], ...more });
  const joined = withAway({ total:1, active:1, summary:'', groups:[], recent:[], list:[{ ...agents[0], chat:() => ({ threadId:'same' }) }] },
    [run('same', 'running'), run('new', 'running', { waits:'approval' }), run('old', 'completed', { ended:50 })]);
  const split = splitAgents(joined.list, 100);
  assert.deepEqual([split.live.map(a => [a.name, a.on, a.request]), split.finished.map(a => a.name), joined.active], [[['Agent a', undefined, undefined], ['new', 'T-1', 'approval']], ['old'], 2]);
  assert.equal(withAway(undefined, [run('alone', 'running')]).active, 1);

  // Only a machine this app knows and has lost reads offline.
  const away = row('r', 1, 0, { subagent:{ id:'PRIVATE_r', threadId:'PRIVATE_ROOT', origin:'app_owned', title:'Far', driver:'remote',
    createdBy:'agent', childThreadId:null, remoteChild:{ environmentId:'PRIVATE_ENV', threadId:'PRIVATE_T', runId:'PRIVATE_R', label:'Studio' } } });
  assert.equal(read([away], { offline:id => id === 'PRIVATE_ENV' })[0].offline, true);
  assert.equal(read([away], { offline:() => false })[0].offline, undefined);

  // An agent elsewhere that asks, itself or through its own agent, needs the user here too, also in a later run.
  const there = { latestRun:{ runId:'PRIVATE_LATER' }, source:{} }, asking = (shell, own = null) => read([away], { remote:() => shell, requestOf:() => own })[0];
  assert.deepEqual([asking(there, 'user_input'), asking({ ...there, pendingSubagentRequest:'approval' })].map(a => [a.state, a.request]),
    [['needsYou', 'user_input'], ['needsYou', 'approval']]);
  assert.deepEqual([asking(there), asking({ ...there, archivedAt:'x' }, 'user_input')].map(a => a.request), [undefined, undefined]);
});

test('workflow member activity overrides an idle heading before sorting and never copies the worker prompt', () => {
  const base = { active: false, status: 'idle', sortTimeMs: 2, childShell: null, subagent: null };
  const roster = agentRoster({
    liveCount: 1, totalCount: 3, statuses: ['idle', 'waiting', 'completed'],
    rows: [
      { ...base, subagent: { title: 'Agent', origin: 'provider_native', prompt: 'PRIVATE' } },
      { ...base, workflowGroup: { members: ['PRIVATE'] }, startedAt: { epochMilliseconds: 1 }, sortTimeMs: 0 },
    ],
    workflowMemberDescendants: new Map([['private', [{ ...base, sortTimeMs: 4, status: 'completed',
      completedAt: { epochMilliseconds: 2 }, subagent: { title: 'Finished', remoteChild: { key: 'PRIVATE', stoppedThere: true } } }]]]),
  }, '1 waiting, 1 done, 1 idle');
  assert.equal(roster.recent[0].title, 'Workflow');
  assert.equal(roster.recent[0].status, 'waiting');
  assert.equal(roster.recent[0].started, 1);
  assert.equal(roster.recent[1].source, 'Remote');
  assert.equal(roster.recent[1].ended, 2);
  assert.equal(roster.recent[2].source, 'Native');
  assert.deepEqual(roster.groups.map(g => g.status), ['idle', 'waiting', 'completed']);
  assert.doesNotMatch(JSON.stringify(roster), /private/i);
});

test('compactions match only completed work before the next boundary in the same run', () => {
  const rows = [
    one("command_execution", "before"), one("compaction", "c1"), one("file_change", "one"),
    one("command_execution", "mirror", {}, "other"), one("mcp_tool_call", "two"),
    one("file_change", "three"), one("file_change", "three"),
    one("compaction", "c2", { beforeTokenCount: 90000, afterTokenCount: 12000,
      startedAt: {epochMilliseconds: 10}, completedAt: {epochMilliseconds: 40} }),
    one("dynamic_tool", "late"), one("command_execution", "failed", {status:"failed"}),
    one("file_change", "elsewhere", {runId:"different"}), one("handoff", "switch"),
    one("compaction", "rollback", {runId:"removed"}), one("compaction", "finished", {status:"failed"}),
    one("compaction", "inherited", {}, "thread", "inherited"), one("compaction", "child", {threadId:"child"}),
  ];
  const activity = activityHistory(rows, "thread", [{id:"removed",status:"rolled_back"}], true);
  assert.equal(activity.partial, true);
  assert.equal(activity.compactions, 2);
  assert.equal(activity.handoffs, 1);
  assert.deepEqual(activity.latest, {
    before:90000, after:12000, when:40, duration:30, work:{commands:0, edits:0, tools:1},
  });
  const resets = activity.entries.filter(e => e.boundary);
  assert.equal(workCount(resets[1].boundary.work), 3);
  assert.deepEqual(resets[1].boundary.work, {commands:0, edits:2, tools:1});
  assert.ok(activity.entries.some(e => e.name === 'Compaction' && e.status === 'failed'));
  assert.doesNotMatch(JSON.stringify(activity), /PRIVATE|other|runId|threadId|rollback|child/);
});

test('partial readings and missing run identity stay unknown, separate from an observed zero', () => {
  const rows = [one("compaction", "old", { afterTokenCount:0, beforeTokenCount:20 }),
    one("compaction","current", {runId:null, beforeTokenCount:-1, afterTokenCount:NaN,
      startedAt:{epochMilliseconds:123}, completedAt:{epochMilliseconds:110}})];
  const result = activityHistory(rows, 'thread');
  assert.deepEqual(result.latest, {when:110, before:null, after:null, duration:null});
  assert.equal(result.entries[1].boundary.after, 0);
  assert.deepEqual(result.entries[1].boundary.work, { commands:0, edits:0, tools:0 });
  assert.equal(activityHistory([], 'thread').latest, undefined);
});

test('latest run activity ignores foreign history and keeps background commands separate from agents', () => {
  const rows = Array.from({ length: 3200 }, (_, i) => one("command_execution", String(i),
    i < 3000 ? { runId: "older" } : {}));
  rows.push(one("command_execution", "3199"), one("compaction", "compact"), one("dynamic_tool", "tool"),
    one("file_change", "edit"), one("mcp_tool_call", "mcp"), one("command_execution", "cancel", { status: "cancelled" }),
    one("file_change", "rolled", { runId: "rolled" }), one("dynamic_tool", "foreign", {}, "other"),
    one("dynamic_tool", "missing", { runId: null }), one("command_execution", "inflight", { status: "running" }));
  const run = { runId: "run", status: "running", startedAt: "2026-01-01T00:01:00Z", completedAt: null, turnEnded: true };
  const tasks = [
    { taskId: "PRIVATE-1", kind: "command", description: "PRIVATE", awaited: true },
    { taskId: "PRIVATE-1", kind: "command", description: "PRIVATE", awaited: true },
    { taskId: "PRIVATE-2", kind: "subagent", description: "PRIVATE" },
    { taskId: "PRIVATE-3", kind: "monitor", needsUserAction: true },
    { taskId: "PRIVATE-4", kind: "other-job" },
  ];
  const activity = activityHistory(rows, "thread", [{ id: "rolled", status: "rolled_back" }], true, run, tasks);
  assert.deepEqual(activity.run, {
    status: "running", started: Date.parse(run.startedAt), ended: null, settling: true,
    work: { commands: 200, edits: 1, tools: 2 }, compactions: 1, issues: 1,
  });
  assert.deepEqual(activity.pending, { commands: 1, monitors: 1, other: 1, awaited: 1, needsAction: 1 });
  assert.deepEqual(activity.latest.work, { commands: 0, edits: 1, tools: 2 });
  assert.equal(activity.entries.at(-2).n, 200);
  assert.equal(activity.entries.at(-2).latestRun, true);
  assert.equal(activity.entries.at(-1).n, 3000);
  assert.equal(activity.entries.at(-1).latestRun, undefined);
  assert.doesNotMatch(JSON.stringify(activity), /PRIVATE|threadId|runId|older|description|taskId/);

  // Each failed command can be told apart, and a key in one stays hidden. A tool's input is never named.
  const failed = (id, more) => { const row = one('command_execution', id, { status: 'failed' }); Object.assign(row.item, more); return row; };
  const { entries } = activityHistory([one('dynamic_tool', 't', { toolName: 'Fetch' }), failed('x', { input: 'npm test' }),
    failed('y', { input: 'deploy --token=PRIVATE' }), failed('z', { input: 'npm run b', description: 'Build the site' })], 'thread');
  assert.deepEqual(entries.map(e => e.what().length + e.n), [2, 2, 2, 2]);
  assert.match(entries[0].what()[0], /Build the site/);
  assert.match(entries[2].what()[0], /npm test/);
  assert.match(entries[3].what()[0], /Fetch/);
  assert.doesNotMatch(entries.map(e => e.what()).join(), /PRIVATE/);
});

test('inconsistent clocks, missing identifiers and rolled back runs never manufacture a run duration', () => {
  const run = { runId: "r", status: "interrupted", startedAt: "2026-01-02T00:00:00Z",
    completedAt: "2026-01-01T00:00:00Z" };
  const read = (entry, runs = []) => activityHistory([], "thread", runs, false, entry).run;
  assert.equal(read(run).ended, null);
  assert.equal(read({ ...run, startedAt: "PRIVATE" }).started, null);
  assert.equal(read({ ...run, runId: "" }), undefined);
  assert.equal(read({ ...run, status: "rolled_back" }), undefined);
  assert.equal(read(run, [{ id: "r", status: "rolled_back" }]), undefined);
  assert.equal(read(null), undefined);
});

test('only a completed idle run with its own open plan gets the unfinished indicator', () => {
  const current = { runId:'mine', status:'completed' };
  const plan = { runId:'mine', status:'active', steps:['completed','running','pending'].map(status => ({ status })) };
  const signal = (overrides = {}) => planSignal({ current, plan, settled:true, working:false, background:false,
    approvals:0, inputs:0, ...overrides });
  assert.deepEqual(signal(), {previous:false, open:2, unfinished:true, waiting:null, background:false});
  for (const override of [
    { plan:null }, { current:null }, { settled:false }, { working:true }, { background:true }, { approvals:1 }, { inputs:1 },
    ...['failed','interrupted','rolled_back','running','waiting','cancelled'].map(status => ({current:{...current,status}})),
    ...[null, 'earlier'].map(runId => ({plan:{ ...plan, runId }})),
    ...['completed','superseded','draft'].map(status => ({plan:{...plan,status}})),
    { plan:{ ...plan, steps:[{ status:'completed' }] } },
  ]) assert.equal(signal(override).unfinished, false, JSON.stringify(override));
  assert.equal(signal({ plan:{ ...plan, runId:'earlier' } }).previous, true);
  assert.equal(signal({ approvals:1, inputs:1 }).waiting, 'approval');
});

test('the step the thread is on is the oldest call of its own running turn, with secrets hidden', () => {
  const call = (id, at, more) => ({ item: { id, threadId: 'thread', runId: 'run', type: 'command_execution', status: 'running', startedAt: { epochMilliseconds: at }, ...more } });
  const rows = [call('old', 1, { runId: 'before' }), call('done', 2, { status: 'completed' }), call('other', 3, { threadId: 'child' }), call('agent', 4, { type: 'subagent' }),
    call('later', 90, { type: 'mcp_tool_call', toolName: 'fact' }), call('build', 50, { description: 'Build the parts', input: 'make --token=PRIVATE' })];
  const step = activeStep(rows, 'thread', { runId: 'run', status: 'running' });
  assert.deepEqual([step.name, step.started, step.more, step.kind], ['Build the parts', 50, 1, 'command']);
  assert.doesNotMatch(step.command, /PRIVATE/);
  assert.equal(activeStep(rows, 'thread', { runId: 'run', status: 'completed' }), undefined);
});
