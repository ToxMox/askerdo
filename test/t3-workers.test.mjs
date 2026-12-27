import assert from 'node:assert/strict';
import test from 'node:test';
import { workerStep } from '../integration/t3/workers.mjs';
import { linkedNextStep, reportHandedOn } from '../integration/t3/linked-return.mjs';
import { ownerWorkers } from '../integration/t3/owner-events.mjs';

const policy = Object.freeze({ on: true, soft: 400000, hard: 500000, remind: 50000 });
const compact = Object.freeze({ ...policy, strategy: 'compact', autoCompactAt: 600000 });
const note = '/work/notes/test lane-state.md';
const worker = Object.freeze({
  kind: 'native', id: 'worker', generation: 1, assignedNote: note, fresh: true,
  status: 'running', canNotify: true, tokens: 400000, sequence: 1,
});
const next = (state, fields, guard = policy) =>
  workerStep(state, { ...worker, sequence: (state?.sequence ?? 0) + 1, ...fields }, guard);
const handback = {
  status: 'finished', result: 'continue', verifiedNote: note, report: 'One edit left.\r\nCONTINUE: ' + note + '\r\n',
};

test('native and delegated workers keep independent stamps and urgent crossings preempt the reminder interval', () => {
  for (const kind of ['native', 'delegated']) {
    const start = next(null, { kind, tokens: 399999 });
    assert.equal(start.notice, null);
    const soft = next(start.state, { kind });
    assert.equal(soft.notice.stage, 'soft');
    assert.match(soft.notice.text, /CONTINUE: /);
    assert.equal(next(soft.state, { kind, tokens: 449999 }).notice, null);
    const reminder = next(soft.state, { kind, tokens: 499999 });
    assert.equal(reminder.notice.stage, 'soft');
    const urgent = next(reminder.state, { kind, tokens: 500000 });
    assert.equal(urgent.notice.stage, 'hard');
    assert.equal(next(urgent.state, { kind, tokens: 500001 }).notice, null);
    assert.equal(next(null, { kind, tokens: 510000 }).notice.stage, 'hard');
  }
});

test('a known compact ceiling brings both marks forward without delaying earlier profile marks', () => {
  const capped = { ...policy, autoCompactAt: 400000 };
  assert.equal(next(null, { tokens: 319999 }, capped).notice, null);
  const soft = next(null, { tokens: 320000 }, capped);
  assert.equal(soft.notice.stage, 'soft');
  assert.deepEqual(soft.state.depth, { soft: 320000, hard: 360000 });
  assert.equal(soft.state.measured, true);
  const missing = next(soft.state, { tokens: null }, capped);
  assert.equal(missing.state.measured, false);
  assert.equal(missing.state.tokens, 320000);
  assert.equal(next(soft.state, { tokens: 321000 }, { ...capped, on: false }).state.depth, undefined);
  assert.equal(next(soft.state, { tokens: 360000 }, capped).notice.stage, 'hard');
  assert.equal(next(null, { tokens: 200000 }, { ...capped, soft: 100000, hard: 200000 }).notice.stage, 'hard');
  assert.equal(next(null, { tokens: 360000 }).notice, null);
});

test('missing guard, capabilities or telemetry never pretend to protect a worker or clear an assignment', () => {
  for (const [event, config, expected] of [
    [{}, null, 'unknown'], [{}, { ...policy, on: false }, 'off'], [{}, { ...policy, autoCompactAt: 0 }, 'unknown'],
    [{ canNotify: false }, policy, 'unavailable'], [{ canNotify: undefined }, policy, 'unknown'],
    [{ tokens: undefined }, policy, 'unknown'], [{ tokens: NaN }, policy, 'unknown'],
    [{}, { ...compact, on: false }, 'off'], [{}, { ...policy, strategy: 'auto' }, 'unknown'],
    [{}, { on: true, strategy: 'compact' }, 'unknown'],
  ]) {
    const { state, notice } = next(null, event, config);
    assert.equal(state.guard, expected);
    assert.equal(notice, null);
    assert.equal(next(state, {}).notice.stage, 'soft');
  }
});

