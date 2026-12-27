import test from 'node:test';
import assert from 'node:assert/strict';
import { createStyleMcp } from '../integration/t3/app/style.mjs';
import { withCheckpoints } from '../integration/t3/chat-checkpoint.mjs';
import { isCheckpointNote } from '../integration/t3/ui/checkpointNote.ts';

const note = {
  version: 1, intent: 'Compare the sample layouts.', decisions: ['Keep the heading short.'],
  verification: ['Basic checks passed.'], next: 'Review the narrow layout.', open: ['Is the icon clear?'],
};
const name = 'askerdo_checkpoint';
const call = input => ({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: input } });

test('a checkpoint has six exact fields, dense lists and no extra data or computed properties', () => {
  assert.ok(isCheckpointNote(note));
  assert.ok(isCheckpointNote({ ...note, decisions: [], verification: [], open: [] }));
  for (const key of Object.keys(note)) {
    const copy = { ...note };
    delete copy[key];
    assert.equal(isCheckpointNote(copy), false);
    assert.equal(isCheckpointNote({ ...note, [key]: null }), false);
  }
  const getter = Object.defineProperty({ ...note }, 'intent', { get() { assert.fail('Read accessor'); } });
  for (const bad of [null, 0, [], 'sample', getter, Object.create(note), { ...note, version: '1' },
    { ...note, version: 2 }, { ...note, board: 'sample' }, { ...note, next: {} },
    { ...note, [Symbol()]: true }, { ...note, decisions: Array(1) },
    { ...note, open: Object.assign([], { extra: true }) }, { ...note, verification: [['Nested']] }])
    assert.equal(isCheckpointNote(bad), false);
});

test('checkpoint sizes count Unicode scalars per line and UTF-8 bytes for the complete JSON', () => {
  for (const field of ['decisions', 'verification', 'open']) {
    assert.ok(isCheckpointNote({ ...note, [field]: Array(5).fill('Sample') }));
    assert.equal(isCheckpointNote({ ...note, [field]: Array(6).fill('Sample') }), false);
  }
  for (const character of ['a', 'é', '\u{10428}']) {
    assert.ok(isCheckpointNote({ ...note, intent: character.repeat(320) }));
    assert.equal(isCheckpointNote({ ...note, intent: character.repeat(321) }), false);
  }
  const full = { ...note, next: '', decisions: Array(4).fill('文'.repeat(320)) };
  full.next = 'x'.repeat(4096 - Buffer.byteLength(JSON.stringify(full)));
  assert.equal(Buffer.byteLength(JSON.stringify(full)), 4096);
  assert.ok(isCheckpointNote(full));
  assert.equal(isCheckpointNote({ ...full, next: full.next + 'x' }), false);
});

test('every field screens single lines for private material, commands, paths and invisible controls', () => {
  const unsafe = [
    '', ' ', ' Trim', 'Trim ', 'a\nb', 'a\rb', 'a\tb', 'a\x00b', 'a\x85b', 'a\u061cb', 'a\u200bb',
    'a\u2028b', 'a\u2029b', 'a\u202eb', 'a\u2067b', 'a\ufeffb', 'a\ud800b', 'a\ufe0fb',
    'C:\\demo\\sample', '/tmp/sample', '../demo', 'folder／demo', 'demo.invalid', 'sample@example.invalid',
    'https://example.invalid', 'file:sample', '127.0.0.1', '<em>sample</em>', 'git status', 'npm test',
    'Get-ChildItem', 'echo $DEMO', 'Run --sample', 'Bearer sample', 'api_key: sample', 'password=sample',
    'sk-sample', 'ghp_sample', '-----BEGIN SAMPLE-----', 't3-' + '0'.repeat(64), 'track:sample',
    'threadId: sample', 'session_sample', 'run-sample', 'leaseSeq: 2', 'tr000001',
    '00000000-0000-0000-0000-000000000000', 'a'.repeat(64),
  ];
  for (const value of unsafe) {
    for (const key of ['intent', 'next', 'open', 'verification', 'decisions']) {
      const entry = Array.isArray(note[key]) ? [value] : value;
      assert.equal(isCheckpointNote({ ...note, [key]: entry }), false, key + ' sample ' + unsafe.indexOf(value));
    }
  }
});

test('opt-in checkpoint only validates after initialization, without forwarding or echoing input', async () => {
  const base = createStyleMcp();
  const delegated = [];
  const receive = withCheckpoints(message => { delegated.push(message); return base(message); });
  assert.equal((await receive(call(note))).error.code, -32002);
  await receive({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  await receive({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal((await base(call(note))).error.code, -32602);
  const list = () => receive({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const { tools } = (await list()).result;
  assert.deepEqual(tools.map(tool => tool.name), ['askerdo_style', name]);
  const { inputSchema, annotations, _meta } = tools[1];
  assert.equal(inputSchema.additionalProperties, false);
  assert.deepEqual(inputSchema.required, Object.keys(note));
  assert.equal(inputSchema.properties.version.const, 1);
  assert.equal(inputSchema.properties.open.maxItems, 5);
  assert.equal(inputSchema.properties.open.items.maxLength, 320);
  assert.deepEqual(annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  assert.deepEqual(_meta, { ui: { visibility: ['model'] } });
  inputSchema.required.pop();
  assert.deepEqual((await list()).result.tools[1].inputSchema.required, Object.keys(note));
  const ok = await receive(call(note));
  assert.equal(ok.result.isError, undefined);
  assert.match(ok.result.content[0].text, /T3 may keep it.*No board change.*permission grant/);
  assert.deepEqual(await receive(call({ ...note, intent: 'A different example.' })), ok);
  const bad = await receive(call({ ...note, next: 'Bearer sample' }));
  assert.equal(bad.result.isError, true);
  const prose = await receive(call({ ...note, decisions: ['Use separate PowerShell calls.'] }));
  assert.equal(prose.result.isError, true);
  assert.match(prose.result.content[0].text, /shell/i);
  assert.doesNotMatch(JSON.stringify(prose), /PowerShell calls/);
  assert.deepEqual(await receive(call({ ...note, decisions: ['Use separate calls.'] })), ok);
  assert.deepEqual(await receive(call(undefined)), bad);
  assert.doesNotMatch(JSON.stringify({ delegated, ok, bad }), /sample layouts|Bearer sample|different example/);
  assert.equal(await receive({ ...call(note), id: undefined }), null);
});
