/* The board server's API and event stream, over a real socket on
   127.0.0.1: what a PC hits when it writes, reconnects or signs in the phone. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { request } from 'node:http';
import { join } from 'node:path';
import { childEnv, tempDir } from './helpers/sandbox.mjs';
import { runCli } from './helpers/cli.mjs';

process.removeAllListeners('warning');
const { boardCall, boardEvents, boardJoin, boardJoinCode, boardLoginLink, boardRequest, lanAddresses, loginUrl, phoneUrl, reachableUrl, startBoard } = await import('../lib/board-call.mjs');
const { newToken, revokeToken } = await import('../server/api.mjs');
const { dataDir, storeRoot } = await import('../lib/node-helpers.mjs');
const { hostDir } = await import('../lib/board-host.mjs');
const { PROTOCOL } = await import('../server/paths.mjs');

process.env.ASKERDO_SANDBOX_HOME = tempDir('askerdo-store-');

function useBoard(b) {
  process.env.ASKERDO_BOARD_URL = b.url;
  process.env.ASKERDO_BOARD_TOKEN = b.token;
}

function raw(url, headers = {}) {
  return new Promise((ok, fail) => {
    request(url, { headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', fail).end();
  });
}

async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const lastSeq = (db) => db.prepare('SELECT max(seq) AS s FROM activity').get().s;

test('a dear read never holds the board\'s thread, and a picture is computed once per board change for every PC', async () => {
  const { openDb } = await import('../server/db.mjs');
  const { migrate } = await import('../server/migrate.mjs');
  const { runVerb } = await import('../server/verbs/index.mjs');
  /* a read thread held mid read: a write and a light read still answer meanwhile */
  let release;
  const held = new Promise((ok) => { release = ok; });
  const stuck = { run: () => held, once: (k, s, f) => f(), close: () => {} };
  const a = await startBoard({ readPool: stuck });
  const verb = (b, name, input, device = b.token) => boardRequest('POST', '/api/v1/verbs/' + name, { input }, { url: b.url, token: device });
  try {
    const dear = verb(a, 'pictureOverview', {});
    const ws = await verb(a, 'createRecord', { kind: 'workstream', name: 'Light', description: 'd' });
    assert.ok((await verb(a, 'listTracks', { workstream: ws.id })), 'a light read answered while the Overview was held');
    release(JSON.stringify({ ok: true, result: { ws: [] } }) + '\n');
    assert.deepEqual(await dear, { ws: [] });
  } finally { await a.close(); }
  /* the real threads on a board's file: the same answer as its own thread, once per change for two PCs */
  const dir = tempDir('askerdo-store-');
  const db = openDb(join(dir, 'board.db'));
  migrate(db);
  const b = await startBoard({ db });
  const other = newToken(db, 'pc2').token;
  try {
    const ws = await verb(b, 'createRecord', { kind: 'workstream', name: 'Docks', description: 'd' });
    await verb(b, 'newTrack', { name: 'Rope', workstream: ws.id });
    const one = await verb(b, 'pictureView', { workstream: ws.id });
    assert.deepEqual(await verb(b, 'pictureView', { workstream: ws.id }, other), one, 'the second PC is answered from the first one\'s');
    assert.deepEqual(one, JSON.parse(JSON.stringify(runVerb(db, 'pictureView', { workstream: ws.id }, {}))));
    assert.deepEqual([b.api.pool.counts.ran, b.api.pool.counts.kept], [1, 1]);
    await verb(b, 'noteRecord', { id: ws.id, text: 'a change' });
    await verb(b, 'pictureView', { workstream: ws.id });
    assert.equal(b.api.pool.counts.ran, 2, 'a change reads it again');
    /* a renewal writes no activity row, yet the run it heard reads running again, as Right now reads it */
    const knots = await verb(b, 'newTrack', { name: 'Knots', workstream: ws.id });
    const t = await verb(b, 'capture', { track: knots.id, name: 'Tie the bowline', description: 'd' });
    const at = (ms) => new Date(Date.now() - ms).toISOString();
    await boardRequest('POST', '/api/v1/verbs/taskUpdate', { input: { id: t.id, inHand: true }, session: 's1', opts: { now: at(10 * 60000) } }, { url: b.url, token: b.token });
    const word = async () => (await verb(b, 'workstreamView', { workstream: ws.id })).tracks.find((x) => x.name === 'Knots').tasks[0].word.is;
    assert.equal(await word(), 'unconfirmed');
    await boardRequest('POST', '/api/v1/verbs/renewRuns', { input: {}, session: 's1', opts: { now: at(0) } }, { url: b.url, token: b.token });
    assert.equal(await word(), 'running', 'the renewed run reads running, not the answer kept before it');
    /* a test board's GET reads at the clock its header names, as its writes do */
    const later = await raw(b.url + '/api/v1/workstreams/' + ws.id, { authorization: 'Bearer ' + b.token, 'x-askerdo-protocol': String(PROTOCOL), 'x-askerdo-now': new Date(Date.now() + 10 * 60000).toISOString() });
    assert.equal(JSON.parse(later.body).result.tracks.find((x) => x.name === 'Knots').tasks[0].word.is, 'unconfirmed');
    /* a run passing its turn unheard is no row either, and the kept view is not served past it */
    const turn = Date.now() + 1000;
    db.prepare('UPDATE runs SET heard = ? WHERE ended IS NULL').run(new Date(turn - 3 * 60000).toISOString());
    assert.equal(await word(), 'running');
    await new Promise((ok) => setTimeout(ok, Math.max(0, turn - Date.now()) + 50));
    assert.equal(await word(), 'unconfirmed', 'the view kept before the turn is read again');
  } finally { await b.close(); db.close(); }
});

