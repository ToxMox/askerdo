// The Codex program T3 starts on this PC. Codex computes a hook's trust hash itself, so the hash has
// to come from the program that will run the hook. Read from T3 Nightly 6656: CodexDriver.ts,
// instanceEnvironment.ts and shell.ts. Files are only read here: no shim or script is run.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { programFilesOf } from '../../lib/places.mjs';
import { wordsFor } from './system-words.mjs';

const its = wordsFor(process.platform);
const isWindows = platform => platform === 'win32';
const programName = platform => isWindows(platform) ? 'codex.exe' : 'codex';
const isFile = path => { try { return statSync(path).isFile(); } catch { return false; } };
const text = path => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
const readJson = path => { try { return JSON.parse(text(path).replace(/^\uFEFF/, '')); } catch { return null; } };
// A Mac's disk also takes a name in either case.
const same = (a, b, platform) => ['win32', 'darwin'].includes(platform) ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);
const expand = (path, home) => /^~(?:$|[\\/])/.test(path) ? join(home, path.slice(1)) : path;
export const codexNamed = (path, platform = process.platform) => (isWindows(platform) ? /(?:^|[\\/])codex[\w.-]*\.exe$/i : /(?:^|\/)codex$/).test(path);

// A Mac program that no terminal started has a short PATH. T3 asks the login shell for the user's own, so this does too.
let asked;
function loginPath(env) {
  if (asked !== undefined) return asked;
  const shell = env.SHELL || userInfo().shell || '/bin/zsh', mark = 'askerdo-path:';
  const run = spawnSync(shell, ['-ilc', "printf '\\n" + mark + "%s\\n' \"$PATH\""], { encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  return asked = run.stdout?.split('\n').findLast(line => line.startsWith(mark))?.slice(mark.length) ?? '';
}

function folders(home, env, platform) {
  const windows = isWindows(platform);
  const local = programFilesOf(home, env, platform), roaming = env.APPDATA || join(home, 'AppData', 'Roaming');
  const path = Object.entries(env).findLast(([key]) => windows ? key.toUpperCase() === 'PATH' : key === 'PATH')?.[1] ?? '';
  const inherited = path.split(windows ? ';' : ':').map(dir => dir.trim().replace(/^"|"$/g, '')).filter(isAbsolute);
  // T3 looks in these after PATH, whether or not they are on it.
  const known = windows ? [join(roaming, 'npm'), join(local, 'Programs/nodejs'), join(local, 'Volta/bin'), join(local, 'pnpm'), join(home, '.local/bin'),
    join(home, '.bun/bin'), join(home, 'scoop/shims'), join(local, 'Programs/OpenAI/Codex/bin'), join(local, 'agy/bin')] :
    [...platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [], join(home, '.local/bin')];
  return { local, search: [...inherited, ...known] };
}

// The file Windows would start for a name, by PATHEXT within each folder.
function located(command, search, env, platform) {
  const windows = isWindows(platform);
  const types = windows ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map(type => type.trim().toLowerCase()).filter(Boolean) : [''];
  const names = windows && !types.includes(extname(command).toLowerCase()) ? types.map(type => command + type) : [command];
  for (const dir of /[\\/]/.test(command) ? [''] : search) for (const name of names) {
    const path = dir ? join(dir, name) : name;
    if (isAbsolute(path) && isFile(path)) return path;
  }
  return null;
}
// The same, and on a Mac also where only the user's own shell looks.
const started = (command, home, env, platform, login) => located(command, folders(home, env, platform).search, env, platform) ??
  (platform === 'darwin' && !command.includes('/') ? located(command, login(env).split(':').filter(isAbsolute), env, platform) : null);

// Any other command, looked for in the same places.
export const findProgram = (command, { home, env = {}, platform = process.platform, login = loginPath }) => started(command, home, env, platform, login);

// The program npm's launcher would start, found the way the package's own bin/codex.js finds it.
function packaged(script, platform) {
  const [maker, system] = isWindows(platform) ? ['pc-windows-msvc', 'win32'] : ['apple-darwin', 'darwin'], program = programName(platform);
  let real;
  try { real = realpathSync.native(script); } catch { return null; }
  const load = createRequire(real);
  for (const arch of new Set([process.arch, 'x64', 'arm64'])) {
    const target = { x64: 'x86_64', arm64: 'aarch64' }[arch] + '-' + maker, roots = [join(dirname(real), '../vendor')];
    try { roots.unshift(join(dirname(load.resolve('@openai/codex-' + system + '-' + arch + '/package.json')), 'vendor')); } catch { /* bundled in older packages */ }
    for (const root of roots) for (const dir of ['bin', 'codex']) if (isFile(join(root, target, dir, program))) return join(root, target, dir, program);
  }
  return null;
}

// Whether T3 can start Antigravity here, by name or from its own download.
export const hasAntigravity = ({ home, env = {}, platform = process.platform, login = loginPath }) =>
  isFile(join(home, '.t3/tools/antigravity-acp', platform + '-' + process.arch, 'active.json')) || !!started('agy', home, env, platform, login);

// On a Mac npm leaves a link to its script and pnpm a script of its own. A script by any other maker starts by itself there.
function onMac(file) {
  const script = /@openai\/codex\/bin\/codex\.js$/;
  let real = file;
  try { real = realpathSync.native(file).replaceAll('\\', '/'); } catch { /* it is named as it was found */ }
  const named = script.test(real) ? real : statSync(file).size < 65536 && /^#!/.test(text(file)) &&
    /"(?:\$basedir\/|(?=\/))([^"$]*@openai\/codex\/bin\/codex\.js)"/.exec(text(file))?.[1];
  if (named) {
    const path = packaged(resolve(dirname(real), named), 'darwin');
    return path ? { path, by: 'npm' } : { why: 'The Codex in ' + file + ' is missing its program.', fix: 'Install it again with npm install -g @openai/codex@latest.' };
  }
  return codexNamed(file, 'darwin') ? { path: file } : { why: 'T3 is set to start Codex with ' + file + ', which is not the Codex program.', fix: 'In T3 open Settings, Providers, Codex and set Binary path to the codex program itself.' };
}

