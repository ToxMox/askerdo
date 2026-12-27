// What the build PC (pack.mjs) and a PC that follows T3 by itself (follow.mjs) share: the build tools, the panel's
// build and the one package file.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CHIPS, chipHere } from '../../../lib/mac-chips.mjs';
import { nodeName } from '../../../lib/places.mjs';
import { TRAY_EXE, TRAY_MAC } from '../../../lib/tray.mjs';
import { savedBuild } from '../release/frontend.mjs';
import { nodeVersion, signature } from './codesign.mjs';
import { launcher, macLauncher, programHead, treeHashes } from './files.mjs';
import { powershell } from './powershell.mjs';

export const NODE = '26.14.0', PNPM = '12.26.0';
const PNPM_SHA512 = 'W05eCOcD3LyL/gkedH0c9ws0Sdlto5E3sFDLSQTz6qTOPPnkX7CaMpCmTwPY6LNw+VuQ75qTf9APs5+DNINFqQ==';
// What the type and React checks load. It never enters the T3 source or the package.
const TYPES = 'typescript@5.9.3', CHECKS = ['react@19.3.0', 'react-dom@19.3.0', 'jsdom@27.1.0', TYPES, 'lucide-react@1.26.0'];
const repository = resolve(import.meta.dirname, '../../..');

// Awaited beside other work. What it says comes out as it goes, or is the answer.
export const beside = (command, args, { show, fail, ...options }) => new Promise((done, stop) => {
  const child = spawn(command, args, { cwd: repository, windowsHide: true, stdio: ['ignore', show ? 'inherit' : 'pipe', 'inherit'], ...options });
  let said = '';
  child.stdout?.on('data', data => { said += data; });
  child.on('error', stop);
  child.on('close', code => code === 0 ? done(said) : stop(new Error(fail)));
});

// pnpm's own package holds everything it runs on. It comes by its checksum, and fetches the rest by theirs.
export async function pnpmTool(cache) {
  const folder = join(cache, 'pnpm-' + PNPM), file = join(folder, 'package/bin/pnpm.mjs');
  if (existsSync(file)) return file;
  const response = await fetch('https://registry.npmjs.org/pnpm/-/pnpm-' + PNPM + '.tgz');
  if (!response.ok) throw new Error('The npm registry answered ' + response.status + ' for pnpm.');
  const bytes = Buffer.from(await response.arrayBuffer()), temp = folder + '.part';
  if (createHash('sha512').update(bytes).digest('base64') !== PNPM_SHA512) throw new Error('The downloaded pnpm is not the ' + PNPM + ' release.');
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  writeFileSync(join(temp, 'pnpm.tgz'), bytes);
  // A relative name: the GNU tar in Git Bash reads a drive letter as a remote host.
  if (spawnSync('tar', ['-xzf', 'pnpm.tgz'], { cwd: temp, windowsHide: true }).status !== 0) throw new Error('pnpm could not be unpacked.');
  renameSync(temp, folder);
  return file;
}

export async function addPackages(node, pnpm, folder, packages, options = []) {
  if (existsSync(join(folder, 'node_modules', packages.at(-1).replace(/@[^@]*$/, '')))) return folder;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'package.json'), '{"private":true}\n');
  await beside(node, [pnpm, 'add', '--dir', folder, '--ignore-scripts', '--save-exact', '--config.node-linker=hoisted', '--reporter=append-only', ...options, ...packages],
    { cwd: folder, show: true, fail: 'The tools for the build could not be downloaded.' });
  return folder;
}
export const checkTools = (node, pnpm, cache) => addPackages(node, pnpm, join(cache, 'checks'), CHECKS);
// For the type check alone. The folder has its version, so another one never uses it. `store` keeps the user's own pnpm out of it.
export const typeTools = (node, pnpm, cache, store) => addPackages(node, pnpm, join(cache, TYPES.replace('@', '-')), [TYPES], ['--store-dir', store]);

// The web build needs its pinned Node, so it runs there. With `checks`, a new T3 version passes every check first.
export async function panel(store, { archive, node, pnpm, release }, checks, say) {
  const passed = build => build && (!checks || existsSync(join(checks, 'passed-' + build.selected)));
  const saved = savedBuild(archive, store);
  if (passed(saved)) {
    say('Using the saved panel build ' + saved.selected.slice(0, 12) + ', made from the same sources');
    return saved;
  }
  say('Building the panel for T3 ' + release.slice(1) + (checks ? ' and running every check on it' : '') + '. This takes several minutes.');
  // A build is saved only after its checks pass. Windows can still refuse to delete
  // the scratch folder afterwards, so the saved build decides, not the exit code.
  let failed;
  try { await beside(node, [join(repository, 'integration/t3/release/frontend.mjs'), checks ? 'verify' : 'build', archive, store, pnpm, ...checks ? [checks] : []], { show: true, fail: 'The panel build failed.' }); }
  catch (error) { failed = error; }
  const made = savedBuild(archive, store);
  if (!passed(made)) throw failed ?? new Error('The new panel build does not match these sources.');
  return made;
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest('hex');
}

