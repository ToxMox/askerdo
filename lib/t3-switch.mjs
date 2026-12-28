/* What a T3 chat can pick up, and how it leaves the track it holds first (docs/t3/switch-track.md).
   The local server's connector is the caller. `board(verb, input, actor)` reaches the board. */
import { dataDir } from './node-helpers.mjs';
import { SHELL, maskSecrets } from './mod-core.mjs';
import { checkoutOfLater, normDir, repoOf } from './project-id.mjs';
import { wordsFor } from '../integration/t3/system-words.mjs';
import { isOwner } from './t3-owner.mjs';

const sys = wordsFor(process.platform);

const TRACK = /^TR-[1-9]\d*$/;
/* An agent whose runs went quiet this long ago has died and holds up nothing. */
const HEARD = 10 * 60000;
const LISTED = 20;

const list = (v) => (Array.isArray(v) ? v : []);
const flat = (v, max = 200) => { const s = maskSecrets(String(v ?? '')).replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 3) + '...' : s; };
const quoted = (v) => '"' + flat(v) + '"';
export const refusal = (why) => Object.assign(new Error(why), { reason: 'refused' });
const isRefusal = (e) => Number(e && e.status) >= 400 && Number(e.status) < 500;

/* The open workstreams and tracks of the project `cwd` is in. */
export async function projectTracks(board, cwd) {
  if (typeof cwd !== 'string' || !cwd) throw refusal('AskerDo cannot tell which project this thread is in. Name the track by its number, such as TR-12.');
  const folder = await checkoutOfLater(cwd);
  const names = new Set([repoOf(cwd), normDir(folder)].filter(Boolean));
  const [work, open, shelf] = [await board('listWork', { kind: 'workstream' }), await board('listTracks', { open: true }), await board('shelf', {})];
  const workstreams = work.filter((w) => [...list(w.projectRepos), ...list(w.projects).map(normDir)].some((n) => names.has(n)))
    .map((w) => ({ id: w.id, name: flat(w.name) }));
  const nameOf = new Map(workstreams.map((w) => [w.id, w.name]));
  const shelved = new Map(shelf.rows.map((t) => [t.key, t]));
  const seen = new Set(open.tracks.map((t) => t.key));
  const rows = [...open.tracks, ...shelf.rows.filter((t) => !seen.has(t.key)).map((t) => ({ ...t, id: t.track }))].filter((t) => nameOf.has(t.workstream));
  return { workstreams, tracks: rows.map((t) => {
    const s = shelved.get(t.key) || {};
    return { id: t.id, key: t.key, name: flat(t.name), workstream: t.workstream, workstreamName: nameOf.get(t.workstream), state: t.state,
      parked: t.state === 'parked' || s.woken === true, goal: flat(s.goal), focus: flat(s.focus), parkReason: flat(s.parkReason) };
  }) };
}

const words = (text) => String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const FILLER = new Set(['the', 'a', 'an', 'on', 'to', 'of', 'for', 'and', 'track', 'work', 'next']);

/* The tracks the user's words fit. `sure` when every word fits, so one hit may be taken without asking. */
export function findTracks(tracks, text) {
  const id = String(text).trim().toUpperCase();
  if (TRACK.test(id)) return { fits: tracks.filter((t) => t.id === id), sure: true };
  const all = words(text);
  const asked = all.some((w) => !FILLER.has(w)) ? all.filter((w) => !FILLER.has(w)) : all;
  if (!asked.length) return { fits: [], sure: false };
  const said = (t, wide) => words(wide ? [t.name, t.goal, t.focus].join(' ') : t.name);
  const has = (own, w) => own.some((o) => o.startsWith(w));
  const tiers = [
    (t) => words(t.name).join(' ') === all.join(' '),
    (t) => asked.every((w) => has(said(t), w)),
    (t) => asked.every((w) => has(said(t, true), w)),
  ];
  for (const fit of tiers) {
    const fits = tracks.filter(fit);
    if (fits.length) return { fits, sure: true };
  }
  return { fits: tracks.filter((t) => asked.some((w) => has(said(t), w))), sure: false };
}

const line = (t) => '- ' + t.id + ' ' + t.name + ' (' + t.workstreamName + ')'
  + (t.state === 'parked' ? ', parked' + (t.parkReason ? ': ' + quoted(t.parkReason) : '') : t.focus ? ', next: ' + quoted(t.focus) : t.state === 'new' ? ', not started' : '');

