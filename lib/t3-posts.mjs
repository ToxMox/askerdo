/* The answers pressed in T3 that reach their thread as the user's own message (lib/t3-thread.mjs keeps them), read by
   whatever else could tell the same thread, so it hears each once. */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { accountHome, isLiveRoot } from './node-helpers.mjs';
import { threadOf } from './t3-owner.mjs';
import { givenElsewhere } from '../server/paths.mjs';

/* how long the window that saved an answer has to hand T3 its message */
export const CLAIM_MS = 60000;
/* The file name a panel makes from the thread id alone, on this PC or through T3 on the thread's own. */
export const stateName = (thread) => createHash('sha256').update(String(thread)).digest('hex') + '.json';
export const t3Dir = (root) => (isLiveRoot(root, homedir, accountHome) ? join(homedir(), '.askerdo', 't3') : join(root, 't3'));

export const noticeId = (key) => createHash('sha256').update(JSON.stringify(['agent', key])).digest('hex');
/* where the local server keeps its threads' states */
export const threadsDir = (root) => join(t3Dir(root), 'threads');

/* postsOf(dir, session) answers for one saved answer { id, by, pick, amended }: 'sent' once T3 has its message, 'held'
   while a window is sending it, else nothing, and the thread hears it another way. One the thread recorded itself, from what
   the user typed in it, needs no telling. */
export function postsOf(dir, session, now = Date.now()) {
  let s;
  const thread = threadOf(session);
  try { s = thread && JSON.parse(readFileSync(join(dir, stateName(thread)), 'utf8')); } catch { /* no press here yet */ }
  const has = (posts, a) => (Array.isArray(posts) ? posts : []).some((p) => p.question?.id === a.id && (p.pick || '') === (a.pick || '') && !!p.amended === !!a.amended);
  return (a) => {
    /* an agent's end: the plugin tells it unless a window or the thread's own step did */
    if (s && a.kind === 'agent') {
      const p = (Array.isArray(s.post) ? s.post : []).find((x) => x.id === a.id);
      if (p) return now - (p.claimed ?? -Infinity) < CLAIM_MS ? 'held' : undefined;
      return (Array.isArray(s.notices) ? s.notices : []).some((n) => n.by === 'plugin' && noticeId(n.key) === a.id) ? undefined : 'sent';
    }
    if (thread && a.by === 'session:' + session) return 'sent';
    if (!s || a.by !== 'user:' + session) return undefined;
    if (has((Array.isArray(s.post) ? s.post : []).filter((p) => now - (p.claimed ?? -Infinity) < CLAIM_MS), a)) return 'held';
    return has(s.posted, a) ? 'sent' : undefined;
  };
}

/* The same word for an answer no window here is sending, one given outside T3 included: another PC's may be, and a closed one sends it when it opens again.
   The board keeps one mark for both ways (server/verbs/answer-told.mjs), so asking with nothing sent takes the telling.
   A board that cannot be asked, or an older one, leaves the answer to be told. */
export async function toldElsewhere(call, session, { id, by, pick, amended }) {
  if (!threadOf(session) || !(by === 'user:' + session || givenElsewhere(by, session))) return undefined;
  const mark = await call('answerTold', { id, session, pick: pick || '', amended: !!amended, by: 'board' }).catch(() => null);
  return !mark || mark.yours ? undefined : mark.sent ? 'sent' : 'held';
}
