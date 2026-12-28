// Answers the user types in T3, on a real board with the real helper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { openCompanion } from '../integration/t3/companion.mjs';
import { companionBoard } from '../integration/t3/companion-replies.mjs';
import { ownerEvents, panelReplies } from '../integration/t3/owner-events.mjs';
import { openProject } from '../integration/t3/project-connection.mjs';
import { sessionFor } from '../integration/t3/identity.mjs';
import { ownWords, typedAnswers } from '../integration/t3/typed-answers.mjs';
import { quotedIn } from '../lib/mod-core.mjs';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';

const link = 'Compare C:\\work\\plan.md with https://example.com/a first.';

let asks = 0;
async function chat(t, paired = true, between = (name, input, run) => run(), { driver = 'codex' } = {}) {
  const directory = tempDir('askerdo-t3-');
  const board = await startBoard();
  const env = { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token };
  const writes = [];
  const call = (name, input, actor) => {
    if (name === 'answer' || (name === 'leasedWrite' && /^answer/.test(input.operation))) writes.push(input);
    return between(name, input, () => boardCall(name, input, { ...actor, env, direct: true }));
  };
  const run = { id: 'run', threadId: 'root', providerThreadId: 'leg', providerInstanceId: 'one', status: 'running', rootNodeId: 'main' };
  const data = {
    thread: { id: 'root', projectId: 'proj', providerInstanceId: 'one', activeProviderThreadId: 'leg',
      lineage: { rootThreadId: 'root', parentThreadId: null, relationshipToParent: null },
      forkedFrom: null, worktreePath: null, deletedAt: null, archivedAt: null },
    providerThreads: [{ id: 'leg', driver, providerInstanceId: 'one', appThreadId: 'root', ownerNodeId: null, providerSessionId: 's',
      status: 'active', nativeThreadRef: { strength: 'strong', driver, nativeId: 'n' } }],
    providerSessions: [{ id: 's', driver, providerInstanceId: 'one', cwd: directory, status: 'running' }],
    runs: [run], messages: [], turnItems: [], nodes: [],
  };
  const selection = { threadId: 'root', environmentId: 'lab' };
  const session = sessionFor({ ...selection, board: companionBoard(board.url), projectId: 'proj', cwd: directory });
  const ws = await call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test', projects: [directory] });
  const newTrack = async (name, by) => (await call('newTrack', { workstream: ws.id, name, session: by }, { session: by })).key;
  const track = await newTrack('Sample', paired ? session : 'other');
  const view = await call('trackView', { track, leaseSequence: true });
  const readOwner = async () => ({ ...data, events: ownerEvents(data), replies: panelReplies(data) });
  const receipts = [], localServer = async body => { if (body.receipt) receipts.push(body.receipt); return {}; };
  const config = { localServer, track, directory, leaseSeq: view.leaseSeq, selection, call, read: async () => data, boardOrigin: board.url };
  const open = () => paired ? openCompanion({ ...config, proposals: true, readOwner }) : openProject({ ...config, readOwner });
  let host = await open();
  t.after(async () => { await host.close(); await board.close(); board.db.close(); dropTempDir(directory); });
  return { directory, board, call, data, host, session, view, ws, writes, newTrack,
    // The next connection, with whatever happened while none ran.
    async reopen(meanwhile) { await host.close(); await meanwhile(); host = await open(); await host.refresh(); },
    // What this PC's local server was told of each typed answer.
    receipts,
    ask: (fields, by = session) => call('register', { name: 'Sample', topic: 'ask ' + ++asks, blocking: false, session: by, ...(paired && { track: view.id }), projectDir: directory, ...fields }, { session: by }),
    say(text, extra = {}) {
      const id = 'm' + data.messages.length, base = { threadId: 'root', runId: 'run', nodeId: 'main', providerThreadId: 'leg',
        createdBy: 'user', creationSource: 'web', text };
      data.messages.push({ ...base, id, role: 'user', streaming: false, attachments: [], createdAt: new Date().toISOString(), ...extra });
      data.turnItems.push({ ...base, ...extra, id: 'item-' + id, type: 'user_message', messageId: id, status: 'completed', parentItemId: null });
      return id;
    },
    show: id => call('show', { id }) };
}

const options = [{ type: 'a', option: 'Small', then: link }, { type: 'b', option: 'Large', then: 'More room', catch: 'Slower' }];
const kinds = {
  choice: { kind: 'choice', ask: 'Which size?', because: link, pick: 'a', options },
  go: { kind: 'go', ask: 'Run it now?', pick: 'a', runs: [{ step: 'Copy D:\\in to /srv/out', note: 'two minutes' }, { step: 'Delete the old copy', oneWay: true }],
    options: [{ type: 'a', option: 'Go', then: 'Both steps run' }, { type: 'b', option: 'Hold', then: 'Nothing runs' }] },
  look: { kind: 'look', ask: 'Does the page look right?', where: 'https://example.com/page', try: [{ do: 'Open it', expect: 'A list from C:\\data' }] },
  general: { kind: 'general', ask: 'What should it be called?', why: link },
};

