/* The unlocking key for the board's saved notification keys, made by an install:
   32 random bytes in base64. Nothing here prints one.
   node server/notify-key.mjs <file>   makes the file when it is missing */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const newNotifyKey = () => randomBytes(32).toString('base64');

/* True when it made the file. One that holds anything is never replaced: saved keys may be
   sealed with it. An empty one is a write that was cut off, so it is filled. */
export function ensureNotifyKey(file) {
  let held = null;
  try { held = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (held !== null && held.trim()) return false;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, newNotifyKey() + '\n', { mode: 0o600, flag: held === null ? 'wx' : 'w' });
  } catch (e) {
    /* another start made it first */
    if (e.code === 'EEXIST') return false;
    throw e;
  }
  return true;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  try {
    if (!file) throw new Error('name the file to keep it in');
    process.stdout.write((ensureNotifyKey(resolve(file)) ? 'made the unlocking key in ' : 'the unlocking key is in ') + resolve(file) + '\n');
  } catch (e) {
    process.stderr.write('the unlocking key was not made: ' + e.message + '\n');
    process.exitCode = 1;
  }
}
