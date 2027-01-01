/* The board's notifications at work: activity rows and threads' waits become alerts, each met by the gates
   in order, sent to the places and drawn on the PCs. It runs after a write is stored and answers no
   verb, so a slow service delays nothing; nothing here throws into its caller. */
import { tx } from '../db.mjs';
import { kindOf, secretKeys } from './kinds.mjs';
import { openKeys } from './keys.mjs';
import { messageOf } from './message.mjs';
import { BURST_CAP, createSender } from './sender.mjs';
import { heldNow, load, needsOf, pcOn, pcSound, quietUntil, soundOf, update } from './settings.mjs';
import { TAKEN_BACK, factsOf, nameOfThread, popupOf, readRow, sessionOfSeed, stillTrue } from './events.mjs';
import { TITLE_MAX, isObj } from './places.mjs';
import { pauseEnds } from './when.mjs';

/* Rows landing together are one burst; a first alert waits this long for its thread's name. */
const BURST_MS = 250;
const NAME_MS = 2000;
const LATE_MS = 30 * 60000;
const LINES_MAX = 200;
/* a timer over a sleeping machine runs late, so a long wait is looked at again */
const LOOK_MS = 60000;
const GONE_MAX = 500;
const POPUP = 'popup';
/* news a stop caught in its burst, raised at the next start */
const UNTOLD = '';

const engines = new WeakMap();

/* The engine a board runs, or one with its keys in memory and nobody to draw for, where no server does. */
export const engineOf = (db) => engines.get(db) || createNotify({ db, keys: openKeys() });

/* deps: db, keys; pcs() the devices with a stream open; push(data, device) one `notify` frame, to every PC
   where no device is named; log; and the sender's seams (fetch, now, sleep, timeoutMs). */
