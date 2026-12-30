import { checkChatCompiler } from '../ui/compile-check.mjs';
import { guideModule, shared } from '../ui/mount.mjs';
import { nightlies } from '../ui/hosts.mjs';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { panelChecks, pool, step, timed, typeCheck } from './panel-checks.mjs';
import { nextSource, sha, withSource } from './prepared.mjs';
import { distribution, locate, publish, rollback, scratch, status } from './store.mjs';

// Pin the actual codeload archive, including the workspace lock and build scripts.
const archives = new Map([
  ['2c91034abeecb041d42b09da113574889590d29d1897740e5215ed84544cafcc',
    { release: 'v0.1.16', commit: '64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff' }],
  ...nightlies.filter(n => n.archive).map(({ archive, release, commit }) => [archive, { release, commit }]),
]);
const PNPM = '12.26.0';
const generator = fileURLToPath(new URL('../ui/mount.mjs', import.meta.url));
const savedClient = fileURLToPath(new URL('../ui/saved-smoke.mjs', import.meta.url));

function environment(vars = {}) {
  const env = { ...process.env, CI: 'true' };
  for (const key of Object.keys(env)) {
    if (/^(VITE_|T3CODE_|T3_|ASKERDO_|NODE_OPTIONS$|PATH$)/i.test(key)) delete env[key];
  }
  return { ...env, ...vars, PATH: dirname(process.execPath) + delimiter + process.env.PATH };
}

