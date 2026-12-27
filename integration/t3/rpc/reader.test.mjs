import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { Socket } from 'node:net';
import test from 'node:test';
import { createGuidedBoardReader } from './reader.mjs';

const options = { url: 'http://127.0.0.1:50117', environmentId: 'test', token: 'fixture', threadId: 'root' };
const method = 'orchestration.getThreadProjection';
const query = { threadId: 'root', fields: ['providerThreads', 'providerSessions'] };

async function serve(t, respond) {
  const server = createServer(respond);
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return 'http://127.0.0.1:' + server.address().port;
}

test('only direct loopback origins and explicit session inputs are accepted', () => {
  for (const url of ['ws://[::1]:1337', options.url, options.url + '/']) {
    assert.equal(typeof createGuidedBoardReader({ ...options, url }), 'function');
  }
  for (const url of ['ws://localhost:5000', 'https://example.test', 'http://127.0.0.1',
    'http://127.0.0.1:0', 'http://127.0.0.1:65536', 'http://user@127.0.0.1:5000',
    options.url + '/ws', options.url + '?value', options.url + '#fragment']) {
    assert.throws(() => createGuidedBoardReader({ ...options, url }), /loopback/);
  }
  for (const patch of [{ token: '' }, { token: 'Bearer fixture' }, { token: 'a\nb' }, { environmentId: '' },
    { timeoutMs: 0 }, { timeoutMs: 1.5 }, { timeoutMs: Infinity }]) {
    assert.throws(() => createGuidedBoardReader({ ...options, ...patch }), /loopback/);
  }
});

test('a broad request never reaches the wire, and descriptor failures never receive the token', async t => {
  const seen = [];
  const url = await serve(t, (req, res) => {
    seen.push([req.url, req.headers.authorization]);
    if (seen.length === 1) res.writeHead(302, { Location: '/not-allowed' }).end();
    else if (seen.length === 2) res.end(JSON.stringify({ environmentId: 'other', orchestrationProtocolVersion: 2 }));
    else if (seen.length === 3) res.end(JSON.stringify({ environmentId: 'test', orchestrationProtocolVersion: 1 }));
    else res.end('x'.repeat(65537));
  });
  const read = createGuidedBoardReader({ ...options, url });
  await assert.rejects(read('other', query), /selected T3 run/);
  for (const patch of [{ fields: undefined }, { fields: ['messages'] }, { full: true }, { threadId: ' ' }])
    await assert.rejects(read(method, { ...query, ...patch }), /selected T3 run/);
  assert.deepEqual(seen, []);
  for (let i = 0; i < 4; i++) await assert.rejects(read(method, query), /metadata unavailable/);
  assert.deepEqual(seen, Array(4).fill(['/.well-known/t3/environment', undefined]));
});

test('only a server that says it is starting counts as offline, and it never receives the token', async t => {
  let answer;
  const tokens = [];
  const url = await serve(t, (req, res) => {
    tokens.push(req.headers.authorization);
    res.writeHead(answer[0], { 'Content-Type': 'application/json' }).end(answer[1]);
  });
  const read = createGuidedBoardReader({ ...options, url });
  const starting = JSON.stringify({ status: 'starting', migration: null });
  answer = [503, starting];
  await assert.rejects(read(method, query), { code: 'T3_OFFLINE' });
  answer = [503, JSON.stringify({ status: 'starting', migration: { current: 1, total: 2, long: true } })];
  await assert.rejects(read(method, query), { code: 'T3_OFFLINE' });
  // The next server on that port still has to be the same environment.
  for (const refusal of [[200, JSON.stringify({ environmentId: 'other', orchestrationProtocolVersion: 2 })], [200, starting],
    [401, starting], [500, starting], [503, ''], [503, 'null'], [503, '{"status":"ready"}'], [503, '{"status":"starting"}'],
    ...['[]', '{}', '"soon"', '1', '{"current":0,"total":2}', '{"current":1}'].map(step => [503, '{"status":"starting","migration":' + step + '}']),
    [503, '<h1>starting</h1>'], [503, starting + ' '.repeat(65536)]]) {
    answer = refusal;
    await assert.rejects(read(method, query), error => error.code === undefined && /metadata unavailable/.test(error.message),
      refusal[0] + ' ' + refusal[1].slice(0, 40));
  }
  assert.deepEqual(tokens, Array(18).fill(undefined));
});

