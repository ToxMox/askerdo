/* The pause and the quiet hours, read on the clock of whoever sends: the board, or a PC that still
   sends by itself. Pure. */
import { DAY_RE, STAMP_RE, stampNow } from '../records.mjs';

/* A pause is no pause (''), this token for one with no end, or the stamp it lapses at. */
export const PAUSE_FOREVER = 'until-resume';

/* What the pause takes, in the order the menu and the page show them; '' resumes. */
export const PAUSE_TOKENS = Object.freeze(['hour', 'tomorrow', PAUSE_FOREVER, '']);

const MORNING_H = 7;

/* A day alone is its own local midnight, and one that is no day is null. */
function stampMs(s) {
  if (DAY_RE.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    const at = new Date(y, m - 1, d);
    return at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === d ? at.getTime() : null;
  }
  if (!STAMP_RE.test(s) || stampMs(s.slice(0, 10)) === null) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/* '', the token or a stamp that reads; anything else is ''. */
export function cleanPause(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return s === '' || s === PAUSE_FOREVER || stampMs(s) !== null ? s : '';
}

export const isTime = (v) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(v ?? ''));
const minutesOf = (v) => (isTime(v) ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3)) : null);

/* A window may wrap midnight; equal ends are off, since an always-on window looks broken. */
export function inQuietHours(at, from, to) {
  const a = minutesOf(from);
  const b = minutesOf(to);
  if (a === null || b === null || a === b) return false;
  const d = at instanceof Date ? at : new Date();
  const now = (d.getHours() * 60) + d.getMinutes();
  return a < b ? (now >= a && now < b) : (now >= a || now < b);
}

/* The first minute past `at` outside the window; stepped, so a clock change counts as it comes. */
export function quietEnds(at, from, to) {
  let ms = Math.floor(at.getTime() / 60000) * 60000;
  do ms += 60000; while (inQuietHours(new Date(ms), from, to));
  return ms;
}

/* When a pause ends by itself, 0 where only the user ends it. */
export const pauseEnds = (until) => stampMs(cleanPause(until)) || 0;

/* The sender's clock alone: a stamp a page computed is one it cannot check. 'tomorrow' is
   07:00 on the next day, even from 02:00. */
export function pauseUntil(now, token) {
  const t = String(token === undefined || token === null ? '' : token);
  if (t === '' || t === PAUSE_FOREVER) return t;
  const at = now instanceof Date ? now : new Date();
  if (!Number.isFinite(at.getTime())) return '';
  if (t === 'hour') return stampNow(new Date(at.getTime() + 3600000));
  if (t === 'tomorrow') {
    const d = new Date(at.getTime());
    d.setDate(d.getDate() + 1);
    d.setHours(MORNING_H, 0, 0, 0);
    return stampNow(d);
  }
  return '';
}

/* A lapsed stamp stops holding and is never rewritten. */
export function paused(now, until) {
  const v = cleanPause(until);
  if (v === '') return false;
  if (v === PAUSE_FOREVER) return true;
  return (now instanceof Date ? now : new Date()).getTime() < stampMs(v);
}

/* Built here once, since the tray has no clock of its own; further out than tomorrow still reads tomorrow. */
export function pauseLabel(now, until) {
  const v = cleanPause(until);
  if (!paused(now, v)) return '';
  if (v === PAUSE_FOREVER) return 'until I resume';
  const end = new Date(stampMs(v));
  const at = now instanceof Date ? now : new Date();
  const two = (n) => String(n).padStart(2, '0');
  return 'until ' + two(end.getHours()) + ':' + two(end.getMinutes()) + (end.toDateString() === at.toDateString() ? '' : ' tomorrow');
}
