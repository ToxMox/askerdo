/* What a place's message says: the thread that asks first, then what it asks, then the track, the project,
   the app and the PC. Pure: the facts are read by events.mjs. */
import { flat } from './places.mjs';

/* An http or https board another device can reach: not this machine's loopback. */
export function reachableLink(url) {
  let u;
  try { u = new URL(String(url || '')); } catch { return ''; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  /* URL writes ::ffff:127.0.0.1 as ::ffff:7f00:1 */
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '::' || h === '0.0.0.0'
    || /^127\./.test(h) || /^::ffff:(127\.|7f[0-9a-f]{2}:|0:0$)/.test(h)) return '';
  return u.toString();
}

const DISCREET = {
  blocking: 'a question holds up work', open: 'a question is waiting', woken: 'a question is back',
  'needs-you': 'a thread waits on you', handoff: 'a handoff is ready', track: 'a parked track woke up',
  depth: 'a thread is nearly full', 'task-completed': 'a task is done', 'task-dropped': 'a task was dropped',
  'plan-closed': 'a workstream closed', closed: 'a question was settled', test: 'this place works',
};

const DOT = ' \u00B7 ';
const on = (f) => (f.app && f.pc ? f.app + ' on ' + f.pc : f.app || f.pc || '');

/* facts: { event, kind, id, key, lead, ask, thread, trackId, track, project, app, pc, blocking, link }.
   `id` is the record's, `key` a wait's own mark; `short` names it where a service crosses it out. */
export function messageOf(facts, { detail = 'full' } = {}) {
  const f = facts;
  const base = {
    event: f.event, kind: f.kind || 'info', id: f.id || '', ...(f.key ? { key: f.key } : {}),
    link: reachableLink(f.link), priority: f.blocking ? 'high' : 'normal', blocking: f.blocking === true,
  };
  const none = { thread: '', track: '', app: '', pc: '', project: '' };
  if (detail === 'discreet') {
    const what = 'AskerDo: ' + (DISCREET[f.event] || 'something changed');
    return { ...base, ...none, title: what, short: what, body: what, parts: { lead: '', ask: what, tail: [] } };
  }
  const title = flat(f.thread) || flat(f.track) || flat(f.project) || 'AskerDo';
  const tail = [];
  if (f.trackId) tail.push(f.track ? [f.trackId, flat(f.track)] : f.trackId);
  const where = [flat(f.project), on(f), f.id === f.trackId ? '' : f.id].filter(Boolean).join(DOT);
  if (where) tail.push(where);
  const parts = { lead: f.lead || '', ask: flat(f.ask), tail };
  const body = [[parts.lead && parts.ask ? parts.lead + ':' : parts.lead, parts.ask].filter(Boolean).join(' '),
    ...tail.map((l) => (Array.isArray(l) ? l.join(' ') : l))].filter(Boolean).join('\n');
  return {
    ...base, title, body, parts, short: [f.id, parts.ask].filter(Boolean).join(' ') || title,
    thread: flat(f.thread), track: [f.trackId, flat(f.track)].filter(Boolean).join(' '), app: f.app || '', pc: f.pc || '', project: flat(f.project),
  };
}