function run(command, args, cwd, capture = false, vars = {}) {
  const env = environment(vars);
  const result = spawnSync(command, args, {
    cwd, env, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8', windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' failed with exit code ' + result.status);
  return result.stdout?.trim();
}

function pinned(pin) {
  const digest = sha(readFileSync(pin)), target = archives.get(digest);
  if (!target)
    throw new Error('Unrecognized source archive. Review and pin the T3 release before rebuilding.');
  return { digest, ...target };
}

// The few files a mounted copy is compared by, or the whole source.
function unpack(archive, temp, commit, compareOnly) {
  // A relative name: the GNU tar in Git Bash reads a drive letter as a remote host.
  let name = relative(temp, archive).replaceAll('\\', '/');
  if (isAbsolute(name)) copyFileSync(archive, join(temp, name = 'source.tar.gz'));
  mkdirSync(join(temp, 'source'), { recursive: true });
  // Windows tar cannot recreate the mobile and developer-tool symlinks.
  const subset = compareOnly ? [
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/web/package.json',
    'apps/server/scripts/dev-replay-agent.ts', 'apps/server/src/bin.ts', 'apps/desktop/src/window/DesktopWindow.ts',
    'packages/client-runtime/src/userMessage.ts',
    'apps/web/vite.config.ts', 'apps/web/src/main.tsx', 'apps/web/src/components/ChatView.tsx', 'apps/web/src/components/chat/ChatComposer.tsx',
    'apps/web/src/components/chat/useQueuedRunEdit.ts', 'apps/web/src/components/composerContextPresentation.tsx',
    'apps/web/src/components/chat/TimelineAssistantRows.tsx', 'apps/web/src/components/chat/TimelineUserMessageRow.tsx',
  ].map(path => 't3code-' + commit + '/' + path) : [
    '--exclude=*/.repos', '--exclude=*/.claude', '--exclude=*/apps/mobile*/Modules/*/lexer',
    '--exclude=*/apps/mobile-nitro/Modules/T3Terminal/Vendor',
    '--exclude=*/apps/mobile-nitro/Modules/T3Terminal/core',
    '--exclude=*/apps/mobile-nitro/Modules/T3UIKit/ios',
    '--exclude=*/apps/mobile/modules/t3-voice-transcription/ios',
  ];
  run('tar', ['-xzf', name, '--strip-components=1', '-C', 'source', ...subset], temp);
  rmSync(join(temp, 'source.tar.gz'), { force: true });
}

function mount(source, overlay, copy = true) {
  rmSync(overlay, { recursive: true, force: true, maxRetries: 6 });
  run(process.execPath, [generator, source, overlay], dirname(overlay));
  if (copy) cpSync(overlay, source, { recursive: true });
  return overlay;
}

// T3's own files that AskerDo changes.
const patched = overlay => readdirSync(overlay, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  .map(entry => relative(overlay, join(entry.parentPath, entry.name)).replaceAll('\\', '/')).filter(name => !name.includes('/askerdo/')).sort();

function prepare(archive, temp) {
  const { commit, release } = pinned(archive), source = join(temp, 'source');
  unpack(archive, temp, commit, true);
  mount(source, join(temp, 'overlay'));
  return { source, release };
}

// A developer can change the overlay between copying it and finishing a build.
// T3 can place the context renderer and its shared UI in another lazy
// chunk. Check the complete set of original sources across all chunks,
// still requiring the actual ChatView entry in its own bundle.
export function verifyBundle(source, dist) {
  const assets = join(dist, 'assets');
  if (!lstatSync(dist).isDirectory() || !lstatSync(assets).isDirectory())
    throw new Error('Expected real build and asset directories');
  const maps = readdirSync(assets).filter(name => name.endsWith('.js.map'));
  const chat = maps.filter(name => /^ChatView-[\w-]+\.js\.map$/.test(name));
  if (chat.length !== 1)
    throw new Error('Expected one T3 ChatView bundle and source map');
  const components = join(source, 'apps/web/src/components');
  const files = readdirSync(join(components, 'askerdo')).map(name => 'askerdo/' + name);
  const required = new Set(['ChatView.tsx', 'chat/ChatComposer.tsx', 'chat/useQueuedRunEdit.ts',
    'composerContextPresentation.tsx', 'chat/TimelineAssistantRows.tsx', 'chat/TimelineUserMessageRow.tsx', ...files]);
  // Type-only siblings produce no JS or source map: check their exact bytes and
  // require the runtime beside them. Generated runtimes must also match their generator.
  let guide;
  const generated = () => guide ??= guideModule();
  const pairs = [
    ...shared.filter(path => path.endsWith('.d.mts')).map(path => ['askerdo/' + basename(path), () => readFileSync(new URL('../../../' + path, import.meta.url)),
      'askerdo/' + basename(path, '.d.mts') + '.mjs', null]),
    ['askerdo/guidePages.d.mts', () => Buffer.from(generated().types),
      'askerdo/guidePages.mjs', () => Buffer.from(generated().js)],
  ];
  const same = (name, want) => lstatSync(join(components, name)).isFile() && readFileSync(join(components, name)).equals(want());
  for (const [declaration, types, runtime, code] of pairs) {
    if (!required.has(declaration) && !required.has(runtime)) continue;
    const bad = [[declaration, types], [runtime, code]].find(([name, want]) => !required.has(name) || (want && !same(name, want)));
    if (bad) throw new Error('Stale or missing bundled source: ' + bad[0]);
    required.delete(declaration);
  }
  const prefix = '../../src/components/';
  const found = new Set();
  for (const asset of maps) {
    const path = join(assets, asset);
    if (!lstatSync(path).isFile()) throw new Error('Expected a regular source map');
    const data = readFileSync(path, 'utf8');
    if (!data.includes(prefix)) continue;
    const map = JSON.parse(data);
    for (const [i, key] of map.sources.entries()) {
      if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
      const name = key.slice(prefix.length);
      if (!required.has(name) && !name.startsWith('askerdo/')) continue;
      if (!required.has(name) || found.has(name) || (name === 'ChatView.tsx' && asset !== chat[0]) ||
          !lstatSync(path.slice(0, -4), { throwIfNoEntry: false })?.isFile() ||
          map.sourcesContent?.[i] !== readFileSync(join(components, name), 'utf8'))
        throw new Error('Stale or missing bundled source: ' + name);
      found.add(name);
    }
  }
  for (const name of required) if (!found.has(name)) throw new Error('Stale or missing bundled source: ' + name);
}

// A successful boot can stop before the lazy ChatView chunk is used. Open a
// saved conversation and verify the exact distribution that will be copied.
function publishAfterReplay(source, dist, store, release, vars) {
  checkChatCompiler(source);
  const digest = distribution(dist, undefined, undefined, null, release);
  run(process.execPath, [savedClient, resolve(source)], source, false, vars);
  return publish(dist, store, digest, release);
}

// build, and before anything is saved every check a new T3 version has to pass.
// The mark tells this build from one that was saved without them.
export function verify(archive, store, pnpm, deps) {
  return build(archive, store, pnpm, resolve(deps));
}

// T3's own list also brings the programs for other systems, half a gigabyte this build never runs.
const system = process.platform === 'win32' ? ['--os', 'win32', '--cpu', 'x64'] : ['--os', process.platform, '--cpu', process.arch, '--libc', 'glibc'];
const install = (cli, packages) => [cli, '--filter', '@t3tools/web...', '--filter', 't3...', 'install', '--frozen-lockfile', '--ignore-scripts',
  ...system, '--prefer-offline', '--store-dir', packages, '--reporter=append-only'];
function tools(pnpm) {
  if (process.version !== 'v26.14.0') throw new Error('Expected Node 26.14.0 for the pinned T3 builds');
  const cli = resolve(pnpm);
  if (run(process.execPath, [cli, '--version'], tmpdir(), true) !== PNPM) throw new Error('Expected pnpm ' + PNPM);
  return cli;
}

// The web build, and all that has to hold before `save` gets it. With `deps` T3's types too, and `views` adds the panel's own checks.
async function proven(source, overlay, { archived, release, cli, browsers, deps, views, save, at = () => {} }) {
  const own = mkdtempSync(join(tmpdir(), 'askerdo-web-')), dist = join(source, 'apps/web/dist');
  const host = [archived, ...patched(overlay).map(name => [name, sha(readFileSync(join(overlay, name)))])];
  const vars = { PLAYWRIGHT_BROWSERS_PATH: browsers };
  const env = environment({ ...vars, ASKERDO_ROOT: join(own, 'askerdo'), ASKERDO_SANDBOX_HOME: join(own, 'home') });
  const passes = deps && join(deps, 'passed'), node = (name, args, more) => step(name, process.execPath, args, { cwd: source, env: environment(more) });
  const failed = results => results.filter(row => !row.passed).map(row => row.name);
  // The types fail the same way each time, so only a newer AskerDo can follow that T3.
  const stop = names => { if (names.length) throw Object.assign(new Error('The panel does not pass on this T3 version. Failed: ' + names.join(', ') + '. Their output is above. Fix AskerDo\'s files, commit and run this again.'), { changed: names.includes('type-check.mjs') }); };
  // Beside everything else, and always awaited, so none is left at work.
  const types = deps ? pool([typeCheck(source, passes, { host, env, deps })]) : Promise.resolve([]);
  try {
    at('screens');
    stop(failed(await Promise.all([
      // T3 stamps its releases this way. The source alone only knows the last stable version.
      // T3's build line sets a variable the way Linux does, and pnpm's own shell reads that on Windows too.
      // pnpm would first install again, from the user's own store, when it doubts the packages it just brought.
      node('The web client', [cli, '--config.verify-deps-before-run=false', '--config.shell-emulator=true', '--filter', '@t3tools/web', 'run', 'build'], { APP_VERSION: release.slice(1) }),
      node('The test browser', ['apps/web/node_modules/playwright/cli.js', 'install', 'chromium', '--only-shell'], vars),
    ])));
    at('checks');
    verifyBundle(source, dist);
    checkChatCompiler(source);
    // The saved thread opens in the exact build that is copied afterwards.
    const digest = distribution(dist, undefined, undefined, null, release);
    const smoke = () => node('saved-smoke.mjs', [savedClient, resolve(source)], vars);
    const checks = await pool([smoke, ...views ? panelChecks(source, passes, { host, env }) : []]), late = checks.filter(row => !row.passed);
    // On a busy PC a check can run out of time beside the others. A real fault fails alone too.
    if (late.length) console.log('\nOnce more, one at a time: ' + failed(late).join(', '));
    stop(failed([...await types, ...await pool(late.map(row => row.again), 1)]));
    return save(dist, digest);
  } finally {
    await types;
    // Windows can refuse this for a moment. The build is saved by then.
    try { rmSync(own, { recursive: true, force: true, maxRetries: 3 }); } catch { /* It is only a scratch folder. */ }
  }
}

export async function build(archive, store, pnpm, ...[deps]) {
  const cli = tools(pnpm), { digest: archived, commit, release } = pinned(archive);
  const make = (source, root) => {
    unpack(archive, dirname(source), commit, false);
    // pnpm checks each package in its store before it links it.
    run(process.execPath, install(cli, join(root, 'packages')), source);
    return patched(mount(source, join(dirname(source), 'overlay'), false));
  };
  return await withSource(JSON.stringify([archived, process.version, PNPM]), make, async (source, { root, slot }) => {
    const made = await proven(source, mount(source, join(slot, 'overlay')), { archived, release, cli, deps, views: deps, save: (dist, digest) => publish(dist, store, digest, release),
      browsers: process.env.PLAYWRIGHT_BROWSERS_PATH || join(root, 'browsers') });
    if (deps) writeFileSync(join(deps, 'passed-' + made.selected), '');
    return made;
  });
}

// The window a PC makes for its new T3 (install/follow.mjs), put at `to`. The panel's own checks passed where this AskerDo was
// built, so only what a new T3 can break is proven: the places AskerDo changes, the web build, the types, the React
// compiler, and a saved thread with its band and panel on T3's own server. `at` hears each part as it begins.
export async function fit(archive, { root, pnpm, deps, to, at }) {
  const cli = tools(pnpm), { digest: archived, commit, release } = pinned(archive), work = join(root, 't3');
  const { source, keep } = await timed('T3\'s source', () => nextSource(work, () => unpack(archive, work, commit, false)));
  at('packages');
  const got = await step('T3\'s packages', process.execPath, install(cli, join(root, 'packages')), { cwd: source, env: environment() });
  if (!got.passed) throw new Error('T3\'s packages could not be brought.');
  const made = await proven(source, mount(source, join(work, 'overlay')), { archived, release, cli, deps, browsers: join(root, 'browsers'), at, save(dist, selected) {
    if (distribution(dist, undefined, undefined, null, release) !== selected) throw new Error('The window changed while it was checked.');
    // Moved, since Windows' virus scanner reads every file of a copy again, about 15 seconds each time.
    try { renameSync(dist, to); } catch { cpSync(dist, to, { recursive: true }); }
    return { release, selected, path: to };
  } });
  // A program that still holds a file costs the next build a minute, no more.
  try { keep(); } catch { /* Taken from the downloads then. */ }
  return made;
}

// For an externally built disposable checkout, verify the host markers and
// regenerate the entire overlay. Only use this with your own trusted output.
export function publishCheckout(checkout, store, archive) {
  return scratch(tmpdir(), temp => {
    const { source: expected, release } = prepare(archive, temp);
    const dist = join(checkout, 'apps/web/dist');
    const built = lstatSync(join(dist, 'index.html')).mtimeMs;
    function compare(path) {
      const want = join(expected, path);
      const got = join(checkout, path);
      const info = lstatSync(got);
      if (lstatSync(want).isDirectory()) {
        if (!info.isDirectory()) throw new Error('Unsafe checkout path: ' + path);
        for (const name of readdirSync(want)) compare(join(path, name));
      } else if (!info.isFile() || info.mtimeMs > built || !readFileSync(want).equals(readFileSync(got))) {
        throw new Error('Stale or different build input: ' + path);
      }
    }
    compare('');
    verifyBundle(expected, dist);
    return publishAfterReplay(checkout, dist, store, release);
  });
}

// A saved build made from exactly these sources, helper pins included, or null.
// The bundle check compares every mounted file with the build's source maps.
export function savedBuild(archive, store) {
  if (!lstatSync(store, { throwIfNoEntry: false })) return null;
  return scratch(tmpdir(), temp => {
    const { source, release } = prepare(archive, temp);
    for (const name of readdirSync(store)) {
      if (!name.startsWith(release + '-')) continue;
      const found = { ...locate(store, name.slice(release.length + 1)), selected: name.slice(release.length + 1) };
      try { verifyBundle(source, found.path); } catch { continue; }
      if (distribution(found.path, undefined, undefined, null, release) === found.selected) return found;
    }
    return null;
  });
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  const operations = new Map([['build', build], ['verify', verify], ['publish', publishCheckout], ['status', status], ['rollback', rollback]]);
  const action = operations.get(command);
  if (!action || args.length !== action.length || args.some(arg => !arg.trim()))
    throw new Error('Expected build <archive> <store> <pnpm.mjs>, verify <archive> <store> <pnpm.mjs> <check tools>, publish <checkout> <store> <archive>, status <store> or rollback <store>');
  const state = await action(...args);
  console.log(JSON.stringify(state, null, 2));
}