// npm and pnpm write a script that names the package. Its text is read, never executed.
function native(file, platform) {
  const windows = isWindows(platform);
  if (platform === 'darwin') return onMac(file);
  if (/\.(?:cmd|bat)$/i.test(file) && windows) {
    const named = /"(?:%~?dp0%?[\\/]*|(?=[a-z]:[\\/]))([^"%]*@openai[\\/]codex[\\/]bin[\\/]codex\.js)"/i.exec(text(file))?.[1];
    if (!named) return { why: 'T3 starts Codex through ' + file + ', a script AskerDo does not run.', fix: 'In T3 open Settings, Providers, Codex and set Binary path to codex.exe itself.' };
    const path = packaged(resolve(dirname(file), named), platform);
    return path ? { path, by: 'npm' } : { why: 'The Codex in ' + file + ' is missing its program.', fix: 'Install it again with npm install -g @openai/codex@latest.' };
  }
  if (windows && /\.[cm]?js$/i.test(file)) {
    const path = /@openai[\\/]codex[\\/]bin[\\/]codex\.js$/i.test(file) && packaged(file, platform);
    if (path) return { path, by: 'npm' };
  }
  return codexNamed(file, platform) ? { path: file } : { why: 'T3 is set to start Codex with ' + file + ', which is not the Codex program.', fix: 'In T3 open Settings, Providers, Codex and set Binary path to codex.exe itself.' };
}

// The Codex instances T3 would start here, the default one first.
function instances(home, env, platform) {
  const windows = isWindows(platform);
  const saved = readJson(join(home, '.t3', 'userdata', 'settings.json'))?.providerInstances ?? {};
  return Object.entries({ codex: { driver: 'codex' }, ...saved })
    .filter(([, value]) => value?.driver === 'codex' && value.enabled !== false && value.config?.enabled !== false)
    .sort(([a], [b]) => (b === 'codex') - (a === 'codex'))
    .map(([id, { config = {}, environment, displayName }]) => {
      const own = Object.fromEntries((Array.isArray(environment) ? environment : []).filter(v => typeof v?.value === 'string' && v.value && !v.secret)
        .map(v => [windows ? String(v.name).toUpperCase() : v.name, v.value]));
      const inherited = Object.fromEntries(Object.entries(env).filter(([key]) => !((windows ? key.toUpperCase() : key) in own)));
      const all = { ...inherited, ...own }, folder = String(config.homePath ?? '').trim() || all.CODEX_HOME || join(home, '.codex');
      return { name: displayName || id, env: all, command: expand(String(config.binaryPath ?? '').trim() || 'codex', home),
        managed: config.setupMode === 'managed', folder: expand(folder, home) };
    });
}

