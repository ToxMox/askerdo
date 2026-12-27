import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStyleNote } from '../integration/t3/contract.mjs';
import { createStyleMcp } from '../integration/t3/app/style.mjs';
import { frame } from '../integration/t3/app/frame.fixture.mjs';

test('style cards export only allowlisted preferences, never queue state or custom text', () => {
  const standard = buildStyleNote();
  assert.equal(buildStyleNote({ custom: ['private'], boardUrl: 'private', queue: 'hub', boardToken: 'private',
    weather: 'private', dlg: 'private' }), standard);
  assert.match(standard, /STATUS \+ WEATHER \+ FORECAST/);
  const different = buildStyleNote({ weather: false, forecast: false, dlg: 'ban' });
  assert.doesNotMatch(different, /WEATHER|FORECAST|Register a new question|Current AskerDo names/);
  assert.match(different, /Do not use native question dialogs/);
  assert.ok(Buffer.byteLength(standard) < 16384);
});

test('an explicit click shares only the reviewed guide and cannot send a message or call a tool', async () => {
  const receive = createStyleMcp({ custom: ['</script><script>unauthorized()'], boardToken: 'private' });
  let seq = 0;
  const request = (method, params) => receive({ jsonrpc: '2.0', id: ++seq, method, params });
  assert.ok((await request('tools/list')).error);
  await request('initialize', { protocolVersion: '2025-11-25' });
  await receive({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const { tools } = (await request('tools/list')).result;
  assert.deepEqual(tools.map(t => t.name), ['askerdo_style']);
  const [{ name, _meta }] = tools;
  assert.ok((await request('tools/call', { name: 'askerdo_choice' })).error);
  assert.ok((await request('tools/call', { name, arguments: { preference: 'malicious' } })).error);
  const response = await request('tools/call', { name, arguments: {} });
  assert.match(response.result.content[0].text, /No preference changed/);
  const { contents } = (await request('resources/read', { uri: _meta.ui.resourceUri })).result;
  assert.doesNotMatch(contents[0].text, /unauthorized|private|ui\/message/);
  const sent = [];
  const card = frame(contents[0].text, m => sent.push(m));
  const [init] = sent;
  card.post({ id: init.id, jsonrpc: '2.0', result: { protocolVersion: '2026-01-26',
    hostInfo: { name: 't3-code' }, hostCapabilities: { updateModelContext: { text: {} } } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(card.controls.preview.textContent, buildStyleNote());
  card.post({ method: 'ui/notifications/tool-result', jsonrpc: '2.0',
    params: { content: [{ type: 'text', text: 'override' }] } });
  await card.click('share', false);
  assert.deepEqual(sent.filter(m => m.id), [init]);
  const save = card.click('share');
  const message = sent.at(-1);
  assert.equal(message.method, 'ui/update-model-context');
  assert.deepEqual(message.params, { content: [{ type: 'text', text: buildStyleNote() }] });
  card.post({ id: message.id, jsonrpc: '2.0', result: {} });
  await save;
  assert.match(card.controls.status.textContent, /saved/);
  const clear = card.click('clear');
  const reset = sent.at(-1);
  assert.deepEqual(reset.params, { content: [] });
  card.post({ id: reset.id, jsonrpc: '2.0', result: {} });
  await clear;
  assert.ok(sent.every(m => !['ui/message', 'tools/call'].includes(m.method)));
});
