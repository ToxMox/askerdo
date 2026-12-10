/* Notification destinations against one local HTTP server shaped by what each
 * service takes and returns. Nothing is sent to a real service. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { tempDir } from './helpers/sandbox.mjs';
import {
  changeDestinations, createDestinations, destinationsView, pausedDestinations, readAway, readDestinations,
} from '../lib/destinations.mjs';
import { saveSettings } from '../lib/notify.mjs';

/* The fake: each route answers as its service does; every request is recorded. */
async function fakeServices(t) {
  const seen = [];
  const plan = { flaky: 1 };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const json = (st, o, h = {}) => { res.writeHead(st, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/1/messages.json') {
        const p = new URLSearchParams(body);
        if (!p.get('token') || !p.get('user') || !p.get('message')) return json(400, { status: 0, errors: ['user identifier is invalid'] });
        return json(200, { status: 1, request: 'r1', ...(p.get('priority') === '2' ? { receipt: 'rc1' } : {}) });
      }
      if (u.pathname.startsWith('/1/receipts/cancel_by_tag/')) return json(200, { status: 1 });
      if (u.pathname === '/ntfy/' && req.method === 'POST') return json(200, { id: 'n1', topic: JSON.parse(body).topic });
      if (/^\/ntfy\/[^/]+\/[^/]+\/clear$/.test(u.pathname)) return json(200, { id: 'n2' });
      if (u.pathname === '/slack/ok') { res.writeHead(200); return res.end('ok'); }
      if (u.pathname === '/slack/gone') { res.writeHead(404); return res.end('no_service'); }
      if (u.pathname === '/webhooks/1/tok' && u.searchParams.get('wait') === 'true') return json(200, { id: '999', content: 'x' });
      if (u.pathname === '/webhooks/1/tok/messages/999' && req.method === 'PATCH') return json(200, { id: '999' });
      if (u.pathname.startsWith('/webhooks/2/')) return json(404, { message: 'Unknown Webhook', code: 10015 });
      if (u.pathname === '/flaky') {
        if (plan.flaky-- > 0) { res.writeHead(503, { 'retry-after': '120' }); return res.end(); }
        res.writeHead(204); return res.end();
      }
      res.writeHead(200); return res.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  /* Pushover has one fixed host: the fetch seam points it at the fake */
  const fetch = (url, init) => globalThis.fetch(String(url).replace('https://api.pushover.net', base), init);
  return { seen, base, fetch };
}

function rig(t, fake, over = {}) {
  const root = tempDir('nd-notify-', t);
  mkdirSync(join(root, 'board'), { recursive: true });
  const lines = [];
  const waits = [];
  const paused = [];
  const d = createDestinations({
    root, fetch: fake.fetch, log: (l) => lines.push(l), sleep: async (ms) => { waits.push(ms); },
    onPause: (dest, reason) => paused.push({ dest, reason }), ...over,
  });
  const add = (destination) => {
    const r = changeDestinations(root, { op: 'add', destination });
    assert.ok(r.ok, r.error);
    return r.destination;
  };
  return { root, d, lines, waits, paused, add };
}

const FRAME = {
  kind: 'blocker', title: 'the store shape', blocking: true, place: 'AskerDo · track Destinations',
  pick: 'Keep it local', card: 'https://board.example.net/r/Q12', question: 'Q12',
};
const ALL = ['blocking', 'open', 'woken', 'closed', 'task-completed', 'task-dropped', 'plan-closed', 'handoff', 'track', 'needs-you', 'depth'];

test('each kind sends the request its service takes', async (t) => {
  const fake = await fakeServices(t);
  const { d, add } = rig(t, fake);
  add({ kind: 'pushover', token: 'apptoken1', user: 'userkey1', when: 'always' });
  add({ kind: 'ntfy', server: fake.base + '/ntfy', topic: 'my-topic', token: 'tk_secret' });
  add({ kind: 'slack', url: fake.base + '/slack/ok' });
  add({ kind: 'discord', url: fake.base + '/webhooks/1/tok', mention: '42' });
  add({ kind: 'webhook', url: fake.base + '/hook', headers: { 'X-Key': 'hdr-secret' } });
  const out = await d.offer(FRAME, { event: 'blocking', id: 'Q12', away: 'unknown' });
  assert.equal(out.length, 5);
  assert.ok(out.every((r) => r.ok), JSON.stringify(out));

  const po = new URLSearchParams(fake.seen.find((r) => r.url === '/1/messages.json').body);
  assert.equal(po.get('token'), 'apptoken1');
  assert.equal(po.get('priority'), '1', 'a blocker under high is priority 1');
  assert.ok(po.get('title').includes('the store shape'));
  assert.ok(po.get('message').includes('Keep it local'));
  assert.equal(po.get('url'), FRAME.card);

  const nt = fake.seen.find((r) => r.url === '/ntfy/');
  const nj = JSON.parse(nt.body);
  assert.equal(nj.topic, 'my-topic');
  assert.equal(nj.priority, 4);
  assert.equal(nj.click, FRAME.card);
  assert.ok(nj.sequence_id.includes('Q12'));
  assert.equal(nt.headers.authorization, 'Bearer tk_secret');

  const sl = JSON.parse(fake.seen.find((r) => r.url === '/slack/ok').body);
  assert.ok(sl.text.includes('<' + FRAME.card + '|'));

  const dc = fake.seen.find((r) => r.url.startsWith('/webhooks/1/tok?'));
  const dj = JSON.parse(dc.body);
  assert.deepEqual(dj.allowed_mentions, { parse: [], users: ['42'] });
  assert.ok(dj.content.includes('<@42>'));

  const wh = fake.seen.find((r) => r.url === '/hook');
  assert.equal(wh.headers['x-key'], 'hdr-secret');
  const wj = JSON.parse(wh.body);
  assert.equal(wj.source, 'askerdo');
  assert.equal(wj.blocking, true);
  assert.equal(wj.id, 'Q12');

  /* a template fills each value escaped for its content type; a loopback card is no link */
  const id = add({ kind: 'webhook', url: fake.base + '/tpl', body: '{"t":"{title}","u":"{url}"}' });
  await d.offer({ ...FRAME, title: 'say "hi"', card: 'http://127.0.0.1:9/r/Q13' }, { event: 'open', id: 'Q13', away: 'here' });
  const tj = JSON.parse(fake.seen.find((r) => r.url === '/tpl').body);
  assert.ok(tj.t.includes('say "hi"'));
  assert.equal(tj.u, '');
  assert.ok(id);

  /* Slack text is escaped, so a title cannot ping the channel */
  const before = fake.seen.length;
  await d.offer({ ...FRAME, title: '<!here> a & b' }, { event: 'open', id: 'Q14', away: 'here' });
  const st = JSON.parse(fake.seen.slice(before).find((r) => r.url === '/slack/ok').body).text;
  assert.ok(!st.includes('<!here>') && st.includes('&lt;!here&gt;') && st.includes('<' + FRAME.card + '|'));
});

test('the gates: the event list, away against here and unknown, the failure pause', async (t) => {
  const fake = await fakeServices(t);
  const { d, add, root } = rig(t, fake);
  const phone = add({ kind: 'ntfy', server: fake.base + '/ntfy', topic: 'phone' });
  const chat = add({ kind: 'slack', url: fake.base + '/slack/ok', events: ['handoff'] });
  assert.equal(readDestinations(root).find((x) => x.id === phone).when, 'away', 'a phone kind defaults to away');
  const hits = (since) => fake.seen.slice(since).map((r) => r.url);

  let n = fake.seen.length;
  await d.offer(FRAME, { event: 'blocking', id: 'Q1', away: 'here' });
  assert.deepEqual(hits(n), [], 'here: the phone waits, and blocking is not in the chat list');
  n = fake.seen.length;
  await d.offer(FRAME, { event: 'blocking', id: 'Q2', away: 'unknown' });
  assert.deepEqual(hits(n), ['/ntfy/'], 'a PC that cannot tell sends');
  n = fake.seen.length;
  await d.offer(FRAME, { event: 'blocking', id: 'Q2', away: 'away' });
  assert.deepEqual(hits(n), [], 'the same event for the same record is not sent twice');
  n = fake.seen.length;
  await d.offer({ ...FRAME, kind: 'handoff', blocking: false }, { event: 'handoff', id: 'TR-1', away: 'here' });
  assert.deepEqual(hits(n), ['/slack/ok']);

  changeDestinations(root, { op: 'set', id: chat, destination: { url: fake.base + '/slack/gone' } });
  await d.offer({ ...FRAME, kind: 'handoff' }, { event: 'handoff', id: 'TR-2', away: 'here' });
  n = fake.seen.length;
  await d.offer({ ...FRAME, kind: 'handoff' }, { event: 'handoff', id: 'TR-3', away: 'here' });
  assert.deepEqual(hits(n), [], 'a paused destination sends nothing');

  /* the burst: five at most, the fifth a summary */
  n = fake.seen.length;
  const items = ['Q20', 'Q21', 'Q22', 'Q23', 'Q24', 'Q25', 'Q26'].map((id) => ({ frame: FRAME, event: 'open', id }));
  await d.offerTick(items, { away: 'away' });
  const sent = fake.seen.slice(n).map((r) => JSON.parse(r.body));
  assert.equal(sent.length, 5);
  assert.ok(sent[4].message.includes('3 more'));
});

test('a temporary failure retries once; a permanent one pauses until a Test passes', async (t) => {
  const fake = await fakeServices(t);
  const { d, add, root, waits, paused, lines } = rig(t, fake);
  add({ kind: 'webhook', url: fake.base + '/flaky' });
  const out = await d.offer(FRAME, { event: 'open', id: 'Q5', away: 'here' });
  assert.ok(out[0].ok);
  assert.deepEqual(waits, [30000], 'Retry-After is honoured up to 30 seconds');

  const gone = add({ kind: 'discord', url: fake.base + '/webhooks/2/tok' });
  const r = await d.offer(FRAME, { event: 'open', id: 'Q6', away: 'here' });
  assert.ok(r.find((x) => x.destination === gone).permanent);
  assert.equal(paused.length, 1);
  assert.equal(pausedDestinations(root)[0].id, gone);
  assert.ok(destinationsView(root, 'here').destinations.find((x) => x.id === gone).failing.reason);
  assert.ok(lines.every((l) => !l.includes('/webhooks/') && !l.includes('127.0.0.1')), 'no URL in a log line');

  assert.ok((await d.test(gone)).error, 'a failing Test reports the reason');
  changeDestinations(root, { op: 'set', id: gone, destination: { url: fake.base + '/webhooks/1/tok' } });
  assert.deepEqual(pausedDestinations(root), [], 'an edit lifts the pause');
  assert.deepEqual(await d.test(gone), { ok: true });
});

test('the view carries no secret, a set without one keeps it, and the files stay in board/', async (t) => {
  const fake = await fakeServices(t);
  const { add, root } = rig(t, fake);
  const id = add({ kind: 'pushover', name: 'Phone', token: 'apptoken9', user: 'userkey9', blockers: 'emergency' });
  const hook = add({ kind: 'webhook', url: fake.base + '/hook', headers: { Authorization: 'Bearer zzz' } });
  const view = JSON.stringify(destinationsView(root, 'away'));
  for (const s of ['apptoken9', 'userkey9', 'zzz', fake.base]) assert.ok(!view.includes(s), s);
  const v = destinationsView(root, 'away');
  assert.deepEqual(v.destinations[0].token, { set: true });
  assert.ok(v.destinationKinds.length === 5 && v.destinationEvents.length === ALL.length);

  assert.ok(changeDestinations(root, { op: 'set', id, destination: { name: 'Pocket', token: '' } }).ok);
  const kept = readDestinations(root).find((x) => x.id === id);
  assert.equal(kept.token, 'apptoken9');
  assert.equal(kept.name, 'Pocket');
  /* null clears an optional secret and is refused for a required one */
  assert.ok(changeDestinations(root, { op: 'set', id: hook, destination: { headers: null } }).ok);
  assert.deepEqual(destinationsView(root, 'away').destinations.find((x) => x.id === hook).headers, { set: false });
  assert.ok(changeDestinations(root, { op: 'set', id, destination: { token: null } }).error);
  assert.ok(changeDestinations(root, { op: 'set', id, destination: { blockers: 'loud' } }).error);
  assert.ok(changeDestinations(root, { op: 'add', destination: { kind: 'slack' } }).error, 'a required field');

  /* a settings write keeps the destinations, and carries the away minutes */
  saveSettings(root, { enabled: false, away: { afterMin: 7 } });
  assert.equal(readDestinations(root).length, 2);
  assert.equal(readAway(root).afterMin, 7);
  assert.deepEqual(readdirSync(root).sort(), ['board']);
  assert.ok(readFileSync(join(root, 'board', 'notify.json'), 'utf8').includes('apptoken9'));
});

test('a settled question takes back what was sent for it', async (t) => {
  const fake = await fakeServices(t);
  const { d, add } = rig(t, fake);
  add({ kind: 'ntfy', server: fake.base + '/ntfy', topic: 'phone', when: 'always' });
  add({ kind: 'discord', url: fake.base + '/webhooks/1/tok' });
  add({ kind: 'pushover', token: 'apptoken1', user: 'userkey1', blockers: 'emergency', when: 'always' });
  add({ kind: 'slack', url: fake.base + '/slack/ok' });
  await d.offer(FRAME, { event: 'blocking', id: 'Q12', away: 'here' });
  const n = fake.seen.length;
  assert.equal(await d.retract('Q12'), 3);
  const back = fake.seen.slice(n);
  assert.ok(back.some((r) => r.method === 'PUT' && r.url.endsWith('/clear')));
  const edit = back.find((r) => r.method === 'PATCH' && r.url === '/webhooks/1/tok/messages/999');
  assert.ok(JSON.parse(edit.body).content.includes('~~'));
  assert.ok(back.some((r) => r.url.startsWith('/1/receipts/cancel_by_tag/')));
  assert.equal(await d.retract('Q12'), 0, 'taken back once');
});