// T3's own download, used only when this PC has no Codex of its own.
function downloaded(home, platform) {
  const folder = join(home, '.t3', 'tools', 'codex'), version = readJson(join(folder, 'active.json'))?.version;
  const path = /^[\w.-]+$/.test(version ?? '') && join(folder, version, 'bin', programName(platform));
  return path && isFile(path) ? path : null;
}

// Copies T3 never starts by itself, the newest first. The Codex app keeps its own under a changing name.
function apart(home, local, platform) {
  const age = path => statSync(path).mtimeMs, newest = files => files.filter(path => path && isFile(path)).sort((a, b) => age(b) - age(a));
  if (platform === 'darwin') return newest(['/Applications', join(home, 'Applications')].map(dir => join(dir, 'Codex.app/Contents/Resources/codex')).concat(downloaded(home, platform)));
  const program = programName(platform), root = join(local, 'OpenAI', 'Codex', 'bin');
  let names = [];
  try { names = readdirSync(root); } catch { /* no Codex app */ }
  return newest([join(root, program), ...names.map(name => join(root, name, program)), downloaded(home, platform)]);
}

// { path } is '' when there is nothing to ask. why and fix then say so for a person, and note names a
// second Codex that T3 starts with the same settings.
export function findCodex({ home, env = {}, codexHome = join(home, '.codex'), platform = process.platform, login = loginPath }) {
  const all = instances(home, env, platform), found = [];
  const here = all.filter(({ folder }) => same(folder, codexHome, platform));
  for (const instance of here.length ? here : all) {
    const file = started(instance.command, home, instance.env, platform, login);
    const own = file ? native(file, platform) : instance.managed && downloaded(home, platform) ? { path: downloaded(home, platform), by: 't3' } : null;
    found.push({ instance, start: file, ...own ?? (instance.command === 'codex' ? { none: true } :
      { why: 'T3 is set to start Codex with ' + instance.command + ', which is not on this ' + its.pc + '.', fix: 'In T3 open Settings, Providers, Codex and correct or clear Binary path.' }) });
  }
  const first = found.find(({ none }) => !none);
  if (first && !first.path) return { path: '', why: first.why, fix: first.fix };
  if (first) {
    const other = found.find(({ path }) => path && !same(path, first.path, platform));
    return { path: first.path, by: first.by ?? 'program', start: first.start ?? first.path,
      ...(other && { note: 'T3 starts another Codex for ' + other.instance.name + ', ' + other.path + '. If a thread there asks about AskerDo\'s hooks, choose to trust them.' }) };
  }
  const [copy] = apart(home, folders(home, env, platform).local, platform);
  if (copy) return { path: copy, by: 'apart', start: copy,
    note: 'T3 itself finds no Codex. In T3 open Settings, Providers, Codex and choose Install, or set Binary path to ' + copy + '.' };
  return { path: '', why: 'Codex is not installed where T3 looks for it.', fix: 'In T3 open Settings, Providers, Codex and choose Install.' };
}

// Which Codex an AskerDo setup asks, for the person reading the check.
export function codexLine(found) {
  if (!found?.path) return { state: 'note', text: 'Codex cannot be asked to trust AskerDo here. ' + (found?.why ?? ''), next: found?.fix };
  return { state: found.note ? 'note' : 'ok', text: 'AskerDo uses the Codex ' + (found.by === 'apart' ? 'in ' : 'T3 starts' + (found.by === 'npm' ? ', from npm: ' : ': ')) + found.start, next: found.note };
}
