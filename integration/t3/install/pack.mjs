// Build PC only: make the one file that installs or updates AskerDo in T3 on
// another Windows PC. Nothing is installed, selected or sent anywhere.
// With --mac --chip <intel or apple-silicon> it makes the parts of a Mac's file, and on a Mac it makes the file from them (docs/t3/packaging.md).
// With --nightly <version> it first moves the panel to that T3 version and checks it there.
// With --sign <program> it is a release: an .exe, which that program signs, with the connector signed inside.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CHIPS, chipHere, hasChip, wrongChip } from '../../../lib/mac-chips.mjs';
import { nativeDigest, nativeProgram, nativeSources, packageNative, signedNative } from '../release/native.mjs';
import { nativePins } from '../release/support-release.mjs';
import { requirement } from './codesign.mjs';
import { treeHashes } from './files.mjs';
import { adopt, pinFiles, sourceArchive } from './nightly.mjs';
import { addPackages, beside, checkTools, NODE, panel, PNPM, pnpmTool, seal, signedNode } from './package.mjs';
import { installerProgram, sign } from './release.mjs';
import { developerOf, macFaults, makeApp, notarize, signConnector, signMenuBar, zipApp } from './release-mac.mjs';

const repository = resolve(import.meta.dirname, '../../..');
const build = join(repository, 'integration/t3/.build');
// What the CLI, the hooks, the project tools and the installer load, and what a PC needs to make the window for a
// later T3 by itself: the sources the connector's digests cover, and the one lab file the panel checks read.
const app = file => /^(bin|lib|server|hooks|skills|assets|integration|templates|types|\.claude-plugin)\//.test(file)
    && !file.startsWith('hooks/mod/tests/') && !/^integration\/t3\/install\/(pack\.mjs|release(-mac)?\.mjs|program\/)/.test(file)
    && (!file.startsWith('integration/t3/lab/') || file.endsWith('/long-track.mjs')) || nativeSources.includes(file)
  || /^scripts\/(mod-[^/]+|depth-marker|drift|check-handoff)\.mjs$/.test(file)
  || /^docs\/(question-file|guide\/[^/]+|t3\/install)\.md$/.test(file)
  || ['LICENSE', 'README.md', 'CHANGELOG.md', 'compose.yaml', 'board-code.json', 'board-shipped.json'].includes(file);

// What a Mac needs besides, to compile the two programs and to pack.
const making = file => app(file) || /^(tray|integration\/t3\/install)\//.test(file) || ['scripts/build-tray.mjs', 'scripts/check-t3-signed.mjs', 'docs/t3/mac.md', 'docs/t3/packaging.md'].includes(file);
const NODE_TEAM = 'HX7739G8FX';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

const say = text => console.log(text);
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: repository, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', options.show ? 'inherit' : 'pipe', 'inherit'], ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(options.fail ?? command + ' failed with exit code ' + result.status);
  return result.stdout?.trim();
}
const git = (...args) => run('git', args);
// A target moved by --nightly is the one change a package may have ahead of its commit.
function sources(moving, wanted = app) {
  const changed = run('git', ['status', '--porcelain', '--untracked-files=no']).split('\n').filter(Boolean).map(row => row.trim().replace(/^\S+\s+/, ''));
  if (changed.some(file => !moving || !pinFiles.includes(file)))
    throw new Error('Commit or put aside your changes first, so the package matches one commit.');
  return { commit: git('rev-parse', 'HEAD'), files: git('ls-files').split('\n').filter(wanted),
    version: JSON.parse(readFileSync(join(repository, '.claude-plugin/plugin.json'), 'utf8')).version };
}

async function download(cache) {
  // Read here, because --nightly may just have moved it.
  const { release, commit } = JSON.parse(readFileSync(join(repository, 'integration/t3/ui/nightlies.json'), 'utf8')).at(-1);
  const pnpm = await pnpmTool(cache);
  const tools = await addPackages(process.execPath, pnpm, join(cache, 'node-' + NODE), ['node-win-x64@' + NODE]);
  return { archive: await sourceArchive(commit, cache), node: join(tools, 'node_modules/node-win-x64/bin/node.exe'), pnpm, release };
}

// The list of T3 versions was read when this process started, so a new one does the work.
function again(args, putBack) {
  // Ctrl+C reaches both. This one stays to put the files back.
  process.on('SIGINT', () => {});
  process.exitCode = spawnSync(process.execPath, [import.meta.filename, ...args], { stdio: 'inherit', windowsHide: true }).status ?? 1;
  if (!process.exitCode) return;
  putBack();
  console.error('The panel still targets the T3 version it had. These files are as they were:\n' + pinFiles.map(file => '  ' + file).join('\n'));
}