test('a token typed anywhere in the user\'s own message answers once and leaves a receipt', async t => {
  const { host, receipts, ask, say, show, writes, reopen } = await chat(t);
  const ids = [];
  for (const fields of [kinds.choice, kinds.go, kinds.choice, kinds.choice, kinds.choice]) ids.push((await ask(fields)).id);
  const [first, go, third, quoted, doubt] = ids.map(id => id.slice(1));
  await pause(1100);
  await host.refresh();
  const long = say('The Mac timing matters most, see C:\\mac\\log.txt\n' + first + 'a');
  const several = say('Go with Q' + go + 'a and ' + third + 'b because it is faster', { attachments: [{ id: 'picture' }] });
  say('> ' + quoted + 'a\n```\n' + quoted + 'b\n```\nThe log said "' + quoted + 'a"');
  const unsure = say('What does Q' + doubt + 'a do?');
  say(quoted + 'a', { createdBy: 'agent' });
  await host.refresh();
  assert.match((await show('Q' + first)).answer, /Mac timing matters/);
  assert.deepEqual(await Promise.all([go, third, quoted, doubt].map(async n => (await show('Q' + n)).status)), ['answered', 'answered', 'open', 'open']);
  assert.match((await show('Q' + third)).answer, /because it is faster/);
  // Answered already: the same answer again is fine, another one from a second device is not saved and hears which stands.
  const again = say('Q' + first + 'a');
  const other = say('Q' + first + 'b', { creationSource: 'mobile' });
  await host.refresh();
  assert.deepEqual(receipts.map(r => [r.message, r.token, r.state]), [[long, first + 'a', 'saved'], [several, go + 'a', 'saved'],
    [several, third + 'b', 'saved'], [unsure, doubt + 'a', 'unclear'], [again, first + 'a', 'already'], [other, first + 'b', 'taken']]);
  assert.equal(receipts.at(-1).stands, first + 'a');
  assert.equal(writes.length, 3);

  // Two devices at the same moment: the first message is saved, the other is told so.
  const raced = (await ask({ ...kinds.choice, because: 'It fits.', options: [{ ...options[0], then: 'Less room' }, options[1]] })).id.slice(1);
  await host.refresh();
  await pause(1100);
  say(raced + 'b');
  say(raced + 'a', { creationSource: 'mobile' });
  await host.refresh();
  assert.deepEqual(receipts.slice(-2).map(r => [r.token, r.state, r.stands]), [[raced + 'b', 'saved', undefined], [raced + 'a', 'taken', raced + 'b']]);
  assert.match((await show('Q' + raced)).answer, /Large/);

  // Sent from a phone while no helper ran, as during a provider change: saved once the chat is connected again.
  await reopen(async () => say(quoted + 'b', { creationSource: 'mobile' }));
  assert.match((await show('Q' + quoted)).answer, /Large/);
  assert.equal((await show('Q' + doubt)).status, 'open');
});

test('a typed answer in a thread with no track is saved for the question that thread asked', async t => {
  const { host, receipts, ask, say, show } = await chat(t, false);
  const { id } = await ask(kinds.choice);
  await pause(1100);
  const message = say('Fine by me.\n' + id.slice(1) + 'b');
  await host.refresh();
  assert.equal((await show(id)).status, 'answered');
  assert.deepEqual(receipts.map(r => [r.message, r.state]), [[message, 'saved']]);
});

test('typed answers are read from plain words only', () => {
  const read = text => typedAnswers(text).map(a => a.question + a.pick + (a.unclear ? '?' : '') + (a.loose ? '~' : ''));
  for (const [text, expected] of [['193a', ['Q193a']], ['Q193 a.', ['Q193a']], ['193a\n194b', ['Q193a', 'Q194b']], ['193a and 194b', ['Q193a', 'Q194b']],
    ['Fine, Q193a then', ['Q193a']], ['we do 193a today', ['Q193a~']], ['193a or 193b', ['Q193a?~']], ['not Q193a', ['Q193a?']], ['why Q193a?', ['Q193a?']],
    ['`193a`', []], ['"193a"', []], ['| 193a * | x |', []], ['### ❓ Q193: 193a\n- **193a** Yes (my pick)\n  - It lands', []], ['- 193a', ['Q193a~']], ['<paste>\n193a\n</paste>', []], ['see out/193a', []], ['give 5 a try', []],
    ['Board TR-1 · "x"\nI answered Q193 ("n"): 193a, "c".', []]]) assert.deepEqual(read(text), expected, text);
  // Words the user quotes or forwards are somebody else's; their own around them count.
  assert.deepEqual(['> put it last\nWhat does it mean?', '<paste>\nput it last\n</paste>\nSee this', '- **5a** Yes, put it last\n\nHm', 'Fine,\nput it last'].map(text => quotedIn(ownWords(text), 'put it last')), [false, false, false, true]);
  // A long hostile paste must not hold up the helper.
  const at = Date.now();
  for (const part of ['<a>', '```', '"', '1', '~~~\n']) typedAnswers(part.repeat(60000));
  assert.ok(Date.now() - at < 2000);
});
