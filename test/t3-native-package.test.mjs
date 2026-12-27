import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync,
  symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { nativeBoardFiles } from '../integration/t3/release/companion.mjs';
import { nativeFinishFiles } from '../integration/t3/release/finish-terminal.mjs';
import { checkImage, hasSignature, nativeDigest, nativeSnapshot, packageNative, signedNative, verifyNative, withoutSignature } from '../integration/t3/release/native.mjs';
import { image, signed as signedImage } from './helpers/t3-native-image.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const checkout = resolve(import.meta.dirname, '..');
const modulePath = join(checkout, 'integration/t3/release/native.mjs');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const program = process.platform === 'darwin' ? 'AskerDoT3' : 'AskerDoT3.exe';
const record = 'installed.json';
const board = 'integration/t3/native-board.mjs';
const finish = 'integration/t3/provider/review-host.mjs';

function put(path, bytes) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, bytes);
}

function stage(t, kind) {
  const store = tempDir('askerdo-t3-', t);
  const { digest, manifest, contents } = nativeSnapshot(kind);
  const path = join(store, digest);
  const executable = join(path, program);
  const receipt = join(path, record);
  function install(bytes) {
    const sha256 = sha(bytes);
    put(executable, bytes);
    put(receipt, JSON.stringify({ schema: 2, operation: kind, digest, sha256 }) + '\n');
    return { path, executable, sha256, digest };
  }
  for (const [name, bytes] of contents) put(join(path, 'host', name), bytes);
  const expected = install(image(manifest));
  const verify = () => verifyNative(store, kind, digest);
  const prepare = () => packageNative(store, kind, digest);
  return { store, digest, path, executable, receipt, manifest, install, expected, verify, prepare };
}