function forBuilder(folder, out, commit) {
  const source = join(out, 'source-' + commit + '.tgz');
  run(join(process.env.SystemRoot, 'System32/tar.exe'), ['-czf', source, '-C', folder, '.']);
  say('For the builder: ' + source);
}

// The official Mac Node, by its makers' own checksum.
async function macNode(cache, to, chip) {
  const name = 'node-v' + NODE + '-darwin-' + CHIPS[chip].arch, archive = join(cache, name + '.tar.gz');
  if (!existsSync(archive)) {
    const response = await fetch('https://nodejs.org/dist/v' + NODE + '/' + name + '.tar.gz');
    if (!response.ok) throw new Error('nodejs.org answered ' + response.status + ' for the Mac\'s Node.');
    writeFileSync(archive + '.part', Buffer.from(await response.arrayBuffer()));
    renameSync(archive + '.part', archive);
  }
  if (sha(readFileSync(archive)) !== CHIPS[chip].node) { rmSync(archive); throw new Error('The downloaded Node for the Mac is not the ' + NODE + ' release.'); }
  mkdirSync(to, { recursive: true });
  run(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xzf', archive, '-C', to, '--strip-components=2', name + '/bin/node']);
}

// Starts the packing on the Mac with the Node in the parts, once macOS knows it as Node's own.
// `on` is the chip of the Mac that packs, which has a Node of its own when the file is for the other chip.
const starter = on => `#!/bin/sh
# Makes the file that installs AskerDo on a Mac, from the parts in this folder. See source/docs/t3/mac.md.
HERE="$(cd "$(/usr/bin/dirname "$0")" && pwd -P)"
${hasChip(on)} || { echo '${wrongChip('These parts are packed on a Mac', on, 'parts')}'; exit 1; }
NODE="$HERE/node/node"
for ONE in "$NODE" "$HERE/maker/node"; do
  [ -f "$ONE" ] || continue
  NODE="$ONE"
  /usr/bin/codesign --verify --strict -R '${requirement(NODE_TEAM)}' "$NODE" || { echo 'macOS could not verify the Node in these parts. Unpack the parts again.'; exit 1; }
done
/bin/chmod 755 "$NODE" || exit 1
exec "$NODE" "$HERE/source/integration/t3/install/pack.mjs" "$@"
`;

// Everything of a Mac's package that is the same bytes on both systems, with the Mac's Node and what its two programs are
// compiled from. The Mac compiles, signs and seals (fromParts). Only Node and the names differ by chip. `on` is the chip of that Mac.
export async function packParts({ chip, on = chip, out = join(build, 'packages'), cache = join(build, 'package-cache'), nightly, store = join(build, 'releases', nightly ?? 'own') } = {}) {
  if (process.platform !== 'win32') throw new Error('Make the parts on Windows.');
  for (const [name, value] of [['chip', chip], ['on', on]]) if (!Object.hasOwn(CHIPS, value ?? '')) throw new Error('Name the Mac\'s chip: --' + name + ' ' + Object.keys(CHIPS).join(' or --' + name + ' ') + '.');
  const putBack = nightly && await adopt(nightly, { cache, node: { version: NODE, pnpm: PNPM }, say });
  if (putBack) return again(process.argv.slice(2), putBack);
  const { commit, files, version } = sources(nightly, making);
  for (const folder of [cache, out, dirname(store)]) mkdirSync(folder, { recursive: true });
  const work = join(cache, 'stage-' + process.pid), parts = join(work, 'parts');
  rmSync(work, { recursive: true, force: true });
  try {
    for (const file of files) for (const to of [join(parts, 'source'), ...app(file) ? [join(work, 'app')] : []]) {
      mkdirSync(dirname(join(to, file)), { recursive: true });
      copyFileSync(join(repository, file), join(to, file));
    }
    const inputs = await download(cache);
    await signedNode(inputs.node);
    const front = await panel(store, inputs, nightly && await checkTools(inputs.node, inputs.pnpm, cache), say), pins = nativePins(front.path);
    // The Mac compiles the connector from these very sources, so the panel has to name it already.
    for (const kind of ['board', 'finish']) if (pins[kind] !== nativeDigest(kind)) throw new Error('The panel and the AskerDo connector do not match.');
    cpSync(front.path, join(parts, 'panel'), { recursive: true });
    await macNode(cache, join(parts, 'node'), chip);
    if (on !== chip) await macNode(cache, join(parts, 'maker'), on);
    writeFileSync(join(parts, 'make.sh'), starter(on));
    writeFileSync(join(parts, 'parts.json'), JSON.stringify({ format: 1, version, commit, chip, on, node: NODE, panel: { release: front.release, selected: front.selected }, files: treeHashes(parts) }, null, 1));
    forBuilder(join(work, 'app'), out, commit);
    const output = join(out, 'AskerDo-for-T3-' + version + '-' + commit.slice(0, 8) + '-mac-' + chip + '-parts.tgz');
    run(join(process.env.SystemRoot, 'System32/tar.exe'), ['-czf', output, '-C', parts, '.']);
    const bytes = readFileSync(output);
    return { output, version, commit, chip, on, t3: front.release.slice(1), bytes: bytes.length, sha256: sha(bytes) };
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }); }
}

