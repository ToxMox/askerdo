/* What a place may hold: the checks the board and a PC that still sends by itself share, and the board's
   own shape of one. A refusal names the field, never what was typed in it. */
import { DESTINATION_KINDS, EVENT_KEYS, defaultEvents, kindOf, secretKeys } from './kinds.mjs';
import { isTime } from './when.mjs';

const URL_MAX = 2048;
const BODY_MAX = 4096;
const HEADERS_MAX = 10;
export const NAME_MAX = 40;
/* how much of an alert's title the list keeps, which a scrub counts on */
export const TITLE_MAX = 200;
export const PLACES_MAX = 12;
export const WAITS = Object.freeze([0, 2, 5, 15]);
const ONLY_MAX = 200;

export const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const flat = (s) => String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim();
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* `shown`: a field a page shows, which must carry no sign-in */
function httpUrl(v, shown) {
  if (typeof v !== 'string' || !v || v.length > URL_MAX) return false;
  try {
    const u = new URL(v);
    if (shown && (u.username || u.password)) return false;
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch { return false; }
}

const NO_BREAK = /^[^\r\n]*$/;

function checkText(kind, key, v) {
  switch (kind + '.' + key) {
    case 'pushover.token': case 'pushover.user':
      return /^[A-Za-z0-9]{1,64}$/.test(v) ? '' : key + ' must be letters and digits';
    case 'pushover.device':
      return /^[A-Za-z0-9_,-]{0,100}$/.test(v) ? '' : 'device must be a device name';
    case 'pushover.blockers':
      return ['normal', 'high', 'emergency'].includes(v) ? '' : 'blockers must be normal, high or emergency';
    case 'ntfy.server':
      if (httpUrl(v) && !httpUrl(v, true)) return 'server must not hold a user name or password: use the access token for a protected topic';
      return httpUrl(v) ? '' : 'server must be an http or https URL';
    case 'ntfy.topic':
      return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? '' : 'topic must be 1 to 64 letters, digits, - or _';
    case 'ntfy.token':
      return /^[\x21-\x7e]{0,200}$/.test(v) ? '' : 'token must be printable with no spaces';
    case 'slack.url': case 'discord.url': case 'webhook.url':
      return httpUrl(v) ? '' : 'url must be an http or https URL of at most ' + URL_MAX + ' characters';
    case 'discord.mention':
      return /^\d{0,25}$/.test(v) ? '' : 'mention must be a Discord user id (digits)';
    case 'webhook.contentType':
      return v.length <= 100 && NO_BREAK.test(v) ? '' : 'contentType must be one line';
    case 'webhook.body':
      return v.length <= BODY_MAX ? '' : 'body must be at most ' + BODY_MAX + ' characters';
    default:
      return '';
  }
}

function checkHeaders(h) {
  if (!isObj(h)) return 'headers must be an object of names to values';
  const keys = Object.keys(h);
  if (keys.length > HEADERS_MAX) return 'at most ' + HEADERS_MAX + ' headers';
  for (const k of keys) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/.test(k)) return 'a header name is not valid';
    if (typeof h[k] !== 'string' || h[k].length > 1024 || !/^[\x20-\x7e\t]*$/.test(h[k])) return "a header's value must be one line of plain characters";
  }
  return '';
}

/* One field as it is stored: { value } or { error }; an empty one takes its default. */
export function cleanField(kind, f, v) {
  if (f.type === 'headers') {
    if (v === undefined || v === null || v === '') return { value: {} };
    const why = checkHeaders(v);
    return why ? { error: why } : { value: { ...v } };
  }
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') return { error: f.key + ' must be a string' };
  v = f.type === 'template' ? v : v.trim();
  if (!v && f.def !== undefined) v = f.def;
  if (!v) return f.required ? { error: f.label + ' is required' } : { value: '' };
  const why = checkText(kind, f.key, v);
  return why ? { error: why } : { value: v };
}

export const cleanName = (name, k) => Array.from(flat(name)).slice(0, NAME_MAX).join('') || k.label;

const strings = (v) => Array.isArray(v) && v.length <= ONLY_MAX && v.every((x) => typeof x === 'string' && x && x.length <= 512);

/* A board's place, whole: `prior` is the stored one a set patches. Its keys are never here. */
export function checkPlace(input, prior) {
  if (!isObj(input)) return { error: 'place must be an object' };
  const kind = prior ? prior.kind : input.kind;
  if (prior && input.kind !== undefined && input.kind !== prior.kind) return { error: 'a place keeps its kind' };
  const k = kindOf(kind);
  if (!k) return { error: 'kind must be one of ' + DESTINATION_KINDS.map((x) => x.kind).join(', ') };
  for (const key of secretKeys(kind)) if (own(input, key)) return { error: key + ' is a key: it goes in sealed, as keys' };
  const pick = (key, def) => (own(input, key) ? input[key] : prior ? prior[key] : def);
  const name = pick('name', '');
  if (typeof name !== 'string') return { error: 'name must be a string' };
  const on = pick('on', true);
  if (typeof on !== 'boolean') return { error: 'on must be true or false' };
  const wait = pick('wait', 0);
  if (!WAITS.includes(wait)) return { error: 'wait must be one of ' + WAITS.join(', ') + ' minutes' };
  const only = pick('only', null);
  if (only !== null && !(isObj(only) && strings(only.projects || []) && strings(only.tracks || []))) return { error: 'only must be null, or { projects, tracks }, two lists' };
  const quiet = { mode: 'same', from: '', to: '', ...(prior ? prior.quiet : {}), ...(isObj(input.quiet) ? input.quiet : {}) };
  if (own(input, 'quiet') && !isObj(input.quiet)) return { error: 'quiet must be an object' };
  if (!['same', 'own', 'none'].includes(quiet.mode)) return { error: 'quiet.mode must be same, own or none' };
  for (const key of ['from', 'to']) if (quiet[key] !== '' && !isTime(quiet[key])) return { error: 'quiet.' + key + ' must be empty or HH:MM' };
  const detail = pick('detail', 'full');
  if (detail !== 'full' && detail !== 'discreet') return { error: 'detail must be full or discreet' };
  const out = {
    id: prior ? prior.id : '', kind, name: cleanName(name, k), on, events: prior ? prior.events : defaultEvents(), wait,
    only: only && { projects: [...new Set((only.projects || []).map((p) => p.toLowerCase()))], tracks: [...new Set(only.tracks || [])] },
    quiet: { mode: quiet.mode, from: quiet.from, to: quiet.to }, detail,
  };
  for (const f of k.fields) {
    if (f.secret) continue;
    const c = cleanField(kind, f, pick(f.key));
    if (c.error) return c;
    out[f.key] = c.value;
  }
  return { value: out };
}

/* `events` as a list of known ones, in display order. */
export function checkEvents(events) {
  if (!Array.isArray(events) || !events.every((e) => EVENT_KEYS.includes(e))) return { error: 'events must be a list of ' + EVENT_KEYS.join(', ') };
  return { value: EVENT_KEYS.filter((e) => events.includes(e)) };
}

export function mintId(taken, rand) {
  for (;;) {
    const id = 'd-' + rand(3).toString('hex');
    if (!taken.includes(id)) return id;
  }
}
