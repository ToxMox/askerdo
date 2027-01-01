/* The notification settings: one row of JSON with a version the PCs compare. A key is never in it. */
import { tx } from '../db.mjs';
import { BOARD_EVENTS, DESTINATION_KINDS, EVENT_KEYS, SOUNDS, defaultEvents, kindOf, secretKeys } from './kinds.mjs';
import { flat, isObj } from './places.mjs';
import { PAUSE_TOKENS, inQuietHours, isTime, pauseLabel, pauseUntil, paused, quietEnds } from './when.mjs';
import { UsageError } from '../verbs/labels.mjs';
import { stampNow } from '../records.mjs';

const SENT_SHOWN = 50;

const fresh = () => ({
  on: true, pausedUntil: '', quiet: { from: '', to: '', blockers: false },
  popup: { on: true, events: defaultEvents(), sounds: {}, pcs: {} },
  places: [],
  /* what each PC said of itself, and which the user asked to move their own places here */
  pcs: {}, moves: [],
  /* the board's address as the PCs reach it, for the links in a message */
  address: '',
});

export function load(db) {
  const r = db.stmt('SELECT version, settings FROM notify_settings WHERE one = 1').get();
  const s = fresh();
  if (!r) return { version: 0, ...s };
  const v = JSON.parse(r.settings);
  return { version: r.version, ...s, ...v, quiet: { ...s.quiet, ...v.quiet }, popup: { ...s.popup, ...v.popup } };
}

/* change(s) edits the settings in place. `quiet`: a fact no page or PC waits for, so the version stays. */
export function update(db, change, { quiet = false } = {}) {
  return tx(db, () => {
    const s = load(db);
    change(s);
    const { version, ...rest } = s;
    const next = version + (quiet ? 0 : 1);
    db.stmt('INSERT INTO notify_settings (one, version, settings) VALUES (1, ?, ?) ON CONFLICT (one) DO UPDATE SET version = excluded.version, settings = excluded.settings')
      .run(next, JSON.stringify(rest));
    return { ...rest, version: next };
  });
}

/* '' | 'off' | 'paused': the first gate, which everything meets. */
export const heldNow = (s, now) => (!s.on ? 'off' : paused(now, s.pausedUntil) ? 'paused' : '');

/* When the quiet time this alert meets ends, in the page's window or a place's own; 0 where none runs. */
export function quietUntil(s, place, blocking, now) {
  const q = place && place.quiet && place.quiet.mode !== 'same' ? place.quiet : s.quiet;
  if (q.mode === 'none' || !inQuietHours(now, q.from, q.to)) return 0;
  return blocking && s.quiet.blockers ? 0 : quietEnds(now, q.from, q.to);
}

export const pcOn = (s, pc) => (s.popup.pcs[pc] || {}).on !== false;
export const pcSound = (s, pc) => (s.popup.pcs[pc] || {}).sound !== false;
export const soundOf = (s, event) => s.popup.sounds[event] || 'Default';

/* The PCs on the board: every live token's device; a board with no token at all knows only who reported. */
function livePcs(db, s) {
  const rows = db.stmt('SELECT device FROM tokens WHERE revoked IS NULL ORDER BY id').all().map((r) => r.device);
  return rows.length ? rows : Object.keys(s.pcs);
}

/* ---- what a PC says of itself ---- */

const text = (v, max) => Array.from(flat(typeof v === 'string' ? v : '')).slice(0, max).join('');

function cleanHere(here) {
  const places = Array.isArray(here.places) ? here.places.filter(isObj).slice(0, 12) : [];
  return {
    version: text(here.version, 40), popup: here.popup === true, mac: here.mac === true,
    places: places.map((p) => ({ name: text(p.name, 40), kind: kindOf(p.kind) ? p.kind : '', away: p.away === true })),
  };
}

/* The first PC's own switches become the board's; a row it has no word on keeps the board's default. */
function adopt(s, mine) {
  if (typeof mine.on === 'boolean') s.on = mine.on;
  if (isTime(mine.quietFrom) && isTime(mine.quietTo)) Object.assign(s.quiet, { from: mine.quietFrom, to: mine.quietTo });
  const rows = isObj(mine.categories) ? mine.categories : {};
  s.popup.events = EVENT_KEYS.filter((e) => (isObj(rows[e]) ? rows[e].show !== false : defaultEvents().includes(e)));
  for (const e of EVENT_KEYS) {
    const sound = isObj(rows[e]) ? rows[e].sound : '';
    if (sound === 'silent' || (SOUNDS.includes(sound) && sound !== 'Default')) s.popup.sounds[e] = sound;
  }
}

