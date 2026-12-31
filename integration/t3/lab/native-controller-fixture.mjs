// Build the same controller for a synthetic profile. The only application
// substitution in a normal run redirects known profile folders into the private T3 lab.
// The finish verifier pins its own private LocalAppData too. No release
// package accepts a profile override. All other userland files stay intact.
import assert from 'node:assert/strict';
import {
  copyFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scratch } from '../release/store.mjs';
import { nativeSnapshot } from '../release/native.mjs';
import { replaceOnce } from './private-companion.mjs';

const repo = resolve(import.meta.dirname, '../../..');
const files = [
  'tray/Cargo.toml', 'tray/Cargo.lock', 'tray/build.rs', 'tray/rust-toolchain.toml',
  'tray/.cargo/config.toml', 'assets/app.ico', 'lib/mac-chips.mjs',
  ...['main', 'saved','selection','desktop','package','runtime','job','process','transport','windows','mac'].map(n => 'tray/src/t3/' + n + '.rs'),
  ...['native','companion','finish-terminal','store','review'].map(n => 'integration/t3/release/' + n + '.mjs'),
];
const root = join(repo, 'integration/t3/.build/controller-lab');
const kindAllowed = kind => kind === 'board' || kind === 'finish';

function write(path, bytes) {
  mkdirSync(dirname(path), { recursive:true });
  writeFileSync(path, bytes, { flag:'wx' });
}

function deriveProfile(code) {
  const current = code.match(/^fn paths\(\) -> Result<\[PathBuf; 6\], \(\)> \{[^]*?^\}/m)?.[0];
  assert.ok(current?.includes('FOLDERID_Profile') && current.includes('FOLDERID_LocalAppData'));
  const parent = realpathSync.native(tmpdir());
  assert.match(parent, /^[A-Za-z]:\\[^"\r\n]*$/);
  // USERPROFILE is replaced for every process inside the private desktop.
  // Windows expands LocalAppData relative to that profile too. Bind the
  // actual, independently pinned application directory before that change.
  // The finish check can name another T3 than the installed one.
  const pair = process.env.ASKERDO_FINISH_PAIR && JSON.parse(process.env.ASKERDO_FINISH_PAIR);
  const installation = pair ? dirname(pair.app) : join(process.env.LOCALAPPDATA, 'Programs/t3code');
  assert.match(installation, /^[A-Za-z]:\\[^"\r\n]*$/);
  assert.equal(realpathSync.native(installation), installation);
  return replaceOnce(code, current, `fn paths() -> Result<[PathBuf; 6], ()> {
    let exe = std::env::current_exe().map_err(|_| ())?;
    let profile = exe.ancestors().nth(5).ok_or(())?;
    if profile.parent() != Some(Path::new(r"${parent}"))
        || !profile.file_name().and_then(OsStr::to_str).is_some_and(|n| n.starts_with("askerdo-packaged-")) {
        return Err(());
    }
    let local = profile.join("local");
    let installation = PathBuf::from(r"${installation}");
    Ok([profile.to_owned(), local.clone(), local, installation,
        known(&FOLDERID_ProgramFilesX64)?, known(&FOLDERID_Windows)?])
}`);
}

const verifierPath = 'integration/t3/release/review.mjs';
function privateVerifier(code) {
  const parent = realpathSync.native(tmpdir());
  // Require the LocalAppData of this exact private installation. This file
  // sits in native/<pin>/host/integration/t3/release of the development tree.
  return replaceOnce(code,
    String.raw`!/^[a-z]:\\Users\\[a-z0-9_][a-z0-9_. -]*\\AppData\\Local$/i.test(local)`,
    `local !== resolve(import.meta.dirname, '../../../../../../..') ||
      dirname(dirname(local)) !== ${JSON.stringify(parent)} ||
      !/^askerdo-packaged-[A-Za-z0-9]{6}$/.test(relative(dirname(dirname(local)), dirname(local)))`);
}

export async function buildController(kind) {
  assert.ok(process.platform === 'win32' && kindAllowed(kind));
  const original = nativeSnapshot(kind);
  const combined = new Set([...files, ...original.contents.keys(), ...nativeSnapshot('finish').contents.keys()]);
  mkdirSync(root, {recursive:true});
  assert.ok(lstatSync(root).isDirectory() && realpathSync.native(root) === root);
  // Load a temporary builder over the copied sources. scratch is synchronous,
  // so the manifest-bound builder is imported from a retained source snapshot.
  const inputs = new Map();
  for (const file of combined) {
    const path = join(repo, file);
    const stat = lstatSync(path);
    assert.ok(stat.isFile() && stat.nlink === 1 && realpathSync.native(path) === path);
    let bytes = readFileSync(path);
    if (file === 'tray/src/t3/windows.rs') bytes = Buffer.from(deriveProfile(bytes.toString()));
    if (file === verifierPath) bytes = Buffer.from(privateVerifier(bytes.toString()));
    inputs.set(file, bytes);
  }
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256');
  for (const [name, bytes] of inputs) hash.update(name).update('\0').update(String(bytes.length)).update('\0').update(bytes);
  const source = join(root, 'fixture-' + hash.digest('hex').slice(0, 24));
  const store = join(root, 'staged');
  mkdirSync(store, {recursive:true});
  if (!lstatSync(source,{throwIfNoEntry:false})) {
    const { renameSync } = await import('node:fs');
    scratch(root, stage => {
      for (const [file, bytes] of inputs) write(join(stage, 'copy', file), bytes);
      renameSync(join(stage, 'copy'), source);
    });
  }
  for (const [file, bytes] of inputs) {
    const path = join(source, file);
    assert.ok(lstatSync(path).isFile() && realpathSync.native(path) === path && readFileSync(path).equals(bytes));
  }
  const builder = await import(pathToFileURL(join(source,'integration/t3/release/native.mjs')));
  const snapshot = builder.nativeSnapshot(kind);
  assert.notEqual(snapshot.digest, original.digest);
  const expected = new Map(original.contents);
  if (expected.has(verifierPath)) expected.set(verifierPath, inputs.get(verifierPath));
  assert.deepEqual(snapshot.contents, expected);
  const result = builder.packageNative(store, kind, snapshot.digest);
  const verify = () => assert.deepEqual(builder.verifyNative(store, kind, snapshot.digest), result);
  verify();
  console.log('Verified the disposable ' + kind + ' controller and ' + snapshot.contents.size + ' checked host files.');
  return home => {
    assert.equal(dirname(realpathSync.native(home)), realpathSync.native(tmpdir()));
    assert.ok(basename(home).startsWith('askerdo-packaged-') && realpathSync.native(home) === home);
    verify();
    const local = join(home, 'local');
    const dir = join(local, 'AskerDo-T3-Development/native');
    mkdirSync(join(local, 'Temp'), {recursive:true});
    const path = join(dir, snapshot.digest);
    mkdirSync(path, { recursive:true });
    for (const name of ['AskerDoT3.exe', 'installed.json'])
      copyFileSync(join(result.path, name), join(path, name), 1);
    for (const [name, bytes] of snapshot.contents) write(join(path, 'host', name), bytes);
    return builder.verifyNative(dir, kind, snapshot.digest);
  };
}

if (import.meta.main) {
  if (process.argv.length !== 4 || process.argv[2] !== '--isolated' || !kindAllowed(process.argv[3]))
    throw new Error('Select --isolated and the operation to compile');
  await buildController(process.argv[3]);
}
