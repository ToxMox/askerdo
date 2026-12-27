import { ownerOf } from '../../lib/t3-owner.mjs';

function fields(input, keys) {
  return keys.map(key => {
    const value = input?.[key];
    if (typeof value !== 'string' || !value || value !== value.trim() || /[\x00-\x1f]/.test(value))
      throw new Error('Missing or invalid host field: ' + key);
    return value;
  });
}

// The board's name for a T3 thread. A delegate has none and never pairs.
const sessionName = threadId => {
  const session = ownerOf(threadId);
  if (!session) throw new Error('Not a main T3 thread');
  return session;
};

// The shared handoff writer stores Windows paths with forward slashes.
// Compare just the saved checkout here. Session and lease identities stay exact.
export function sameHandoffPath(current, saved) {
  if (typeof current !== 'string' || !current || typeof saved !== 'string') return false;
  return current === saved || (process.platform === 'win32' &&
    current.replaceAll('\\', '/') === saved.replaceAll('\\', '/'));
}

// A reserved conversation has an expected owner but no provider binding yet.
// A matching name alone never authorizes the caller or acquires a lease.
export function sessionFor(scope) {
  return sessionName(fields(scope, ['board', 'environmentId', 'projectId', 'threadId', 'cwd'])[3]);
}
