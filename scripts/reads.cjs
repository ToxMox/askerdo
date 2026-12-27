/* Loaded first into every node process of a test run (NODE_OPTIONS, set by run-tests.mjs): writes down
 * what of the repo each test file loads, opens, lists and starts, so scripts/passed.mjs can tell when
 * nothing it read has changed. One line per find: a kind and a path. Kinds: f a file or its absence,
 * d a folder's names, t a folder and all in it, w a program whose reads are not seen (it counts as reading the
 * whole repo), g the git pointer and config, read for which project this is, x what no content can say.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const child = require('node:child_process');
const threads = require('node:worker_threads');
const { fileURLToPath } = require('node:url');

const DIR = 'ASKERDO_READS_DIR', FILE = 'ASKERDO_READS';
const low = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const REPO = path.resolve(__dirname, '..'), ROOT = low(REPO), IN = ROOT + path.sep;
const inside = (p) => { const l = low(p); return l === ROOT || l.startsWith(IN); };

/* the test file's own process names the record; everything it starts writes to the same one. A process
   shared by several files (scripts/whole-suite.mjs) keeps none: each file's worker is told its own */
let out = process.env[FILE];
if (threads.isMainThread && !out && process.env[DIR] && process.env.NODE_TEST_CONTEXT && process.argv[1] && path.basename(process.argv[1]) !== 'whole-suite.mjs')
  out = path.join(process.env[DIR], require('node:crypto').createHash('sha1').update(path.resolve(process.argv[1])).digest('hex'));
if (out) record();

