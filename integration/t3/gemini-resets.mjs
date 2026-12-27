// agy can compact a conversation without telling T3. Its only trace is a
// CHECKPOINT row in agy's own transcript. Follow the new rows of a paired
// Gemini owner and its assigned local workers, and keep no text from them.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { observeGuidedBoard } from './host.mjs';
import { workerAssignment } from './reminder-reading.mjs';

// The most one look reads. A longer backlog waits for the next look.
const LIMIT = 1024 * 1024;
// T3's own record and agy's row of one reset are at most this far apart.
const SAME = 5000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
// T3 records a reset itself only when this is the whole message.
const recorded = /^\s*(?:<USER_REQUEST>\s*)?\/compact\s*(?:<\/USER_REQUEST>|$)/;

function readAt(fd, start, length) {
  const bytes = Buffer.alloc(length);
  return bytes.subarray(0, readSync(fd, bytes, 0, length, start));
}
// Tells an appended file from a replaced or rewritten one.
const before = (fd, offset, floor) => {
  const start = Math.max(floor, offset - 256);
  return createHash('sha256').update(readAt(fd, start, offset - start)).digest('base64');
};

// Each look returns the latest reset T3 has no record of: when this helper saw
// it, agy's own time for the row in whole seconds, and whether a /compact came
// after it. Everything already in the file at the first look is old. Any
// failure leaves the last answer.
export function transcriptResets(file, now = Date.now) {
  const since = Math.floor(now() / 1000) * 1000;
  let at, floor, asked = false, mark = -1, latest;
  function scan(text) {
    for (const line of text.split('\n')) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const step = Number.isSafeInteger(row?.step_index) ? row.step_index : -1;
      if (row?.source === 'USER_EXPLICIT' && row.type === 'USER_INPUT') asked = recorded.test(row.content ?? '');
      else if (row?.source === 'MODEL') asked = false;
      else if (row?.source === 'SYSTEM' && row.type === 'CHECKPOINT' && row.status === 'DONE') {
        const time = Date.parse(row.created_at);
        if (step > mark && time >= since && asked === false) latest = { at:now(), row:time };
        else if (step > mark && asked && latest) latest.over = true;
        mark = Math.max(mark, step);
        asked = false;
      }
    }
  }
  return function look() {
    let fd;
    try {
      const named = lstatSync(file, { bigint:true });
      if (!named.isFile() || named.nlink !== 1n) return latest;
      fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const info = fstatSync(fd, { bigint:true });
      // The real path also reveals a redirected folder anywhere above the file.
      if (info.dev !== named.dev || info.ino !== named.ino || relative(file, realpathSync.native(file))) return latest;
      const size = Number(info.size);
      // Even the fingerprint must never reach into an earlier assignment.
      // If the file shrinks below this boundary, start again at its end.
      if (!at || size < floor) {
        floor = size;
        at = { offset:size };
        asked = false;
        return latest;
      }
      const appended = size >= at.offset && (at.offset === floor || before(fd, at.offset, floor) === at.before);
      if (appended && size === at.offset) return latest;
      const start = appended ? at.offset : Math.max(floor, size - LIMIT);
      const bytes = readAt(fd, start, Math.min(size - start, LIMIT));
      const end = bytes.lastIndexOf(10) + 1;
      // An unfinished last line waits. One longer than a whole read is passed over.
      const offset = start + (end || (bytes.length === LIMIT ? LIMIT : 0));
      if (!appended) asked = false;
      scan(bytes.toString('utf8', 0, end));
      at = { offset, before:before(fd, offset, floor) };
    } catch { /* T3's own record stays in charge. */ }
    finally { if (fd !== undefined) closeSync(fd); }
    return latest;
  };
}

// Adds an unrecorded reset to one conversation's T3 readings.
function follow(profile, { instance, nativeId }, now) {
  if (!uuid.test(nativeId)) return snapshot => snapshot;
  const look = transcriptResets(join(profile, 'providers', 'antigravity', createHash('sha256').update(instance).digest('hex'),
    'antigravity-acp', 'brain', nativeId, '.system_generated', 'logs', 'transcript.jsonl'), now);
  let known, reset, used, replaced;
  return (snapshot, count) => {
    used = count ?? used;
    const found = look(), inT3 = snapshot.compactedAt ?? 0;
    if (found !== known) {
      known = found;
      // T3 may already hold this reset, or a later one.
      if (inT3 < found.row - SAME) { reset = found; replaced = used; }
    }
    if (!reset || inT3 > reset.at + (reset.over ? 0 : SAME)) return snapshot;
    snapshot.compactedAt = reset.at;
    // T3 can repeat the old count with a new time after a reset.
    if (used !== replaced) replaced = undefined;
    if (snapshot.depth && (snapshot.depth.updatedAt <= reset.at || count === replaced)) delete snapshot.depth;
    if (replaced !== undefined) snapshot.compactedCounts = [replaced];
    return snapshot;
  };
}

// profile is T3's userdata folder, named by the launcher and never by a hook
// or a worker. live says the pairing still holds the track. A failed identity
// check returns T3's reading unchanged and opens nothing.
export function watchGeminiResets(readOwner, { seen, profile, live, now = Date.now }) {
  if (seen.provider !== 'antigravity' || !isAbsolute(profile)) return readOwner;
  const own = follow(profile, seen, now), workers = new Map();
  async function owner(snapshot) {
    const same = await observeGuidedBoard(async () => snapshot, seen)
      .then(current => isDeepStrictEqual(current, seen), () => false);
    return same && live() ? own(snapshot, snapshot.geminiCount ?? snapshot.depth?.usedTokens) : snapshot;
  }
  async function worker(id, assignment, ...args) {
    const projection = await readOwner.guard.worker(id, assignment, ...args);
    const found = live() && workerAssignment({ projection, threadId:id,
      projectId:seen.projectId, parentThreadId:seen.threadId, cwd:seen.cwd, nodeId:assignment.nodeId, now:now() });
    if (found?.provider !== 'antigravity') return projection;
    const instance = projection.thread.providerInstanceId;
    const key = JSON.stringify([assignment.id, assignment.nodeId, instance, found.nativeId, found.runId]);
    let entry = workers.get(id);
    if (entry?.key !== key) workers.set(id, entry = { key, join:follow(profile, { instance, nativeId:found.nativeId }, now) });
    const leg = projection.providerThreads.find(row => row.id === projection.thread.activeProviderThreadId);
    return entry.join(projection, leg.contextUsage?.usedTokens);
  }
  return Object.assign(async (...args) => owner(await readOwner(...args)), readOwner,
    readOwner.reset && { reset:async (...args) => owner(await readOwner.reset(...args)) },
    readOwner.guard && { guard:{ ...readOwner.guard, worker } });
}