test('the same deadline bounds a stalled descriptor request', async t => {
  const url = await serve(t, () => {});
  const read = createGuidedBoardReader({ ...options, url, timeoutMs: 50 });
  await assert.rejects(read(method, query), { message: 'T3 metadata unavailable', code: 'T3_OFFLINE' });
});

test('a read cut off midway waits only when T3 itself is gone or starting', async t => {
  const frame = (opcode, body = '') => Buffer.concat([Buffer.from([0x80 | opcode, Buffer.byteLength(body)]), Buffer.from(body)]);
  const closing = code => frame(8, Buffer.from([code >> 8, code & 255]));
  const known = [200, { environmentId: 'test', orchestrationProtocolVersion: 2 }];
  const starting = [503, { status: 'starting', migration: null }];
  const reset = socket => socket.resetAndDestroy();
  const value = { thread: { id: 'root', projectId: 'p', activeProviderThreadId: null, providerInstanceId: 'codex', worktreePath: null,
    archivedAt: null, deletedAt: null, forkedFrom: null, lineage: { rootThreadId: 'root', parentThreadId: null, relationshipToParent: null } },
    providerThreads: [], providerSessions: [], messages: [], turnItems: [] };
  // `cut` ends the read once T3 has it, or refuses the upgrade. `after` is what then answers on that port:
  // nothing, another reply, or 'hangs'. `local` fails the reader's own nth connection on this PC, before T3 sees it.
  const faults = new Map(), connect = Socket.prototype.connect;
  t.after(() => { Socket.prototype.connect = connect; });
  Socket.prototype.connect = function (...args) {
    const code = faults.get([args[0]].flat()[0]?.port | 0)?.();
    if (!code) return connect.apply(this, args);
    process.nextTick(() => this.destroy(Object.assign(new Error('connect ' + code), { code, syscall: 'connect' })));
    return this;
  };
  async function lose({ cut, refuse, after, local, timeoutMs, cancelled }) {
    const stop = new AbortController(), later = [], sockets = [];
    let answer = known, lost = false, back = false;
    const server = createServer((req, res) => {
      if (lost) later.push([req.url, req.headers.authorization]);
      if (answer === 'hangs') return cancelled && stop.abort();
      const [status, body] = req.url === '/api/auth/session' ? [200, { authenticated: true, sessionMethod: 'bearer-access-token',
        permissions: ['orchestration:read'] }] : answer;
      res.writeHead(status, { Connection: 'close' }).end(JSON.stringify(body));
    });
    server.on('upgrade', (req, socket) => {
      const end = act => {
        lost = true;
        answer = after;
        if (after) act(socket);
        else { server.close(); act(socket); }
      };
      sockets.push(socket.on('error', () => {}));
      // Node asks a second time after a 401.
      if (refuse && !back) return end(() => socket.end('HTTP/1.1 ' + refuse + ' No\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'));
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
        createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
      socket.once('data', data => {
        if (!lost) return end(cut);
        // Requests are short masked text frames: two or four bytes of length, then the mask.
        const at = (data[1] & 127) === 126 ? 4 : 2, mask = data.subarray(at, at + 4);
        const { id } = JSON.parse(data.subarray(at + 4).map((b, i) => b ^ mask[i % 4]));
        const reply = Buffer.from(JSON.stringify({ _tag: 'Exit', requestId: id, exit: { _tag: 'Success', value } }));
        socket.write(Buffer.concat([Buffer.from([0x81, 126, reply.length >> 8, reply.length & 255]), reply]));
      });
    });
    const listen = port => new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
    await listen(0);
    t.after(() => { sockets.forEach(socket => socket.destroy()); server.closeAllConnections(); server.close(); });
    const { port } = server.address();
    let opened = 0;
    if (local) faults.set(port, () => opened++ === local[0] && (lost = true) && local[1]);
    const read = createGuidedBoardReader({ ...options, url: 'http://127.0.0.1:' + port, timeoutMs });
    const error = await read(method, query, stop.signal).then(() => assert.fail('the read was cut off'), e => e);
    assert.match(error.message, /metadata unavailable/);
    if (local) assert.ok(opened > local[0], 'the local fault never happened');
    // The address is asked at most once more, and never with the token.
    assert.ok(later.length <= 1 && later.every(([url, token]) => url === '/.well-known/t3/environment' && !token));
    return { code: error.code, async again() {
      [answer, back] = [known, true];
      if (!server.listening) await listen(port);
      return read(method, query);
    } };
  }
  const text = body => socket => socket.write(frame(1, body));
  const cases = {
    'killed': [{ cut: reset }, 'T3_OFFLINE'],
    'ended without a goodbye': [{ cut: socket => socket.end() }, 'T3_OFFLINE'],
    'shut down': [{ cut: socket => socket.end(closing(1001)) }, 'T3_OFFLINE'],
    'killed, and starting again': [{ cut: reset, after: starting }, 'T3_OFFLINE'],
    'killed before the upgrade': [{ refuse: 503, after: starting }, 'T3_OFFLINE'],
    'killed, and too slow to tell': [{ cut: reset, after: 'hangs', timeoutMs: 300 }, 'T3_OFFLINE'],
    'cancelled while asking': [{ cut: reset, after: 'hangs', cancelled: true }],
    'no local port for the address': [{ local: [0, 'EADDRINUSE'] }, 'T3_OFFLINE'],
    'dropped on this PC with the token': [{ local: [1, 'ECONNABORTED'] }, 'T3_OFFLINE'],
    'no local port for the read': [{ local: [2, 'EADDRINUSE'] }, 'T3_OFFLINE'],
    'no local buffer for the read': [{ local: [2, 'ENOBUFS'] }, 'T3_OFFLINE'],
    'dropped on this PC before the read': [{ local: [2, 'ECONNABORTED'], after: known }, 'T3_OFFLINE'],
    'not allowed to connect': [{ local: [0, 'EACCES'] }],
    'not allowed to connect for the read': [{ local: [2, 'EACCES'] }],
    'refused with 401, then no local port': [{ refuse: 401, after: known, local: [3, 'EADDRINUSE'] }],
    'dropped by a running server': [{ cut: reset, after: known }],
    'replaced by another environment': [{ cut: reset, after: [200, { ...known[1], environmentId: 'other' }] }],
    'told to go by a running server': [{ cut: socket => socket.end(closing(1001)), after: known }],
    'refused with 401': [{ refuse: 401, after: known }],
    'refused with 503 by a running server': [{ refuse: 503, after: known }],
    'broken frame': [{ cut: socket => socket.write(frame(5, 'x')), after: known }],
    // These say why, so what happens to the server afterwards does not matter.
    'closed as finished': [{ cut: socket => socket.end(closing(1000)) }],
    'closed as not allowed': [{ cut: socket => socket.end(closing(1008)) }],
    'closed on a fault': [{ cut: socket => socket.end(closing(1011)) }],
    'not JSON': [{ cut: text('x') }],
    'a failed answer': [{ cut: text('{"_tag":"Exit","requestId":"?","exit":{"_tag":"Failure"}}') }],
  };
  const seen = await Promise.all(Object.entries(cases).map(async ([name, [input]]) => [name, await lose(input)]));
  assert.deepEqual(Object.fromEntries(seen.map(([name, { code }]) => [name, code])),
    Object.fromEntries(Object.entries(cases).map(([name, [, code]]) => [name, code])));
  // The same reader works again once the same T3 is back.
  for (const name of ['killed', 'shut down', 'killed, and starting again', 'no local port for the address', 'no local port for the read'])
    assert.equal((await seen.find(row => row[0] === name)[1].again()).thread.id, 'root', name);
});
