/* This PC's side of the board's own notifications: what it knows of the
   board's settings, what it hands to the board, and the move of its own places there. A board without the verbs
   answers 404, and then the PC sends by itself as before. Nothing here logs or keeps a key. */
import { readFileSync, rmSync } from 'node:fs';
import { keyEntry } from './notify-keys.mjs';
import { CATEGORY_KEYS } from './notify.mjs';
import { writeAtomic } from './store-io.mjs';
import { secretKeys } from '../server/notify/kinds.mjs';

const RETRY_MS = 15000;
const MOVE_AGAIN_MS = 10 * 60000;
/* a place's first delivery changes nothing a PC hears, so one waiting for it is looked at this often */
const LOOK_MS = 10 * 60000;
const WAIT_MS = 5000;
const TOLD_MAX = 200;

const trim = (u) => String(u || '').replace(/\/+$/, '');
const missing = (e) => !!e && e.status === 404;

/* The board's settings as the file beside this PC's own keeps them, for the time before the board answers and
   while it cannot be reached; null where the board named has none. */
export function keptBoard(file, board) {
  try {
    const k = JSON.parse(readFileSync(file, 'utf8'));
    return k && trim(k.board) === trim(board) && Array.isArray(k.events) ? k : null;
  } catch { return null; }
}