test('a confirmed compact restores wrap even below soft, a falling counter alone cannot reset it', () => {
  const { state } = next(null, { tokens: 500000 });
  const lost = next(Object.freeze(state), { tokens: 100 });
  assert.equal(lost.state.guard, 'unknown');
  assert.equal(lost.state.last, 500000);
  assert.equal(lost.notice, null);
  const reset = next(lost.state, { compacted: true, tokens: 100, canNotify: false });
  assert.equal(reset.state.last, 0);
  assert.equal(reset.state.wrap, 'hard');
  const recovered = next(reset.state, { tokens: 200 });
  assert.equal(recovered.notice.stage, 'hard');
  assert.equal(next(recovered.state, { tokens: 300 }).notice, null);
  assert.equal(next(recovered.state, { tokens: 400000 }).notice.stage, 'hard');
  assert.equal(next(recovered.state, { compacted: true, tokens: 50 }).notice.stage, 'hard');
});

test('a confirmed threshold under compact carries the worker without a wrap, a handback or a release', () => {
  for (const kind of ['native', 'delegated']) {
    const quiet = next(null, { kind, tokens: 590000 }, compact);
    assert.equal(quiet.notice, null);
    assert.equal(quiet.state.wrap, undefined);
    assert.equal(quiet.state.depth, undefined);
    assert.deepEqual([quiet.state.guard, quiet.state.protection, quiet.state.compactAt], ['ready', 'compact', 600000]);
    const drifted = next(quiet.state, { kind, tokens: 595000 }, { ...compact, autoCompactAt: 700000 });
    assert.deepEqual([drifted.notice, drifted.state.compactAt], [null, 700000]);
    const handed = next(drifted.state, { kind, ...handback }, compact);
    assert.equal(handed.continuation.note, note);
    // Legacy and explicit handoff still pull both marks forward from the same threshold.
    for (const legacy of [{ ...compact, strategy: undefined }, { ...compact, strategy: 'handoff' }])
      assert.equal(next(null, { kind, tokens: 590000 }, legacy).notice.stage, 'hard');
  }
});

test('a committed wrap survives compaction priority and returns after each confirmed compaction', () => {
  const wrapped = next(null, { tokens: 400000 }, { ...compact, autoCompactAt: undefined });
  assert.deepEqual([wrapped.notice.stage, wrapped.state.estimate, wrapped.state.protection], ['soft', 'none', 'guard']);
  const held = next(wrapped.state, { tokens: 550000 }, compact);
  assert.deepEqual([held.notice, held.state.wrap], [null, 'soft']);
  const dropped = next(held.state, { tokens: 1000 }, compact);
  assert.deepEqual([dropped.notice, dropped.state.guard, dropped.state.tokens], [null, 'unknown', 550000]);
  let state = JSON.parse(JSON.stringify(dropped.state));
  for (let round = 0; round < 2; round++) {
    state = next(state, { compacted: true, tokens: 1000, canNotify: false }, compact).state;
    assert.equal(next(state, { tokens: 1000 }, { ...compact, on: false }).notice, null);
    const restored = next(state, { tokens: 2000 }, compact);
    assert.equal(restored.notice.stage, 'soft');
    assert.equal(next(restored.state, { tokens: 3000 }, compact).notice, null);
    state = JSON.parse(JSON.stringify(restored.state));
  }
  // A lost or malformed threshold falls back to the user's guard marks.
  for (const autoCompactAt of [undefined, 0, 5, 1.5, '600000']) {
    const fallback = next(state, { tokens: 500000 }, { ...compact, autoCompactAt });
    assert.equal(fallback.notice.stage, 'hard');
    assert.equal(fallback.state.estimate, autoCompactAt === undefined ? 'none' : 'malformed');
    assert.equal(fallback.state.compactAt, undefined);
  }
  assert.equal(next(null, { tokens: 500000 }, { ...policy, autoCompactAt: 5 }).state.guard, 'unknown');
});