// On a Mac: compiles its two programs, puts them with the parts and seals the script. The app around it opens with a double
// click. With `identity`, the name of a Developer ID certificate, everything is signed and Apple checks the app.
export async function fromParts({ root = resolve(repository, '..'), out = join(root, 'packages'), identity, notary } = {}) {
  const list = join(root, 'parts.json');
  if (process.platform !== 'darwin') throw new Error('This makes the file for a Mac, on a Mac.');
  if (!existsSync(list)) throw new Error('A Mac makes the file from parts that a Windows PC makes with pack.mjs --mac. They are not here.');
  if (!!identity !== !!notary) throw new Error('A file for other people needs both: --identity for the signature and --notary for Apple\'s check. Without both it is for your own Mac.');
  const { format, version, commit, chip, on, node, panel: front, files } = JSON.parse(readFileSync(list, 'utf8'));
  if (format !== 1 || node !== NODE) throw new Error('These parts were made for another version of this program.');
  if (on !== chipHere()) throw new Error(wrongChip('These parts are packed on a Mac', on, 'parts'));
  const changed = Object.keys(files).filter(file => !existsSync(join(root, file)) || sha(readFileSync(join(root, file))) !== files[file]);
  if (changed.length) throw new Error('These parts are damaged or were changed. Unpack them again. First: ' + changed[0]);
  await signedNode(process.execPath);
  const rust = /channel = "([\d.]+)"/.exec(readFileSync(join(repository, 'tray/rust-toolchain.toml'), 'utf8'))[1], home = userInfo().homedir;
  const cargo = join(home, '.rustup/toolchains', rust + '-' + CHIPS[on].rust + '/bin/cargo');
  if (!existsSync(cargo)) throw new Error('Rust is missing. Run: rustup toolchain install ' + rust + ' --profile minimal');

  const work = join(root, 'work'), stage = join(work, 's'), store = join(root, 'native', chip);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  try {
    for (const file of Object.keys(files)) {
      const [, kind, name] = /^(source|panel|node)\/(.+)$/.exec(file) ?? [];
      if (!kind || kind === 'source' && !app(name)) continue;
      const to = join(stage, kind === 'source' ? 'app' : kind, name);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(root, file), to);
      chmodSync(to, 0o644);
    }
    say('Fetching the Rust libraries, by the checksums in the sources');
    // The connector is compiled with no connection, from the user's own cache.
    // Cargo asks rustc even to fetch, and Rust need not be on the PATH.
    run(cargo, ['fetch', '--locked'], { cwd: join(repository, 'tray'), env: { ...process.env, RUSTC: join(dirname(cargo), 'rustc'), CARGO_HOME: join(home, '.cargo') }, fail: 'The Rust libraries could not be fetched.' });
    say('Compiling the AskerDo connector and the menu bar app. This takes some minutes');
    const native = {}, connector = async kind => {
      const folder = join(store, kind);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      native[kind] = JSON.parse(await beside(process.execPath, [import.meta.filename, '--connector', folder, kind, nativeDigest(kind), chip], { fail: 'The AskerDo connector (' + kind + ') could not be built.' }));
    };
    const failed = (await Promise.allSettled([connector('board'), connector('finish'), beside(process.execPath, [join(repository, 'scripts/build-tray.mjs'), '--chip', chip], { show: true, fail: 'The menu bar app could not be built.' })]))
      .filter(one => one.status === 'rejected').map(one => one.reason.message);
    if (failed.length) throw new Error(failed.join(' '));
    const pins = nativePins(join(stage, 'panel'));
    if (pins.board !== native.board.digest || pins.finish !== native.finish.digest) throw new Error('The panel and the AskerDo connector do not match.');
    const menuBar = join(stage, 'app/assets/askerdo-tray');
    copyFileSync(join(repository, 'assets/askerdo-tray'), menuBar);
    if (identity) {
      say('Signing the AskerDo connector and the menu bar app');
      for (const [kind, one] of Object.entries(native)) {
        const copy = join(work, 'AskerDo-connector-' + kind);
        copyFileSync(nativeProgram(join(store, kind), one.digest), copy);
        signConnector(copy, identity);
        one.sha256 = signedNative(join(store, kind), kind, one.digest, copy, chip).sha256;
      }
      signMenuBar(menuBar, identity);
      developerOf([menuBar, ...Object.entries(native).map(([kind, { digest }]) => nativeProgram(join(store, kind), digest))]);
    }
    for (const [kind, { digest }] of Object.entries(native)) cpSync(join(store, kind, digest), join(stage, 'native', digest), { recursive: true });
    const made = await seal(stage, { work, out: identity ? join(work, 'sealed') : out, version, commit, panel: front, native, say, chip });
    const bundle = makeApp(work, { program: menuBar, script: made.output, version, identity }), zip = join(out, basename(made.output, '.command') + '.zip');
    if (!identity) return { ...made, zip: zipApp(bundle, zip) };
    notarize(bundle, work, notary, say);
    zipApp(bundle, zip);
    const wrong = macFaults(zip);
    if (wrong.length) { rmSync(zip, { force: true }); throw new Error(wrong.join(' ')); }
    const bytes = readFileSync(zip);
    return { ...made, output: zip, bytes: bytes.length, sha256: sha(bytes), by: developerOf([bundle]) };
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }); }
}