/* `own`: the track this chat holds */
export function tracksText(tracks, own) {
  const group = (title, rows) => (rows.length ? ['', title, ...rows.slice(0, LISTED).map(line), ...(rows.length > LISTED ? ['- and ' + (rows.length - LISTED) + ' more on the board'] : [])] : []);
  const rest = tracks.filter((t) => t.id !== own);
  const mine = tracks.find((t) => t.id === own);
  return [...(mine ? group('This thread holds:', [mine]) : []),
    ...group('Ready to pick up:', rest.filter((t) => t.state === 'new' || t.state === 'waiting')),
    ...group('Parked, picked up only when the user asks for that work:', rest.filter((t) => t.state === 'parked')),
    ...group('Held by another session, so not available:', rest.filter((t) => t.state === 'active'))].slice(1).join('\n');
}

const minutes = (at, now) => Math.max(0, Math.round((now - Date.parse(at)) / 60000));
function heldText(id, holder) {
  const t3 = isOwner(holder.session);
  const ago = holder.seen ? minutes(holder.seen, Date.now()) : NaN;
  return id + ' is held by another ' + (t3 ? 'T3 thread' : 'session') + (holder.pc ? ' on ' + flat(holder.pc, 64) : '')
    + (Number.isFinite(ago) ? ', last heard ' + (ago < 1 ? 'just now' : ago < 120 ? ago + ' minutes ago' : Math.round(ago / 60) + ' hours ago') : '')
    + '. AskerDo never takes it from there. The user can hand it off there, or, if that one is gone, have it taken over with askerdo resume ' + id + ' --take-over (in Claude Code, /askerdo resume).';
}

/* The track as it stands and the handoff to start from, or the reason this chat cannot take it.
   Read before the chat leaves the track it holds, so a pickup bound to fail costs it nothing. */
export async function openTarget({ board, track, session, cwd, reopen }) {
  let view;
  try { view = await board('trackView', { track }); } catch (e) { throw isRefusal(e) ? refusal(flat(e.message, 400)) : e; }
  if (view.holder) {
    if (view.holder.session === session) return { view, handoff: null, held: true };
    throw refusal(heldText(track, view.holder));
  }
  /* the user's own press right after Finish, taken as askerdo resume takes it */
  if (reopen && view.state === 'done') return { view, handoff: null };
  if (!['new', 'waiting', 'parked'].includes(view.state)) throw refusal(track + ' is ' + (view.state === 'done' ? 'finished' : view.state) + ', so no thread can take it.');
  if (view.state === 'new') return { view, handoff: null };
  const handoff = (await board('trackKickoff', { track })).handoff || null;
  if (!handoff) return { view, handoff };
  let pcs;
  const pcMap = () => (pcs ??= board('pcMap', {}));
  if (handoff.nextPc) {
    const here = await pcMap().then((m) => m.pc, () => null);
    if (!here || here.toLowerCase() !== handoff.nextPc.toLowerCase()) throw refusal('The handoff on ' + track + ' names ' + flat(handoff.nextPc, 64) + ' as the ' + sys.other + ' to continue on. Pick it up there.');
  }
  if (cwd) {
    /* loaded here: a server start never needs the integration's code */
    const { inspectCheckout, pickupHere } = await import('../integration/t3/handoff-checkout.mjs');
    const { stop, differs, checkedEdits } = await pickupHere(handoff, await inspectCheckout({ cwd }), { directory: dataDir(), pcMap });
    if (stop) throw refusal(stop.advice);
    return { view, handoff: { ...handoff, differs, checkedEdits } };
  }
  return { view, handoff };
}

/* The agents of a session still at work, by name. */
export async function agentsOf(board, session) {
  const agents = new Map();
  for (const r of (await board('sessionRuns', { session })).runs) {
    if (r.worker === 'session' || r.ended || Date.now() - Date.parse(r.heard || r.started) > HEARD) continue;
    agents.set(r.run ?? r.id, flat(r.job || 'an agent', 80) + (list(r.tasks).length ? ' (' + r.tasks.map((t) => t.id).join(', ') + ')' : ''));
  }
  return [...agents.values()];
}