test('old, ambiguous or unrelated events cannot land a sibling or replace its reminder stamps', () => {
  const { state } = next(null, { sequence: 3 });
  for (const change of [{ kind: 'delegated' }, { id: 'other' }, { generation: 2 }])
    assert.throws(() => next(state, change), /Different worker/);
  for (const change of [{ kind: 'unknown' }, { id: '' }, { generation: 0 }, { sequence: NaN }])
    assert.throws(() => next(null, change), /Missing worker/);
  for (const sequence of [2, 3]) {
    const replay = next(state, { ...handback, sequence });
    assert.deepEqual(replay, { state, notice: null, continuation: null });
  }
  const keys = [{}, { generation: 2 }, { kind: 'delegated' }].map(fields =>
    next(null, { ...handback, ...fields }).continuation.key);
  assert.equal(new Set(keys).size, 3);
});

test('a finished report needs a verified, assigned state note and an unambiguous final line', () => {
  for (const fields of [
    { verifiedNote: undefined }, { assignedNote: '/other-state.md' }, { result: 'done' },
    { report: 'CONTINUE: /other-state.md' }, { report: handback.report + 'more' }, { report: '' },
    ...['relative-state.md', '/work/note.md'].map(path =>
      ({ assignedNote: path, report: 'CONTINUE: ' + path, verifiedNote: path })),
  ]) {
    const { state, continuation } = next(null, { ...handback, ...fields });
    assert.equal(continuation, null);
  }
  const running = next(null, {}).state;
  assert.equal(next(running, { ...handback, assignedNote: '/other-state.md' }).continuation.note, note);
});

test('lost receipts and repeated reports keep a single pending continuation until the host acknowledges it', () => {
  const { state, continuation } = next(null, handback);
  assert.equal(continuation.note, note);
  let restored = JSON.parse(JSON.stringify(state));
  for (const fields of [handback, { acknowledged: 'wrong' }, { acknowledged: continuation.key, fresh: false }]) {
    const replay = next(restored, fields);
    assert.equal(replay.continuation, null);
    assert.deepEqual(replay.state.pending, continuation);
    restored = replay.state;
  }
  const accepted = next(restored, { acknowledged: continuation.key }).state;
  assert.equal(next(accepted, handback).continuation, null);
});

