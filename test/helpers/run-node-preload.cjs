/* Loaded first in a startNode worker: what a process of its own would answer differently. */
const { isMainThread, workerData } = require('node:worker_threads');
if (!isMainThread && workerData && workerData.stdin) {
  const fs = require('node:fs');
  const os = require('node:os');
  const port = workerData.stdin;
  const input = workerData.input === null ? null : Buffer.from(workerData.input, 'base64');
  const read = fs.readFileSync;
  fs.readFileSync = (path, options) => {
    if (path !== 0) return read(path, options);
    const encoding = typeof options === 'string' ? options : options && options.encoding;
    return encoding ? input.toString(encoding) : Buffer.from(input);
  };
  /* as a pipe does, stdin holds the script open only from the moment it is used until it ends */
  let stdin;
  Object.defineProperty(process, 'stdin', { configurable: true, enumerable: true, get() {
    if (stdin) return stdin;
    stdin = new (require('node:stream').PassThrough)();
    stdin.ref = () => { port.ref(); return stdin; };
    stdin.unref = () => { port.unref(); return stdin; };
    if (input) stdin.end(input);
    else {
      port.on('message', (chunk) => { if (chunk) stdin.write(Buffer.from(chunk)); else { stdin.end(); port.unref(); } });
      stdin.once('close', () => port.unref());
      port.unref();
      for (const how of ['on', 'addListener']) {
        const add = stdin[how];
        stdin[how] = function (event, ...rest) { if (event === 'data' || event === 'readable') port.ref(); return add.call(this, event, ...rest); };
      }
    }
    return stdin;
  } });
  if (workerData.permission) {
    process.execArgv = [...workerData.permission];
    const { isAbsolute, relative } = require('node:path');
    const under = (flag, ref) => workerData.permission.some((f) => {
      if (!f.startsWith(flag)) return false;
      const to = f.slice(flag.length);
      if (to === '*') return true;
      const way = ref === undefined ? '..' : relative(to, ref);
      return !way.startsWith('..') && !isAbsolute(way);
    });
    const FLAGS = { net: '--allow-net', child: '--allow-child-process', worker: '--allow-worker', addons: '--allow-addons', wasi: '--allow-wasi' };
    Object.defineProperty(process, 'permission', { configurable: true, value: { has: (scope, ref) =>
      (scope in FLAGS ? workerData.permission.includes(FLAGS[scope]) : under('--allow-' + scope.replace('.', '-') + '=', ref)) } });
  }
  const home = os.homedir;
  os.homedir = () => (process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME) || home();
  if (workerData.pid) Object.defineProperty(process, 'pid', { value: workerData.pid });
  if (workerData.nested) {
    process.cwd = () => workerData.cwd;
    const child = require('node:child_process');
    const { promisify } = require('node:util');
    const { spawn, execFile } = child;
    const inside = (options) => ({ ...options, cwd: options.cwd ? String(options.cwd) : workerData.cwd });
    /* only a script with its streams left as pipes: anything else needs the process it asks for */
    const worker = (file, args, options) => file === process.execPath && !options.detached && (options.stdio ?? 'pipe') === 'pipe' &&
      args.some((a) => /\.[cm]?js$/.test(a)) && !args.includes('-e') && !args.includes('--permission');
    const start = (args, options) => {
      const run = require('./run-node.mjs').startNode(args, { env: options.env, cwd: options.cwd, nested: true });
      const stop = () => run.kill();
      const timer = options.timeout ? setTimeout(() => { run.killed = true; stop(); }, options.timeout) : null;
      options.signal?.addEventListener('abort', stop, { once: true });
      if (options.signal?.aborted) stop();
      run.once('close', () => { clearTimeout(timer); options.signal?.removeEventListener('abort', stop); });
      return run;
    };
    child.spawn = (file, args = [], options = {}) => {
      if (!Array.isArray(args)) [args, options] = [[], args];
      options = inside(options);
      return worker(file, args, options) ? start(args, options) : spawn(file, args, options);
    };
    child.execFile = (file, args, options, done) => {
      if (!Array.isArray(args)) [args, options, done] = [[], args, options];
      if (typeof options === 'function') [options, done] = [{}, options];
      options = inside(options ?? {});
      if (!worker(file, args, options)) return execFile(file, args, options, done);
      const run = start(args, options), said = { stdout: '', stderr: '' };
      for (const name of ['stdout', 'stderr']) run[name].setEncoding('utf8').on('data', (d) => { said[name] += d; });
      run.once('close', (code, signal) => done?.(code === 0 ? null : Object.assign(new Error('Command failed: ' + args.join(' ') + '\n' + said.stderr),
        { code, signal, killed: !!run.killed, ...said }, options.signal?.aborted && { name: 'AbortError', code: 'ABORT_ERR' }), said.stdout, said.stderr));
      return run;
    };
    child.execFile[promisify.custom] = (...given) => {
      let run;
      const ended = new Promise((ok, fail) => {
        run = child.execFile(...given, (error, stdout, stderr) => (error ? fail(Object.assign(error, { stdout, stderr })) : ok({ stdout, stderr })));
      });
      return Object.assign(ended, { child: run });
    };
  }
  require('node:module').syncBuiltinESMExports();
}
