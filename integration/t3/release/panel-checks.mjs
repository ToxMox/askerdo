// The checks that draw the mounted panel, several at once. One that passed is remembered by the bytes it read, so the
// next build runs only the checks its change can break.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { sha } from './prepared.mjs';

const mountedIn = source => join(source, 'apps/web/src/components/askerdo');
const ui = resolve(import.meta.dirname, '../ui'), repository = resolve(ui, '../../..');
// The largest first, which are the slowest, so no long one is left for the end.
export const views = () => readdirSync(ui).filter(name => name.endsWith('-check.mjs') && !['type-check.mjs', 'compile-check.mjs'].includes(name))
  .sort((a, b) => statSync(join(ui, b)).size - statSync(join(ui, a)).size);

// At most half the cores, because other work runs on the same PC.
export const AT_ONCE = Math.max(2, Math.min(4, cpus().length >> 1));

// Runs each job once, `limit` at a time, and answers when all are over. `again` runs that job once more.
export async function pool(jobs, limit = AT_ONCE) {
  const left = jobs.filter(Boolean), results = [];
  await Promise.all(Array.from({ length: Math.min(limit, left.length) }, async () => { for (let one; (one = left.shift());) results.push({ ...await one(), again: one }); }));
  return results;
}

// Says how long a part of the build took, as each check does.
export async function timed(name, work) {
  const from = Date.now(), result = await work();
  console.log(name + ': ' + Math.round((Date.now() - from) / 1000) + ' s');
  return result;
}

// One program with its output kept together. It says how long it took and answers whether it passed, and whether it
// named a type error. A type check that died, for want of memory for one, names none.
export function step(name, command, args, { cwd, env }) {
  const from = Date.now();
  return new Promise(done => {
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), parts = [];
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => parts.push(data));
    child.on('error', error => parts.push(Buffer.from(String(error))));
    child.on('close', code => {
      const said = Buffer.concat(parts).toString().trim();
      console.log('\n' + name + ': ' + (code === 0 ? 'passed' : 'FAILED') + ' in ' + Math.round((Date.now() - from) / 1000) + ' s\n' + said);
      done({ name, passed: code === 0, types: code !== 0 && /\berror TS\d/.test(said) });
    });
  });
}

// The files a check reads, found by following every path its files name. One that is only mentioned counts too, so the
// list can be too long. T3's own files are followed and left out, since `host` in the key stands for them.
export function inputs(check, source) {
  const web = join(source, 'apps/web/src'), mounted = mountedIn(source), files = new Set(), todo = [];
  const add = path => {
    const found = [path, ...['.ts', '.tsx', '.mjs', '.js'].map(end => path + end), join(path, 'index.ts')].find(one => statSync(one, { throwIfNoEntry: false })?.isFile());
    if (found && !files.has(found)) { files.add(found); todo.push(found); }
  };
  add(check);
  while (todo.length) {
    const file = todo.pop();
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/['"`]([\w.~@/-]+)['"`]/g)) {
      if (name.startsWith('~/')) add(join(web, name.slice(2)));
      // A fixture the check hands to Vite reads as a file of the web client.
      else if (/^\.\/(components|lib|hooks)\//.test(name) && !file.startsWith(web)) add(join(web, name));
      else if (/^\.{1,2}\//.test(name) || /\.\w+$/.test(name)) add(resolve(dirname(file), name));
    }
  }
  return [...files].filter(file => !file.startsWith(source) || file.startsWith(mounted)).sort();
}

// What a pass of this check rests on. `host` is the T3 archive and AskerDo's changes to its own files.
export function passKey(name, source, { all = [], ...rest }) {
  const mounted = mountedIn(source), place = file => file.startsWith(mounted) ? 'askerdo/' + relative(mounted, file) : relative(repository, file);
  const read = [...new Set([...inputs(join(ui, name), source), ...all])].sort();
  return sha(JSON.stringify([name, process.version, rest, read.map(file => [place(file).replaceAll('\\', '/'), sha(readFileSync(file))])]));
}

// Null when what the check reads has not changed since it passed. A pass is noted when it happens.
function job(name, passes, key, args, options) {
  const pass = join(passes, name + '-' + key);
  mkdirSync(passes, { recursive: true });
  if (existsSync(pass)) { console.log('Still passed, since nothing it reads has changed: ' + name); return null; }
  return async () => {
    const result = await step(name, process.execPath, args, options);
    if (result.passed) writeFileSync(pass, '');
    return result;
  };
}

export function typeCheck(source, passes, { host, env, deps }) {
  const mounted = mountedIn(source), name = 'type-check.mjs';
  return job(name, passes, passKey(name, source, { host, all: readdirSync(mounted).map(file => join(mounted, file)) }),
    ['--max-old-space-size=5500', join(ui, name), deps, source], { cwd: source, env });
}

export function panelChecks(source, passes, { host, env }) {
  const assets = join(source, 'apps/web/dist/assets');
  const styles = sha(readdirSync(assets).filter(name => name.endsWith('.css')).sort().map(name => readFileSync(join(assets, name), 'utf8')).join('\n'));
  return views().map(name => job(name, passes, passKey(name, source, { host, styles }), [join(ui, name), source], { cwd: source, env }));
}
