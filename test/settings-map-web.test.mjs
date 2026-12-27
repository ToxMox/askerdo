import test from 'node:test';
import assert from 'node:assert/strict';
import { startBoard, boardLoginLink } from '../lib/board-call.mjs';
import { putRecord } from '../server/records.mjs';

test('map actions require the signed-in browser, the reviewed scope and an unchanged board', async t => {
  const b = await startBoard();
  t.after(() => b.close());
  putRecord(b.db, { key: 'ws000001', kind: 'workstream', slug: 'demo', body: '',
    fields: { key: 'ws000001', id: 'WS-1', status: 'open', name: 'Hello </script><script>bad()', projects: ['C:/demo'] } });
  const link = await boardLoginLink('/settings/map', { url: b.url, token: b.token });
  const signed = await fetch(link.url, { redirect: 'manual' });
  const cookie = signed.headers.get('set-cookie').split(';')[0];
  const url = b.url + '/settings/map';
  const get = path => fetch(url + path, { headers: { cookie } });
  const post = (path, form, headers = { origin: b.url, cookie }) =>
    fetch(url + '/' + path, { method: 'POST', headers, body: new URLSearchParams(form) });
  assert.equal((await fetch(url)).status, 401);
  const page = await (await get('?focus=WS-1')).text();
  assert.match(page, /map-client.mjs\?v=/);
  assert.doesNotMatch(page, /<script>bad/);
  const asset = page.match(/src="(\/web\/map-client.mjs[^"]+)"/)[1];
  assert.match(await (await fetch(b.url + asset)).text(), /draw.mjs\?v=/);
  assert.equal((await get('/data?focus=WS-2')).status, 404);
  const read = async () => (await get('/data?focus=WS-1')).json();
  const { revision, project, focus } = await read();
  assert.equal(focus, 'WS-1');
  const projectPage = await fetch(b.url + '/settings?scope=project&record=C%3A%2Fdemo', { headers: { cookie } });
  assert.equal(projectPage.status, 200);
  assert.ok((await projectPage.text()).includes('href="/settings/map?focus=' + project + '"'));
  assert.equal((await (await get('/data?focus=ws000001')).json()).focus, 'WS-1');
  assert.equal((await get('/data?focus=WS-1&project=WS-1')).status, 404);
  const workstream = await fetch(b.url + '/ws/WS-1', { headers: { cookie } });
  assert.match(await workstream.text(), /href="\/settings\/map\?focus=WS-1"/);
  const form = { revision, project, focus, op: 'set', key: 'agent.on', value: 'on' };
  for (const route of ['preview', 'save']) {
    assert.equal((await post(route, form, { origin: b.url, authorization: 'Bearer ' + b.token })).status, 401);
    assert.equal((await post(route, form, { cookie })).status, 403);
    assert.equal((await post(route, form, { cookie, origin: 'https://other.example' })).status, 403);
  }
  assert.equal((await post('save', form)).status, 400);
  const preview = await (await post('preview', form)).json();
  assert.equal(preview.after, true, JSON.stringify(preview));
  assert.equal((await read()).revision, revision);
  const approved = { ...form, confirmation: preview.confirmation };
  assert.equal((await post('save', { ...approved, value: 'off' })).status, 400);
  assert.equal((await post('save', approved)).status, 200);
  assert.equal((await post('save', approved)).status, 400);
  const after = await read();
  assert.equal(after.rows.find(r => r.key === form.key).source, focus);
  const audit = b.db.prepare('SELECT actor, pc FROM activity ORDER BY seq DESC LIMIT 1').get();
  assert.deepEqual([audit.actor, audit.pc], ['user', 'test']);
});
