// Build PC only: what makes a package a release (docs/t3/packaging.md). The installer program, the signing step, and
// the check that a finished file and the connector in it carry AskerDo's signature.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { hasSignature, nativeProgram, withoutSignature } from '../release/native.mjs';
import { ASKERDO_PUBLISHER, programs } from './check.mjs';
import { endOfProgram, headOf } from './files.mjs';

const crate = join(import.meta.dirname, 'program'), icon = join(import.meta.dirname, '../../../assets/app.ico');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// The same pinned Rust as the connector, by its path. A PC without it makes no released package.
const rust = join(userInfo().homedir, '.rustup/toolchains', /channel = "([\d.]+)"/.exec(readFileSync(join(crate, 'rust-toolchain.toml'), 'utf8'))[1] + '-x86_64-pc-windows-msvc/bin');
export const canCompile = () => existsSync(join(rust, 'cargo.exe'));

// The small program a released package starts with, kept by the bytes it is made from.
export function installerProgram(version, cache) {
  const parts = [...['Cargo.toml', 'Cargo.lock', 'build.rs', 'main.rs', 'rust-toolchain.toml'].map(name => join(crate, name)), icon];
  const file = join(cache, 'program', sha(JSON.stringify([version, ...parts.map(part => sha(readFileSync(part)))])).slice(0, 16) + '.exe');
  if (existsSync(file)) return file;
  mkdirSync(join(cache, 'program'), { recursive: true });
  const target = join(cache, 'program/target'), cargo = join(userInfo().homedir, '.cargo');
  // The C runtime goes inside, and no folder of this PC does.
  const flags = ['-C', 'target-feature=+crt-static', '--remap-path-prefix=' + join(cargo, 'registry/src') + '=cargo-registry', '--remap-path-prefix=' + crate + '=askerdo-for-t3'];
  execFileSync(join(rust, 'cargo.exe'), ['build', '--release', '--locked', '--offline'], { cwd: crate, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, PATH: rust + ';' + process.env.PATH, RUSTC: join(rust, 'rustc.exe'), CARGO_HOME: cargo, ASKERDO_VERSION: version, CARGO_TARGET_DIR: target, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') } });
  copyFileSync(join(target, 'release/askerdo-for-t3.exe'), file + '.part');
  renameSync(file + '.part', file);
  return file;
}

// The page every AskerDo signature names. A signer set up for another project leaves that one's behind.
const PAGE = 'https://github.com/toxmox/askerdo';
const released = found => found?.valid && found.who?.includes(ASKERDO_PUBLISHER);
// What keeps one file from being a release, or null.
function fault(file, look, trusts = released) {
  const found = look.of(file), bytes = readFileSync(file);
  if (!hasSignature(bytes)) return 'is not signed';
  if (!trusts(found)) return 'is not signed by AskerDo\'s publisher, or Windows does not confirm it';
  const end = withoutSignature(bytes).length;
  return bytes.toString('latin1', end).toLowerCase().includes(PAGE) ? null : 'does not name AskerDo\'s page in its signature. Sign it with the description AskerDo and the link ' + PAGE;
}
export function faults(files, trusts) {
  const look = programs(files);
  if (!look.read) throw new Error('Windows PowerShell did not answer, so no signature could be read.');
  return files.map(file => [file, fault(file, look, trusts)]).filter(([, why]) => why).map(([file, why]) => basename(file) + ' ' + why + '.');
}

// Runs the signing program with every file that has no signature yet, and takes them back only when they are signed and
// otherwise as they were. It answers whether anything was signed. AskerDo knows no key and no sign-in.
export function sign(program, files, { trusts, say = () => {} } = {}) {
  const open = files.filter(file => faults([file], trusts).length);
  if (!open.length) return false;
  const before = open.map(file => sha(withoutSignature(readFileSync(file))));
  say('Signing ' + open.map(file => basename(file)).join(' and ') + ' with ' + basename(program));
  const [command, first] = /\.ps1$/i.test(program) ? ['pwsh', ['-NoProfile', '-File', program]] : [program, []];
  const result = spawnSync(command, [...first, ...open], { stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new Error('The signing program did not finish. ' + (result.error?.message ?? 'It ended with ' + result.status + '.'));
  open.forEach((file, i) => { if (sha(withoutSignature(readFileSync(file))) !== before[i]) throw new Error(basename(file) + ' changed while it was signed.'); });
  const wrong = faults(open, trusts);
  if (wrong.length) throw new Error(wrong.join(' '));
  return true;
}

// What keeps a finished package from being released: the file itself, and the connector's two programs in it.
export function packageFaults(file, trusts) {
  const bytes = readFileSync(file), own = bytes.toString('latin1', 0, 2) === 'MZ' && headOf(bytes.toString('latin1', endOfProgram(bytes), endOfProgram(bytes) + 4096));
  if (!own) return [basename(file) + ' is not a released package. Make it with pack.mjs --sign.'];
  const outside = faults([file], trusts);
  if (outside.length) return outside;
  const work = mkdtempSync(join(realpathSync.native(tmpdir()), 'askerdo-check-'));
  try {
    const from = bytes.indexOf(10, endOfProgram(bytes)) + 1;
    writeFileSync(join(work, 'payload.zip'), bytes.subarray(from, from + own.size));
    execFileSync(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', 'payload.zip', 'manifest.json', 'native'], { cwd: work, windowsHide: true });
    const { native } = JSON.parse(readFileSync(join(work, 'manifest.json'), 'utf8')), store = join(work, 'native');
    const inside = Object.entries(native).map(([kind, { digest, sha256 }]) => {
      const named = join(work, 'AskerDo-connector-' + kind + '.exe'), program = readFileSync(nativeProgram(store, digest));
      if (sha(program) !== sha256) throw new Error('The connector in this package is not the one it names.');
      writeFileSync(named, program);
      return named;
    });
    return faults(inside, trusts);
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }); }
}
