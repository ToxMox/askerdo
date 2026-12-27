/* The names a T3 thread had before its owner id (lib/t3-owner.mjs), and the move off them. */
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, openSync, readFileSync, readSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { inboxFile, inboxName, withLock } from './local-inbox.mjs';
import { writeAtomic } from './store-io.mjs';
import { ownerOf } from './t3-owner.mjs';

/* The hash name: `board` is companionBoard(address). Kept for the move only. */
export function oldOwnerOf({ board, environmentId, projectId, threadId, cwd } = {}) {
  const parts = [board, environmentId, projectId, threadId, cwd];
  return parts.every((v) => typeof v === 'string' && v) ? 't3-' + createHash('sha256').update(JSON.stringify(parts)).digest('hex') : null;
}

/* Whether a person or a script started this Codex chat: its own file says so. T3's come from Codex's app server, never from
   `codex` or `codex exec`. A chat with no file stays the thread's. The id is a UUIDv7, so it names the day's folder. */
const byHand = new Map();
function startedByHand(id, home) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f-]{18,}$/i.test(id) || !home) return false;
  if (byHand.has(id)) return byHand.get(id);
  const made = parseInt(id.replace(/-/g, '').slice(0, 12), 16);
  for (const day of [0, -1, 1]) {
    const d = new Date(made + day * 86400000);
    const dir = join(home, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
    let file;
    try { file = readdirSync(dir).find((f) => f.endsWith(id + '.jsonl')); } catch {}
    if (!file) continue;
    try {
      const fd = openSync(join(dir, file), 'r'), head = Buffer.alloc(65536);
      try { readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); }
      const source = /"source"\s*:\s*"(\w+)"/.exec(head.toString('utf8'));
      if (!source) return false;
      byHand.set(id, ['exec', 'cli'].includes(source[1]));
      return byHand.get(id);
    } catch { return false; }
  }
  return false;
}

/* The environment a command acts on. A codex started in a T3 thread's shell inherits the thread's id and is still a chat of
   its own: the thread's names go. The plugin does the same for a claude. A delegate's stays, so it still saves nothing. */
export function ownEnv(env = {}) {
  const id = String(env.CODEX_THREAD_ID || '').trim();
  if (!id || !ownerOf(env.T3CODE_THREAD_ID) || !startedByHand(id, env.CODEX_HOME || ((env.USERPROFILE || env.HOME) && join(env.USERPROFILE || env.HOME, '.codex')))) return env;
  const { T3CODE_THREAD_ID, CLAUDE_CODE_SESSION_ID, ASKERDO_MOD, ...own } = env;
  return own;
}

/* Who a process in a T3 main thread is: its owner id, and the other names it goes by. Null anywhere else.
   The plugin's own calls carry no Claude id in their environment, so the one they name is it. */
export function callerIn(env = {}, argv = []) {
  const thread = String(env.T3CODE_THREAD_ID || '').trim();
  const session = ownerOf(thread);
  if (!session) return null;
  const flag = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
  const own = [env.CLAUDE_CODE_SESSION_ID || (env.ASKERDO_MOD === '1' && flag('--session')), env.ASKERDO_MOD === '1' && flag('--continues'), env.CODEX_THREAD_ID, env.ANTIGRAVITY_CONVERSATION_ID, thread];
  return { session, thread, names: [...new Set(own.map((v) => String(v || '').trim()))].filter((v) => v && v !== session) };
}

const WHY = 'the same T3 thread goes on under its own name';

/* Gives `owner` what its thread's earlier names hold on the board. `call(verb, input, session)`, `names` newest
   first. A thread holds one track, so a second one stays where it is and comes back in `stays`. The track goes
   last: a move cut short starts again from it and skips what has moved. */