test('a linked result returns one plain final next step and withholds anything doubtful or private', () => {
  const parent = 'PARENT-THREAD';
  const row = (result, more = {}, remote = {}) => ({ id:'agent-row-1', threadId:parent, runId:'parent-run', childThreadId:null,
    createdBy:'agent', origin:'app_owned', status:'completed', result, providerInstanceId:'codex', nativeTaskRef:{nativeId:'native-7'}, ...more,
    remoteChild:{ environmentId:'env-far', threadId:'far-thread', runId:'far-run', label:'Studio', stoppedThere:true, ...remote } });
  const next = (text, more, remote) => linkedNextStep(parent, row(text, more, remote));
  const step = 'Ask Codex whether T-5 and/or T-6 needs test/t3-claude-delegate-selection.test.mjs first?';
  const report = 'CONTINUE: ' + step;
  for (const text of [report, `Report prose.\r\n\r\n${report}  \r\n\r\n`, '```sh\ngit log\n```\n' + report,
    `> CONTINUE: quoted\n- CONTINUE: listed\n\`\`\`\nCONTINUE: sample\n\`\`\`\n${report}`, `${report}\n\u200b\n`])
    assert.equal(next(text), step, text);
  for (const value of ['Run t3-workers.test.mjs on Node 26.14.0.', 'Run `node --test` again.',
    'Should T-5 and/or T-6 start at 10:30, or 10:30:15?', 'Is “yes / no” or +/-5 clearer; which one?', 'Check linked-return.mjs:36 or ./test/a.mjs?',
    'Keep @types/node and std::vector?', 'Add the password prompt first? Is T-5 ready?', 'Which host and port should the test use?',
    'Fix docs/t3/workers.md:42-50 or `tray/src/icon.rs:7:12`?', 'Is ./README.md:42 right?', 'Edit CLAUDE.local.md, settings.local.json or .env.local?'])
    assert.equal(next('CONTINUE: ' + value), value);
  assert.equal(next('CONTINUE: Check\tthe \u202e\u200b\x1b\x07fold\x00s.'), 'Check the folds.');
  for (const [label, mention] of [
    ['Builder\u2019s Mac', "Builder's Mac"], ['Build Mac', 'Build **Mac**'],
    ['Build\t  Mac', 'Build Mac'], ['Build \u2699\ufe0f', 'Build \u2699'],
  ]) assert.equal(next('CONTINUE: Use ' + mention + '?', {}, { label }), undefined);

  for (const [more, remote] of [[{status:'running'}], [{status:'failed'}], [{resultOmitted:true}], [{createdBy:'user'}],
    [{childThreadId:'child'}], [{workflow:{}}], [{threadId:'other'}], [{}, {stoppedThere:false}],
    [{}, {stoppedThere:'true'}], [{}, {runId:undefined}], [{}, {label:null}]])
    assert.equal(next(report, more, remote), undefined, JSON.stringify([more, remote]));
  assert.equal(linkedNextStep('other', row(report)), undefined);
  assert.equal(linkedNextStep(parent, { ...row(report), remoteChild:null }), undefined);
  for (const bad of [undefined, null, {}]) assert.equal(linkedNextStep(parent, bad), undefined);
  for (const result of [undefined, null, '', [report], {text:report}]) assert.equal(next(result), undefined);

  for (const text of ['No line here.', `${report}\nMore prose.`, `${report}\n\`\`\`\nlog\n\`\`\``, `${report}\n${report}`,
    `continue: other\n${report}`, `**CONTINUE:** other\n${report}`, `  CONTINUE: other\n${report}`, `CON\u200bTINUE: other\n${report}`,
    `${report} CONTINUE: other`, ` ${report}`, `> ${report}`, `- ${report}`, `1. ${report}`, `\`${report}\``, `**${report}**`,
    report.toLowerCase(), `I wrote ${report}`, '```\n' + report + '\n```', '```\n' + report, '~~~~\n~~~\n' + report,
    '````\n```\n' + report, 'CONTINUE:\nRun it.', 'CONTINUE: Run it.\u2028Then more.', 'CONTINUE: Run it.\x85Then more.',
    'CONTINUE: ' + 'a '.repeat(3000)])
    assert.equal(next(text), undefined, text.slice(0, 80));
  for (const value of ['', '   ', '...', 'none', 'None.', '**none**', '"none"', '(none)', 'n\u200bone', '\uff4eone', 'none, all done', 'done',
    'Nothing left.', 'nothing', 'N/A', 'no', '<next step or question>'])
    assert.equal(next('CONTINUE: ' + value), undefined, value);

  const uuid = '0a1b2c3d-1111-4222-8333-444455556666';
  for (const value of ['token=hidden-value', 'use `password: hidden`', 'Bearer abcdef', 'sk-abcdefghijklmnopqr', 's\u200bk-abcdefghijklmnopqr',
    'ghp_01234567890123456789012', 'github_pat_abcdefgh', 'AKIAABCDEFGH', '/Users/someone/x', '`/Users/someone/x`', 'in:/home/x', '[note](/tmp/x)',
    '~/notes', '~someone/notes', '$HOME/notes', '%USERPROFILE%', 'C:/Users/x', 'C:\\Users\\x', '\\\\host\\share', '../private', '\uff0fUsers\uff0fx',
    'https://example.test', 'someone@example.test', '192.0.2.10', uuid, 'ab'.repeat(16), 'thread:' + uuid, 'session id abc123', 'run_abc1234',
    '“/Users/someone/x”', '‘/home/x’', 'it;/srv/x', 'a+/opt/x', 'a@/etc/x', 'it./var/x', 'it…/var/x', '_/tmp/x_', '!/private/x', 'x=“/.ssh”',
    'ssh someone@studio', 'someone@[fe80::1]', 'someone\uff20studio', 'studio.local:8080', '`studio.local`:8080', 'localhost:3000', 'studio\uff1a22',
    'studio.md:22', 'host.rs:443', 'box/studio.md:8080', 'studio.example.test/a.md:42', 'docs/a.md:42 on box:22', '/srv/a.md:42', 'docs/far-thread/a.md:42',
    'studio.local', '`Build-Mac.local`', 'studio\uff0elocal.', 'nas.lan', 'the **studio** build',
    'fe80::1', '::1', '[2001:db8::1]:443', 'fd00::', 'fe80::1%en0', '2001:db8:0:0:0:0:0:1',
    'the token is hidden', 'secret is hidden', 'API key is hidden', 'why the password is hunter2', 'the Password is: hunter2', 'the “password” is hunter2', 'the passphrase for the studio Mac was hunter2',
    'session a1b2c3d4', parent, 'agent-row-1', 'parent-run', 'env-far', 'FAR-THREAD', '`far-run`', 'native-7'])
    assert.equal(next('CONTINUE: Look at ' + value), undefined, value);

  const exact = 'é'.repeat(300);
  assert.equal(next('CONTINUE: ' + exact), exact);
  const cut = next('CONTINUE: Go ' + '\u{1f600}'.repeat(298));
  assert.equal(cut, 'Go ' + '\u{1f600}'.repeat(296) + '\u2026');
  assert.equal(next(`CONTINUE: ${'step '.repeat(70)}/Users/someone`), undefined, 'a private tail is withheld, never cut away');
});