export function createNotify({ db, keys, pcs = () => new Set(), push = () => {}, log = () => {}, burstMs = BURST_MS, nameMs = NAME_MS, ...seams }) {
  const now = seams.now || (() => new Date());
  let closed = false;
  let pending = [];
  /* when this board got its first place */
  let sendsFrom = 0;
  let flushTimer = null;
  let dueTimer = null;
  const gone = new Set();

  const quietly = (what, fn) => { try { return fn(); } catch (e) { log('notifications: ' + what + ' failed: ' + ((e && (e.code || e.name)) || 'error')); return undefined; } };
  const later = (fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); return t; };

  /* ---- the places as the sender reads them, and the lines of what came of each alert ---- */

  const placeOf = (s, id) => s.places.find((p) => p.id === id) || null;
  function withKeys(p) {
    if (!p || needsOf(p, keys).length) return null;
    const out = { ...p };
    for (const k of secretKeys(p.kind)) out[k] = keys.open(p.id, k) ?? (kindOf(p.kind).fields.find((f) => f.key === k).type === 'headers' ? {} : '');
    return out;
  }
  const setPlace = (id, patch, quiet) => quietly('a place\'s state', () => {
    if (!closed && placeOf(load(db), id)) update(db, (s) => Object.assign(placeOf(s, id), patch), { quiet });
  });

  const outsOf = (line) => { const r = db.stmt('SELECT outs FROM notify_sent WHERE id = ?').get(line); return r ? JSON.parse(r.outs) : null; };
  /* `out` null takes the place off the line */
  function setOut(line, id, out) {
    if (closed) return;
    quietly('the list', () => {
      const outs = outsOf(line);
      if (!outs) return;
      const at = outs.findIndex((o) => o.id === id);
      if (out === null) { if (at >= 0) outs.splice(at, 1); } else if (at >= 0) outs[at] = { ...outs[at], ...out }; else outs.push({ id, ...out });
      db.stmt('UPDATE notify_sent SET outs = ? WHERE id = ?').run(JSON.stringify(outs), line);
    });
  }
  function newLine(f, seed) {
    const title = Array.from(f.ask || f.track || f.thread || f.project || f.lead).slice(0, TITLE_MAX).join('');
    const id = Number(db.stmt("INSERT INTO notify_sent (at, event, subject, session, title, outs) VALUES (?, ?, ?, ?, ?, '[]')")
      .run(now().getTime(), f.event, seed.subject, f.session || null, title).lastInsertRowid);
    db.stmt('DELETE FROM notify_sent WHERE id <= ?').run(id - LINES_MAX);
    return id;
  }

  const sender = createSender({
    ...seams, now, log, word: 'notifications',
    store: {
      place: (id) => withKeys(placeOf(load(db), id)),
      failing: (id) => (placeOf(load(db), id) || {}).failing || null,
      fail(id, failing) { setPlace(id, { failing }); changed(); },
      passed(id, at, clears) {
        if (closed) return;
        const had = (placeOf(load(db), id) || {}).failing;
        setPlace(id, { lastOk: at, ...(clears ? { failing: null } : {}) }, !(clears && had));
        if (clears && had) changed();
      },
      sent(d, msg, handle, item) { if (item) item.handle = handle; },
    },
  });

  /* ---- what the PCs hear ---- */

  function changed() { if (!closed) quietly('telling the PCs', () => { const s = load(db); push({ version: s.version, moving: s.moves }); }); }

  /* the switched-on PCs that are there and can draw one; an older PC draws its own */
  function drawers(s) {
    const open = pcs();
    return Object.keys(s.pcs).filter((pc) => s.pcs[pc].popup && open.has(pc) && pcOn(s, pc));
  }
  const draw = (s, pc, alert, sound) => push({ popup: { ...alert, sound: pcSound(s, pc) ? sound : 'silent' } }, pc);

  /* ---- an alert through the gates ---- */

  /* a deleted key and one the board can no longer open are told apart */
  const lacks = (p) => (needsOf(p, keys).some((f) => keys.state(p.id, f).again) ? 'its key must be entered again' : 'it has no key yet');
  const passesOnly = (p, f) => !p.only || p.only.tracks.includes(f.trackKey) || f.projects.some((x) => p.only.projects.includes(x));

  /* null where this place was never asked for it, else what the gates say: send, wait (its minutes, or `until`
     what holds it ends), or not and why */
  function gates(s, p, f, seed) {
    const at = now();
    if (!p.on || !p.events.includes(f.event) || (p.id && !passesOnly(p, f))) return null;
    const quiet = quietUntil(s, p, f.blocking, at);
    const why = heldNow(s, at) || (quiet ? 'quiet' : '');
    if (why) {
      const until = !seed.dated ? 0 : why === 'quiet' ? quiet : why === 'paused' ? pauseEnds(s.pausedUntil) : 0;
      return until ? { how: 'waiting', why, until } : { how: 'not', why };
    }
    if (!p.id) return { how: 'send' };
    if (p.failing) return { how: 'not', why: 'failed', said: p.failing.reason };
    if (needsOf(p, keys).length) return { how: 'not', why: 'failed', said: lacks(p) };
    return p.wait && !seed.waited ? { how: 'waiting', after: p.wait } : { how: 'send' };
  }

  function hold(line, id, name, seed, { until, ...out }) {
    setOut(line, id, { name, after: 0, ...out, why: out.why || '' });
    db.stmt('INSERT INTO notify_due (place, subject, session, line, seed, due) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, seed.subject, sessionOfSeed(db, seed) || null, line, JSON.stringify(until ? seed : { ...seed, waited: true }), until || now().getTime() + out.after * 60000);
  }

  const linkOf = (s, f) => (s.address && f.card ? s.address + '/r/' + f.card : '');

  /* items: [{ f, seed, line, after }], one burst to one place */
  function send(s, p, items) {
    const settle = (it, r) => {
      if (r.again) setOut(it.line, p.id, null);
      else if (r.ok) setOut(it.line, p.id, { name: p.name, how: 'sent', why: '', said: '', after: it.after || 0, handle: it.handle || null, short: it.short });
      else setOut(it.line, p.id, { name: p.name, how: 'not', why: r.many ? 'many' : 'failed', said: r.error || '', after: it.after || 0 });
      /* settled while it was on its way: it is taken back as soon as it landed */
      if (r.ok && it.handle && !closed && TAKEN_BACK.includes(it.event) && (gone.has(it.mark) || !stillTrue(db, it.seed))) takeBack(it.mark);
    };
    const build = (it) => {
      const m = messageOf({ ...it.f, link: linkOf(s, it.f) }, p);
      it.short = m.short;
      /* a service that replaces by id must not clear the news of the answer with the question's own */
      return it.event === 'closed' && m.id ? { ...m, key: m.id + '-settled' } : m;
    };
    const burst = items.map((it) => ({ ...it, event: it.f.event, mark: it.seed.subject }));
    sender.offer(p, burst, build, (it, r) => quietly('the list', () => settle(it, r))).catch(() => {});
  }

  function popups(s, items) {
    const ready = drawers(s);
    const shown = items.length > BURST_CAP ? items.slice(0, BURST_CAP - 1) : items;
    const more = items.length - shown.length;
    for (const it of items) {
      const to = ready.filter((pc) => pc !== it.seed.notOn);
      if (shown.includes(it)) for (const pc of to) draw(s, pc, popupOf(it.f), soundOf(s, it.f.event));
      /* an older PC draws its own; nothing was meant to come up where every PC is switched off, or the one there is where it was pressed */
      if (!to.length && (ready.length || !Object.keys(s.pcs).some((pc) => s.pcs[pc].popup && pcOn(s, pc)))) { setOut(it.line, POPUP, null); continue; }
      setOut(it.line, POPUP, { name: 'Popup', ...(!to.length ? { how: 'not', why: 'nobody' } : shown.includes(it) ? { how: 'sent', why: '' } : { how: 'not', why: 'many' }) });
    }
    if (more) for (const pc of ready) draw(s, pc, { kind: 'info', title: more + ' more changes on the board', blocking: false }, 'Default');
  }

  /* `early`: heard before the board had a place, so the PCs sent those by themselves */
  function raise(seeds, early = new Set()) {
    const s = load(db);
    const drawn = [];
    const sends = new Map();
    tx(db, () => {
      for (const seed of seeds) {
        const f = factsOf(db, seed);
        if (!f || !stillTrue(db, seed)) continue;
        const asked = [s.popup, ...(early.has(seed) ? [] : s.places)].map((p) => [p, gates(s, p, f, seed)]).filter(([, g]) => g);
        if (!asked.length) continue;
        const line = newLine(f, seed);
        for (const [p, g] of asked) {
          if (g.how === 'send') {
            if (!p.id) drawn.push({ f, seed, line });
            else sends.set(p.id, [...(sends.get(p.id) || []), { f, seed, line }]);
            continue;
          }
          const name = p.id ? p.name : 'Popup';
          if (g.how === 'waiting') hold(line, p.id || POPUP, name, seed, g); else setOut(line, p.id || POPUP, { name, ...g });
        }
      }
    });
    popups(s, drawn);
    for (const [id, items] of sends) send(s, placeOf(s, id), items);
    armDue();
  }

  /* ---- what was told and is settled ---- */

  /* Waiting alerts of a subject are not sent, and what was sent is taken back; the lines it touched. */
  function takeBack(subject) {
    const touched = new Set();
    for (const d of db.stmt('SELECT id, place, line FROM notify_due WHERE subject = ?').all(subject)) {
      db.stmt('DELETE FROM notify_due WHERE id = ?').run(d.id);
      setOut(d.line, d.place, { how: 'not', why: 'settled' });
      touched.add(d.line);
    }
    const rows = db.stmt("SELECT id, event, outs FROM notify_sent WHERE subject = ? AND instr(outs, '\"handle\":\"') > 0").all(subject);
    for (const r of rows.filter((x) => TAKEN_BACK.includes(x.event))) {
      for (const o of JSON.parse(r.outs).filter((x) => x.handle)) {
        setOut(r.id, o.id, { handle: null });
        touched.add(r.id);
        const d = withKeys(placeOf(load(db), o.id));
        if (d) sender.take(d, { handle: o.handle, title: o.short }, 'a message').catch(() => {});
      }
    }
    return touched;
  }

  /* ---- alerts waiting for their minutes ---- */

  function dueNow() {
    const at = now().getTime();
    const rows = db.stmt('SELECT id, place, line, seed, due FROM notify_due WHERE due <= ? ORDER BY due, id').all(at);
    if (rows.length) {
      const s = load(db);
      const drawn = [];
      const cut = [];
      const sends = new Map();
      tx(db, () => {
        for (const d of rows) {
          db.stmt('DELETE FROM notify_due WHERE id = ?').run(d.id);
          if (d.place === UNTOLD) { if (at - d.due <= LATE_MS) cut.push(JSON.parse(d.seed)); continue; }
          const p = d.place === POPUP ? s.popup : placeOf(s, d.place);
          const seed = JSON.parse(d.seed);
          const f = p && factsOf(db, seed);
          if (!p) { setOut(d.line, d.place, null); continue; }
          if (!f || !stillTrue(db, seed)) { setOut(d.line, d.place, { how: 'not', why: 'settled' }); continue; }
          /* a question back on its day is still to be answered, however long the board was down */
          if (!seed.dated && at - d.due > LATE_MS) { setOut(d.line, d.place, { how: 'not', why: 'late' }); continue; }
          const g = gates(s, p, f, seed);
          if (!g) setOut(d.line, d.place, { how: 'not', why: 'off' });
          else if (g.how === 'not') setOut(d.line, d.place, g);
          else if (g.how === 'waiting') hold(d.line, d.place, p.id ? p.name : 'Popup', seed, g);
          else if (!p.id) drawn.push({ f, seed, line: d.line });
          else sends.set(p.id, [...(sends.get(p.id) || []), { f, seed, line: d.line, after: (outsOf(d.line) || []).find((o) => o.id === p.id)?.after || p.wait }]);
        }
      });
      popups(s, drawn);
      for (const [id, items] of sends) send(s, placeOf(s, id), items);
      if (cut.length) raise(cut);
    }
    armDue();
  }
  function armDue() {
    clearTimeout(dueTimer);
    if (closed) return;
    const r = db.stmt('SELECT min(due) AS due FROM notify_due').get();
    if (r.due !== null) dueTimer = later(() => quietly('a waiting alert', dueNow), Math.min(LOOK_MS, Math.max(0, r.due - now().getTime())));
  }

  /* ---- the burst ---- */

  /* a thread's first alert waits for its name where the PC that runs it will tell one */
  function unnamed(seed) {
    const session = sessionOfSeed(db, seed);
    if (!session || nameOfThread(db, session)) return false;
    const pc = factsOf(db, seed)?.pc;
    return !!pc && !!load(db).pcs[pc];
  }

  function flush() {
    flushTimer = null;
    const at = Date.now();
    const go = [];
    const hold = [];
    /* those heard with the one whose time is up go with it, or a burst would come one by one */
    for (const x of pending) (at - x.at < nameMs - burstMs && unnamed(x.seed) ? hold : go).push(x);
    pending = hold;
    if (hold.length) flushTimer = later(tick, Math.max(1, Math.min(...hold.map((x) => x.at)) + nameMs - at));
    if (go.length) raise(go.map((x) => x.seed), new Set(go.filter((x) => x.at < sendsFrom).map((x) => x.seed)));
  }
  const tick = () => { if (!closed) quietly('an alert', flush); };
  function hear(seed) {
    pending.push({ seed, at: Date.now() });
    if (!flushTimer) flushTimer = later(tick, burstMs);
  }

  const self = {
    keys,
    now,
    pcs,
    changed,
    /* the activity rows just stored */
    rows(rows) {
      quietly('reading what changed', () => {
        for (const r of rows) {
          const { settled, seed } = readRow(r);
          if (settled) { pending = pending.filter((x) => x.seed.subject !== settled || x.seed.event === 'closed'); takeBack(settled); }
          if (seed) hear(seed);
        }
      });
    },
    /* A thread's wait, once: a key told before, or settled before it got here, is not news. */
    raise(seed) {
      if (gone.has(seed.subject) || pending.some((x) => x.seed.subject === seed.subject) || db.stmt('SELECT 1 FROM notify_sent WHERE subject = ? LIMIT 1').get(seed.subject)) return;
      hear(seed);
    },
    /* One wait of a thread, or all of them: how many were settled. */
    settle({ session, key }) {
      const mine = new Set(key ? ['wait:' + key] : []);
      if (!key) {
        for (const x of pending) if (x.seed.key && x.seed.session === session) mine.add(x.seed.subject);
        for (const r of db.stmt("SELECT DISTINCT subject FROM notify_sent WHERE session = ? AND subject LIKE 'wait:%'").all(session)) if (!gone.has(r.subject)) mine.add(r.subject);
      }
      let n = 0;
      for (const subject of mine) {
        const held = pending.some((x) => x.seed.subject === subject);
        pending = pending.filter((x) => x.seed.subject !== subject);
        gone.add(subject);
        if (gone.size > GONE_MAX) gone.delete(gone.values().next().value);
        if (takeBack(subject).size || held) n += 1;
      }
      if (mine.size) push({ gone: [...mine].map((x) => x.slice(5)) });
      return n;
    },
    firstPlace() { sendsFrom = Date.now(); },
    named() { if (pending.length && flushTimer) { clearTimeout(flushTimer); flushTimer = later(tick, burstMs); } },
    /* the board's address as a PC reaches it, for a message's link */
    address(url) {
      quietly('the address', () => { if (url && load(db).address !== url) update(db, (s) => { s.address = url; }, { quiet: true }); });
    },
    async test(id) {
      const p = placeOf(load(db), id);
      if (!p) return { ok: false, why: 'there is no such place on this board' };
      const d = withKeys(p);
      if (!d) return { ok: false, why: lacks(p) };
      const f = { event: 'test', lead: '', ask: 'This place works.', project: 'AskerDo' };
      const r = await sender.test(d, messageOf(f, p));
      return r.ok ? { ok: true } : { ok: false, why: r.error };
    },
    testPopup(pc) {
      const s = load(db);
      const open = pcs();
      const to = pc ? [pc].filter((x) => open.has(x) && s.pcs[x] && s.pcs[x].popup) : drawers(s);
      for (const x of to) draw(s, x, { kind: 'info', title: 'This is how a notification looks', blocking: false, whereNames: { thread: 'AskerDo', pc: x } }, soundOf(s, 'blocking'));
      return to.length ? { ok: true, pcs: to } : { ok: false, why: 'no PC that shows popups is connected', pcs: [] };
    },
    close() {
      quietly('the stop', () => {
        for (const { seed } of pending) db.stmt('INSERT INTO notify_due (place, subject, session, line, seed, due) VALUES (?, ?, ?, 0, ?, ?)').run(UNTOLD, seed.subject, sessionOfSeed(db, seed) || null, JSON.stringify(seed), now().getTime());
      });
      pending = [];
      closed = true;
      clearTimeout(flushTimer);
      clearTimeout(dueTimer);
      engines.delete(db);
    },
  };
  engines.set(db, self);

  quietly('the start', () => {
    if (!isObj(load(db).popup)) return;
    /* one the last stop cut off on its way is neither sent nor waiting */
    for (const r of db.stmt("SELECT id, outs FROM notify_sent WHERE instr(outs, '\"waiting\"') > 0").all()) {
      for (const o of JSON.parse(r.outs).filter((x) => x.how === 'waiting')) {
        if (!db.stmt('SELECT 1 FROM notify_due WHERE line = ? AND place = ?').get(r.id, o.id)) setOut(r.id, o.id, { how: 'not', why: 'late' });
      }
    }
    armDue();
  });
  return self;
}