export async function moveOver(call, owner, names) {
  const old = [...new Set(names)].filter((n) => typeof n === 'string' && n && n !== owner);
  if (!old.length) return { track: null, stays: [] };
  const [mine, ...theirs] = await Promise.all([owner, ...old].map((session) => call('renewLease', { session }, session)));
  let { track } = mine;
  const stays = [];
  for (const [i, { track: held, runs }] of theirs.entries()) {
    const was = old[i];
    if (held && track) { stays.push(held); continue; }
    const open = ({ worker, agentId, job, lives, repo, branch, startCommit, stateNote, tasks }) => call('openRun', { worker, agentId, job, lives, repo, branch,
      startCommit, stateNote, tasks: tasks.map((t) => t.key), takeOver: true, continues: was, note: WHY }, owner);
    for (const r of runs.filter((x) => x.worker === 'session')) await open(r);
    for (const r of runs.filter((x) => x.worker === 'agent')) {
      await call('endRun', { run: r.run, how: 'handed_on' }, was);
      /* the helper opens a T3 agent's run again, under the id the owner gives it */
      if (!/^t3-worker-/.test(r.agentId || '')) await open(r);
    }
    /* a question on no track is heard by the names on it alone */
    for (const snoozed of [false, true]) {
      for (const q of await call('list', { askedBy: was, snoozed }, owner)) if (q.askedByChat && !q.track) await call('subscribe', { id: q.id, session: owner }, owner);
    }
    if (!held) continue;
    await call('takeOver', { track: held, session: owner, continues: was, reason: WHY }, owner);
    track = held;
  }
  return { track, stays };
}

const jsonIn = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } };

/* What this PC keeps for the earlier names: lines not read yet, and answers the user has queued. */
async function carryFiles({ root, data }, owner, names) {
  const dir = join(root, 'inbox');
  let files = [];
  try { files = readdirSync(dir); } catch {}
  const boxes = files.filter((f) => names.some((n) => f === inboxName(n) + '.jsonl' || f.startsWith(inboxName(n) + '.processing-')));
  if (boxes.length) {
    await withLock(root, {}, () => {
      for (const f of boxes) {
        appendFileSync(inboxFile(root, owner), readFileSync(join(dir, f), 'utf8').trimEnd() + '\n');
        rmSync(join(dir, f), { force: true });
      }
    });
  }
  const file = data && join(data, 'queued-answers.json');
  const { sessions = {} } = file ? jsonIn(file) : {};
  const queued = names.filter((n) => sessions[n] && Array.isArray(sessions[n].answers));
  if (!queued.length) return;
  const answers = [owner, ...queued].flatMap((n) => (sessions[n] && sessions[n].answers) || []);
  for (const n of queued) delete sessions[n];
  sessions[owner] = { at: Date.now(), answers: answers.filter((a, i) => answers.findIndex((b) => b.id === a.id) === i) };
  writeAtomic(file, JSON.stringify({ sessions }, null, 2) + '\n');
}

/* A thread's saved names on this PC (lib/t3-connector.mjs), the hash its helper used among them. */
function savedNames(root, thread) {
  const { chats = [], seen = [] } = jsonIn(join(root, 'board', 't3-chats.json'));
  return [...[].concat(seen), ...[].concat(chats)].filter((r) => r && r.threadId === thread).flatMap((r) => [r.native, r.session]);
}

/* The move, once per process for each set of names. `self` is callerIn's answer. A board that does not answer leaves
   it for the next call, and never stops the one that asked. Answers the tracks left behind, to the first caller alone. */
const moves = new Map();
export async function settle(self, { root, data, call, log = () => {} }) {
  const names = [...new Set([...self.names, ...savedNames(root, self.thread)])].filter((n) => typeof n === 'string' && n && n !== self.session);
  const key = JSON.stringify([root, self.session, ...names]);
  if (moves.has(key)) { await moves.get(key); return []; }
  const run = moveOver(call, self.session, names).then(async ({ stays }) => { await carryFiles({ root, data }, self.session, names); return stays; });
  moves.set(key, run.catch((e) => { moves.delete(key); log('t3 owner: ' + ((e && e.message) || e)); }));
  return await run.catch(() => []);
}