/* What the chat would leave behind on the track it holds: agents at work, files not committed. Null when it no longer holds it. */
export async function standing({ board, track, session, cwd }) {
  const view = await board('trackView', { track, leaseSequence: true });
  if (!view.holder || view.holder.session !== session) return null;
  const agents = await agentsOf(board, session);
  const { changedFiles, inspectCheckout } = await import('../integration/t3/handoff-checkout.mjs');
  const { repo } = cwd ? await inspectCheckout({ cwd }) : {};
  return { id: view.id, name: flat(view.name), view, session, repo: repo ?? (cwd && { path: cwd, ok: false }), agents, files: repo && !repo.ok ? await changedFiles(cwd) : [] };
}

const some = (rows, max = 5) => rows.slice(0, max).join(', ') + (rows.length > max ? ' and ' + (rows.length - max) + ' more' : '');
/* Why the chat cannot let go of its track now, in words that name what is in the way. */
export function inTheWay(st) {
  if (st.agents.length) return st.agents.length + (st.agents.length === 1 ? ' agent is' : ' agents are') + ' still working on ' + st.id + ': ' + some(st.agents) + '. Wait for them or stop them first.';
  return st.repo ? '' : 'T3 names no folder for this thread, so ' + st.id + ' cannot be handed off or parked from here.';
}

/* Work that stays in the folder is named, never a reason to keep the track. */
export const leftHere = (st) => (st.files.length ? 'Not committed, so only in this folder: ' + some(st.files) + '.' : '');

/* What was said of the track the chat leaves. With nothing said it is parked, and a missing or wrong part is filled in by leaveTrack. */
const HOW = ['handoff', 'park', 'keep'];
export function leaveOf(leave) {
  const said = leave && typeof leave === 'object' ? leave : {};
  return { how: HOW.includes(said.how) ? said.how : 'park', ...Object.fromEntries(['focus', 'state', 'whereWeWere', 'reason'].flatMap((k) => (typeof said[k] === 'string' && said[k].trim() ? [[k, said[k].trim()]] : []))) };
}

/* Where the track stood, for a chat that wrote nothing of it. */
function noteOf(st) {
  const rows = (is) => list(st.view.tasks).filter((t) => t.word?.is === is).map((t) => t.id + ' ' + flat(t.name) + (t.progress?.text ? ' (' + flat(t.progress.text, 40) + ' steps done)' : ''));
  const running = rows('running'), ready = rows('ready');
  return { focus: 'Continue ' + (running[0] || ready[0] || st.name || st.id),
    state: ['AskerDo wrote this note as the thread went to other work.', running.length && 'In hand: ' + some(running) + '.', ready.length && 'Ready: ' + some(ready) + '.',
      !running.length && !ready.length && 'No task was in hand or ready.', leftHere(st)].filter(Boolean).join(' ') };
}

/* Writes the handoff that lets the track go. The board releases the lease in the same write, or writes nothing. */
export async function leaveTrack({ board, st, leave, to }) {
  const parks = leave.how === 'park';
  const note = noteOf(st);
  const payload = { track: st.view.key, session: st.session, status: parks ? 'parked' : 'waiting', focus: leave.focus || note.focus, state: leave.state || note.state, verify: [{ ...st.repo, ...(st.files.length && { problems: ['not committed: ' + some(st.files)] }) }],
    ...(leave.whereWeWere && { whereWeWere: leave.whereWeWere }), ...(parks && { parkReason: leave.reason || 'Set aside to work on ' + to + ', as the user asked' }) };
  try {
    const r = await board('leasedWrite', { operation: 'writeHandoffWithReceipt', track: st.view.key, since: st.view.holder.since, leaseSeq: st.view.leaseSeq,
      expectedQuestions: [], payload }, { session: st.session });
    return r.id;
  } catch (e) {
    /* the board's own words name the field; anything else leaves the write unknown */
    if (isRefusal(e)) throw refusal(st.id + ' stays with this thread: ' + flat(e.message, 600));
    const now = await board('trackView', { track: st.view.key }).catch(() => null);
    if (now && !now.holder) return st.id;
    throw refusal('AskerDo could not confirm that ' + st.id + ' was ' + (parks ? 'parked' : 'handed off') + '. Check it on the board before trying again.');
  }
}

