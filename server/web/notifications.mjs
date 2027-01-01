/* The Notifications page's reads and writes: the notify verbs' view for the place the
   address opens, and one posted form as its verb call. The verbs alone validate. */
import { runVerb } from '../verbs/index.mjs';
import { UsageError } from '../verbs/labels.mjs';

/* The page's own address: which card is open, and which press of it waits for its second one. */
export const PATH = '/notifications';
const OPEN_RE = /^(?:popup|d-[0-9a-f]{1,16})$/;
const ASK_RE = /^(?:remove|key\.[A-Za-z]{1,40})$/;
export function pageQuery(params) {
  const edit = String(params.get('edit') || '');
  const ask = String(params.get('ask') || '');
  return OPEN_RE.test(edit) ? { edit, ask: ASK_RE.test(ask) ? ask : '' } : { edit: '', ask: '' };
}
export function pageHref({ edit = '', ask = '' } = {}) {
  return PATH + (edit ? '?edit=' + edit + (ask ? '&ask=' + ask : '') : '');
}

const actorOf = (device) => ({ pc: device, user: true });
export const notificationsView = (db, device) => runVerb(db, 'notifyView', {}, actorOf(device));

const has = (f, k) => typeof f[k] === 'string';
const isOn = (v) => v === 'on';
/* "<name>|on": a switch in a list of them, its name first */
function pairOf(v) {
  const at = String(v).lastIndexOf('|');
  return [String(v).slice(0, at), isOn(String(v).slice(at + 1))];
}

function setInput(f) {
  const input = {};
  if (has(f, 'on')) input.on = isOn(f.on);
  if (has(f, 'pause')) input.pause = f.pause === 'resume' ? '' : f.pause;
  const quiet = {};
  if (has(f, 'quietFrom')) quiet.from = f.quietFrom;
  if (has(f, 'quietTo')) quiet.to = f.quietTo;
  if (has(f, 'blockers')) quiet.blockers = isOn(f.blockers);
  if (Object.keys(quiet).length) input.quiet = quiet;
  const popup = {};
  if (has(f, 'popup')) popup.on = isOn(f.popup);
  if (has(f, 'pcOn')) { const [pc, on] = pairOf(f.pcOn); popup.pcs = { [pc]: { on } }; }
  if (has(f, 'pcSound')) { const [pc, sound] = pairOf(f.pcSound); popup.pcs = { [pc]: { sound } }; }
  const sounds = Object.entries(f).filter(([k]) => k.startsWith('sound.')).map(([k, v]) => [k.slice(6), v]);
  if (sounds.length) popup.sounds = Object.fromEntries(sounds);
  if (Object.keys(popup).length) input.popup = popup;
  if (has(f, 'tick')) {
    const [cell, on] = pairOf(f.tick);
    const at = cell.indexOf('|');
    input.ticks = { [cell.slice(0, at)]: { [cell.slice(at + 1)]: on } };
  }
  if (has(f, 'move')) input.move = f.move;
  return input;
}

/* One project or track in or out of a place's list, read from what the board holds now. */
function onlyWith(only, list, pair) {
  const [key, on] = pair;
  const now = { projects: [], tracks: [], ...only };
  return { ...now, [list]: on ? [...now[list], key] : now[list].filter((k) => k !== key) };
}

function placeInput(f, place) {
  const p = {};
  if (has(f, 'on')) p.on = isOn(f.on);
  if (has(f, 'wait')) p.wait = Number(f.wait);
  if (has(f, 'detail')) p.detail = f.detail;
  if (has(f, 'only')) p.only = f.only === 'all' ? null : { projects: [], tracks: [], ...place.only };
  if (has(f, 'project')) p.only = onlyWith(place.only, 'projects', pairOf(f.project));
  if (has(f, 'track') && f.track) p.only = onlyWith(place.only, 'tracks', pairOf(f.track));
  const quiet = {};
  if (has(f, 'quiet')) quiet.mode = f.quiet;
  if (has(f, 'quietFrom')) quiet.from = f.quietFrom;
  if (has(f, 'quietTo')) quiet.to = f.quietTo;
  if (Object.keys(quiet).length) p.quiet = quiet;
  if (has(f, 'name')) p.name = f.name;
  for (const [k, v] of Object.entries(f)) if (k.startsWith('field.')) p[k.slice(6)] = v.replace(/\r\n/g, '\n');
  return p;
}

/* One posted form as its verb call: { view } after it, and for a test what came of it. */
export async function notificationsWrite(db, what, f, device) {
  const actor = actorOf(device);
  const id = String(f.id || '');
  if (what === 'set') return { view: runVerb(db, 'notifySet', setInput(f), actor) };
  if (what === 'test') {
    const r = await runVerb(db, 'notifyTest', { id }, actor);
    return { view: notificationsView(db, device), tested: { id, ok: r.ok === true, why: r.why || '', pcs: r.pcs || [] } };
  }
  const place = notificationsView(db, device).places.find((p) => p.id === id);
  if (!place) throw new UsageError('that place is no longer on this board');
  if (what === 'key') return { view: runVerb(db, 'notifyKey', { id, keys: { [String(f.key || '')]: null } }, actor) };
  if (what === 'place') return { view: runVerb(db, 'notifyPlace', f.op === 'remove' ? { op: 'remove', id } : { op: 'set', id, place: placeInput(f, place) }, actor) };
  throw new UsageError('the Notifications page has no write named ' + what);
}
