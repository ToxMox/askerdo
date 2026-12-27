import assert from 'node:assert/strict';
import test from 'node:test';
import { continuationNote, withContinuity } from '../integration/t3/app/continuity.mjs';
import { frame } from '../integration/t3/app/frame.fixture.mjs';
import { createStyleMcp } from '../integration/t3/app/style.mjs';
import { buildStyleNote, continuationRule } from '../integration/t3/contract.mjs';

const name = 'askerdo_continuity';
const uri = 'ui://askerdo/continuity.html';
const styleUri = 'ui://askerdo/style.html';
const jsonrpc = '2.0';

async function connect(receive) {
  let id = 0;
  const send = (method, params) => receive({ jsonrpc, id: ++id, method, params });
  assert.equal((await send('resources/read', { uri })).error.code, -32002);
  const init = await send('initialize', { protocolVersion: '2025-11-25' });
  assert.deepEqual(init.result.capabilities, { tools: {}, resources: {} });
  assert.equal((await send('tools/call', { name })).error.code, -32002);
  assert.equal(await receive({ jsonrpc, method: 'notifications/initialized' }), null);
  return send;
}

async function openFrame(host = 't3-code') {
  const send = await connect(withContinuity(createStyleMcp()));
  const { contents } = (await send('resources/read', { uri })).result;
  const messages = [];
  const app = frame(contents[0].text, message => messages.push(message));
  const [init] = messages;
  assert.equal(init.method, 'ui/initialize');
  app.post({ jsonrpc, id: init.id, result: { protocolVersion: '2026-01-26',
    hostInfo: { name: host }, hostCapabilities: { updateModelContext: { text: {} } } } });
  await new Promise(resolve => setImmediate(resolve));
  return { ...app, messages, updates: () => messages.filter(m => m.method === 'ui/update-model-context') };
}

test('the frame saves exactly the user-reviewed preview and clears only its own note', async () => {
  const { controls, post, click, messages, updates } = await openFrame();
  assert.equal(controls.heading.textContent, 'AskerDo continuity reminder');
  assert.equal(controls.share.textContent, 'Save reminder');
  assert.equal(controls.preview.textContent, continuationNote);
  assert.equal(controls.preview.tabIndex, 0);
  assert.match(controls.help.textContent, /starts no work/);
  post({ jsonrpc, method: 'ui/notifications/tool-result', params: { content: [{ type: 'text', text: 'override' }] } });
  await click('share', false);
  await click('clear', false);
  assert.equal(updates().length, 0);
  const saving = click('share');
  await click('clear');
  assert.equal(updates().length, 1);
  const [save] = updates();
  assert.deepEqual(save.params, { content: [{ type: 'text', text: continuationNote }] });
  post({ jsonrpc, id: save.id, result: {} }, {});
  assert.equal(controls.clear.disabled, true);
  post({ jsonrpc, id: save.id, result: {} });
  await saving;
  assert.match(controls.status.textContent, /saved/);
  const clearing = click('clear');
  const clear = updates()[1];
  assert.deepEqual(clear.params, { content: [] });
  post({ jsonrpc, id: clear.id, result: {} });
  await clearing;
  assert.match(controls.status.textContent, /cleared/);
  assert.ok(messages.every(m => !['ui/message', 'tools/call'].includes(m.method)));
});

test('a rejected update stays unconfirmed and an unsupported or closed frame cannot send context', async () => {
  const other = await openFrame('other');
  await other.click('share');
  await other.click('clear');
  assert.equal(other.updates().length, 0);
  const { click, post, controls, updates } = await openFrame();
  const saving = click('share');
  post({ jsonrpc, id: updates()[0].id, error: { message: 'private' } });
  await saving;
  assert.match(controls.status.textContent, /unconfirmed/);
  assert.doesNotMatch(controls.status.textContent, /private/);
  post({ jsonrpc, method: 'ui/resource-teardown', id: 'close' });
  await click('share');
  await click('clear');
  assert.equal(updates().length, 1);
});

test('mounting the opt-in tool preserves style and queue visibility and resource routing', async () => {
  const plain = await connect(createStyleMcp());
  const style = (await plain('resources/read', { uri: styleUri })).result;
  assert.ok(!style.contents[0].text.includes(continuationRule));
  assert.ok(!buildStyleNote().includes(continuationRule));
  assert.ok((await plain('tools/call', { name })).error);
  const send = await connect(withContinuity(createStyleMcp()));
  assert.deepEqual((await send('tools/list')).result.tools.map(t => t.name), ['askerdo_style', name]);
  assert.deepEqual((await send('resources/list')).result.resources.map(r => r.uri), [styleUri, uri]);
  assert.deepEqual((await send('resources/read', { uri: styleUri })).result, style);
  assert.ok((await send('resources/read', { uri })).result.contents[0].text.includes(continuationRule));
  assert.ok((await send('resources/read', { uri: uri + '?other' })).error);
  assert.match((await send('tools/call', { name, arguments: {} })).result.content[0].text, /Preview only/);
  assert.match((await send('tools/call', { name: 'askerdo_style' })).result.content[0].text, /No preference changed/);
  assert.match(continuationNote, /Stop when that work is complete/);
  for (const args of [{ note: 'private' }, null, []])
    assert.equal((await send('tools/call', { name, arguments: args })).error.code, -32602);
});
