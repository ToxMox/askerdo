// Copy this file and review-reason.mjs to a reviewed, read-only client
// directory. A local host owns the signing key and the pending grants.
// The hook can create one challenge per grant. It has no network access,
// process launch, project read, transcript read or provider credential.
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { reviewReason } from './review-reason.mjs';

const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const reviewLimit = 8 * 60 * 60_000;
const valid = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
  value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
const safe = path => lstatSync(path, { throwIfNoEntry: false })?.isDirectory();
export function reviewKeys(cwd, session, turn) {
  if (![cwd, session, turn].every(valid)) throw new Error('Invalid Stop identity');
  const id = hash(['AskerDo Stop v1', cwd, session, turn]);
  return {
    id,
    challenge: (nonce, request) => hash(['AskerDo request v1', nonce, request, cwd, session, turn]),
    receipt: (nonce, request, expiry) => Buffer.from(JSON.stringify(['AskerDo review v1', id, nonce, request, expiry])),
  };
}

export function clientFlags(folder) {
  return ['--permission', '--allow-fs-read=' + folder, '--allow-fs-write=' + join(folder, 'requests')];
}

function small(path, size) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info?.isFile() && info.nlink === 1 && info.size === size) return readFileSync(path, 'utf8');
}

async function stop() {
  const started = performance.now();
  const folder = import.meta.dirname;
  const flags = clientFlags(folder);
  const [publicPin] = process.argv.slice(2);
  if (process.argv.length !== 3 || !/^[A-Za-z0-9_-]{59}$/.test(publicPin) ||
      process.execArgv.length !== flags.length || !flags.every((arg, index) => process.execArgv[index] === arg) ||
      !process.permission || ['net', 'child', 'worker', 'addons'].some(name => process.permission.has(name)) ||
      process.permission.has('fs.write', folder) || process.permission.has('fs.read', process.cwd()) ||
      !safe(folder) || !safe(join(folder, 'requests')) || !safe(join(folder, 'pending'))) return {};
  const key = createPublicKey({ key: Buffer.from(publicPin, 'base64url'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519') return {};
  let size = 0;
  const chunks = [];
  for await (const part of process.stdin) {
    size += part.length;
    if (size > 128 * 1024) return {};
    chunks.push(part);
  }
  const event = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (event?.hook_event_name !== 'Stop' || event.cwd !== process.cwd() || event.stop_hook_active !== false ||
      event.agent_id != null || event.agent_type != null || event.parent_thread_id != null ||
      event.parent_session_id != null) return {};
  const match = reviewKeys(event.cwd, event.session_id, event.turn_id);
  const marker = join(folder, 'pending', match.id);
  const ready = small(marker, 78);
  if (!ready || !/^[a-f0-9]{64} [0-9]{13}$/.test(ready)) return {};
  const [nonce, time] = ready.split(' ');
  const expiry = Number(time);
  const current = () => performance.now() - started < 3200 && Date.now() < expiry &&
    expiry - Date.now() <= reviewLimit && small(marker, 78) === ready;
  if (!current()) return {};
  const request = randomBytes(32).toString('hex');
  // A replay cannot obtain a second challenge or use an earlier signature.
  writeFileSync(join(folder, 'requests', nonce), request + ' ' + match.challenge(nonce, request),
    { flag: 'wx', mode: 0o600 });
  const reply = join(folder, 'pending', nonce + '.reply');
  while (current()) {
    const value = small(reply, 86);
    if (value !== undefined) {
      if (!/^[A-Za-z0-9_-]{86}$/.test(value) ||
          !verify(null, match.receipt(nonce, request, expiry), key, Buffer.from(value, 'base64url')) || !current()) return {};
      return { decision: 'block', reason: reviewReason };
    }
    await pause(35);
  }
  return {};
}

if (import.meta.main) {
  const answer = await stop().catch(() => ({}));
  process.stdout.write(JSON.stringify(answer) + '\n');
}
