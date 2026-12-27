/* A node run, started by scripts/run-tests.mjs: the files that took longest last time go first, and
 * the files that need no process of their own share a few. Windows starts a node process in 200 ms, one at a
 * time for the whole PC, so a process per file costs more than most files' tests do.
 *
 * Usage: node scripts/whole-suite.mjs <list of files> <file for the failures> <file with each test file's
 *        last time> <file for the names of those that passed with no test skipped>
 */
import { createWriteStream, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { spec } from 'node:test/reporters';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread } from 'node:worker_threads';
import { workerEnv } from '../test/helpers/run-node.mjs';
import { recordName } from './passed.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHARED = 3;
const DIR = 'ASKERDO_SHARED_TESTS';
/* what a worker thread lacks, or a file that starts processes or picks its cases by a global */
const OWN = /child_process|run-node|helpers\/(cli|shard|t3-lab)|worker_threads|chdir|env\.TZ|process\.(on|once|exit|exitCode|kill|stdin|execArgv)\b/;

export const ownProcess = (text) => OWN.test(text);
const textOf = (file) => { try { return readFileSync(file, 'utf8'); } catch { return 'child_process'; } };

/* One of the shared processes: take the next file nobody has, run it in a worker thread, note how it ended. */
async function shared(dir) {
  const files = JSON.parse(readFileSync(join(dir, 'files.json'), 'utf8'));
  for (const [i, file] of files.entries()) {
    try { writeFileSync(join(dir, i + '.taken'), '', { flag: 'wx' }); } catch { continue; }
    let fault = '';
    const code = await new Promise((done) => {
      const worker = new Worker(pathToFileURL(file), { env: { ...workerEnv(process.env), ASKERDO_READS: join(process.env.ASKERDO_READS_DIR, recordName(file)) }, stdout: true, stderr: true });
      worker.stdout.on('data', (d) => process.stdout.write(d));
      worker.stderr.on('data', (d) => process.stderr.write(d));
      worker.once('error', (e) => { fault = String((e && e.stack) || e); });
      worker.once('exit', (c) => setImmediate(done, c));
    });
    writeFileSync(join(dir, i + '.ended'), JSON.stringify({ code, fault }));
  }
}

/* A shared file that ended badly with no failed test of its own, or never ran: node sees only the process.
   Those that ended well go to `good`. */
function faults(dir, files, red, good) {
  const there = new Set(readdirSync(dir));
  return files.map((file, i) => {
    let message = there.has(i + '.taken') ? 'the file did not run to its end' : 'the file never ran';
    if (there.has(i + '.ended')) {
      const { code, fault } = JSON.parse(readFileSync(join(dir, i + '.ended'), 'utf8'));
      if (!code && !fault) good.push(file);
      message = fault || (code && !red.has(file) ? 'the file ended with exit code ' + code + (code === 13 ? ', still waiting on an await' : '') : '');
    }
    return message && { name: 'the test file', file, message: message.split('\n')[0], stack: message };
  }).filter(Boolean);
}

async function main(listFile, failFile, timesFile, passFile) {
  const { run } = await import('node:test');
  const { default: failures } = await import('./run-tests.mjs');
  let times = {};
  try { times = JSON.parse(readFileSync(timesFile, 'utf8')); } catch { /* the first run here */ }
  const key = (file) => relative(REPO, file).replace(/\\/g, '/');
  const last = (file) => times[key(file)] ?? Infinity;
  const all = JSON.parse(readFileSync(listFile, 'utf8'));
  const own = all.filter((f) => ownProcess(textOf(f))).sort((a, b) => (last(a) === last(b) ? 0 : last(b) - last(a)));
  const together = all.filter((f) => !own.includes(f));
  const dir = mkdtempSync(join(tmpdir(), 'askerdo-shared-'));
  writeFileSync(join(dir, 'files.json'), JSON.stringify(together));
  process.env[DIR] = dir;

  const stream = run({ files: [...Array(Math.min(SHARED, together.length)).fill(fileURLToPath(import.meta.url)), ...own], concurrency: true });
  const red = new Set();
  stream.on('test:fail', (d) => {
    if (d.todo || d.skip) return;
    process.exitCode = 1;
    if (d.file) red.add(resolve(d.file));
  });
  const good = [], skips = new Set();
  stream.on('test:pass', (d) => { if ((d.skip !== undefined || d.todo !== undefined) && d.file) skips.add(resolve(d.file)); });
  stream.on('test:summary', (d) => {
    if (!d.file) return;
    times[key(d.file)] = Math.round(d.duration_ms);
    if (d.success && !d.counts.skipped && !d.counts.todo && own.includes(resolve(d.file))) good.push(resolve(d.file));
  });
  stream.compose(new spec()).pipe(process.stdout);
  const failed = createWriteStream(failFile);
  await new Promise((done) => stream.compose(failures).on('end', done).pipe(failed, { end: false }));
  for (const f of faults(dir, together, red, good)) { failed.write(JSON.stringify(f) + '\n'); process.exitCode = 1; }
  await new Promise((done) => failed.end(done));
  rmSync(dir, { recursive: true, force: true });
  /* a skip in a module several shared files load could be any one's */
  const unsure = [...skips].some((f) => !all.includes(f));
  writeFileSync(passFile, JSON.stringify(good.filter((f) => own.includes(f) || (!unsure && !skips.has(f)))));
  writeFileSync(timesFile, JSON.stringify(times, null, 1) + '\n');
}

if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.NODE_TEST_CONTEXT) await shared(process.env[DIR]);
  else await main(...process.argv.slice(2));
}