/* True when the board's settings changed with it. */
export function reportPc(db, pc, here) {
  if (!isObj(here)) throw new UsageError('here must be an object');
  const s = load(db);
  const mine = cleanHere(here);
  const first = s.version === 0 && isObj(here.settings);
  const moved = s.moves.includes(pc) && !mine.places.length;
  if (!first && !moved && JSON.stringify(s.pcs[pc]) === JSON.stringify(mine)) return false;
  update(db, (n) => {
    n.pcs[pc] = mine;
    if (moved) n.moves = n.moves.filter((x) => x !== pc);
    if (first) adopt(n, here.settings);
  }, { quiet: !first && !moved });
  return first || moved;
}

/* ---- the page's writes ---- */

const bool = (v, what) => { if (typeof v !== 'boolean') throw new UsageError(what + ' must be true or false'); return v; };
const obj = (v, what) => { if (!isObj(v)) throw new UsageError(what + ' must be an object'); return v; };
const event = (e) => { if (!EVENT_KEYS.includes(e)) throw new UsageError('an event is one of ' + EVENT_KEYS.join(', ')); return e; };
const keyed = (o) => Object.entries(o).filter(([, v]) => v !== undefined);

/* notifySet's patch, whole or not at all. */
export function applySet(db, input, now) {
  const has = (k) => input[k] !== undefined;
  return update(db, (s) => {
    if (has('on')) s.on = bool(input.on, 'on');
    if (has('pause')) {
      if (!PAUSE_TOKENS.includes(input.pause)) throw new UsageError("pause must be hour, tomorrow, until-resume or '' to resume");
      s.pausedUntil = pauseUntil(now, input.pause);
    }
    if (has('quiet')) {
      for (const [k, v] of keyed(obj(input.quiet, 'quiet'))) {
        if (k === 'blockers') s.quiet.blockers = bool(v, 'quiet.blockers');
        else if (k === 'from' || k === 'to') {
          if (v !== '' && !isTime(v)) throw new UsageError('quiet.' + k + ' must be empty or HH:MM');
          s.quiet[k] = v;
        } else throw new UsageError('quiet takes from, to and blockers');
      }
    }
    if (has('popup')) {
      const p = obj(input.popup, 'popup');
      if (p.on !== undefined) s.popup.on = bool(p.on, 'popup.on');
      const known = new Set([...Object.keys(s.pcs), ...livePcs(db, s)]);
      for (const [pc, v] of keyed(obj(p.pcs ?? {}, 'popup.pcs'))) {
        if (!known.has(pc)) throw new UsageError('popup.pcs names a PC that is not on this board');
        const was = { on: pcOn(s, pc), sound: pcSound(s, pc) };
        for (const [k, x] of keyed(obj(v, 'a PC'))) {
          if (k !== 'on' && k !== 'sound') throw new UsageError('a PC takes on and sound');
          was[k] = bool(x, k);
        }
        s.popup.pcs[pc] = was;
      }
      for (const [e, v] of keyed(obj(p.sounds ?? {}, 'popup.sounds'))) {
        if (v !== 'silent' && !SOUNDS.includes(v)) throw new UsageError('a sound is silent or one of ' + SOUNDS.join(', '));
        s.popup.sounds[event(e)] = v;
      }
    }
    if (has('ticks')) {
      for (const [id, cells] of keyed(obj(input.ticks, 'ticks'))) {
        const at = id === 'popup' ? s.popup : s.places.find((p) => p.id === id);
        if (!at) throw new UsageError('ticks names no place on this board');
        const on = new Set(at.events);
        for (const [e, v] of keyed(obj(cells, 'a place in ticks'))) { if (bool(v, 'a tick')) on.add(event(e)); else on.delete(event(e)); }
        at.events = EVENT_KEYS.filter((e) => on.has(e));
      }
    }
    if (has('move')) {
      if (!s.pcs[input.move] || !s.pcs[input.move].places.length) throw new UsageError('move names a PC with places of its own');
      if (!s.moves.includes(input.move)) s.moves.push(input.move);
    }
  });
}