function record() {
  const seen = new Set(), append = fs.appendFileSync, later = setImmediate;
  let held = '';
  const flush = () => { const t = held; held = ''; if (t) try { append(out, t); } catch { /* the run is over */ } };
  const add = (kind, p) => {
    const line = kind + ' ' + p + '\n';
    if (seen.has(line)) return;
    seen.add(line);
    if (!held) later(flush);
    held += line;
  };
  process.on('exit', flush);

  const at = (p) => {
    if (p instanceof URL) { if (p.protocol !== 'file:') return ''; p = fileURLToPath(p); }
    else if (Buffer.isBuffer(p)) p = p.toString();
    return typeof p === 'string' ? path.resolve(p) : '';
  };
  /* a worktree's git folder and the shared one lie outside it, behind the pointer */
  const GIT = [low(path.join(REPO, '.git'))];
  try {
    const own = path.resolve(REPO, fs.readFileSync(path.join(REPO, '.git'), 'utf8').replace(/^gitdir:/, '').trim());
    GIT.push(low(own), low(path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim())));
  } catch { /* the pointer is the folder itself, or there is none */ }
  const asked = new Set();
  const note = (kind, p) => {
    /* the same absolute path again, which most calls are */
    if (typeof p === 'string' && path.isAbsolute(p)) { if (asked.has(kind + p)) return; asked.add(kind + p); }
    const full = at(p);
    const git = full && GIT.find((d) => { const l = low(full); return l === d || l.startsWith(d + path.sep); });
    if (git) return /^(|commondir|config)$/.test(path.relative(git, low(full))) ? add('g', '.') : add('x', 'the git folder: ' + path.basename(full));
    if (full && inside(full)) add(kind, path.relative(REPO, full).replace(/\\/g, '/') || '.');
  };

  /* what the tests' own code calls; node's loader goes through the hook below */
  const wrap = (on, name, before) => {
    const real = on[name];
    if (typeof real !== 'function') return;
    const stand = function (...args) { try { before(args); } catch { /* the call itself says what is wrong */ } return Reflect.apply(real, this, args); };
    Object.defineProperties(stand, Object.getOwnPropertyDescriptors(real));
    on[name] = stand;
  };
  const FILES = ['access', 'copyFile', 'exists', 'lstat', 'open', 'openAsBlob', 'readFile', 'readlink', 'realpath', 'stat', 'statfs', 'createReadStream', 'link', 'rename'];
  for (const [on, ends] of [[fs, ['', 'Sync']], [fs.promises, ['']]]) for (const end of ends) {
    for (const name of FILES) wrap(on, name + end, ([p]) => note('f', p));
    wrap(on, 'readdir' + end, ([p, o]) => note(o && o.recursive ? 't' : 'd', p));
    wrap(on, 'opendir' + end, ([p]) => note('t', p));
    wrap(on, 'cp' + end, ([p]) => note('t', p));
    wrap(on, 'glob' + end, ([, o]) => note('t', (o && o.cwd) || process.cwd()));
  }
  Module.registerHooks({ load(url, context, next) { if (url.startsWith('file:')) note('f', new URL(url.split(/[?#]/)[0])); return next(url, context); } });

  /* no test sees the recorder in its environment: it is taken out here and put back for a child that takes it */
  const FLAG = '--require "' + __filename.replace(/\\/g, '/') + '"';
  const rest = String(process.env.NODE_OPTIONS || '').replace(FLAG, '').trim();
  delete process.env[FILE];
  delete process.env[DIR];
  if (rest) process.env.NODE_OPTIONS = rest; else delete process.env.NODE_OPTIONS;
  const own = (env) => {
    const e = { ...env, [FILE]: out }, had = String(e.NODE_OPTIONS || '');
    if (!had.includes(FLAG)) e.NODE_OPTIONS = (FLAG + ' ' + had).trim();
    return e;
  };
  /* the folder git works in, or none for a command that reads no repo; a git folder named apart leaves
     only the commands that read no work tree clear of this one */
  const REFS = ['symbolic-ref', 'remote', 'rev-parse', 'rev-list', 'for-each-ref', 'fetch', 'config'];
  const gitIn = (args, cwd, env) => {
    let i = 0, dir = cwd;
    for (; i < args.length && args[i].startsWith('-'); i++) {
      if (args[i] === '-C') dir = path.resolve(dir, args[++i] || '.');
      else if (args[i] === '-c') i++;
      else if (args[i].startsWith('--git-dir=')) dir = path.resolve(dir, args[i].slice(10));
    }
    const set = Object.keys(env).find((k) => k.toUpperCase() === 'GIT_DIR');
    if (set && REFS.includes(args[i])) dir = path.resolve(dir, env[set]);
    const apart = args[i] === undefined || ['init', 'clone', 'bundle'].includes(args[i]) || (args[i] === 'config' && /^(--global|--system|-f|--file)/.test(args[i + 1]));
    return apart && !args.slice(i).some(named) ? '' : dir;
  };
  const named = (t) => { const l = low(String(t)); return l.includes(ROOT) || l.includes(ROOT.replace(/\\/g, '/')); };
  /* What a started program reads, and whether it takes the recorder: node writes its own finds down, and so does
     a node that git starts for a hook. This checkout's git state is in no key, and what any other program reads
     is not seen. A node under --permission would refuse the recorder; its flags name all it may read. */
  const started = (file, args, cwd, env) => {
    const name = path.basename(String(file)).toLowerCase().replace(/\.exe$/, '');
    args = args.map(String);
    flush();
    /* a test run inside the test keeps records of its own */
    if (env[DIR]) { add('w', 'a run of its own'); return false; }
    if (name === 'git') { const dir = gitIn(args, path.resolve(cwd || '.'), env); if (dir && (inside(dir) || GIT.some((d) => low(dir).startsWith(d)))) add('x', 'git ' + args.join(' ').replace(/\s+/g, ' ').slice(0, 200)); return true; }
    if (name !== 'node') add('w', name);
    else if (!args.includes('--permission')) return true;
    else if (args.includes('--allow-child-process') || args.some(named)) add('w', 'node --permission');
    return false;
  };
  const spawn = child.ChildProcess.prototype.spawn;
  child.ChildProcess.prototype.spawn = function (options) {
    const env = {};
    for (const pair of options.envPairs || []) { const i = pair.indexOf('=', 1); env[pair.slice(0, i)] = pair.slice(i + 1); }
    if (started(options.file, (options.args || []).slice(1), at(options.cwd), env)) options = { ...options, envPairs: Object.entries(own(env)).map(([k, v]) => k + '=' + v) };
    return Reflect.apply(spawn, this, [options]);
  };
  for (const name of ['spawnSync', 'execFileSync', 'execSync']) {
    const real = child[name];
    child[name] = function (file, args, options) {
      const list = Array.isArray(args), shell = name === 'execSync';
      const o = { ...(list || args == null ? options : args) };
      const env = o.env || process.env;
      if (started(shell || o.shell ? 'shell' : file, list ? args : [], at(o.cwd), env)) o.env = own(env);
      return shell ? real(file, o) : real(file, list ? args : [], o);
    };
  }
  const { Worker } = threads;
  threads.Worker = class extends Worker {
    constructor(file, options = {}) {
      flush();
      if (options.env === threads.SHARE_ENV) add('w', 'a worker sharing the environment');
      super(file, options.env === threads.SHARE_ENV ? options : { ...options, env: own(options.env || process.env) });
    }
  };
  Module.syncBuiltinESMExports();
}
