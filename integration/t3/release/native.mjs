// These checks bind a local installation to reviewed sources and catch drift.
// The local receipt is not a signature. A release's programs carry one from
// Windows as well (install/release.mjs), which the receipt then covers.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync,
  writeFileSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { CHIPS, chipHere, chipOf } from '../../../lib/mac-chips.mjs';
import { nativeBoardFiles } from './companion.mjs';
import { nativeFinishFiles } from './finish-terminal.mjs';
import { reviewRoot } from './review.mjs';
import { scratch } from './scratch.mjs';

const checkout = resolve(import.meta.dirname, '../../..');
const mac = process.platform === 'darwin';
// The programs' own sources for both systems, so one digest names one version on either.
// An installed copy carries them, so it can name the same digests.
export const nativeSources = [
  ...['main', 'saved', 'job', 'runtime', 'process', 'transport', 'selection', 'desktop', 'package', 'windows', 'mac'].map(n => 'tray/src/t3/' + n + '.rs'),
  'tray/Cargo.toml', 'tray/Cargo.lock', 'tray/build.rs', 'tray/rust-toolchain.toml',
  'tray/.cargo/config.toml', 'assets/app.ico',
].sort();
const rust = '1.98.1';
const program = mac ? 'AskerDoT3' : 'AskerDoT3.exe';
// The kind of Mac a program is for, this one unless a release names the other. Null on Windows.
const ownChip = mac ? chipHere() : null;
export const nativeProgram = (store, digest) => join(store, digest, program);
const receipt = 'installed.json';
const hostLimit = 2 * 1024 * 1024;
const exeLimit = 8 * 1024 * 1024;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const redirected = path => relative(path, realpathSync.native(path)) !== '';
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9\u00b9\u00b2\u00b3]) *(?:\.|$)/i;

function directory(path) {
  if (!stat(path)?.isDirectory() || redirected(path)) throw new Error('Missing or redirected native directory');
}

function read(path, limit = hostLimit, links = 1) {
  const info = stat(path);
  if (!info?.isFile() || info.nlink !== links || redirected(path) || !info.size || info.size > limit)
    throw new Error('Missing, linked or invalid native input: ' + path);
  const bytes = readFileSync(path);
  if (bytes.length !== info.size) throw new Error('Native file changed during read');
  return bytes;
}

function write(path, bytes, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, bytes, { flag: 'wx', mode });
}

function inventory(kind) {
  if (kind !== 'board' && kind !== 'finish') throw new Error('Expected board or finish');
  const board = kind === 'board';
  const names = [...(board ? nativeBoardFiles : nativeFinishFiles)].sort();
  const entries = ['integration/t3/native-board.mjs', 'integration/t3/provider/review-host.mjs'];
  const seen = new Set();
  if (names.length > 256 || !names.includes(entries[board ? 0 : 1])) throw new Error('Invalid native inventory');
  for (const name of names) {
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_./-]+\.(mjs|js|ts)$/.test(name) ||
        !(name.startsWith('integration/t3/') || (board && /^(lib|server)\//.test(name))) ||
        name.split('/').some(part => !part || part.endsWith('.') || reserved.test(part)) ||
        name.toLowerCase() === entries[board ? 1 : 0] || seen.has(name.toLowerCase()))
      throw new Error('Invalid native host file');
    seen.add(name.toLowerCase());
  }
  return names;
}

const hashes = contents => Array.from(contents, ([name, bytes]) => [name, sha(bytes)]);

function snapshot(kind) {
  const load = names => new Map(names.map(name => [name, read(join(checkout, name))]));
  const contents = load(inventory(kind));
  const code = load(nativeSources);
  const files = hashes(contents);
  const digest = sha(JSON.stringify(['askerdo:t3-native:v2', kind, hashes(code), files]));
  const manifest = JSON.stringify([2, kind, digest, files]);
  return { digest, manifest, contents, code };
}

export function nativeSnapshot(kind) {
  const { digest, manifest, contents } = snapshot(kind);
  return { digest, manifest, contents };
}

