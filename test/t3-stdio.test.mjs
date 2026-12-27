import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { serveStdio } from '../integration/t3/stdio.mjs';

test('oversize and invalid UTF-8 frames never reach the handler and the next request succeeds', async () => {
  const input = Readable.from([Buffer.alloc(1024 * 1024, 32), Buffer.from('{}\n'),
    Buffer.from([34, 0xff, 34, 10]), Buffer.from('{"id":7}\n')]);
  let wire = '';
  const seen = [];
  const output = new Writable({ write(bytes, encoding, done) { wire += bytes; done(); } });
  await serveStdio(async message => { seen.push(message.id); return message; }, input, output);
  assert.deepEqual(seen, [7]);
  assert.deepEqual(wire.trimEnd().split('\n').map(line => {
    const reply = JSON.parse(line);
    return reply.error?.code ?? reply.id;
  }), [-32700, -32700, 7]);
});

test('transport errors reject the connection', async () => {
  const input = Readable.from(['{}\n']);
  const output = new Writable({ write(bytes, encoding, done) { done(new Error('Disconnected')); } });
  await assert.rejects(serveStdio(async () => ({}), input, output), /Disconnected/);
});
