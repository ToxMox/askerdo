/* A node script run in a worker thread, in the place of a child process: its own module registry,
 * argv, environment, stdin, output and exit code. A node process costs 200 ms to start on Windows
 * and seconds on a busy PC, a worker about 15 ms.
 *
 * Keep a real process where the process is the subject: signals, a kill, a server that outlives its
 * starter, two writers at once. A worker has no --permission of its own: process.permission answers
 * from the flags and nothing enforces them, so one run per packaged script passes { real: true }.
 */
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MessageChannel, Worker } from 'node:worker_threads';

const PRELOAD = fileURLToPath(new URL('./run-node-preload.cjs', import.meta.url));

/* a process reads its environment without regard to case on Windows, a worker's copy does not */
export function workerEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = String(v);
  if (process.platform === 'win32')
    for (const name of ['PATH', 'SystemRoot']) {
      const key = Object.keys(out).find((k) => k.toUpperCase() === name.toUpperCase());
      if (key && key !== name) { out[name] = out[key]; delete out[key]; }
    }
  return out;
}

/* spawn(process.execPath, args, { env }): stdin, stdout, stderr, exitCode, kill, and the exit and
   close events. It runs in this process's working directory. With nested, the node scripts it starts itself
   through execFile and spawn are workers too, and process.cwd() answers cwd: for a lab script that starts dozens.
   pid is what the script reads as its own: a server that writes its pid down would otherwise name this test. */
export function startNode(args, { env = process.env, input, nested = false, cwd, pid } = {}) {
  const flags = [];
  let permission = null;
  const rest = args.map(String);
  while (rest[0]?.startsWith('--')) {
    const flag = rest.shift();
    if (/^--(import|require)$/.test(flag)) flags.push(flag, rest.shift());
    else if (/^--disable-warning=/.test(flag)) flags.push(flag);
    else if (/^--(permission$|allow-)/.test(flag)) (permission ??= []).push(flag);
    else throw new Error('startNode does not take ' + flag);
  }
  /* stdin goes through a port of its own: node's own worker stdin holds the script open until it is read.
     The option stays on, or node ends whatever process.stdin is */
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(pathToFileURL(resolve(rest[0])), {
    argv: rest.slice(1), env: workerEnv(env), stdin: true, stdout: true, stderr: true,
    execArgv: ['--require', PRELOAD, ...flags],
    workerData: { stdin: port2, permission, nested, pid, cwd: nested ? resolve(cwd ?? '.') : null, input: input === undefined ? null : Buffer.from(input).toString('base64') }, transferList: [port2],
  });
  port1.unref();
  const stdout = worker.stdout.pipe(new PassThrough());
  const stderr = worker.stderr.pipe(new PassThrough(), { end: false });
  const child = Object.assign(new EventEmitter(), {
    exitCode: null, signalCode: null, stdout, stderr,
    stdin: Object.assign(new EventEmitter(), {
      write(chunk) { port1.postMessage(Buffer.from(chunk)); return true; },
      end(chunk) { if (chunk !== undefined) port1.postMessage(Buffer.from(chunk)); port1.postMessage(null); },
      destroy() { port1.postMessage(null); },
    }),
    kill(signal = 'SIGTERM') { child.signalCode = signal; worker.terminate(); return true; },
  });
  /* node prints an uncaught error and exits 1; a worker hands it over */
  let failure = '';
  worker.once('error', (e) => { failure = (e && e.stack || String(e)) + '\n'; });
  worker.once('exit', (code) => {
    if (!child.signalCode) child.exitCode = code;
    port1.close();
    child.emit('exit', child.exitCode, child.signalCode);
    const closed = () => child.emit('close', child.exitCode, child.signalCode);
    const ended = [worker.stdout, worker.stderr].map((s) => (s.readableEnded || s.destroyed ? null : new Promise((ok) => s.once('end', ok).once('close', ok))));
    /* the last output arrives with the exit */
    Promise.all(ended).then(() => { stderr.end(failure); setImmediate(closed); });
  });
  return child;
}

/* one at a time per process, since a run borrows the working directory */
let serial = Promise.resolve();

function once(args, { env, cwd, input = '', timeout = 120000, real = false, nested = false } = {}) {
  const before = process.cwd(), move = cwd && !real && !nested;
  if (move) process.chdir(cwd);
  return new Promise((done) => {
    const out = { status: null, signal: null, stdout: '', stderr: '' };
    const child = real ? spawn(process.execPath, args.map(String), { env, cwd, windowsHide: true }) : startNode(args, { env, input: input ?? '', nested, cwd });
    if (real) child.stdin.on('error', () => {}).end(input ?? '');
    const timer = setTimeout(() => {
      out.error = Object.assign(new Error('runNode ' + args[0] + ' ETIMEDOUT'), { code: 'ETIMEDOUT' });
      child.kill();
    }, timeout);
    child.stdout.setEncoding('utf8').on('data', (d) => { out.stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { out.stderr += d; });
    child.once('close', (status, signal) => {
      clearTimeout(timer);
      if (move) process.chdir(before);
      done(Object.assign(out, { status, signal }));
    });
  });
}

/* spawnSync(process.execPath, args, opts), awaited: { status, stdout, stderr, error }. */
export function runNode(args, opts) {
  if (opts?.real || opts?.nested) return once(args, opts);
  const result = serial.then(() => once(args, opts));
  serial = result.catch(() => {});
  return result;
}

/* promisify(execFile)(process.execPath, args, opts): a failed run rejects with its status and output. */
export async function execNode(args, opts) {
  const { status, stdout, stderr, error } = await runNode(args, opts);
  if (error || status) throw Object.assign(error || new Error('Command failed: ' + args[0] + '\n' + stderr), { code: status, status, stdout, stderr });
  return { stdout, stderr };
}
