/* The suite's throwaway directories: a test that needs a fake HOME, a store root or a scratch tree
 * mints it here, so the run that made it removes it. Removal is best effort and never fails a test:
 * Windows refuses to unlink a file still open, so a refused one is tried again at the file's end and
 * at exit, and scripts/run-tests.mjs removes what outlasts the process.
 * A directory goes at the end of the file, after each test's own t.after has stopped its servers; pass
 * `t` for one that holds no child and may go when its test ends.
 */
import { after } from 'node:test';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* a prefix, then mkdtemp's own six characters */
const PREFIX = /^[a-z][a-z0-9-]*-$/;
export const isSandboxName = (name) => PREFIX.test(name.slice(0, -6)) && /^[A-Za-z0-9]{6}$/.test(name.slice(-6));

/* Minted here and not yet removed. */
const live = new Set();

/* One throwaway directory under TEMP, registered for removal. Pass `t` only
   when the directory holds no spawned child, since a per-test hook added here
   runs before the stop hooks the test adds later. */
export function tempDir(prefix, t) {
  if (!PREFIX.test(prefix)) throw new Error('not a sandbox prefix: ' + prefix);
  const dir = mkdtempSync(join(tmpdir(), prefix));
  live.add(dir);
  if (process.env.ASKERDO_RUN_TESTS_SANDBOXES) appendFileSync(process.env.ASKERDO_RUN_TESTS_SANDBOXES, dir + '\n');
  if (t && typeof t.after === 'function') t.after(() => dropTempDir(dir));
  return dir;
}

const fixtures = new Map();

/* A fixture a case builds the same way every time, a small git repository above
   all: `build(dir)` runs once per file, and each call gets a fresh copy at `name`
   inside a new sandbox under `prefix` ('' is the sandbox itself). */
export function fixtureCopy(prefix, name, build) {
  const key = prefix + '|' + name;
  let dir = fixtures.get(key);
  if (!dir) {
    dir = join(tempDir(prefix), name || 'fixture');
    mkdirSync(dir, { recursive: true });
    build(dir);
    fixtures.set(key, dir);
  }
  const copy = join(tempDir(prefix), name);
  cpSync(dir, copy, { recursive: true });
  return copy;
}

/* Best effort, and silent about a refusal: a cleanup is never what fails a
   case. The retries are what carry a Windows handle that is closing. */
export function dropTempDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    live.delete(dir);
  } catch { /* a file is still open: it stays registered for the next try */ }
}

/* A port for a server that binds later, in another process or after a close.
   A listen(0) port is free again the moment the probe closes, and the OS hands
   it to any socket on the machine in that gap. These come from below the
   ephemeral range, in a block this process locks by holding its first port. */
const QUIET_FROM = 20000;
const QUIET_BLOCK = 100;
const QUIET_BLOCKS = 280;
let quiet = null;

function bindsAt(port, keep) {
  return new Promise((resolve) => {
    const s = createNetServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => {
      if (keep) { s.unref(); resolve(true); } else s.close(() => resolve(true));
    });
  });
}

export async function quietPort() {
  for (;;) {
    if (!quiet || quiet.next >= quiet.lock + QUIET_BLOCK) {
      const first = quiet ? (quiet.lock - QUIET_FROM) / QUIET_BLOCK + 1 : process.pid % QUIET_BLOCKS;
      quiet = null;
      for (let i = 0; i < QUIET_BLOCKS && !quiet; i++) {
        const lock = QUIET_FROM + ((first + i) % QUIET_BLOCKS) * QUIET_BLOCK;
        if (await bindsAt(lock, true)) quiet = { lock, next: lock + 1 };
      }
      if (!quiet) throw new Error('quietPort: no free block of ports from ' + QUIET_FROM);
    }
    const port = quiet.next++;
    /* another program may already listen there; nothing of ours ever will */
    if (await bindsAt(port, false)) return port;
  }
}

/* The store and sandbox seams a child must not inherit (and the mod's switch, which
   a suite run from a mod session would carry): a suite run with them set
   would otherwise have every spawned CLI, hook and server write that store. */
/* CLAUDE_CODE_SESSION_ID too: a CLI read names the runner's session as its reader */
export const SEAM_VARS = Object.freeze(['ASKERDO_ROOT', 'ASKERDO_SANDBOX_HOME', 'ASKERDO_MOD', 'CLAUDE_CODE_SESSION_ID', 'T3CODE_THREAD_ID']);

/* The runner's environment minus the seams, then `extra` on top, so a case that
   means a seam still sets it. */
export function childEnv(extra) {
  const env = { ...process.env };
  for (const k of SEAM_VARS) delete env[k];
  return { ...env, ...(extra || {}) };
}

function dropAll() {
  for (const dir of [...live]) dropTempDir(dir);
}

/* root hooks run in registration order and this one registers at import, so
   it runs before any root after a file adds later: a file that stops a server
   or a child does so in a test's own t.after, never in a root after */
after(dropAll);
/* the last resort, for an exit that never reaches the root hooks */
process.on('exit', dropAll);

// The T3 companion reads T3 every ten seconds. A test that waits for that read gets it sooner.
export function quickPoll(t, ms) {
  const every = globalThis.setInterval;
  globalThis.setInterval = (run, wait, ...rest) => every(run, wait === 10000 ? ms : wait, ...rest);
  t.after(() => { globalThis.setInterval = every; });
}

// Independent cases that each wait on a process of their own, a few at a time.
export async function atOnce(cases, run, width = 5) {
  const waiting = [...cases];
  await Promise.all(Array.from({ length: width }, async () => { while (waiting.length) await run(waiting.shift()); }));
}