/* ---- the view ---- */

/* What a place still needs before it can send: required keys that are missing or cannot be opened. */
export const needsOf = (place, keys) => kindOf(place.kind).fields
  .filter((f) => f.secret && ((f.required && !keys.state(place.id, f.key).set) || keys.state(place.id, f.key).again)).map((f) => f.key);

function placeView(p, keys) {
  const { events, failing, lastOk, ...shown } = p;
  return {
    ...shown, keys: Object.fromEntries(secretKeys(p.kind).map((k) => [k, keys.state(p.id, k)])),
    needs: needsOf(p, keys), failing: failing || null, lastOk: lastOk || '',
  };
}

const lastPart = (k) => String(k).split('/').filter(Boolean).pop() || String(k);

/* The projects and tracks a place can be held to: those with open work. */
function choicesOf(db) {
  const projects = new Map();
  const add = (name) => { if (typeof name === 'string' && name && !projects.has(name.toLowerCase())) projects.set(name.toLowerCase(), lastPart(name)); };
  for (const r of db.stmt("SELECT fields FROM records WHERE kind = 'workstream' AND status = 'open' ORDER BY id").all()) {
    const f = JSON.parse(r.fields);
    for (const n of [].concat((f.projectRepos && f.projectRepos.length ? f.projectRepos : f.projects) || [])) add(String(n).replace(/\\/g, '/').replace(/\/+$/, ''));
  }
  const tracks = db.stmt("SELECT key, label, title FROM records WHERE kind = 'track' AND status IN ('open', 'parked') ORDER BY id DESC").all()
    .map((r) => ({ key: r.key, id: r.label, name: r.title }));
  return { projects: [...projects].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name)), tracks };
}

function sentView(db) {
  return db.stmt("SELECT id, at, event, title, outs FROM notify_sent WHERE outs <> '[]' ORDER BY id DESC LIMIT ?").all(SENT_SHOWN).map((r) => ({
    id: r.id, at: stampNow(new Date(r.at)), event: r.event, title: r.title,
    to: JSON.parse(r.outs).map(({ id, name, how, why, said, after }) => ({ id, name, how, why: why || '', said: said || '', after: after || 0 })),
  }));
}

/* deps: keys, connected (the devices with a stream open), now. */
export function viewOf(db, { keys, connected, now }) {
  const s = load(db);
  const live = livePcs(db, s);
  const pcs = Object.keys(s.pcs).filter((pc) => live.includes(pc)).sort();
  const maps = new Set(db.stmt("SELECT name FROM meta WHERE name LIKE 'pc.map.%'").all().map((r) => r.name.slice(7)));
  let publicKey = '';
  let problem = keys.problem;
  try { publicKey = keys.publicKey; } catch (e) { problem = problem || e.message; }
  return {
    version: s.version, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, on: s.on,
    pause: { until: paused(now, s.pausedUntil) ? s.pausedUntil : '', label: pauseLabel(now, s.pausedUntil) },
    held: heldNow(s, now) || (inQuietHours(now, s.quiet.from, s.quiet.to) ? 'quiet' : ''),
    quiet: s.quiet,
    events: BOARD_EVENTS.map((e) => ({ ...e })),
    ticks: Object.fromEntries([['popup', s.popup.events], ...s.places.map((p) => [p.id, p.events])]),
    popup: {
      on: s.popup.on, sounds: Object.fromEntries(EVENT_KEYS.map((e) => [e, soundOf(s, e)])), soundNames: [...SOUNDS],
      pcs: pcs.map((pc) => ({
        pc, on: pcOn(s, pc), sound: pcSound(s, pc), connected: connected.has(pc), draws: s.pcs[pc].popup, mac: s.pcs[pc].mac,
        places: s.pcs[pc].places, moving: s.moves.includes(pc),
      })),
    },
    older: live.filter((pc) => !s.pcs[pc] && maps.has(pc)).sort(),
    places: s.places.map((p) => placeView(p, keys)),
    kinds: DESTINATION_KINDS.map((k) => ({ ...k, fields: k.fields.map((f) => ({ ...f })) })),
    choices: choicesOf(db),
    sealing: { publicKey, where: keys.where, weak: keys.weak, problem },
    sent: sentView(db),
  };
}