// A store names one T3 version as its newest, so a package for another Nightly keeps its panel builds apart.
export async function pack({ out = join(build, 'packages'), cache = join(build, 'package-cache'), nightly, store = join(build, 'releases', nightly ?? 'own'), sign: signer, trusts } = {}) {
  if (process.platform !== 'win32') throw new Error('Make the package on Windows. A Mac makes its own from the parts that --mac leaves.');
  const putBack = nightly && await adopt(nightly, { cache, node: { version: NODE, pnpm: PNPM }, say });
  if (putBack) return again(process.argv.slice(2), putBack);
  const { commit, files, version } = sources(nightly);
  mkdirSync(cache, { recursive: true });
  mkdirSync(out, { recursive: true });
  mkdirSync(dirname(store), { recursive: true });
  const work = join(cache, 'stage-' + process.pid);
  rmSync(work, { recursive: true, force: true });
  try {
    const stage = join(work, 's');
    // Copied first, so an edit made during the build cannot get in.
    for (const file of files) {
      mkdirSync(dirname(join(stage, 'app', file)), { recursive: true });
      copyFileSync(join(repository, file), join(stage, 'app', file));
    }
    const helpers = join(cache, 'native');
    mkdirSync(helpers, { recursive: true });
    const inputs = await download(cache);
    await signedNode(inputs.node);
    // Each of the three is kept by the bytes it is made from. The two programs have a store each, since one build locks its store.
    const native = {}, tools = nightly && await checkTools(inputs.node, inputs.pnpm, cache);
    const connector = async kind => {
      const digest = nativeDigest(kind), from = Date.now(), folder = join(helpers, kind);
      mkdirSync(folder, { recursive: true });
      native[kind] = JSON.parse(await beside(process.execPath, [import.meta.filename, '--connector', folder, kind, digest], { fail: 'The AskerDo connector (' + kind + ') could not be built.' }));
      say('AskerDo connector (' + kind + ') ' + digest.slice(0, 12) + ' in ' + Math.round((Date.now() - from) / 1000) + ' s');
    };
    // All end before the staged files go, also when one fails.
    const [front, , , program] = await Promise.allSettled([panel(store, inputs, tools, say), connector('board'), connector('finish'), signer && installerProgram(version, cache)]).then(all => {
      const failed = all.filter(one => one.status === 'rejected').map(one => one.reason.message);
      if (failed.length) throw new Error(failed.join(' '));
      return all.map(one => one.value);
    });
    const pins = nativePins(front.path);
    if (pins.board !== native.board.digest || pins.finish !== native.finish.digest) throw new Error('The panel and the AskerDo connector do not match.');

    if (signer) {
      // Signed before it goes in, so its recorded checksum is that of the signed bytes. The cache keeps it for the next package.
      const copies = Object.entries(native).map(([kind, { digest }]) => ({ kind, digest, file: join(work, 'AskerDo-connector-' + kind + '.exe') }));
      for (const { kind, digest, file } of copies) copyFileSync(nativeProgram(join(helpers, kind), digest), file);
      if (sign(signer, copies.map(one => one.file), { trusts, say }))
        for (const { kind, digest, file } of copies) native[kind].sha256 = signedNative(join(helpers, kind), kind, digest, file).sha256;
    }

    cpSync(front.path, join(stage, 'panel'), { recursive: true });
    for (const [kind, { digest }] of Object.entries(native)) cpSync(join(helpers, kind, digest), join(stage, 'native', digest), { recursive: true });
    mkdirSync(join(stage, 'node'));
    copyFileSync(inputs.node, join(stage, 'node/node.exe'));
    // What the builder makes later windows from (docs/t3/builder.md): the same files, so its windows fit this package.
    forBuilder(join(stage, 'app'), out, commit);
    return await seal(stage, { work, out, version, commit, panel: front, native, say, program, sign: signer && (file => sign(signer, [file], { trusts, say })) });
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }); }
}

