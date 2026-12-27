import { lstatSync, mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { checkoutOf, repoOf } from '../../lib/project-id.mjs';
import { normProjectDir } from '../../server/verbs/profile-rules.mjs';
import { companionBoard, toldByPlugin } from './companion-replies.mjs';
import { lockChat, observeGuidedBoard } from './host.mjs';
import { sessionFor } from './identity.mjs';
import { projectNews } from './project-news.mjs';
import { createProjectView } from './project-view.mjs';

// What one thread hears and answers beyond its own track. Its own name signs each answer typed in it.
export function pairedProject({ call, seen, board, scope, journal, held, saveHeld, localServer, box }) {
  const session = sessionFor({ ...seen, board });
  const native = seen.provider === 'claudeAgent' ? seen.nativeId || undefined : undefined;
  const local = localServer && ((body, timeoutMs) => localServer({ ...body, thread: seen.threadId, cwd: seen.cwd, native }, { timeoutMs }));
  // In Claude the plugin tells the thread its news.
  const place = session + '|' + scope.project;
  if (journal && native) toldByPlugin(journal, place);
  const news = journal && !native && projectNews({ call, journal, scope: place, held, session, box,
    pc: () => held()?.holder?.pc ?? '' });
  // A shell in the thread may have left its folder, so the server learns it from here.
  void local?.({ op: 'seen' }).catch(() => {});
  const { tick, close, typed } = createProjectView({ call, project: scope.project, projectRepo: scope.repo, session, native, held, saveHeld, news, local });
  return { news, tick, close, typed };
}

// A thread with no track. It hears the answers the user types, holds no lease, and gives the
// model nothing. Close it before a pickup opens the track's own connection: both take the same
// lock for this thread.
// `onRetire(error)` hears why it closed itself, with the same `end` and `tell` as a track's.
export async function openProject({ directory, selection, read, readOwner, call, boardOrigin, localServer, onRetire }) {
  if (!isAbsolute(directory)) throw new Error('Expected an absolute directory');
  const board = companionBoard(boardOrigin);
  const seen = await observeGuidedBoard(read, selection);
  const { desktopDigest } = await import('./companion.mjs');
  const digest = desktopDigest(seen);
  const dir = normProjectDir(seen.cwd), repo = repoOf(dir) || undefined;
  const scope = { dir, repo, project: repo ? dir : checkoutOf(dir) || dir };
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory()) throw new Error('Expected a private directory');
  const db = new DatabaseSync(join(directory, 'companion-' + digest + '.db'));
  let project, timer, retired = false, closing, refreshing;
  function close() {
    retired = true;
    clearInterval(timer);
    return closing ??= Promise.allSettled([project?.close(), refreshing]).then(() => { db.close(); });
  }
  function check() { if (retired) throw new Error('Project connection closed'); }
  async function verify() {
    check();
    let next;
    try { next = await observeGuidedBoard(read, seen); }
    catch (error) {
      // A lost transport can return.
      if (error?.code !== 'T3_OFFLINE') void close().then(() => onRetire?.(error));
      throw error;
    }
    check();
    if (!isDeepStrictEqual(next, seen)) {
      const error = Object.assign(new Error('Thread changed'), { end: 'follow' });
      void close().then(() => onRetire?.(error));
      throw error;
    }
  }
  // Answers typed here. T3 can renew a waiting message's time, so the first one seen decides.
  // One sent before this page opened counts only for this chat's own open question, and only the latest are asked about.
  const opened = Date.now(), consumed = new Set(), sentAt = new Map();
  let started = false;
  async function hear() {
    if (!readOwner) return;
    const events = (await readOwner()).events.filter(event => event.question);
    if (!started) for (const event of events.slice(0, -20)) consumed.add(event.id);
    started = true;
    for (const event of events) {
      sentAt.set(event.id, Math.min(event.at, sentAt.get(event.id) ?? event.at));
      const at = sentAt.get(event.id);
      if (event.waiting || consumed.has(event.id)) continue;
      check();
      consumed.add(event.id);
      try { await project.typed(event, at, at <= opened); } catch { project.typed.lost(event); }
    }
  }
  function refresh() {
    return refreshing ??= (async () => {
      await verify();
      await hear().catch(() => { /* The next pass reads again. */ });
    })().finally(() => { refreshing = undefined; });
  }
  try {
    lockChat(db);
    project = pairedProject({ call, seen, board, scope, held: () => undefined, localServer });
    await refresh();
    timer = setInterval(() => refresh().catch(() => {}), 10000);
    return Object.freeze({ close, refresh });
  } catch (error) {
    await close();
    throw error;
  }
}
