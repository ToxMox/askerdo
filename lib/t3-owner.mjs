/* Who a T3 thread is on the board (docs/t3/one-owner.md): its owner id is `t3-` and the thread id T3 gives it.
   A delegate (`thread:delegated-task:...`) owns nothing: ownerOf answers null, and it keeps its thread id as its name.
   Pure, so the plugin and the panel read it too. The old hash and the move are in t3-owner-move.mjs. */
const THREAD = /^[a-zA-Z0-9_:.%-]{1,1024}$/;
const DELEGATE = 'thread:delegated-task:';
/* `t3-worker-<hash>` names a T3 agent's run, never a session */
const OWNER = /^t3-(?!worker-|thread:delegated-task:)[a-zA-Z0-9_:.%-]{1,1024}$/;
const OLD = /^t3-[0-9a-f]{64}$/;

/* The ids T3 gives a thread that another thread's tool started (t3_thread_launch, create_threads). */
export const isStarted = (thread) => /^(?:thread:)?mcp:/.test(String(thread ?? ''));

export const isDelegate = (thread) => String(thread ?? '').startsWith(DELEGATE);

export function ownerOf(thread) {
  const id = typeof thread === 'string' ? thread.trim() : '';
  const owner = 't3-' + id;
  return THREAD.test(id) && OWNER.test(owner) ? owner : null;
}
/* An owner id, or the hash name a thread had before it. */
export const isOwner = (session) => typeof session === 'string' && OWNER.test(session);
export const isOldOwner = (session) => typeof session === 'string' && OLD.test(session);
/* The thread an owner id names, or null for the old hash, which cannot be read back. */
export const threadOf = (session) => (isOwner(session) && !isOldOwner(session) ? session.slice(3) : null);