export function nativeDigest(kind) {
  return snapshot(kind).digest;
}

function reviewed(kind, expected) {
  const data = snapshot(kind);
  if (data.digest !== expected) throw new Error('Native source or operation digest mismatch');
  return data;
}

function checkStore(store) {
  if (typeof store !== 'string' || !isAbsolute(store) || resolve(store) !== store || dirname(store) === store ||
      /[\x00-\x1f]/.test(store) || (process.platform === 'win32' && (!/^[a-z]:\\/i.test(store) ||
        /[<>:"|?*]/.test(store.slice(2)) || store.slice(3).split('\\').some(p => /[. ]$/.test(p) || reserved.test(p)))))
    throw new Error('Expected an absolute local native store');
  directory(store);
  if (process.platform !== 'win32' && (stat(store).mode & 0o077)) throw new Error('Expected a private native store');
}

// A Mac program: the chip it is for, its load commands, its sections and where its signature lies. Null for anything else.
function machO(bytes) {
  if (bytes.length < 32 || bytes.readUInt32LE(0) !== 0xfeedfacf) return null;
  const end = 32 + bytes.readUInt32LE(20), sections = [], chip = chipOf('cpu', bytes.readUInt32LE(4));
  let signature, linkedit;
  if (!chip || bytes.readUInt32LE(12) !== 2 || end > bytes.length) throw new Error('Unexpected native executable');
  let at = 32;
  for (let i = bytes.readUInt32LE(16); i > 0; i--) {
    const size = at + 8 <= end ? bytes.readUInt32LE(at + 4) : 0, kind = size && bytes.readUInt32LE(at);
    if (size < 8 || at + size > end) throw new Error('Invalid native image sections');
    if (kind === 0x1d && size === 16 && !signature) signature = at;
    else if (kind === 0x19 && size >= 72) {
      const count = bytes.readUInt32LE(at + 64);
      if (size !== 72 + 80 * count) throw new Error('Invalid native image sections');
      if (bytes.toString('latin1', at + 8, at + 24).replace(/\0+$/, '') === '__LINKEDIT') linkedit = at;
      // Readable and never writable, not even later.
      const fixed = !((bytes.readUInt32LE(at + 56) | bytes.readUInt32LE(at + 60)) & 2) && bytes.readUInt32LE(at + 60) & 1;
      for (let s = at + 72; fixed && s < at + size; s += 80) {
        const [offset, flags] = [48, 64].map(field => bytes.readUInt32LE(s + field));
        sections.push({ size: Number(bytes.readBigUInt64LE(s + 40)), offset, flags });
      }
    } else if (kind === 0x1d || kind === 0x19) throw new Error('Invalid native image sections');
    at += size;
  }
  const from = signature && bytes.readUInt32LE(signature + 8), length = signature && bytes.readUInt32LE(signature + 12);
  if (at !== end || !linkedit || signature && (from < end || from + length !== bytes.length)) throw new Error('Invalid native image sections');
  return { chip, end, sections, signature, linkedit, from };
}

// Check the full UTF-8 manifest inside mapped read-only data of a console image for this
// system. A digest substring or a JSON trailer appended to another program is insufficient.
export function checkImage(bytes, manifest, chip = ownChip) {
  const found = machO(bytes);
  if ((found?.chip ?? null) !== chip) throw new Error('Unexpected native executable');
  if (found) {
    // Constants only: no code, and nothing that takes no room in the file.
    for (const { size, offset, flags } of found.sections) if (!(flags & 0x80000400) && (flags & 0xff) !== 1 && offset >= found.end &&
        offset + size <= (found.from ?? bytes.length) && bytes.subarray(offset, offset + size).includes(manifest)) return sha(bytes);
    throw new Error('Missing embedded native manifest');
  }
  const pe = bytes.length >= 64 ? bytes.readUInt32LE(60) : 0;
  const optional = pe + 24;
  if (pe < 64 || optional + 70 > bytes.length || bytes.readUInt16LE(0) !== 0x5a4d ||
      bytes.readUInt32LE(pe) !== 0x4550 || bytes.readUInt16LE(pe + 4) !== 0x8664 ||
      (bytes.readUInt16LE(pe + 22) & 0x2002) !== 2 || bytes.readUInt16LE(optional) !== 0x20b ||
      bytes.readUInt16LE(optional + 68) !== 3) throw new Error('Unexpected native executable');
  const start = optional + bytes.readUInt16LE(pe + 20);
  const end = start + 40 * bytes.readUInt16LE(pe + 6);
  if (start < optional + 70 || end > bytes.length) throw new Error('Invalid native image sections');
  for (let i = start; i < end; i += 40) {
    const offset = bytes.readUInt32LE(i + 20);
    const size = Math.min(bytes.readUInt32LE(i + 8), bytes.readUInt32LE(i + 16));
    if ((bytes.readUInt32LE(i + 36) & 0xe0000000) === 0x40000000 && offset >= end &&
        offset + size <= bytes.length && bytes.subarray(offset, offset + size).includes(manifest)) return sha(bytes);
  }
  throw new Error('Missing embedded native manifest');
}

const signatureAt = bytes => bytes.readUInt32LE(60) + 168;
// Whether a publisher signed it. On a Mac AskerDo's build adds a signature that names nobody: it has no certificates
// (the part 0x10000), or codesign left that part empty.
export function hasSignature(bytes) {
  const found = machO(bytes);
  if (!found) return bytes.readUInt32LE(signatureAt(bytes)) > 0;
  if (!found.signature || bytes.length < found.from + 12 || bytes.readUInt32BE(found.from) !== 0xfade0cc0) return false;
  for (let i = bytes.readUInt32BE(found.from + 8), at = found.from + 12; i > 0 && at + 8 <= bytes.length; i--, at += 8) {
    const part = found.from + bytes.readUInt32BE(at + 4);
    if (bytes.readUInt32BE(at) === 0x10000) return part + 8 <= bytes.length && bytes.readUInt32BE(part) === 0xfade0b01 && bytes.readUInt32BE(part + 4) > 8;
  }
  return false;
}
// The same bytes before and after signing: the signature goes last, and a few places in the header name it.
export function withoutSignature(bytes) {
  const found = machO(bytes);
  if (found?.signature) {
    const out = Buffer.from(bytes.subarray(0, found.from));
    // Its own size, and with it the size of the last segment in memory and in the file.
    return out.fill(0, found.signature + 12, found.signature + 16).fill(0, found.linkedit + 32, found.linkedit + 40).fill(0, found.linkedit + 48, found.linkedit + 56);
  }
  if (found) return Buffer.from(bytes);
  const at = signatureAt(bytes), end = bytes.readUInt32LE(at) || bytes.length, out = Buffer.alloc(Math.ceil(end / 8) * 8);
  bytes.copy(out, 0, 0, end);
  return out.fill(0, at, at + 8).fill(0, at - 80, at - 76);
}

const stamp = (operation, digest, sha256) => Buffer.from(JSON.stringify({ schema: 2, operation, digest, sha256 }) + '\n');

function verifyTree(path, kind, { digest, manifest, contents }, chip = ownChip) {
  const executable = join(path, program);
  directory(path);
  const sha256 = checkImage(read(executable, exeLimit), manifest, chip);
  const expected = stamp(kind, digest, sha256);
  if (!read(join(path, receipt), expected.length).equals(expected)) throw new Error('Native receipt mismatch');

  // Include implied directories and exact case, even on case-insensitive volumes.
  const folders = new Map([['', new Set([program, receipt, 'host'])]]);
  for (const [name, bytes] of contents) {
    let parent = 'host';
    for (const part of name.split('/')) {
      if (!folders.has(parent)) folders.set(parent, new Set());
      folders.get(parent).add(part);
      parent += '/' + part;
    }
    if (!read(join(path, parent)).equals(bytes)) throw new Error('Native host mismatch');
  }
  for (const [folder, names] of folders) {
    const dir = join(path, folder);
    directory(dir);
    for (const name of readdirSync(dir)) {
      if (!names.delete(name)) throw new Error('Unexpected native package entry');
    }
    if (names.size) throw new Error('Incomplete native package');
  }
  return { path, executable, sha256, digest };
}

export function verifyNative(store, kind, digest, chip) {
  const data = reviewed(kind, digest);
  checkStore(store);
  if (!readdirSync(store).includes(digest)) throw new Error('Missing native package');
  return verifyTree(join(store, digest), kind, data, chip);
}

// Diagnostics only. Reconstruct the installed inventory, even for an older
// checkout, and compare with the embedded manifest and local receipt.
export function checkInstalledNative(store, kind, digest) {
  if (!['board', 'finish'].includes(kind) || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid pin');
  checkStore(store);
  const path = join(store, digest);
  directory(path);
  const names = [];
  function visit(folder, depth) {
    const dir = join(path, 'host', folder);
    directory(dir);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const name = folder ? folder + '/' + entry.name : entry.name;
      if (entry.isDirectory() && depth < 10) visit(name, depth + 1);
      else if (entry.isFile() && names.length < 256) names.push(name);
      else throw new Error('Invalid installed inventory');
    }
  }
  visit('', 0);
  const contents = new Map(names.sort().map(name => [name, read(join(path, 'host', name))]));
  const manifest = JSON.stringify([2, kind, digest, hashes(contents)]);
  return verifyTree(path, kind, { digest, manifest, contents }).sha256;
}

// Cargo writes locks, unpacked sources and usage data even in offline mode.
// Seed a private sparse registry from the locked archives, never copying
// global config, credentials, plugins or previously unpacked source trees.
function seedRegistry(home, cargo, lock) {
  const index = 'index.crates.io-1949cf8c6b5b557f';
  const copy = (name, checksum) => {
    const bytes = read(join(home, '.cargo/registry', name), 32 * 1024 * 1024);
    if (checksum && sha(bytes) !== checksum) throw new Error('Cached Rust dependency checksum mismatch');
    write(join(cargo, 'registry', name), bytes);
  };
  copy(join('index', index, 'config.json'));
  const seen = new Set();
  for (const block of lock.toString().split('[[package]]').slice(1)) {
    if (/^name = "askerdo-tray"$/m.test(block)) continue;
    const name = /^name = "([a-z0-9_-]+)"$/m.exec(block)?.[1];
    const version = /^version = "([0-9]+\.[0-9]+\.[0-9]+)"$/m.exec(block)?.[1];
    const checksum = /^checksum = "([a-f0-9]{64})"$/m.exec(block)?.[1];
    if (!name || !version || !checksum) throw new Error('Unsupported native lockfile dependency');
    copy(join('cache', index, name + '-' + version + '.crate'), checksum);
    if (seen.has(name)) continue;
    seen.add(name);
    const prefix = name.length < 3 ? String(name.length) :
      name.length === 3 ? join('3', name[0]) : join(name.slice(0, 2), name.slice(2, 4));
    copy(join('index', index, '.cache', prefix, name));
  }
}

// Cargo may link the final artifact to its uniquely named copy in deps.
// Permit exactly this pair in the private build only. Published files and
// every other input must still have a single name.
function artifact(target) {
  const path = join(target, mac ? 'askerdo-t3' : 'askerdo-t3.exe');
  const info = lstatSync(path, { bigint: true });
  if (info.nlink !== 2n) return read(path, exeLimit);
  const deps = join(target, 'deps');
  directory(deps);
  // A Mac's copy has the build's own mark in its name.
  const name = mac ? readdirSync(deps).filter(file => /^askerdo_t3-[a-f0-9]{16}$/.test(file)) : ['askerdo_t3.exe'];
  if (name.length !== 1) throw new Error('Unexpectedly linked Cargo output');
  const other = lstatSync(join(deps, name[0]), { bigint: true, throwIfNoEntry:false });
  if (!other?.isFile() || other.nlink !== 2n || info.ino === 0n ||
      other.dev !== info.dev || other.ino !== info.ino) throw new Error('Unexpectedly linked Cargo output');
  return read(path, exeLimit, 2);
}

function compile(stage, { code, manifest }, chip) {
  // Require the Windows installation on the system drive used by this
  // local development profile. Do not execute an inherited toolchain proxy.
  const windows = 'C:\\Windows';
  if (!mac && (process.platform !== 'win32' || process.env.SystemRoot?.toLowerCase() !== windows.toLowerCase()))
    throw new Error('Windows or a Mac, and the pinned offline Rust toolchain, are required');
  if (!mac) directory(windows);
  // Cargo walks ancestors of its working directory even with CARGO_HOME set.
  for (let dir = stage; ; dir = dirname(dir)) {
    if (['.cargo/config', '.cargo/config.toml', 'Cargo.toml'].some(file => stat(join(dir, file))))
      throw new Error('Unexpected ambient Cargo configuration');
    if (dirname(dir) === dir) break;
  }
  const home = userInfo().homedir;
  const installed = join(home, '.rustup/toolchains', rust + '-' + (mac ? CHIPS[chipHere()].rust : 'x86_64-pc-windows-msvc'));
  directory(installed);
  const compiler = join(installed, mac ? 'bin/rustc' : 'bin/rustc.exe');
  const cargoExe = join(installed, mac ? 'bin/cargo' : 'bin/cargo.exe');
  for (const file of [cargoExe, compiler]) {
    if (!stat(file)?.isFile() || redirected(file)) throw new Error('Missing or redirected Rust toolchain');
  }
  // The Rust of this Mac compiles for the other chip as well, once it has that chip's library.
  const other = mac && chip !== ownChip ? CHIPS[chip].rust : null;
  if (other && !stat(join(installed, 'lib/rustlib', other))) throw new Error('Rust cannot compile for ' + CHIPS[chip].is + ' yet. Run: rustup target add --toolchain ' + rust + ' ' + other);
  const cargo = join(stage, 'c');
  const target = join(stage, 'target');
  const cwd = join(stage, 'tray');
  for (const [name, bytes] of code) write(join(stage, name), bytes);
  seedRegistry(home, cargo, code.get('tray/Cargo.lock'));
  const result = spawnSync(cargoExe, [
    'build', '--locked', '--offline', '--release', '--features', 't3-controller', '--bin', 'askerdo-t3', ...other ? ['--target', other] : [],
  ], {
    cwd, shell: false, windowsHide: true, encoding: 'utf8', timeout: 600000, maxBuffer: 1024 * 1024,
    env: {
      // The oldest macOS T3 runs on. Apple's linker is found through /usr/bin, and the library of Rust's own strip in lib.
      ...mac ? { PATH: join(installed, 'bin') + ':/usr/bin:/bin', DYLD_FALLBACK_LIBRARY_PATH: join(installed, 'lib'), TMPDIR: stage, MACOSX_DEPLOYMENT_TARGET: '13.0' } : {
        SystemRoot: windows, WINDIR: windows, PATH: join(installed, 'bin') + ';' + join(windows, 'System32'),
        TEMP: stage, TMP: stage, USERPROFILE: stage, LOCALAPPDATA: stage, APPDATA: stage },
      HOME: stage,
      CARGO_HOME: cargo, CARGO_TARGET_DIR: target, CARGO_BUILD_JOBS: '3',
      RUSTC: compiler, CARGO_NET_OFFLINE: 'true',
      // Error texts would name this PC's folders, and with them its user. This replaces .cargo/config.toml's own flags.
      CARGO_ENCODED_RUSTFLAGS: [...mac ? [] : ['-C', 'target-feature=+crt-static'], '--remap-path-prefix=' + stage + '=askerdo-t3', '--remap-path-prefix=' + join(cargo, 'registry/src') + '=cargo-registry'].join('\x1f'),
      ASKERDO_T3_PACKAGE: manifest,
    },
  });
  if (result.status !== 0) {
    const reason = result.error?.code ?? result.stderr?.trim().slice(-1024);
    throw new Error('Native compilation failed. ' + reason);
  }
  for (const [name, bytes] of code) {
    if (!read(join(stage, name)).equals(bytes)) throw new Error('Staged Rust source changed');
  }
  const made = join(target, other ?? '', 'release');
  if (!mac) return artifact(made);
  // Without a certificate, yet with macOS's hardened runtime, so no variable loads other code into it.
  const file = join(stage, program);
  write(file, artifact(made), 0o700);
  const signed = spawnSync('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime', '--identifier', 'com.toxmox.askerdo.t3', file],
    { encoding: 'utf8', timeout: 60000, env: { PATH: '/usr/bin:/bin', HOME: stage, TMPDIR: stage } });
  if (signed.status !== 0) throw new Error('codesign failed. ' + (signed.error?.code ?? signed.stderr?.trim().slice(-1024)));
  return read(file, exeLimit);
}

// `make` gives the program for the stage folder. A package that is there makes way only once the new one is whole.
function publish(store, kind, data, chip, make) {
  const path = join(store, data.digest), lock = join(store, '.publishing'), had = !!stat(path);
  mkdirSync(lock, { mode: 0o700 });
  try {
    return scratch(store, stage => {
      const bytes = make(stage);
      const sha256 = checkImage(bytes, data.manifest, chip);
      const output = join(stage, 'output');
      mkdirSync(output, { mode: 0o700 });
      write(join(output, program), bytes, 0o700);
      write(join(output, receipt), stamp(kind, data.digest, sha256));
      for (const [name, value] of data.contents) write(join(output, 'host', name), value);
      if (verifyTree(output, kind, reviewed(kind, data.digest), chip).sha256 !== sha256)
        throw new Error('Staged executable changed');
      checkStore(store);
      if (!!stat(path) !== had) throw new Error('Native package already exists');
      if (had) renameSync(path, join(stage, 'old'));
      renameSync(output, path);
      const installed = verifyNative(store, kind, data.digest, chip);
      if (installed.sha256 !== sha256) throw new Error('Published executable changed');
      return installed;
    });
  } finally {
    rmdirSync(lock);
  }
}

export function packageNative(store, kind, digest, chip = ownChip) {
  const data = reviewed(kind, digest);
  checkStore(store);
  if (stat(join(store, digest))) return verifyNative(store, kind, digest, chip);
  return publish(store, kind, data, chip, stage => compile(stage, data, chip));
}

// Puts the signed copy of a stored program in its place. Only a signature may tell the two apart.
export function signedNative(store, kind, digest, file, chip = ownChip) {
  const { executable } = verifyNative(store, kind, digest, chip), bytes = read(file, exeLimit);
  if (!withoutSignature(bytes).equals(withoutSignature(read(executable, exeLimit)))) throw new Error('The signed AskerDo connector is not the one that was built');
  return publish(store, kind, reviewed(kind, digest), chip, () => bytes);
}

if (import.meta.main) {
  try {
    const [action, kind, digest, ...extra] = process.argv.slice(2);
    if (action === 'digest' && digest === undefined) console.log(nativeDigest(kind));
    else {
      const prepare = action === 'prepare';
      if ((!prepare && action !== 'verify') || extra.length || digest !== nativeDigest(kind))
        throw new Error('Expected digest, verify or prepare with an exact operation and pin');
      if (prepare && process.env.ASKERDO_T3_NATIVE_DEVELOPMENT !== '1')
        throw new Error('Unsigned local preparation requires ASKERDO_T3_NATIVE_DEVELOPMENT=1');
      const base = mac ? join(userInfo().homedir, '.askerdo/AskerDo-T3-Development') : dirname(reviewRoot());
      const local = dirname(base);
      if (!mac && relative(join(userInfo().homedir, 'AppData/Local'), local)) throw new Error('Unexpected local directory');
      directory(local);
      const store = join(base, 'native');
      for (const dir of [base, store]) {
        if (prepare && !stat(dir)) mkdirSync(dir, { mode: 0o700 });
        directory(dir);
      }
      console.log(JSON.stringify((prepare ? packageNative : verifyNative)(store, kind, digest)));
    }
  } catch (error) {
    console.error('Unsigned native development package unavailable. ' + error.message);
    process.exitCode = 1;
  }
}