if (import.meta.main && process.argv[2] === '--connector') {
  const [folder, kind, digest, chip] = process.argv.slice(3);
  process.stdout.write(JSON.stringify({ digest, sha256: packageNative(folder, kind, digest, chip).sha256 }));
} else if (import.meta.main) {
  const size = made => 'Size ' + (made.bytes / 1e6).toFixed(1) + ' MB. SHA-256 ' + made.sha256;
  const what = made => 'AskerDo ' + made.version + ' from commit ' + made.commit.slice(0, 8) + ', for T3 Code Nightly ' + made.t3 + ' and later.';
  try {
    const paths = ['out', 'cache', 'store', 'sign'], onMac = process.platform === 'darwin';
    const names = onMac ? ['out', 'identity', 'notary'] : [...paths, 'nightly', 'chip', 'on'];
    const { values: { mac, ...values } } = parseArgs({ options: { ...Object.fromEntries(names.map(name => [name, { type: 'string' }])), ...!onMac && { mac: { type: 'boolean' } } } });
    const given = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, paths.includes(k) ? resolve(v) : v]));
    if (mac && given.sign) throw new Error('A Mac\'s programs are signed on the Mac.');
    if (!mac && (given.chip || given.on)) throw new Error('--chip and --on go with --mac.');
    if (onMac) {
      const made = await fromParts({ identity: process.env.ASKERDO_APPLE_IDENTITY || undefined, notary: process.env.ASKERDO_NOTARY_PROFILE || undefined, ...given });
      say(['', 'Made ' + made.output, size(made), what(made), ...made.by ? ['Signed by ' + made.by.by + ' (' + made.by.team + ') and accepted by Apple. Other people can open it.'] :
        ['Not signed with a Developer ID, so it is for your own Mac and nobody else\'s.', '', 'Install it in Terminal:', '  sh "' + made.output + '"', '', 'The same as an app, which macOS blocks until you allow it in System Settings:', '  ' + made.zip]].join('\n'));
    } else {
      const made = await (mac ? packParts : pack)(given);
      if (made && mac) say(['', 'Made ' + made.output, size(made), what(made), 'These are the parts of a file for a Mac with ' + CHIPS[made.chip].is + ', not the file itself. Copy them to a Mac with ' + CHIPS[made.on].is + ', and in Terminal there run:', '',
        '  mkdir -p ~/askerdo-mac && tar -xzf ' + basename(made.output) + ' -C ~/askerdo-mac && sh ~/askerdo-mac/make.sh'].join('\n'));
      else if (made) say(['', 'Made ' + made.output, size(made), what(made), values.sign ? 'Signed, with the AskerDo connector in it.' : 'Not signed. A release needs --sign.', '',
        'Copy that one file to the other PC. There, open PowerShell in its folder and run:', '  .\\' + made.output.split('\\').at(-1)].join('\n'));
      if (made && values.nightly && git('status', '--porcelain', '--', ...pinFiles))
        say('\nThe panel now targets T3 ' + made.t3 + '. Commit these files:\n' + pinFiles.map(file => '  ' + file).join('\n'));
    }
  } catch (error) { console.error('No package was made. ' + error.message); process.exitCode = 1; }
}