/* The minutes to add to a time in `zone` to read it on this PC's clock. */
function zoneShift(zone, now) {
  try {
    const wall = new Date(now.toLocaleString('en-US', { timeZone: zone }));
    return Math.round((now.getTime() - wall.getTime()) / 60000);
  } catch { return 0; }
}
function shifted(hhmm, minutes) {
  const m = /^(\d\d):(\d\d)$/.exec(hhmm || '');
  if (!m) return '';
  const t = (((Number(m[1]) * 60 + Number(m[2]) + minutes) % 1440) + 1440) % 1440;
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

/* deps: board, file; call(verb, input) as this PC; me() its device; here() its own report; own, its places
   ({ list, moved, back, drop }); remembered (rememberedIn); nameOf(session); draw(alert), gone(keys);
   say(title, where) one line in this PC's popup; changed(); log. */
export function createBoardNotify({ board, file, call, me, here, own, remembered, nameOf = async () => '', draw = () => {}, gone = () => {}, say = () => {}, changed = () => {}, log = () => {}, retryMs = RETRY_MS }) {
  let kept = keptBoard(file, board);
  let stopped = false;
  let busy = null;
  let again = false;
  let moving = null;
  let triedAt = 0;
  let timer = null;
  const names = new Map();
  const why = (e) => (e && e.message) || 'error';

  function keep(next) {
    const was = JSON.stringify(kept);
    kept = next;
    if (JSON.stringify(next) === was) return;
    try { if (next) writeAtomic(file, JSON.stringify(next, null, 2) + '\n', 0o600); else rmSync(file, { force: true }); } catch (e) { log('notifications: ' + file + ' was not written: ' + ((e && e.code) || 'error')); }
    changed();
  }

  function later(ms) {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(() => { sync(); }, ms);
    if (timer.unref) timer.unref();
  }

  const mine = (v) => v.popup.pcs.find((p) => p.pc === me()) || { on: true, sound: true, moving: false };
  function take(v) {
    const pc = mine(v);
    keep({
      board: trim(board), version: v.version, zone: v.zone, on: v.on, until: v.pause.until, quiet: { from: v.quiet.from, to: v.quiet.to },
      popup: v.popup.on && pc.on, sound: pc.sound, events: v.ticks.popup, sounds: v.popup.sounds, places: v.places.length,
      failing: v.places.filter((p) => p.failing).map((p) => ({ id: p.id, name: p.name, kind: p.kind, reason: p.failing.reason, at: p.failing.at })),
    });
    settleMoved(v);
    return pc;
  }

  /* A moved place leaves this PC once something reached it from the board, or the user removed it there. A board
     behind the version it moved at was set up again or restored, so the place is this PC's own once more. */
  function settleMoved(v) {
    for (const d of own.list().filter((x) => x.movedTo)) {
      const at = v.places.find((p) => p.id === d.movedTo.id);
      if (at ? at.lastOk && !at.failing && !at.needs.length : v.version >= d.movedTo.version) own.drop(d.id);
      else if (!at) own.back(d.id);
    }
  }

  async function once() {
    const first = !kept;
    let pc;
    try {
      /* the board may know this PC from before: moved to another address, or this file lost */
      const known = first && (await call('notifyView', {})).popup.pcs.some((p) => p.pc === me());
      let v = await call('notifyView', { here: here() });
      if (stopped) return;
      pc = take(v);
      /* a PC whose own notifications were off stays quiet on a board it joins that has them on */
      if (first && !known && v.on && here().settings.on === false) take(v = await call('notifySet', { popup: { pcs: { [me()]: { on: false } } } }));
    } catch (e) {
      if (stopped) return;
      if (missing(e)) { keep(null); return; }
      log('notifications: the board\'s settings were not read: ' + why(e));
      later(retryMs);
      return;
    }
    if (pc.moving) move();
    if (own.list().some((d) => d.movedTo)) later(LOOK_MS);
  }

  /* One read at a time; a change heard meanwhile is read after it. */
  function sync() {
    if (busy) { again = true; return busy; }
    busy = (async () => { do { again = false; await once(); } while (again && !stopped); })()
      .catch((e) => log('notifications: ' + why(e))).finally(() => { busy = null; });
    return busy;
  }

  /* The user's press on the page: each place with its keys sealed for the board. One that is there already comes
     back with its id, so a move cut short adds none twice. */
  function move() {
    if (moving || stopped || Date.now() - triedAt < MOVE_AGAIN_MS) return;
    const list = own.list().filter((d) => !d.movedTo);
    if (!list.length) return;
    moving = (async () => {
      let failed = '';
      for (const d of list) {
        let version = 0;
        const hand = async (name, input) => {
          const out = await call(name, name === 'notifyPlace' ? { ...input, events: d.events, moved: true } : input);
          version = out.version;
          return out;
        };
        const secret = secretKeys(d.kind);
        const { id, enabled, events, when, movedTo, ...rest } = d;
        const place = { ...Object.fromEntries(Object.entries(rest).filter(([k]) => !secret.includes(k))), on: enabled };
        try {
          const out = await keyEntry({ board, remembered, call: hand }).add({ place, keys: Object.fromEntries(secret.map((k) => [k, d[k]])) });
          own.moved(id, { id: out.id, version });
          log('notifications: ' + d.kind + ' ' + id + ' moved to the board as ' + out.id);
        } catch (e) {
          failed = e && e.changed ? 'the board\'s own key is not the one this PC knows: if that is right, say so on this PC\'s keys page' : why(e);
          log('notifications: ' + d.kind + ' ' + id + ' stays on this PC: ' + failed);
          if (e && e.changed) break;
        }
      }
      if (!failed) return;
      triedAt = Date.now();
      later(MOVE_AGAIN_MS);
      say('Some places were not moved to the board', failed);
    })().finally(() => { moving = null; sync(); });
  }

  async function tellName(session) {
    const name = await nameOf(session);
    if (!name || names.get(session) === name) return name;
    names.delete(session);
    names.set(session, name);
    if (names.size > TOLD_MAX) names.delete(names.keys().next().value);
    try { await call('threadName', { session, name }); } catch (e) { names.delete(session); if (!missing(e)) log('notifications: a session\'s name was not told: ' + why(e)); }
    return name;
  }

  return {
    /* the board tells this PC's popups what to draw */
    get on() { return !!kept; },
    /* one place on the board, and this PC's own send nothing more */
    get sendsItself() { return !kept || kept.places === 0; },
    get version() { return kept ? kept.version : 0; },
    sync,
    /* the stream opened: no row is read before the board's word, which a board that hangs does not hold up for long */
    opened() {
      triedAt = 0;
      let t;
      return Promise.race([sync(), new Promise((r) => { t = setTimeout(r, WAIT_MS); })]).finally(() => clearTimeout(t));
    },
    async frame(f) {
      if (!f || typeof f !== 'object') return;
      if (f.popup) return void await draw(f.popup);
      if (Array.isArray(f.gone)) return void gone(f.gone.filter((k) => typeof k === 'string'));
      if (!kept || f.version !== kept.version || (Array.isArray(f.moving) && f.moving.includes(me()) && !moving)) sync();
    },
    /* This PC's settings with the board's over them, in the shape of its own file. */
    over(s, now) {
      if (!kept) return s;
      const shift = zoneShift(kept.zone, now);
      return {
        ...s, enabled: kept.on, pausedUntil: kept.until, quietFrom: shifted(kept.quiet.from, shift), quietTo: shifted(kept.quiet.to, shift),
        categories: Object.fromEntries(CATEGORY_KEYS.map((k) => [k, { show: kept.popup && (k === 'collapse' || kept.events.includes(k)), sound: kept.sound ? kept.sounds[k] || 'Default' : 'silent' }])),
      };
    },
    /* whether popups may come up on this PC, which its tray then runs for */
    get popups() { return !!kept && kept.on && kept.popup; },
    async set(input) { take(await call('notifySet', input)); },
    /* A wait of a session here: the board's answer, or null where it could not be told. */
    async raise(input) {
      try {
        const thread = await nameOf(input.session).catch(() => '');
        return await call('raiseAlert', { ...input, ...(thread ? { thread } : {}) });
      } catch (e) { log('notifications: an alert was not told to the board: ' + why(e)); return null; }
    },
    async settle(input) {
      try { return await call('settleAlert', input); } catch (e) { log('notifications: a settled wait was not told to the board: ' + why(e)); return null; }
    },
    /* a live row of a session here: its name, where it is new */
    heard(session) { if (kept) tellName(session).catch(() => {}); },
    async stop() { stopped = true; clearTimeout(timer); await Promise.allSettled([busy, moving]); },
  };
}