test('a board analyzed when tiny refreshes estimates at startup, during growth and at backup', async () => {
  const { openDb } = await import('../server/db.mjs');
  const { migrate } = await import('../server/migrate.mjs');
  const { runVerb } = await import('../server/verbs/index.mjs');
  const dataDir = tempDir('askerdo-store-');
  const path = join(dataDir, 'board.db');
  const seed = openDb(path);
  let ws;
  try {
    migrate(seed);
    ws = runVerb(seed, 'createRecord', { kind: 'workstream', name: 'Garden', description: 'd' }, { pc: 'desk' });
    seed.exec(`ANALYZE;
      WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<1170)
      INSERT INTO records(key, kind, fields) SELECT 'seed'||i, 'task', json_object('id','sample'||i) FROM n;`);
  } finally { seed.close(); }
  const db = openDb(path);
  const estimate = (idx) => parseInt(db.prepare('SELECT stat FROM sqlite_stat1 WHERE idx=?').get(idx).stat, 10);
  assert.equal(estimate('records_label'), 1);
  const b = await startBoard({ db, dataDir });
  try {
    assert.ok(estimate('records_label') > 1000);
    const picture = () => boardRequest('POST', '/api/v1/verbs/pictureView', { input: { workstream: ws.id } }, b);
    const grow = (n) => db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<${n})
      INSERT INTO activity(line) SELECT json_object('ts','2026-01-01','key','seed'||i) FROM n;`);
    grow(1024);
    const track = await boardRequest('POST', '/api/v1/verbs/newTrack', { input: { workstream: ws.id, name: 'Plant' } }, b);
    await until(() => estimate('activity_record') >= 1024);
    const kickoff = await boardRequest('POST', '/api/v1/verbs/trackKickoff', { input: { track: track.id } }, b);
    assert.equal(kickoff.track, track.id);
    assert.equal(b.api.pool.counts.ran, 1, 'the kickoff used a read thread');
    grow(22000);
    const before = await picture();
    assert.ok(estimate('activity_record') < 2000);
    const r = await fetch(b.url + '/admin/backup', { method: 'POST', headers: { 'x-askerdo-admin': b.api.adminSecret }, body: '{}' });
    assert.equal(r.status, 200);
    assert.ok(estimate('activity_record') > 20000);
    assert.deepEqual(await picture(), before);
    assert.equal(b.api.pool.counts.ran, 3, 'a fresh read after maintenance, with no change of activity');
  } finally { await b.close(); db.close(); }
});

test('the band stays responsive and a timed-out read keeps its slot until the thread exits', async (t) => {
  const { createReadPool } = await import('../server/read-pool.mjs');
  const worker = new URL('./helpers/read-worker-fake.mjs', import.meta.url);
  /* both general threads held by dear reads that never answer, and two more waiting: the band
     read has only its own answer to wait on, so no clock decides the race */
  const busy = createReadPool('board.db', { worker });
  const dear = ['hang', 'hang', 'hang', 'hang'].map((x) => busy.run(x));
  try {
    assert.equal(await Promise.race([busy.run('bandCalls'), ...dear]), 'bandCalls', 'the band read answered before the dear ones');
  } finally { await busy.close(); await Promise.allSettled(dear); }
  /* a read that never answers is refused at the cap, and the next read gets a fresh thread; the
     cap times every read from its post, a thread's start too, so it leaves a loaded PC room */
  const pool = createReadPool('board.db', { worker, cap: 1500 });
  try {
    await assert.rejects(pool.run('hang'), { capped: true });
    assert.equal(await pool.run('workingSet'), 'workingSet');
  } finally { await pool.close(); }
  /* Hold exit after terminate, like a native statement that hasn't returned.
     A retry must time out in the queue, not spawn an extra thread. */
  const { Worker } = await import('node:worker_threads');
  const held = createReadPool('board.db', { worker, size: 1, cap: 500 });
  const stop = t.mock.method(Worker.prototype, 'terminate', async () => {});
  try {
    await assert.rejects(held.run('pictureView', { hang: true }), { capped: true });
    assert.equal(await held.run('bandCalls'), 'bandCalls');
    await assert.rejects(held.run('pictureView'), { capped: true });
    assert.equal(held.counts.spawned, 2);
  } finally { stop.mock.restore(); await held.close(); }
  /* over HTTP a capped read answers busy and never runs again on the board's thread
     (an inline run would have answered with the verb's own status) */
  const b = await startBoard({ readPool: createReadPool('board.db', { worker, cap: 300 }) });
  try {
    const r = await boardRequest('POST', '/api/v1/verbs/listWork', { input: { kind: 'task', hang: true } }, { url: b.url, token: b.token }).catch((e) => e);
    assert.equal(r.status, 503);
    assert.match(r.message, /busy/);
    assert.equal((await raw(b.url + '/health')).status, 200);
  } finally { await b.close(); }
  /* a thread that fails at start: reads are refused at once for the back off, with no new thread */
  const broken = createReadPool('missing.db', { worker, size: 1 });
  try {
    await assert.rejects(broken.run('workingSet'), /no board file/);
    const spawned = broken.counts.spawned;
    await assert.rejects(broken.run('workingSet'), /failed to start/);
    assert.equal(broken.counts.spawned, spawned, 'no thread is spawned during the back off');
  } finally { await broken.close(); }
});

test('a verb over HTTP with a device token writes and reads back; no token or a revoked one is refused', async () => {
  const b = await startBoard();
  try {
    useBoard(b);
    const ws = await boardCall('createRecord', { kind: 'workstream', name: 'Board', description: 'One board.' }, { session: 's1' });
    assert.equal((await boardCall('readRecord', ws.id)).name, 'Board');
    const row = b.db.prepare('SELECT pc, actor FROM activity ORDER BY seq DESC LIMIT 1').get();
    assert.deepEqual([row.pc, row.actor], ['test', 'session:s1'], 'the PC comes from the token, the session from the body');

    /* the workstream view in one read, each task with its position for the layout */
    const tr = await boardCall('newTrack', { name: 'Line', workstream: ws.id });
    await boardCall('capture', { track: tr.id, name: 'First' });
    await boardCall('capture', { track: tr.id, name: 'Second' });
    const view = await boardRequest('GET', '/api/v1/workstreams/' + ws.id);
    const pos = view.tracks[0].tasks.map((t) => t.position);
    assert.ok(pos.length === 2 && pos[0] < pos[1]);

    const verb = '/api/v1/verbs/listWork';
    await assert.rejects(boardRequest('POST', verb, { input: { kind: 'task' } }, { url: b.url, token: '' }), { status: 401 });
    const other = newToken(b.db, 'pc2');
    assert.ok(Array.isArray(await boardRequest('POST', verb, { input: { kind: 'task' } }, { url: b.url, token: other.token })));
    revokeToken(b.db, 'pc2');
    await assert.rejects(boardRequest('POST', verb, { input: { kind: 'task' } }, { url: b.url, token: other.token }), { status: 401 });
  } finally { await b.close(); }
});

test('a PC on another protocol is refused with words naming the side to update and how, and /health names the protocol', async () => {
  const b = await startBoard();
  try {
    const ask = async (v) => {
      const r = await raw(b.url + '/api/v1/snapshot', { authorization: 'Bearer ' + b.token, 'x-askerdo-protocol': String(v) });
      return { status: r.status, body: JSON.parse(r.body), raw: r.body };
    };
    const newer = await ask(PROTOCOL + 1);
    const older = await ask(PROTOCOL - 1);
    assert.deepEqual([newer.status, older.status], [426, 426]);
    assert.equal(newer.body.data.protocol, PROTOCOL, 'a newer PC words it from its own side');
    assert.match(newer.body.error, /board server/);
    assert.match(older.body.error, /claude plugin update askerdo/, 'an older PC shows these words as they come');
    assert.doesNotMatch(newer.raw + older.raw, /at .*\.mjs/, 'never a stack');
    assert.equal(JSON.parse((await raw(b.url + '/health')).body).protocol, PROTOCOL, 'askerdo status compares this');
  } finally { await b.close(); }
});

test('a PC resuming from its cursor gets exactly the missing events, in order, once, then each commit live', async () => {
  const b = await startBoard();
  const streams = [];
  try {
    useBoard(b);
    const ws = await boardCall('createRecord', { kind: 'workstream', name: 'Board', description: 'One board.' });
    const cursor = lastSeq(b.db);
    await boardCall('createRecord', { kind: 'task', name: 'One', description: 'A step.', workstream: ws.id, wake: '2099-01-01' });
    await boardCall('createRecord', { kind: 'task', name: 'Two', description: 'A step.', workstream: ws.id, wake: '2099-01-01' });
    const missed = b.db.prepare('SELECT seq FROM activity WHERE seq > ? ORDER BY seq').all(cursor).map((r) => r.seq);

    const got = [];
    streams.push(boardEvents({ after: cursor, onEvent: (name, data, id) => { if (name !== 'ping' && name !== 'board') got.push({ name, id, data }); } }));
    await until(() => got.length >= missed.length);
    await boardCall('createRecord', { kind: 'task', name: 'Three', description: 'A step.', workstream: ws.id, wake: '2099-01-01' });
    const all = b.db.prepare('SELECT seq FROM activity WHERE seq > ? ORDER BY seq').all(cursor).map((r) => r.seq);
    await until(() => got.length >= all.length);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(got.map((e) => e.id), all, 'each missing row once, in order, then the live one');
    assert.ok(got.every((e) => e.name === 'activity'));
    const three = got[got.length - 1].data.head;
    assert.deepEqual([three.kind, three.title, three.status], ['task', 'Three', 'open']);
    assert.equal(three.body, undefined);

    /* no cursor: the working set first, stamped with the sequence to resume from */
    const fresh = [];
    streams.push(boardEvents({ onEvent: (name, data, id) => fresh.push({ name, id, data }) }));
    await until(() => fresh.length >= 2);
    /* each connection names the board's version first, the plugin's it was built from */
    const version = JSON.parse(readFileSync(join(import.meta.dirname, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;
    assert.deepEqual([fresh[0].name, fresh[0].data.version, fresh[0].id], ['board', version, undefined]);
    assert.equal(fresh[1].name, 'snapshot');
    assert.equal(fresh[1].id, lastSeq(b.db));
    assert.equal(JSON.parse((await raw(b.url + '/health')).body).version, version, '/health says it too');
    const both = await runCli(['--version', '--json'], { env: { ...childEnv(), ASKERDO_BOARD_URL: b.url } });
    assert.deepEqual([both.code, JSON.parse(both.out).pc, JSON.parse(both.out).board.version], [0, version, version]);
    /* /health names the checkout's stamp; a board built with none reads as unknown and fails nothing */
    const stamp = (await import('../server/version.mjs')).boardCommit();
    assert.equal(JSON.parse((await raw(b.url + '/health')).body).commit, stamp);
    if (stamp === null) assert.deepEqual([JSON.parse(both.out).board.commitState, JSON.parse(both.out).behind], ['unknown', null]);
    /* a board that does not answer is said, and the command still succeeds */
    const gone = await runCli(['--version', '--json'], { env: { ...childEnv(), ASKERDO_BOARD_URL: 'http://127.0.0.1:9' } });
    assert.deepEqual([gone.code, JSON.parse(gone.out).board.answering], [0, false]);
    /* backup on a PC that does not host the board names the container the board reports
       (the Unraid app's AskerDo), and askerdo for a board that reports none */
    const unraid = await startBoard({ container: 'AskerDo' });
    try {
      for (const [url, name] of [[b.url, 'askerdo'], [unraid.url, 'AskerDo']]) {
        const r = await runCli(['backup'], { env: { ...childEnv(), ASKERDO_BOARD_URL: url } });
        assert.ok(r.code !== 0 && r.err.includes('docker exec ' + name + ' node'), r.err);
      }
    } finally {
      await unraid.close();
    }
  } finally {
    for (const s of streams) s.close();
    await b.close();
  }
});

test('a login link sets the web cookie once and never again; a page without it, or after a revoke, is the sign-in page', async () => {
  const b = await startBoard();
  try {
    useBoard(b);
    const ws = await boardCall('createRecord', { kind: 'workstream', name: 'Lighthouse rebuild', description: 'One board.' });
    const out = await raw(b.url + '/r/' + ws.id);
    assert.equal(out.status, 401);
    assert.match(out.headers['content-type'], /html/);
    assert.doesNotMatch(out.body, /Lighthouse rebuild/, 'no board data before sign-in');
    const link = await boardLoginLink('/r/T-1', { url: b.url, token: b.token });
    const first = await raw(link.url);
    assert.equal(first.status, 302);
    assert.equal(first.headers.location, '/r/T-1');
    const cookie = String(first.headers['set-cookie']).split(';')[0];
    const read = await raw(b.url + '/api/v1/snapshot', { cookie, 'x-askerdo-protocol': String(PROTOCOL) });
    assert.equal(read.status, 200);
    assert.match((await raw(b.url + '/r/' + ws.id, { cookie })).body, /Lighthouse rebuild/);
    assert.equal((await raw(link.url)).status, 410);

    /* a phone opens no loopback or bare PC name: the code goes by this PC's LAN IPv4 the board
       answers on (a VM adapter's skipped), a bare name by an IPv4 it resolves to that the board answers
       on (link-local and a VM subnet's skipped), else by the LAN one; with none, no code */
    const nets = { 'VMware Network Adapter VMnet8': [{ family: 'IPv4', address: '172.20.80.1', netmask: '255.255.255.0', internal: false }],
      Ethernet: [{ family: 'IPv4', address: '172.16.0.7', internal: false }, { family: 'IPv4', address: '10.0.1.20', internal: false }] };
    const resolved = [{ address: '169.254.83.107' }, { address: '172.20.80.5' }, { address: '10.0.1.9' }];
    const at = (ok) => ({ nets, lookup: async () => resolved, answers: async (u) => ok.includes(new URL(u).hostname) });
    assert.equal(await phoneUrl('http://127.0.0.1:7777', at(['172.16.0.7', '10.0.1.20'])), 'http://10.0.1.20:7777');
    assert.equal(await phoneUrl('http://localhost:7777', at([])), null);
    assert.equal(await phoneUrl('http://boxpc:7777', at(['169.254.83.107', '172.20.80.5', '10.0.1.9', '10.0.1.20'])), 'http://10.0.1.9:7777');
    assert.equal(await phoneUrl('http://boxpc:7777', at(['169.254.83.107', '172.20.80.5', '10.0.1.20'])), 'http://10.0.1.20:7777');
    assert.equal(await phoneUrl('https://board.example.net', at([])), 'https://board.example.net');
    /* a join line takes the same pick, and this PC's name only when the board answers on no LAN address */
    assert.equal(await reachableUrl('http://127.0.0.1:7777', { ...at(['172.16.0.7', '10.0.1.20']), host: 'boxpc' }), 'http://10.0.1.20:7777');
    assert.equal(await reachableUrl('http://localhost:7777', { ...at([]), host: 'boxpc' }), 'http://boxpc:7777');
    assert.equal(await reachableUrl('https://board.example.net', { ...at([]), host: 'boxpc' }), 'https://board.example.net');
    /* a Hyper-V external switch puts the LAN address on a vEthernet adapter: the one holding the
       default route counts as the LAN when no physical adapter has a private address, WSL's never */
    const hyperv = { 'vEthernet (External)': [{ family: 'IPv4', address: '10.0.1.30', netmask: '255.255.255.0', internal: false }],
      'vEthernet (WSL (Hyper-V firewall))': [{ family: 'IPv4', address: '172.29.16.1', netmask: '255.255.240.0', internal: false }] };
    assert.deepEqual(lanAddresses(hyperv, () => '10.0.1.30'), ['10.0.1.30']);
    assert.deepEqual(lanAddresses({ ...hyperv, ...nets }, () => { throw new Error('the route is read only with no physical address'); }), ['10.0.1.20', '172.16.0.7']);
    assert.equal(await phoneUrl('http://nas:7777', { nets: hyperv, route: () => '10.0.1.30', lookup: async () => [{ address: '10.0.1.9' }], answers: async (u) => new URL(u).hostname === '10.0.1.9' }),
      'http://10.0.1.9:7777', 'a board on the switch subnet is not a VM');
    const qr = await runCli(['login', '--qr'], { env: { ...childEnv(), ASKERDO_BOARD_URL: b.url, ASKERDO_BOARD_TOKEN: b.token } });
    assert.ok(qr.code !== 0 && /phone/.test(qr.err) && !/\x1b\[30;107m/.test(qr.out), 'a board answering on 127.0.0.1 alone draws no code');
    /* the link keeps the scheme and path of the address the PC called (a TLS proxy) */
    assert.equal(loginUrl('https://board.example.net/askerdo/', 'http://board.example.net/login/x?n=1'), 'https://board.example.net/askerdo/login/x?n=1');

    /* a revoked device's browser (a lost phone) is signed out with it */
    revokeToken(b.db, 'test');
    assert.equal((await raw(b.url + '/r/' + ws.id, { cookie })).status, 401);
    assert.equal((await raw(b.url + '/api/v1/snapshot', { cookie, 'x-askerdo-protocol': String(PROTOCOL) })).status, 401);
  } finally { await b.close(); }
});

/* the vendored encoder against a second one: node-qrcode 1.5.4 drew this matrix
   (byte mode, level M, version 2, mask 6) for the same link */
test('a login link encodes as the standard QR matrix', async () => {
  const { qrRows, qrText } = await import('../lib/cli-commands.mjs');
  /* the terminal draws the code in half blocks on a light field, two module rows to a line */
  const code = qrText(qrRows('http://10.0.1.20:17481/login/x')).split('\n');
  const glyphs = code.map((l) => /^\x1b\[30;107m([ █▀▄]+)\x1b\[0m$/.exec(l));
  assert.ok(code.length >= 15 && glyphs.every((g) => g && g[1].length === glyphs[0][1].length), 'every code line is the same width of half blocks: ' + code[0]);
  assert.ok(code.length === Math.ceil(glyphs[0][1].length / 2), 'square with its quiet zone');
  assert.deepEqual(qrRows('http://pc:17481/login/x'), [
    '1111111011111010001111111', '1000001011000000001000001', '1011101011011111001011101', '1011101001110101101011101',
    '1011101011011010101011101', '1000001000000110001000001', '1111111010101010101111111', '0000000001100101100000000',
    '1001111111001010110010111', '0010000101111111110011110', '0001011011011011110101001', '0010010000011010110001111',
    '1001111110101001011100001', '1111000010100011010010010', '1101101100011011101101111', '1001000110110010111010101',
    '1000011101000110111110110', '0000000011111101100010010', '1111111010010000101011001', '1000001010101100100010010',
    '1011101011001011111111011', '1011101010100100101101011', '1011101001101010000110111', '1000001000000001001110111',
    '1111111011001111100001001',
  ]);
});

test('a join code puts a new PC on the board once, within its ten minutes, under the name it was minted for, and never cuts off a PC already on it', async () => {
  const b = await startBoard();
  try {
    const minted = await boardJoinCode(undefined, { url: b.url, token: b.token });
    assert.doesNotMatch(minted.code, /[01OIL]/, 'nothing read two ways off a screen');
    /* an unnamed code refuses a name holding a live token, the minter's own included, and stays unspent */
    await assert.rejects(boardJoin(b.url, minted.code, 'test'), (e) => e.status === 403 && /--device test/.test(e.message));

    /* the first PC saves the token token new printed, and its --seed puts its options on an empty board */
    const firstEnv = { ...childEnv(), ASKERDO_SANDBOX_HOME: tempDir('askerdo-store-') };
    const firstFile = join(dataDir(firstEnv), 'config.json');
    mkdirSync(dataDir(firstEnv), { recursive: true });
    writeFileSync(firstFile, JSON.stringify({ name: 'Robin', weather: false, queue: 'text' }));
    const first = await runCli(['join', b.url, '--token', b.token, '--seed'], { env: firstEnv });
    assert.equal(first.code, 0, first.err);
    assert.ok(!first.out.includes(b.token), 'the token stays in the config');
    /* a PC already on a board hosts no second one, and the refusal writes nothing */
    const before = readFileSync(firstFile, 'utf8');
    const here = await runCli(['board', 'here', '--seed'], { env: firstEnv });
    assert.notEqual(here.code, 0);
    assert.ok(here.err.includes(b.url), here.err);
    assert.equal(readFileSync(firstFile, 'utf8'), before);
    assert.equal(existsSync(hostDir(storeRoot(undefined, firstEnv))), false);
    /* a board holding options keeps them: the seed pulls instead */
    writeFileSync(firstFile, JSON.stringify({ name: 'Someone', queue: 'text' }));
    assert.equal((await runCli(['join', b.url, '--token', b.token, '--seed'], { env: firstEnv })).code, 0);
    const firstCfg = JSON.parse(readFileSync(firstFile, 'utf8'));
    assert.deepEqual([firstCfg.weather, firstCfg.boardToken], [false, b.token]);

    /* the new PC's join pulls the options the first PC seeded, adds the board's three keys and prints no token */
    const home = tempDir('askerdo-store-');
    const env = { ...childEnv(), ASKERDO_SANDBOX_HOME: home };
    const dir = dataDir(env);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ name: 'Ada', queue: 'text' }));
    const r = await runCli(['join', b.url + '/', minted.code.toLowerCase(), '--device', 'pc2'], { env });
    assert.equal(r.code, 0, r.err);
    const cfg = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    assert.deepEqual([cfg.weather, cfg.queue, cfg.boardUrl], [false, 'hub', b.url]);
    assert.ok(!r.out.includes(cfg.boardToken), 'the token stays in the config');
    assert.ok(Array.isArray(await boardRequest('POST', '/api/v1/verbs/listWork', { input: { kind: 'task' } }, { url: b.url, token: cfg.boardToken })));
    const line = b.db.prepare("SELECT line, pc FROM activity WHERE verb = 'join'").get();
    assert.equal(line.pc, 'pc2');
    assert.match(line.line, /"test"/, 'the line names the PC that minted the code');

    await assert.rejects(boardJoin(b.url, minted.code, 'pc3'), { status: 403 }, 'used once');
    const late = await boardJoinCode(undefined, { url: b.url, token: b.token });
    await assert.rejects(boardRequest('POST', '/api/v1/join', { code: late.code, device: 'pc3', opts: { now: Date.now() + 11 * 60000 } }, { url: b.url, token: '' }),
      { status: 403 }, 'expired');
    /* a rejoin: only a code minted for pc2's name replaces it, and its old token goes */
    const named = await boardJoinCode('pc2', { url: b.url, token: b.token });
    await assert.rejects(boardJoin(b.url, named.code, 'pc5'), { status: 403 });
    assert.equal((await boardJoin(b.url, named.code, 'pc2')).device, 'pc2');
    await assert.rejects(boardRequest('POST', '/api/v1/verbs/listWork', { input: { kind: 'task' } }, { url: b.url, token: cfg.boardToken }), { status: 401 });

    /* a code dies with its minter's token */
    const orphan = await boardJoinCode(undefined, { url: b.url, token: b.token });
    revokeToken(b.db, 'test');
    await assert.rejects(boardJoin(b.url, orphan.code, 'pc6'), { status: 403 });
  } finally { await b.close(); }
});

test('a board with no PC takes its setup code once, days later too, a restart replaces it, and a board with a PC mints none', async () => {
  const { newSetupCode } = await import('../server/api.mjs');
  const b = await startBoard();
  const join = (code, device, later = 0) => boardRequest('POST', '/api/v1/join', { code, device, opts: { now: Date.now() + later } }, { url: b.url, token: '' });
  try {
    assert.equal(newSetupCode(b.db), null, 'a board with a device mints none');
    revokeToken(b.db, 'test');
    const old = newSetupCode(b.db);
    const setup = newSetupCode(b.db);
    await assert.rejects(join(old.code, 'first'), { status: 403 }, 'a restart replaced it');
    assert.equal((await join(setup.code, 'first', 3 * 86400000)).device, 'first', 'it outlives the ten minutes of a join code');
    await assert.rejects(join(setup.code, 'second'), { status: 403 }, 'used once');
    assert.equal(newSetupCode(b.db), null, 'none once a PC is on the board');
  } finally { await b.close(); }
});

/* another Windows account on the PC reaches loopback too, so the route takes the secret file */
test('the admin route takes the secret the board wrote beside its database, and backup writes its own folder alone', async () => {
  const dataDir = tempDir('askerdo-store-');
  const elsewhere = tempDir('askerdo-store-');
  const b = await startBoard({ dataDir });
  const call = (headers) => fetch(b.url + '/admin/backup', { method: 'POST', headers, body: JSON.stringify({ dir: elsewhere }) });
  try {
    assert.equal((await call({})).status, 403);
    assert.equal((await call({ 'x-askerdo-admin': 'guess' })).status, 403);
    const r = await call({ 'x-askerdo-admin': readFileSync(join(dataDir, 'admin-secret'), 'utf8') });
    assert.equal(r.status, 200);
    assert.ok(existsSync((await r.json()).result.file) && readdirSync(elsewhere).length === 0, 'the folder in the body is never written');
  } finally { await b.close(); }
});

test('the kit holds the Dockerfile and a compose file with the chosen port and zone on host folders, and refuses a folder in use', async () => {
  const { writeKit } = await import('../server/kit.mjs');
  const dir = join(tempDir('askerdo-store-'), 'kit');
  writeKit(dir, { port: 18999, tz: 'Europe/Berlin' });
  assert.ok(existsSync(join(dir, 'server', 'Dockerfile')));
  const compose = readFileSync(join(dir, 'compose.yaml'), 'utf8');
  assert.match(compose, /"18999:18999"/);
  assert.match(compose, /TZ: Europe\/Berlin/);
  assert.doesNotMatch(compose, /\$\{/, 'the port and zone are written in, never read from the shell');
  assert.match(compose, /\.\/data:\/data/);
  assert.doesNotMatch(compose, /^volumes:/m, 'no named volumes in a kit');
  assert.throws(() => writeKit(dir, { port: 17480 }));
  assert.match(readFileSync(join(dir, 'compose.yaml'), 'utf8'), /"18999:18999"/, 'the refused write left the kit alone');
  // configure runs the kit on PCs whose Node cannot host a board
  const bare = join(tempDir('askerdo-store-'), 'kit');
  const r = spawnSync(process.execPath, ['--no-experimental-sqlite', join(import.meta.dirname, '..', 'server', 'cli.mjs'), 'kit', bare], { env: childEnv(), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(bare, 'compose.yaml')));
});
