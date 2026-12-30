// Builds the panel for the finish check: T3's source at one release tag, AskerDo mounted, the web client built.
// Everything stays in the folder named, so this checkout keeps the Nightly it is pinned to. Run it with the
// pinned Node, after a change under integration/t3/ui or to move to a newer Nightly. Nothing is built when the mounted
// files are those of the panel already there.
//   <pinned node.exe> integration/t3/lab/finish-panel.mjs <folder> <pnpm.mjs> <pnpm store> [version]
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { contents, sha } from '../release/prepared.mjs';
import { installedPair } from './finish-pair.mjs';

const repo = resolve(import.meta.dirname, '../../..');
const [folder, pnpm, store] = process.argv.slice(2, 5).map(path => path && resolve(path));
if (!import.meta.main || !store) throw new Error('Name a folder for the build, pnpm.mjs and a pnpm store');
const version = process.argv[5] ?? (await installedPair()).server;
const tree = join(folder, 'tree'), source = join(folder, 'source'), overlay = join(folder, 'overlay');

const run = (command, args, cwd, log) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(VITE_|T3CODE_|T3_|ASKERDO_|NODE_OPTIONS$)/i.test(key)));
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26,
    env: { ...env, CI: 'true', PATH: dirname(process.execPath) + ';' + process.env.PATH } });
  if (log) writeFileSync(join(folder, log), (result.stdout ?? '') + (result.stderr ?? ''));
  if (result.status !== 0) throw new Error([command, ...args].join(' ').slice(0, 200) + ' failed\n' + (result.stderr || result.stdout || String(result.error)).slice(-2000));
  return result.stdout;
};

mkdirSync(folder, { recursive: true });
// AskerDo as committed, in a copy whose list of Nightlies can move on by one.
for (const path of [tree, overlay]) rmSync(path, { recursive: true, force: true, maxRetries: 6 });
mkdirSync(tree);
execFileSync('git', ['archive', '--format=tar', '-o', join(folder, 'tree.tar'), 'HEAD'], { cwd: repo });
run('tar', ['-xf', 'tree.tar', '-C', 'tree'], folder);
const { adopt, sourceArchive } = await import(pathToFileURL(join(tree, 'integration/t3/install/nightly.mjs')).href);
await adopt(version, { cache: folder, node: { version: '26.14.0', pnpm: '12.26.0' }, say: text => console.log(text) });
const entry = JSON.parse(readFileSync(join(tree, 'integration/t3/ui/nightlies.json'), 'utf8')).at(-1);

if (!existsSync(join(folder, 'installed-' + entry.commit))) {
  await sourceArchive(entry.commit, folder);
  rmSync(source, { recursive: true, force: true, maxRetries: 6 });
  mkdirSync(source);
  // Windows tar cannot recreate the symlinks of the mobile and developer tools.
  run('tar', ['-xzf', 't3code-' + entry.commit + '.tar.gz', '--strip-components=1', '-C', 'source', '--exclude=*/.repos', '--exclude=*/.claude',
    '--exclude=*/apps/mobile*/Modules/*/lexer', '--exclude=*/apps/mobile-nitro/Modules/T3Terminal/Vendor', '--exclude=*/apps/mobile-nitro/Modules/T3Terminal/core',
    '--exclude=*/apps/mobile-nitro/Modules/T3UIKit/ios', '--exclude=*/apps/mobile/modules/t3-voice-transcription/ios'], folder);
  for (const file of Object.keys(entry.blobs)) cpSync(join(source, file), join(folder, 'stock', file));
  cpSync(join(source, 'apps/web/src/main.tsx'), join(folder, 'stock/apps/web/src/main.tsx'));
  console.log('Installing what the web client builds with');
  run(process.execPath, [pnpm, '--filter', '@t3tools/web...', '--filter', 't3...', 'install', '--prefer-offline', '--frozen-lockfile', '--ignore-scripts', '--store-dir', store], source, 'install.log');
  writeFileSync(join(folder, 'installed-' + entry.commit), '');
}
run(process.execPath, [join(tree, 'integration/t3/ui/mount.mjs'), join(folder, 'stock'), overlay], folder);
const mounted = sha(JSON.stringify([entry.commit, contents(overlay).files])), made = join(folder, 'panel.json');
if (existsSync(made) && existsSync(join(source, 'apps/web/dist/index.html')) && JSON.parse(readFileSync(made, 'utf8')).mounted === mounted) console.log('The web client there has these files already');
else {
  // Gone until the new one stands, so a stopped build is never taken for a finished one.
  rmSync(made, { force: true });
  rmSync(join(source, 'apps/web/src/components/askerdo'), { recursive: true, force: true });
  for (const name of [...Object.keys(entry.blobs), 'apps/web/src/main.tsx']) cpSync(join(folder, 'stock', name), join(source, name));
  cpSync(overlay, source, { recursive: true });
  console.log('Building the web client');
  run(process.execPath, [pnpm, '--config.shell-emulator=true', '--filter', '@t3tools/web', 'run', 'build'], source, 'build.log');
}
writeFileSync(made, JSON.stringify({ entry, mounted, askerdo: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim() }, null, 2) + '\n');
console.log('The panel for T3 ' + version + ' is ready in ' + folder);
