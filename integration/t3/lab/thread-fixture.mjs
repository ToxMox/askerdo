// One synthetic T3 thread on an in-memory board, read as the panel reads it.
// T3's own rows are made up. No installed T3, helper, store or board is reached.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

export const home = mkdtempSync(join(tmpdir(), 'askerdo-one-owner-'));
for (const name of Object.keys(process.env))
  if (/^(ASKERDO_|CLAUDE|T3CODE_|CODEX_)/.test(name)) delete process.env[name];
const store = join(home, 'store'), pc = join(home, 'pc');
for (const dir of [join(store, '.claude', 'askerdo'), pc]) mkdirSync(dir, { recursive:true });
Object.assign(process.env, { HOME:pc, USERPROFILE:pc, ASKERDO_SANDBOX_HOME:store, ASKERDO_ROOT:join(store, '.claude', 'askerdo') });

export const { boardCall, startBoard } = await import('../../../lib/board-call.mjs');
const { companionBoard } = await import('../companion-replies.mjs');
const { sessionFor } = await import('../identity.mjs');

export const board = await startBoard();
export const env = { ...process.env, ASKERDO_BOARD_URL:board.url, ASKERDO_BOARD_TOKEN:board.token };
export const call = (name, input, actor) => boardCall(name, input, { ...actor, env, direct:true });
export const ws = await call('createRecord', { kind:'workstream', name:'Sample', description:'A sample' });
let made = 0;

// One T3 thread as T3 reports it, and what its shell carries.
export function thread(driver, id = `0000000${++made}-1111-4222-8333-444455556666`) {
  const t = { id, driver, native:'native-' + id.slice(0, 8), cwd:join(home, id), origin:board.url, providerSession:'s' };
  mkdirSync(t.cwd, { recursive:true });
  t.rows = () => ({
    thread:{ id, projectId:'proj', providerInstanceId:'one', activeProviderThreadId:t.leg ?? 'leg-' + t.driver,
      lineage:{ rootThreadId:id, parentThreadId:null, relationshipToParent:null },
      forkedFrom:null, worktreePath:null, deletedAt:null, archivedAt:null },
    providerThreads:[{ id:t.leg ?? 'leg-' + t.driver, driver:t.driver, providerInstanceId:'one', appThreadId:id, ownerNodeId:null,
      providerSessionId:t.providerSession, status:'active', nativeThreadRef:{ strength:'strong', driver:t.driver, nativeId:t.native } }],
    providerSessions:[{ id:t.providerSession, driver:t.driver, providerInstanceId:'one', cwd:t.cwd, status:'running' }],
  });
  t.env = () => ({ ...env, T3CODE_THREAD_ID:id, ...(t.driver === 'claudeAgent' && { CLAUDE_CODE_SESSION_ID:t.native }) });
  t.session = () => sessionFor({ board:companionBoard(t.origin), environmentId:'lab', projectId:'proj', threadId:id, cwd:t.cwd });
  return t;
}
export const newTrack = async () => (await call('newTrack', { workstream:ws.id, name:'Track ' + ++made })).id;
export const holder = async track => (await call('trackView', { track })).holder?.session;

// The panel's pickup, which writes the thread's name for itself.
export const takeByConnection = (t, track) => call('resumeTrack', { track, session:t.session() }, { session:t.session() });

// The thread's real reader and this PC's local server, as the panel reads them. `look()` is what the panel shows.
let server;
async function localServer() {
  const { createLocalBoard } = await import('../../../lib/local-board.mjs');
  const { createThreads } = await import('../../../lib/t3-thread.mjs');
  const lb = createLocalBoard({ url:board.url, token:board.token, stateDir:join(home, 'server'), inboxDir:join(home, 'server', 'inbox') });
  lb.start();
  while (!lb.status().loaded) await pause(10);
  return { lb, threads:createThreads({ board:() => lb, dir:join(home, 'threads'), own:() => ['lab'] }) };
}
export async function follow(t, { ownerParts, ...extra } = {}) {
  const { followThread } = await import('../board-session.mjs');
  const { lb, threads } = await (server ??= localServer());
  const stop = new AbortController(), directory = join(home, 'reader-' + t.id.replaceAll(':', '-')), r = { said:[], pairs:[], fault:undefined, host:undefined };
  mkdirSync(directory, { recursive:true });
  const read = async () => { if (r.fault) throw r.fault; return t.rows(); };
  r.over = followThread({ board:{ call:(verb, ...rest) => r.call ? r.call(verb, ...rest) : call(verb, ...rest), boardOrigin:t.origin, localServer:body => threads.heard(body) },
    selection:{ environmentId:'lab', threadId:t.id }, signal:stop.signal, directory, handoffDir:directory, read,
    readOwner:Object.assign(async () => ({ ...await read(), events:[], workers:[], idle:false }), ownerParts), log:line => r.said.push(line), onPaired:pair => r.pairs.push(pair),
    opened:host => { r.host = host; }, times:{ first:10, most:50, offline:50, calm:50, look:50 }, ...extra }).then(() => 'stopped', error => { r.ended = error; return 'ended'; });
  r.until = async (good, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await pause(20)) if (await good()) return true;
    return false;
  };
  // The reader's next pass, brought forward.
  r.pass = () => r.host?.refresh().catch(() => {});
  r.look = async () => { await lb.wait(lb.status().seq, 60); return threads.threadView({ thread:t.id, environment:'lab' }); };
  r.stop = () => { stop.abort(); return r.over; };
  return r;
}


export async function close() {
  await (await server)?.lb.stop();
  await board.close();
  board.db.close();
  rmSync(home, { recursive:true, force:true, maxRetries:5 });
}
