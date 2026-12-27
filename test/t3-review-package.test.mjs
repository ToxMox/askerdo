import assert from 'node:assert/strict';
import { createHash, createPublicKey } from 'node:crypto';
import {
  appendFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { tempDir } from './helpers/sandbox.mjs';
import { clientFlags } from '../integration/t3/provider/review-client.mjs';
import { configured, openSelectedReview, readReviewSession, reviewArguments } from '../integration/t3/provider/review-host.mjs';
import { reviewDigest, stageReview, verifyReview } from '../integration/t3/release/review.mjs';

const clientFiles = ['review-client.mjs', 'review-reason.mjs'];
const source = name => readFileSync(new URL('../integration/t3/provider/' + name, import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const version = reviewDigest();
const rootFor = t => join(tempDir('askerdo-t3-', t), 'private reviews');
const pin = key => createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64url');

test('the operator package pins both client files and isolates its generated key and claim database', t => {
  const root = rootFor(t);
  const base = join(root, version);
  const folder = join(base, 'client');
  assert.equal(version, hash(JSON.stringify(clientFiles.map(name => [name, hash(source(name))]))));
  const staged = stageReview(root, version);
  assert.equal(staged.version, version);
  assert.equal(staged.folder, folder);
  assert.equal(staged.key.asymmetricKeyType, 'ed25519');
  assert.equal(staged.publicPin, pin(staged.key));
  assert.deepEqual(readdirSync(base).sort(), ['client', 'installed.json', 'signing.key']);
  assert.deepEqual(JSON.parse(readFileSync(join(base, 'installed.json'), 'utf8')),
    { schema: 1, version, publicPin: staged.publicPin });
  assert.deepEqual(readdirSync(folder).sort(), ['pending', 'requests', ...clientFiles]);
  for (const name of clientFiles) assert.ok(readFileSync(join(folder, name)).equals(source(name)));
  for (const name of ['pending', 'requests']) assert.deepEqual(readdirSync(join(folder, name)), []);
  assert.deepEqual(clientFlags(folder), ['--permission', '--allow-fs-read=' + folder,
    '--allow-fs-write=' + join(folder, 'requests')]);
  assert.equal(staged.database, join(root, 'claims.sqlite'));
  assert.ok(!existsSync(staged.database));
  const pending = join(folder, 'pending', 'synthetic');
  writeFileSync(pending, 'inert marker');
  assert.equal(verifyReview(root, version).publicPin, staged.publicPin);
  assert.equal(stageReview(root, version).publicPin, staged.publicPin);
  assert.equal(readFileSync(pending, 'utf8'), 'inert marker');
  assert.notEqual(stageReview(rootFor(t), version).publicPin, staged.publicPin);
});

test('verification and repeat staging reject a damaged package without replacing any changed files', t => {
  const other = stageReview(rootFor(t), version);
  const alternate = other.key.export({ type: 'pkcs8', format: 'der' });
  const receipt = patch => JSON.stringify({ schema: 1, version, publicPin: other.publicPin, ...patch }) + '\n';
  for (const [file, corrupt] of [
    ['installed.json', () => '{'],
    ['installed.json', () => receipt({})],
    ['installed.json', pkg => receipt({ publicPin: pkg.publicPin, version: hash('stale') })],
    ['installed.json', pkg => receipt({ publicPin: pkg.publicPin, schema: 2 })],
    ['installed.json', pkg => receipt({ publicPin: pkg.publicPin, command: 'inert' })],
    ['signing.key', () => alternate],
    ['signing.key', () => Buffer.alloc(0)],
    ['signing.key', () => Buffer.alloc(32)],
    ['signing.key', pkg => Buffer.concat([pkg.key.export({ type: 'pkcs8', format: 'der' }), Buffer.from('extra')])],
    ...clientFiles.map(name => [join('client', name), () => Buffer.concat([source(name), Buffer.from('\n')])]),
    [join('client', 'extra.mjs'), () => 'inert'],
    ['unknown', () => 'inert'],
  ]) {
    const root = rootFor(t);
    const pkg = stageReview(root, version);
    const path = join(root, version, file);
    const changed = Buffer.from(corrupt(pkg));
    writeFileSync(path, changed);
    assert.throws(() => verifyReview(root, version), file);
    assert.throws(() => stageReview(root, version), file);
    assert.ok(readFileSync(path).equals(changed), file);
  }
});

test('linked keys, redirected mailboxes and missing clients are never adopted or repaired in place', t => {
  for (const kind of ['linked key', 'redirected requests', 'missing client']) {
    const root = rootFor(t);
    const { folder } = stageReview(root, version);
    const outside = join(root, 'outside');
    if (kind === 'linked key') linkSync(join(dirname(folder), 'signing.key'), outside);
    if (kind === 'missing client') renameSync(join(folder, 'review-client.mjs'), outside);
    if (kind === 'redirected requests') {
      const box = join(folder, 'requests');
      renameSync(box, outside);
      symlinkSync(outside, box, 'junction');
    }
    assert.throws(() => verifyReview(root, version), kind);
    assert.throws(() => stageReview(root, version), kind);
    if (kind === 'redirected requests') assert.deepEqual(readdirSync(outside), []);
  }
});

const url = 'http://127.0.0.1:34001';
const link = 't3-thread://v2/lab:1/thread-2';
const expected = hash('synthetic selection');
const textDigest = hash('synthetic user input');
const args = ['--url', url, '--thread', link, '--scope', expected, '--run', 'run:1',
  '--message', '_message-1', '--request', textDigest, '--minutes', '15'];
const invalid = /Cannot verify the selected request/;

test('review arguments retain the exact local selection, duration and explicit preflight mode', () => {
  for (const minutes of [15, 60, 240, 480]) {
    const parsed = reviewArguments(args.with(13, String(minutes)));
    assert.deepEqual(parsed, { url, environmentId: 'lab:1', threadId: 'thread-2', expected,
      runId: 'run:1', userMessageId: '_message-1', textDigest, minutes, check: false });
    assert.ok(Object.isFrozen(parsed));
    const local = 'http://[::1]:65535';
    assert.deepEqual(reviewArguments([...args.with(1, local).with(13, String(minutes)), '--check']),
      { ...parsed, url: local, check: true });
  }
});

test('a malformed selector, unexpected argument or non-loopback endpoint cannot enter preflight', () => {
  for (const bad of [null, {}, [], args.slice(0, -2), [...args, '--check', '--check'], ['--check', ...args],
    [...args, '--token', 'synthetic'], args.with(0, '--thread'), args.with(6, '--scope'), args.with(13, 15)])
    assert.throws(() => reviewArguments(bad), invalid);
  for (const [index, wrong] of [
    [1, [[url], 'http://localhost:123', 'http://192.0.2.1:3000', 'https://127.0.0.1:443', 'http://127.0.0.1:0',
      'http://[::1]:65536', 'http://127.0.0.1:0333', url + '/', url + '?q', 'http://name@127.0.0.1:3000']],
    [3, [[link], link + '/extra', link + '#fragment', link.replace('v2', 'v1'), link.replace('lab', '-lab'),
      link.replace('/thread', '/:thread'), link + '%20', link + 'a'.repeat(1024)]],
    [5, [expected.toUpperCase(), 'z'.repeat(64), expected + ' ', expected.slice(1)]],
    [7, ['', '-run', ':run', 'one/two', 'run\na', 'a'.repeat(1025)]],
    [9, ['', '--check', 'bad%20id', 'a b', 'a'.repeat(1025)]],
    [11, [textDigest.toUpperCase(), expected.slice(1), textDigest + '0', 'wrong']],
    [13, ['0', '015', '15 ', '30', '481', '--check']],
  ]) for (const value of wrong) {
    assert.throws(() => reviewArguments([...args.with(index, value), '--check']), invalid);
  }
});

test('a synthetic grant needs one read scope, a bounded duration and a canonical unexpired timestamp', () => {
  const now = Date.UTC(2030, 0, 1);
  const stamp = offset => new Date(now + offset).toISOString();
  const body = patch => JSON.stringify({ method: 'bearer-access-token', token: 'synthetic-only',
    scopes: ['orchestration:read'], expiresAt: stamp(1), ...patch });
  for (const minutes of [15, 60, 240, 480]) {
    const limit = minutes * 60_000;
    assert.deepEqual(readReviewSession(body({ expiresAt: stamp(limit) }), minutes, now),
      { token: 'synthetic-only', until: now + limit });
    assert.throws(() => readReviewSession(body({ expiresAt: stamp(limit + 1) }), minutes, now), invalid);
  }
  for (const patch of [{ method: 'other' }, { scopes: [] }, { scopes: 'orchestration:read' },
    { scopes: ['orchestration:operate'] }, { scopes: ['orchestration:read', 'orchestration:operate'] },
    { token: '' }, { token: 1 }, { token: 'two words' }, { token: 'a\nb' }, { token: 'a'.repeat(8193) },
    { expiresAt: stamp(-1) }, { expiresAt: stamp(0) }, { expiresAt: stamp(1).replace('Z', '+00:00') },
    { expiresAt: 'invalid' }, { expiresAt: now + 1 }])
    assert.throws(() => readReviewSession(body(patch), 15, now), invalid);
  // Native JSON.parse errors can echo input. Even the direct helper must
  // return the same opaque failure for a truncated or malformed credential.
  for (const bad of [null, 'null', '{', '[]', '{"token":synthetic-private}', body({ extra: 'x'.repeat(16384) })])
    assert.throws(() => readReviewSession(bad, 15, now), { message: 'Cannot verify the selected request' });
  assert.throws(() => readReviewSession(body(), 30, now), invalid);
  assert.throws(() => readReviewSession(body(), 15, NaN), invalid);
});

test('project preflight only accepts an exact, unlinked Stop selection in the scratch directory', t => {
  const root = tempDir('askerdo-t3-', t);
  // Inert data with no hook command. Only the structural comparison reads it.
  const rule = { marker: 'synthetic selection' };
  const hook = { hooks: { Stop: [rule] } };
  const file = join(root, '.codex', 'hooks.json');
  assert.equal(configured(root, hook), false);
  mkdirSync(dirname(file));
  writeFileSync(file, JSON.stringify({ hooks: { Stop: [rule], Other: [] } }));
  assert.equal(configured(root, hook), true);
  assert.equal(configured(root, { hooks: { Stop: [{ marker: 'old selection' }] } }), false);
  writeFileSync(file, JSON.stringify({ hooks: { Stop: [rule, rule] } }));
  assert.equal(configured(root, hook), false);
  writeFileSync(file, '{');
  assert.equal(configured(root, hook), false);
  writeFileSync(file, JSON.stringify(hook));
  appendFileSync(file, ' '.repeat(65536));
  assert.equal(configured(root, hook), false);
  writeFileSync(file, JSON.stringify(hook));
  linkSync(file, join(root, 'linked'));
  assert.equal(configured(root, hook), false);
});

test('check-only and cancelled selections cannot proceed to credential parsing or inspection', async t => {
  const inspect = t.mock.fn();
  for (const check of [true, false]) {
    const parsed = reviewArguments(check ? [...args, '--check'] : args);
    const selection = { ...parsed, get minutes() { assert.fail('Unexpected grant lookup'); } };
    const signal = check ? new AbortController().signal : AbortSignal.abort();
    await assert.rejects(openSelectedReview({ selection, session: '{', signal, inspect }), invalid);
  }
  assert.equal(inspect.mock.callCount(), 0);
});