test('native snapshots pin the sorted checkout-relative host bytes for one operation only', () => {
  for (const [kind, files, entry, forbidden] of [
    ['board', nativeBoardFiles, board, finish], ['finish', nativeFinishFiles, finish, board],
  ]) {
    const { digest, contents, manifest } = nativeSnapshot(kind);
    assert.match(digest, /^[a-f0-9]{64}$/);
    assert.equal(nativeDigest(kind), digest);
    assert.deepEqual([...contents.keys()], [...files].sort());
    assert.ok(contents.has(entry) && !contents.has(forbidden));
    const pairs = Array.from(contents, ([name, bytes]) => {
      assert.match(name, /^[a-zA-Z0-9_./-]+\.(js|mjs|ts)$/);
      assert.ok(Buffer.isBuffer(bytes));
      assert.deepEqual(bytes, readFileSync(join(checkout, name)));
      return [name, sha(bytes)];
    });
    // A missing file keeps every T3 thread unconnected, and one nothing loads is dead weight.
    // What board-call opens for itself is a board in its own process, which the connector never has. The finish
    // check reads one turn, so the parts its reader opens for a followed thread stay out.
    const reached = new Set([entry]);
    for (const name of reached) for (const [, path, lazy] of String(readFileSync(join(checkout, name)))
      .matchAll(/^(?:import|export)\b(?! type)[^;'"]*['"](\.{1,2}\/[^'"]+)['"]|import\('(\.{1,2}\/[^']+)'\)/gm))
      if (path || kind === 'board' && name !== 'lib/board-call.mjs') reached.add(posix.join(posix.dirname(name), path ?? lazy));
    assert.deepEqual([...reached].sort(), [...contents.keys()]);
    assert.equal(manifest, JSON.stringify([2, kind, digest, pairs]));
    contents.get(entry).fill(0);
    assert.equal(nativeSnapshot(kind).manifest, manifest);
  }
  assert.notEqual(nativeDigest('board'), nativeDigest('finish'));
});

test('a local receipt and its exact inventory are immutable on repeated preparation', t => {
  for (const kind of ['finish']) {
    const { path, executable, receipt, expected, prepare, verify, store, digest } = stage(t, kind);
    assert.deepEqual(verify(), expected);
    assert.deepEqual(prepare(), expected);
    const built = readFileSync(executable), signed = join(store, '..', 'signed-' + digest);
    writeFileSync(signed, signedImage(built));
    t.after(() => unlinkSync(signed));
    const taken = signedNative(store, kind, digest, signed);
    assert.equal(taken.sha256, sha(readFileSync(signed)));
    assert.deepEqual(prepare(), taken);
    const other = readFileSync(signed);
    other[600] ^= 1;
    writeFileSync(signed, other);
    assert.throws(() => signedNative(store, kind, digest, signed));
    assert.deepEqual(verify(), taken);
    const entry = join(path, 'host', kind === 'board' ? board : finish);
    const alias = join(store, 'alias');
    for (const file of [entry, executable, receipt]) {
      const original = readFileSync(file);
      linkSync(file, alias);
      assert.throws(verify, /linked/);
      unlinkSync(alias);
      appendFileSync(file, 'changed');
      assert.throws(verify);
      assert.throws(prepare);
      assert.equal(readFileSync(file).subarray(-7).toString(), 'changed');
      writeFileSync(file, original);
    }
    const stamp = readFileSync(receipt, 'utf8');
    for (const bad of [stamp.trim(), stamp.replace('\n', '\r\n'), stamp.replace(kind, 'other'),
      stamp.replace(digest, '0'.repeat(64)), stamp.replace('"schema":2', '"schema":1')]) {
      writeFileSync(receipt, bad);
      assert.throws(verify);
    }
    writeFileSync(receipt, stamp);
    for (const parent of [path, join(path, 'host'), dirname(entry)]) {
      const extra = join(parent, 'package.json');
      writeFileSync(extra, '{}');
      assert.throws(verify);
      unlinkSync(extra);
      mkdirSync(extra);
      assert.throws(verify);
      rmdirSync(extra);
    }
    renameSync(entry, alias);
    assert.throws(verify);
    const wrongCase = entry.replace('.mjs', '.MJS');
    renameSync(alias, wrongCase);
    assert.throws(verify);
    renameSync(wrongCase, entry);
    assert.deepEqual(verify(), taken);
    renameSync(dirname(entry), alias);
    symlinkSync(alias, dirname(entry), 'junction');
    assert.throws(verify);
    assert.throws(prepare);
  }
});

test('each system and each Mac chip reads its own program only, and a publisher\'s signature is the one difference it allows', () => {
  const kinds = ['intel', 'apple-silicon', null];
  for (const kind of kinds) {
    const built = image('manifest', kind), signed = signedImage(built, kind);
    for (const [bytes, named] of [[built, false], [signed, true]]) {
      assert.equal(checkImage(bytes, 'manifest', kind), sha(bytes));
      for (const other of kinds) if (other !== kind) assert.throws(() => checkImage(bytes, 'manifest', other));
      assert.throws(() => checkImage(bytes, 'another', kind));
      assert.equal(hasSignature(bytes), named);
    }
    assert.deepEqual(withoutSignature(signed), withoutSignature(built));
  }
  // Writable data, now or later, and a trailer do not count.
  for (const [at, value] of [[88, 7], [92, 7], [268, 1]]) {
    const bytes = image('manifest', 'intel');
    bytes.writeUInt32LE(value, at);
    assert.throws(() => checkImage(bytes, 'manifest', 'intel'));
  }
});

// A private checkout and a test-only stand-in for the process boundary.
// The real builder has no parameter for a prebuilt binary or compiler.
async function fixture(t) {
  const root = tempDir('askerdo-t3-', t);
  const release = join(root, 'integration/t3/release');
  const store = join(root, 'native');
  mkdirSync(store, { mode: 0o700 });
  for (const name of ['main', 'saved', 'job', 'runtime', 'process', 'transport', 'selection', 'desktop', 'package', 'windows', 'mac'])
    put(join(root, 'tray/src/t3', name + '.rs'), name);
  for (const name of ['Cargo.toml', 'build.rs', 'rust-toolchain.toml', '.cargo/config.toml'])
    put(join(root, 'tray', name), name);
  put(join(root, 'assets/app.ico'), 'icon');
  put(join(root, board), 'board');
  put(join(root, finish), 'finish');
  put(join(release, 'companion.mjs'), 'export const nativeBoardFiles = ' + JSON.stringify([board]));
  put(join(release, 'finish-terminal.mjs'), 'export const nativeFinishFiles = ' + JSON.stringify([finish]));
  put(join(release, 'review.mjs'), 'export function reviewRoot() { throw Error() }');
  put(join(root, 'lib/mac-chips.mjs'), readFileSync(join(checkout, 'lib/mac-chips.mjs')));
  put(join(release, 'scratch.mjs'), readFileSync(join(checkout, 'integration/t3/release/scratch.mjs')));
  const stub = join(release, 'stub.mjs');
  put(stub, 'export const calls = {}; export const spawnSync = (...args) => calls.run(...args);\n' +
    'export const userInfo = () => ({ homedir: ' + JSON.stringify(join(root, 'tools')) + ' });');
  const code = readFileSync(modulePath, 'utf8').replace("'node:child_process'", "'./stub.mjs'")
    .replace("'node:os'", "'./stub.mjs'");
  assert.ok(!code.includes('node:child_process') && !code.includes('node:os'));
  put(join(release, 'native.mjs'), code);
  const registry = 'index.crates.io-1949cf8c6b5b557f';
  const home = join(root, 'tools');
  const toolchain = join(home, '.rustup/toolchains/1.98.1-x86_64-pc-windows-msvc/bin');
  for (const file of [join(toolchain, 'cargo.exe'), join(toolchain, 'rustc.exe')])
    put(file, 'inert');
  const cache = join(home, '.cargo/registry/cache', registry, 'demo-1.2.3.crate');
  put(cache, 'archive');
  put(join(home, '.cargo/registry/index', registry, 'config.json'), '{}');
  put(join(home, '.cargo/registry/index', registry, '.cache/de/mo/demo'), 'metadata');
  put(join(root, 'tray/Cargo.lock'), '[[package]]\nname = "demo"\nversion = "1.2.3"\nchecksum = "' + sha('archive') + '"\n');
  const api = await import(pathToFileURL(join(release, 'native.mjs')));
  const { calls } = await import(pathToFileURL(stub));
  return { root, store, calls, api, home, cache };
}

test('controller changes invalidate both pins, and changes to one host leave the other pin intact', async t => {
  const { api, root } = await fixture(t);
  const boardPin = api.nativeDigest('board');
  const finishPin = api.nativeDigest('finish');
  appendFileSync(join(root, board), 'changed');
  assert.notEqual(api.nativeDigest('board'), boardPin);
  assert.equal(api.nativeDigest('finish'), finishPin);
  put(join(root, board), 'board');
  appendFileSync(join(root, finish), 'changed');
  assert.notEqual(api.nativeDigest('finish'), finishPin);
  assert.equal(api.nativeDigest('board'), boardPin);
  put(join(root, finish), 'finish');
  for (const name of ['tray/src/t3/process.rs', 'tray/src/t3/transport.rs', 'tray/.cargo/config.toml', 'tray/Cargo.lock', 'assets/app.ico']) {
    const path = join(root, name);
    const before = readFileSync(path);
    appendFileSync(path, 'changed');
    assert.notEqual(api.nativeDigest('board'), boardPin);
    assert.notEqual(api.nativeDigest('finish'), finishPin);
    writeFileSync(path, before);
  }
});

test('offline staging isolates the compiler, rechecks both source trees and publishes only complete output',
  { skip: process.platform !== 'win32' }, async t => {
    const { root, store, calls, api, home, cache } = await fixture(t);
    const { digest, manifest } = api.nativeSnapshot('board');
    const run = () => api.packageNative(store, 'board', digest);
    let mode;
    let invocations = 0;
    calls.run = (binary, args, { cwd, env, shell, windowsHide }) => {
      invocations++;
      const tool = join(home, '.rustup/toolchains/1.98.1-x86_64-pc-windows-msvc/bin');
      assert.equal(binary, join(tool, 'cargo.exe'));
      assert.equal(env.RUSTC, join(tool, 'rustc.exe'));
      assert.equal(env.PATH, tool + ';C:\\Windows\\System32');
      assert.deepEqual(args, ['build', '--locked', '--offline', '--release', '--features',
        't3-controller', '--bin', 'askerdo-t3']);
      assert.equal(shell, false);
      assert.equal(windowsHide, true);
      const stage = dirname(cwd);
      assert.equal(dirname(stage), store);
      assert.equal(env.ASKERDO_T3_PACKAGE, manifest);
      for (const name of ['CARGO_HOME', 'CARGO_TARGET_DIR', 'TEMP', 'USERPROFILE'])
        assert.ok(env[name] === stage || dirname(env[name]) === stage);
      for (const name of ['RUSTUP_HOME', 'RUSTC_WRAPPER', 'RUSTFLAGS', 'NODE_OPTIONS', 'RC_PATH'])
        assert.ok(!Object.hasOwn(env, name));
      // Its own flags alone: the C runtime inside, and this PC's folders out.
      assert.match(env.CARGO_ENCODED_RUSTFLAGS, /^-C\x1ftarget-feature=\+crt-static\x1f--remap-path-prefix=/);
      assert.ok(env.CARGO_ENCODED_RUSTFLAGS.includes(stage + '='));
      assert.ok(!existsSync(join(cwd, 'src/main.rs')));
      if (mode === 'failure') return { status: 1, stderr: 'test failure' };
      if (mode === 'checkout') appendFileSync(join(root, board), 'drift');
      if (mode === 'stage') appendFileSync(join(cwd, 'src/t3/main.rs'), 'drift');
      const file = join(env.CARGO_TARGET_DIR, 'release/askerdo-t3.exe');
      put(file, image(mode === 'pin' ? digest : manifest));
      if (mode === 'success' || mode === 'foreign-link') {
        const deps = join(env.CARGO_TARGET_DIR, 'release/deps');
        mkdirSync(deps);
        linkSync(file, join(deps, mode === 'success' ? 'askerdo_t3.exe' : 'another.exe'));
      }
      return { status: 0 };
    };
    put(cache, 'corrupt');
    assert.throws(run, /checksum/);
    put(cache, 'archive');
    put(join(store, '.cargo/config.toml'), 'ambient');
    assert.throws(run, /ambient/);
    unlinkSync(join(store, '.cargo/config.toml'));
    rmdirSync(join(store, '.cargo'));
    assert.equal(invocations, 0);
    for (mode of ['failure', 'pin', 'stage', 'checkout', 'foreign-link']) {
      assert.throws(run, /test failure|manifest|changed|digest mismatch|linked Cargo/);
      assert.deepEqual(readdirSync(store), []);
      put(join(root, board), 'board');
    }
    mode = 'success';
    const installed = run();
    assert.deepEqual(api.verifyNative(store, 'board', digest), installed);
    assert.deepEqual(run(), installed);
    assert.equal(invocations, 6);
    assert.deepEqual(readdirSync(store), [digest]);
    assert.deepEqual(readdirSync(installed.path).sort(), [program, 'host', record]);
    assert.equal(readFileSync(join(home, '.rustup/toolchains/1.98.1-x86_64-pc-windows-msvc/bin/rustc.exe'), 'utf8'), 'inert');
  });