/* Takes a free track for the thread. The board resumes that exact handoff or refuses; the holder it then names decides. */
export async function takeTrack({ board, view, handoff, session }) {
  const parked = view.state === 'parked' || view.woken === true;
  /* with no folder to compare, the reference is echoed as the board gave it */
  const checkedEdits = handoff && (handoff.checkedEdits ?? handoff.verify?.find((v) => v.editSnapshot)?.editSnapshot);
  const input = handoff ? { operation: parked ? 'resumeParkedWithReceipt' : 'resumeTrackWithReceipt', handoffKey: handoff.key, expectedVerify: handoff.verify,
    ...(checkedEdits && { checkedEdits }) } : { operation: 'startTrack' };
  let failure;
  /* the exact write is for a successor; the thread that let the track go, or one left with no handoff, is taken the plain way */
  try {
    if (handoff ? handoff.fromSession === session : view.state !== 'new') await board('resumeTrack', { track: view.key, session }, { session });
    else await board('leasedWrite', { ...input, track: view.key, payload: { track: view.key, session } }, { session });
  } catch (e) { failure = e; }
  const now = await board('trackView', { track: view.key, leaseSequence: true });
  if (now.holder?.session !== session) throw isRefusal(failure) ? refusal(flat(failure.message, 400)) : failure ?? refusal('The pickup of ' + view.id + ' is not confirmed.');
  return now;
}

/* The workstream a new track belongs to: the one named, or the project's only one. */
export function workstreamFor(workstreams, named, own) {
  const said = String(named || '').trim();
  if (said) {
    const hits = workstreams.filter((w) => w.id.toLowerCase() === said.toLowerCase());
    const byName = hits.length ? hits : findTracks(workstreams.map((w) => ({ ...w, goal: '', focus: '' })), said).fits;
    if (byName.length === 1) return byName[0];
    throw refusal('No single workstream of this project fits ' + quoted(said) + '. It has:\n' + workstreams.map((w) => '- ' + w.id + ' ' + w.name).join('\n'));
  }
  if (workstreams.length === 1) return workstreams[0];
  if (!workstreams.length) throw refusal('This project has no open workstream on the board, so a track has nowhere to go. Offer the user to create its first one (' + SHELL + ' ws create), then start the track.');
  throw refusal('Nothing was created. This project has several workstreams. Repeat the call with --in and the id of the workstream the work belongs to, and ask the user when two fit:\n'
    + workstreams.map((w) => '- ' + w.id + ' ' + w.name + (own && own.workstream === w.id ? ' (this thread\'s track is in it)' : '')).join('\n'));
}

/* What the panel writes when nobody wrote a reason or a next step (integration/t3/ui/panelNote.ts). */
const STOCK = /^(?:Set aside from the panel, with no reason written|Decide what comes next on TR-\d+)\.$/;

/* What the chat starts from, once per pickup: the handoff whole, or a new track's goal and first tasks. */
export function startText(view, handoff) {
  const h = Object.fromEntries(Object.entries(handoff || {}).filter(([, v]) => typeof v !== 'string' || !STOCK.test(v.trim())));
  const text = (v) => maskSecrets(String(v ?? '')).trim();
  const lines = (title, rows) => (rows.length ? ['', title, ...rows.map((r) => '- ' + r)] : []);
  const ready = list(view.tasks).filter((t) => t.word?.is === 'ready');
  return ['This thread holds ' + view.id + ' ' + flat(view.name) + '. ' + (handoff ? 'Start from its handoff ' + h.id + ':' : 'It has no handoff to read, so start from its goal and tasks.'),
    ...(h.differs ? ['', h.differs] : []),
    ...(view.goal ? ['', 'Goal: ' + text(view.goal)] : []), ...(h.focus ? ['', 'Next: ' + text(h.focus)] : []), ...(h.parkReason ? ['', 'It was parked because: ' + text(h.parkReason)] : []),
    ...(h.state ? ['', 'Where it stands:', text(h.state)] : []), ...(h.whereWeWere ? ['', 'What the last session said:', text(h.whereWeWere)] : []),
    ...lines('Waiting on the user:', list(h.waitingOnUser).map((w) => text(w?.text ?? w))),
    ...lines('Rulings it carries:', list(h.rulings).map((r) => text(r?.text ? (r.id ? r.id + ': ' : '') + r.text : r))),
    ...lines('Tasks to take next:', ready.slice(0, 10).map((t) => t.id + ' ' + flat(t.name)))].join('\n');
}