// The Node that goes into a package, or runs a build, has to be the one its makers signed.
export async function signedNode(file) {
  if (process.platform === 'darwin') {
    const { NODE_PUBLISHER } = await import('./check.mjs'), { valid, who } = signature(file);
    if (!valid || !who.includes(NODE_PUBLISHER) || nodeVersion(file) !== NODE) throw new Error('The Node for the build is not the signed ' + NODE + ' release.');
    return;
  }
  const node = JSON.parse(powershell('$f=Get-Item -LiteralPath $env:PACK_FILE; $s=Get-AuthenticodeSignature -LiteralPath $f.FullName; ' +
    '@{status=[string]$s.Status;signer=$s.SignerCertificate.Subject;version=$f.VersionInfo.FileVersion}|ConvertTo-Json', { PACK_FILE: file }) || '{}');
  if (node.status !== 'Valid' || !/OpenJS Foundation/.test(node.signer) || node.version !== NODE)
    throw new Error('The Node for the build is not the signed ' + NODE + ' release.');
}

// The programs a package has to hold, each for its own system and a Mac's chip: Node, the connector's two and the tray or menu bar app.
function complete(stage, native, mac, chip) {
  const connector = digest => 'native/' + digest + '/AskerDoT3' + (mac ? '' : '.exe');
  const files = { Node: 'node/' + nodeName(mac ? 'darwin' : 'win32'), 'the tray or menu bar app': 'app/assets/' + (mac ? TRAY_MAC : TRAY_EXE),
    'the AskerDo connector': connector(native.board?.digest), 'the finish check': connector(native.finish?.digest) };
  for (const [name, file] of Object.entries(files)) {
    const bytes = existsSync(join(stage, file)) ? readFileSync(join(stage, file)) : Buffer.alloc(0);
    if (mac ? bytes.length < 32 || bytes.readUInt32LE(0) !== 0xfeedfacf || bytes.readUInt32LE(4) !== CHIPS[chip].cpu || bytes.readUInt32LE(12) !== 2 : bytes.toString('latin1', 0, 2) !== 'MZ')
      throw new Error('The package would come without ' + name + ' for ' + (mac ? 'a Mac with ' + CHIPS[chip].is : 'Windows') + ' (' + file + ').');
  }
  return Object.values(files).map(file => join(stage, file));
}

// `stage` holds app, panel, native and node. The file is whole before it gets its name in `out`.
// One that stays on this PC is not made smaller, which would take longer than anything else here.
// `made` is given for a window made later from the same AskerDo, which is no newer for it.
// With `program` the file is that program with the package in it, and `sign` signs it before anyone can take it.
export async function seal(stage, { work, out, version, commit, made = new Date().toISOString(), panel: front, native, say, pack = 'Optimal', program, sign, mac = process.platform === 'darwin', chip = chipHere() }) {
  const own = complete(stage, native, mac, chip);
  // Before the archive, which keeps it. Everything else in it is only read.
  if (mac) for (const file of own) chmodSync(file, 0o755);
  const contents = treeHashes(stage);
  const id = version + '-' + commit.slice(0, 8) + '-' + createHash('sha256').update(JSON.stringify(contents)).digest('hex').slice(0, 6);
  const t3 = front.release.slice(1);
  writeFileSync(join(stage, 'manifest.json'), JSON.stringify({ format: 1, id, version, commit, made, t3, panel: { release: front.release, digest: front.selected }, native, node: NODE, files: contents }, null, 1));
  say('Compressing');
  const zip = join(work, mac ? 'payload.tar.gz' : 'payload.zip'), name = 'AskerDo-for-T3-' + id + (mac ? '-mac-' + chip + '.command' : program ? '.exe' : '.cmd'), file = join(work, name);
  // Without what macOS keeps beside a file, which would come out as files of its own, and without this Mac's user.
  if (mac) await beside(process.platform === 'win32' ? join(process.env.SystemRoot, 'System32/tar.exe') : '/usr/bin/tar', ['-cz', '--no-mac-metadata', '--no-xattrs', '--uid', '0', '--gid', '0', '--uname', '', '--gname', '',
    '--options', 'gzip:compression-level=' + (pack === 'NoCompression' ? 1 : 9), '-f', zip, '-C', stage, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' }, fail: 'The package could not be compressed.' });
  else await beside(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
    '[IO.Compression.ZipFile]::CreateFromDirectory($env:PACK_FROM,$env:PACK_TO,[IO.Compression.CompressionLevel]::' + pack + ',$false)'],
  { env: { ...process.env, PSModulePath: undefined, PACK_FROM: stage, PACK_TO: zip }, fail: 'The package could not be compressed.' });
  const open = openSync(file, 'wx', mac ? 0o755 : 0o666);
  try {
    const facts = { version, id, t3, made, size: statSync(zip).size, sha256: await sha256(zip), ...mac && { chip } };
    writeSync(open, program ? programHead(readFileSync(program), facts) : (mac ? macLauncher : launcher)(facts));
    for await (const bytes of createReadStream(zip, { highWaterMark: 4 * 1024 * 1024 })) writeSync(open, bytes);
  } finally { closeSync(open); }
  if (sign) await sign(file);
  const output = join(resolve(out), name);
  rmSync(output, { force: true });
  mkdirSync(dirname(output), { recursive: true });
  // Another drive cannot take a rename.
  try { renameSync(file, output); } catch (error) { if (error.code !== 'EXDEV') throw error; copyFileSync(file, output); }
  return { output, id, version, commit, t3, bytes: statSync(output).size, sha256: await sha256(output) };
}