test('Nightly 6574 linked Antigravity reports ignore fenced CONTINUE lines and screen Mac paths', () => {
  const parent = 'thread:project:root';
  const sha = '20d7e0f42fb1c4da3ea47288093f657c50b5dac4';
  const run = { id: 'run-1', threadId: parent, providerThreadId: 'leg', providerInstanceId: 'antigravity', rootNodeId: 'root-node' };
  const row = (id, second, prompt, result, extra = {}, remote = {}) => ({
    id, threadId: parent, parentNodeId: 'root-node', rootNodeId: 'root-node', runId: run.id,
    kind: 'subagent', createdBy: 'agent', origin: 'app_owned', driver: 'remote',
    providerInstanceId: 'antigravity', providerThreadId: null, childThreadId: null, nativeTaskRef: null,
    title: 'Postcard', model: 'gemini-4-neon', status: 'completed',
    startedAt: `2026-12-21T16:00:0${second}.000Z`, completedAt: `2026-12-21T16:00:1${second}.000Z`,
    prompt, result, remoteResultRunId: 'remote-run-' + second,
    completionDelivery: { state: 'delivered', observedByRunId: null },
    remoteChild: { environmentId: 'env-mac', threadId: 'remote-thread', runId: 'remote-run-' + second,
      label: 'Mac worker', stoppedThere: true, ...remote },
    ...extra,
  });
  const observe = (...rows) => ownerWorkers({
    thread: { id: parent, activeProviderThreadId: 'leg', providerInstanceId: 'antigravity' },
    runs: [run], nodes: rows, subagents: rows,
  });

  // A fenced CONTINUE: none example after a real question must not mark the run finished.
  assert.equal(reportHandedOn('CONTINUE: Which border?\n\n```\nCONTINUE: none\n```'), true);
  assert.equal(reportHandedOn('```\nCONTINUE: Which border?\n```\nCOMMIT T-1: ' + sha), null);
  const [swallowed] = observe(row('a', 1, 'Act as the implementation sub-agent for this task.\n\nT-1 Check borders.',
    'Checked.\n\nCONTINUE: Which border should I keep?\n\nExample:\n```\nCONTINUE: none\n```'));
  assert.deepEqual([swallowed.how, swallowed.nextStep, swallowed.unavailable], ['handed_on', undefined, true]);

  // A question in the wrong format is never quoted, but it cannot pass for a finished run.
  for (const [text, how] of [
    ['- CONTINUE: Which border,\n  blue or green?', 'handed_on'], ['-\tCONTINUE: Which border?', 'handed_on'],
    ['**CONTINUE: Which border?**', 'handed_on'], ['**CONTINUE:** Which border?\nThanks.', 'handed_on'], ['\u200bCONTINUE: Which border?', 'handed_on'],
    ['`CONTINUE: Which border?`', 'handed_on'], ['- CONTINUE: Which border?', 'handed_on'], ['Continue: Which border?', 'handed_on'],
    ['CONTINUE: Which border?\n**CONTINUE: none**', 'handed_on'], ['**CONTINUE: Which border?**\n`CONTINUE: none`', 'handed_on'],
    ['**CONTINUE: none**', 'finished'], ['**CONTINUE:** done', 'finished'], ['- CONTINUE: none', 'finished'], ['CONTINUE:\nnone', 'finished'],
    ['**CONTINUE: Which border?**\nCONTINUE: none', 'finished'], ['> CONTINUE: Which border?', 'finished'],
    ['End with `CONTINUE: Which border?` next time.', 'finished'], ['`CONTINUE: Which border?`\nThat was the sample.', 'finished'],
    ['Continue: then I ran it.\nAll done.', 'finished'], ['~~~\n**CONTINUE: Which border?**\n~~~', 'finished'],
  ]) {
    const [seen] = observe(row('w', 1, 'T-1 Check.', 'Checked.\n\n' + text));
    assert.deepEqual([seen.how, seen.nextStep, seen.unavailable], [how, undefined, how === 'handed_on' || undefined], text);
  }

  // A fenced CONTINUE example in a finished reply with a commit claim stays finished with no incomplete flag.
  const [finished] = observe(row('b', 1, 'Act as the implementation sub-agent for this task.\n\nT-1 Check borders.',
    'Documented:\n```text\nCONTINUE: Which border should I keep?\n```\nCOMMIT T-1: ' + sha));
  assert.deepEqual([finished.how, finished.unavailable, finished.reports], ['finished', undefined, [{ task: 'T-1', sha }]]);

  // Mac paths in prose keep question and commit claims; Mac paths in CONTINUE are withheld.
  const [proseMac] = observe(row('c', 1, 'Act as the implementation sub-agent for this task.\n\nT-1 Check borders.',
    'Updated /Users/example/worktrees/repo/postcard.js.\n\nCONTINUE: Which border should I keep?'));
  assert.deepEqual([proseMac.how, proseMac.nextStep, proseMac.unavailable], ['handed_on', 'Which border should I keep?', undefined]);
  for (const line of [
    'CONTINUE: Keep /Users/example/worktrees/repo/postcard.js?',
    'CONTINUE: Keep [postcard.js:12](/Users/example/worktrees/repo/postcard.js:12)?',
    'CONTINUE: Keep [postcard.js](file:///Users/example/worktrees/repo/postcard.js)?',
  ]) {
    const [withheld] = observe(row('m', 1, 'T-1 Check.', 'Checked.\n\n' + line));
    assert.deepEqual([withheld.how, withheld.nextStep, withheld.unavailable], ['handed_on', undefined, true], line);
  }

  // Nightly 6574 executedModel mismatch prefix preserves CONTINUE and COMMIT parsing.
  const [modelNote] = observe(row('d', 1, 'T-1 Check.',
    'Requested model gemini-4-neon; the provider reported running gemini-other.\n\nCOMMIT T-1: ' + sha + '\nCONTINUE: none'));
  assert.deepEqual([modelNote.how, modelNote.unavailable, modelNote.reports], ['finished', undefined, [{ task: 'T-1', sha }]]);

  // Non-answer text, silent reply, wrong-task commit, and early/omitted snapshots.
  const [silent] = observe(row('e', 1, 'T-1 Check.', '(The thread in the linked environment ended without a reply.)'));
  assert.deepEqual([silent.how, silent.unavailable], ['handed_on', true]);
  const [nonAnswer] = observe(row('f', 1, 'T-1 Check.', 'Checked.\n\nCONTINUE: N/A'));
  assert.deepEqual([nonAnswer.how, nonAnswer.nextStep, nonAnswer.unavailable], ['handed_on', undefined, true]);
  const [plainProse] = observe(row('g', 1, 'T-1 Check.', 'Checked postcard widths on macOS.'));
  assert.deepEqual([plainProse.how, plainProse.nextStep, plainProse.unavailable], ['finished', undefined, undefined]);
  const [omitted] = observe(row('h', 1, 'T-1 Check.', 'COMMIT T-1: ' + sha + '\nCONTINUE: none', { resultOmitted: true }));
  assert.deepEqual([omitted.how, omitted.unavailable, omitted.reports], ['handed_on', true, undefined]);
  assert.deepEqual(observe(row('i', 1, 'T-1 Check.', 'COMMIT T-1: ' + sha, { status: 'completed' }, { stoppedThere: undefined })), []);
});
