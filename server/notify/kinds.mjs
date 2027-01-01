/* The five destination kinds: each kind's fields (the table a page draws its
 * form from) and its adapter, which turns one message into the request its
 * service takes and reads the answer back. Pure: no fs, no network. */

/* The events a destination picks from, in display order, with their defaults. */
export const DESTINATION_EVENTS = Object.freeze([
  { key: 'blocking', label: 'a blocking question opened', def: true },
  { key: 'open', label: 'a question opened', def: true },
  { key: 'woken', label: 'a snoozed question woke', def: true },
  { key: 'closed', label: 'a question was answered or dropped by someone else', def: false },
  { key: 'task-completed', label: 'a session completed a task', def: false },
  { key: 'task-dropped', label: 'a session dropped a task', def: false },
  { key: 'plan-closed', label: 'a workstream or plan closed', def: false },
  { key: 'handoff', label: 'a session wrote a handoff', def: true },
  { key: 'track', label: 'a parked track woke and waits to be resumed', def: true },
  { key: 'needs-you', label: 'a session is waiting on you', def: true },
  { key: 'depth', label: 'a session reached its depth mark', def: false },
].map((e) => Object.freeze(e)));

export const EVENT_KEYS = Object.freeze(DESTINATION_EVENTS.map((e) => e.key));

export function defaultEvents() {
  return DESTINATION_EVENTS.filter((e) => e.def).map((e) => e.key);
}

/* The same events as the board's page words and groups them. */
const event = (key, group, label, hint = '') => Object.freeze({ key, label, hint, group });
export const BOARD_EVENTS = Object.freeze([
  event('blocking', 'Waiting on you', 'A question that holds up work'),
  event('open', 'Waiting on you', 'Another question'),
  event('woken', 'Waiting on you', 'A snoozed question is back'),
  event('needs-you', 'Waiting on you', 'A thread waits on you', 'Its turn ended with a question to you, or it needs a permission.'),
  event('handoff', 'Tracks', 'A handoff is ready'),
  event('track', 'Tracks', 'A parked track woke up'),
  event('depth', 'Tracks', 'An agent or thread is nearly full'),
  event('task-completed', 'Finished', 'A task is done'),
  event('task-dropped', 'Finished', 'A task was dropped'),
  event('plan-closed', 'Finished', 'A workstream closed'),
  event('closed', 'Finished', 'A question was settled elsewhere'),
]);

/* Windows' notification sound names, which the popup plays as the system's own; closed and case-sensitive. */
export const SOUNDS = Object.freeze([
  'Default', 'IM', 'Mail', 'Reminder', 'SMS',
  ...['Alarm', 'Call'].flatMap((w) => ['', 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => 'Looping.' + w + n)),
]);

const text = (key, label, required, secret, hint) => ({ key, label, type: 'text', required, secret, hint: hint || '' });
const choice = (key, label, def, values) => ({
  key, label, type: 'choice', required: false, secret: false, def,
  choices: values.map((v) => ({ value: v, label: v })),
});

/* Each kind's fields beyond the common ones. */
export const DESTINATION_KINDS = Object.freeze([
  {
    kind: 'pushover', label: 'Pushover',
    fields: [
      text('token', 'Application token', true, true, 'the token of an application you registered on pushover.net'),
      text('user', 'User key', true, true),
      text('device', 'Device', false, false, 'leave empty for all your devices'),
      choice('blockers', 'A blocking question', 'high', ['normal', 'high', 'emergency']),
    ],
  },
  {
    kind: 'ntfy', label: 'ntfy',
    fields: [
      { ...text('server', 'Server', false, false, 'your own server, or leave the default'), def: 'https://ntfy.sh' },
      text('topic', 'Topic', true, true),
      text('token', 'Access token', false, true, 'only for a protected topic'),
    ],
  },
  {
    kind: 'slack', label: 'Slack',
    fields: [text('url', 'Incoming webhook URL', true, true)],
  },
  {
    kind: 'discord', label: 'Discord',
    fields: [
      text('url', 'Webhook URL', true, true),
      text('mention', 'User id to ping', false, false, 'optional: a Discord user id'),
    ],
  },
  {
    kind: 'webhook', label: 'Webhook',
    fields: [
      text('url', 'URL', true, true),
      { key: 'headers', label: 'Headers', type: 'headers', required: false, secret: true, hint: 'one Name: value a line' },
      { ...text('contentType', 'Content type', false, false), def: 'application/json' },
      { key: 'body', label: 'Body template', type: 'template', required: false, secret: false,
        hint: '{title} {message} {url} {event} {kind} {priority} {blocking} {project} {id} {thread} {track} {app} {pc}' },
    ],
  },
].map((k) => Object.freeze({ ...k, fields: Object.freeze(k.fields.map((f) => Object.freeze(f))) })));

export function kindOf(kind) {
  return DESTINATION_KINDS.find((k) => k.kind === kind) || null;
}

export function secretKeys(kind) {
  const k = kindOf(kind);
  return k ? k.fields.filter((f) => f.secret).map((f) => f.key) : [];
}

/* ---- limits ---------------------------------------------------- */

const cut = (s, max) => Array.from(String(s || '')).slice(0, max).join('');

/* ntfy counts bytes: cut by code points until the UTF-8 length fits */
function cutBytes(s, max) {
  let out = String(s || '');
  while (Buffer.byteLength(out, 'utf8') > max) out = Array.from(out).slice(0, -1).join('');
  return out;
}

const len = (s) => Array.from(s).length;
const bytes = (s) => Buffer.byteLength(s, 'utf8');

/* Slack parses <...> as links and mentions, so the three are escaped */
const slackEscape = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* an escaped text cut short drops a half entity at its end */
const cutEscaped = (s, max) => cut(s, Math.max(0, max)).replace(/&[a-z]*$/, '');

/* The title in bold, the body and the link, for the chat kinds: the body is
 * cut first so the link always fits. */
function chatText(m, max, o) {
  const esc = o.escape || ((s) => String(s || ''));
  const link = m.link ? o.link(m.link) : '';
  const room = max - (link ? len(link) + 1 : 0);
  const head = o.bold + cutEscaped(esc(m.title), room - 2 * o.bold.length) + o.bold;
  const parts = [head];
  const left = room - len(head) - 1;
  const body = m.body && left > 0 ? bodyText(m, left, o) : '';
  if (body) parts.push(body);
  if (link) parts.push(link);
  return parts.join('\n');
}

/* A message's body within `max`. One that carries `parts` keeps what follows the ask (the track, the
 * project, the PC) and cuts the ask itself, so a long question never hides who asks. */
function bodyText(m, max, o = {}) {
  const esc = o.escape || ((s) => String(s || ''));
  const size = o.size || len;
  const trim = o.cut || cutEscaped;
  if (!m.parts) return trim(esc(m.body), max);
  const b = o.bold || '';
  const strong = (s) => b + esc(s) + b;
  const { lead, ask, tail } = m.parts;
  const head = lead ? strong(ask ? lead + ':' : lead) : '';
  const rest = tail.map((l) => (Array.isArray(l) ? strong(l[0]) + ' ' + esc(l[1]) : esc(l))).join('\n');
  const room = max - size(head) - (head && ask ? 1 : 0) - (rest ? size(rest) + 1 : 0);
  let a = esc(ask);
  if (size(a) > room) a = room > 3 ? trim(a, room - 3) + '...' : '';
  const body = [[head, a].filter(Boolean).join(' '), rest].filter(Boolean).join('\n');
  return size(body) > max ? trim(body, max) : body;
}

const form = (o) => Object.entries(o)
  .filter(([, v]) => v !== undefined && v !== '')
  .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v))).join('&');

function seqOf(id) {
  return ('askerdo-' + String(id || 'test')).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64);
}

function tagOf(id) {
  return ('askerdo_' + String(id || 'test')).replace(/[^A-Za-z0-9_]/g, '_');
}

function trimSlash(u) {
  return String(u || '').replace(/\/+$/, '');
}

/* The webhook URL with a path appended before its query, and extra query pairs. */
function withPath(url, path, query) {
  const u = new URL(url);
  u.pathname = trimSlash(u.pathname) + path;
  for (const [k, v] of Object.entries(query || {})) u.searchParams.set(k, v);
  return u.toString();
}

function escapeFor(contentType, v) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('json')) return JSON.stringify(String(v)).slice(1, -1);
  if (ct.includes('x-www-form-urlencoded')) return encodeURIComponent(String(v));
  return String(v);
}

/* ---- adapters ----------------------------------------------------------- */

/* Each adapter: send(dest, msg) gives { url, method, headers, body, handle },
 * where handle is what take-back needs (null when nothing can be taken back);
 * read(status, text) may refine an answer; take(dest, entry) gives the
 * take-back request or null. */
export const ADAPTERS = Object.freeze({
  pushover: {
    send(d, m) {
      const emergency = m.blocking && d.blockers === 'emergency';
      const priority = emergency ? 2 : (m.blocking && d.blockers !== 'normal' ? 1 : 0);
      const p = {
        token: d.token, user: d.user, device: d.device || undefined,
        title: cut(m.title, 250), message: bodyText(m, 1024, { cut }) || cut(m.title, 1024),
        url: m.link ? cut(m.link, 512) : undefined,
        url_title: m.link ? cut('Open on the board', 100) : undefined,
        priority,
      };
      if (emergency) Object.assign(p, { retry: 60, expire: 3600, tags: tagOf(m.id) });
      return {
        url: 'https://api.pushover.net/1/messages.json', method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form(p),
        handle: emergency && m.id ? tagOf(m.id) : null,
      };
    },
    reason(status, body) {
      try {
        const j = JSON.parse(body);
        if (Array.isArray(j.errors) && j.errors.length) return j.errors.map(String).join('; ');
      } catch {}
      return '';
    },
    take(d, entry) {
      return {
        url: 'https://api.pushover.net/1/receipts/cancel_by_tag/' + encodeURIComponent(entry.handle) + '.json',
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ token: d.token }),
      };
    },
  },

  /* The JSON publish to the server root carries the same fields as the
   * header form, and a title with characters outside Latin-1 cannot ride a
   * header. */
  ntfy: {
    send(d, m) {
      const seq = seqOf(m.id);
      const headers = { 'Content-Type': 'application/json' };
      if (d.token) headers.Authorization = 'Bearer ' + d.token;
      const j = {
        topic: d.topic, title: cutBytes(m.title, 250), message: bodyText(m, 4096, { cut: cutBytes, size: bytes }) || m.title,
        priority: m.priority === 'high' ? 4 : 3, sequence_id: seq,
      };
      if (m.link) j.click = m.link;
      return {
        url: trimSlash(d.server || 'https://ntfy.sh') + '/', method: 'POST', headers,
        body: JSON.stringify(j), handle: m.id ? seq : null,
      };
    },
    reason(status, body) {
      try { const j = JSON.parse(body); if (j && typeof j.error === 'string') return j.error; } catch {}
      return '';
    },
    take(d, entry) {
      const headers = {};
      if (d.token) headers.Authorization = 'Bearer ' + d.token;
      return {
        url: trimSlash(d.server || 'https://ntfy.sh') + '/' + encodeURIComponent(d.topic)
          + '/' + encodeURIComponent(entry.handle) + '/clear',
        method: 'PUT', headers, body: undefined,
      };
    },
  },

  slack: {
    send(d, m) {
      return {
        url: d.url, method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: chatText(m, 3000, { bold: '*', escape: slackEscape, link: (l) => '<' + l + '|Open on the board>' }) }),
        handle: null,
      };
    },
    /* a refusal is a word in the body, all permanent */
    refused(status, body) {
      const w = String(body || '').trim();
      return status >= 200 && status < 300 && w && w !== 'ok' ? w.slice(0, 60) : '';
    },
    reason(status, body) {
      return String(body || '').trim().slice(0, 60);
    },
    take() { return null; },
  },

  discord: {
    send(d, m) {
      const mention = d.mention ? '<@' + d.mention + '> ' : '';
      const content = mention + chatText(m, 2000 - len(mention), { bold: '**', link: (l) => l });
      return {
        url: withPath(d.url, '', { wait: 'true' }), method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          allowed_mentions: d.mention ? { parse: [], users: [d.mention] } : { parse: [] },
        }),
        handle: 'answer',
      };
    },
    handleOf(body) {
      try { const j = JSON.parse(body); return j && j.id ? String(j.id) : null; } catch { return null; }
    },
    reason(status, body) {
      try { const j = JSON.parse(body); if (j && typeof j.message === 'string') return j.message; } catch {}
      return '';
    },
    retryAfter(body) {
      try { const j = JSON.parse(body); return Number(j && j.retry_after); } catch { return NaN; }
    },
    take(d, entry) {
      return {
        url: withPath(d.url, '/messages/' + encodeURIComponent(entry.handle)), method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: cut('~~' + (entry.title || 'AskerDo') + '~~ settled', 2000), allowed_mentions: { parse: [] } }),
      };
    },
  },

  webhook: {
    send(d, m) {
      const ct = d.contentType || 'application/json';
      const values = {
        title: m.title, message: m.body, url: m.link || '', event: m.event, kind: m.kind,
        priority: m.priority, blocking: m.blocking ? 'true' : 'false', project: m.project || '', id: m.id || '',
        ...(m.parts ? { thread: m.thread, track: m.track, app: m.app, pc: m.pc } : {}),
      };
      const body = d.body
        ? d.body.replace(/\{(title|message|url|event|kind|priority|blocking|project|id|thread|track|app|pc)\}/g, (_, k) => escapeFor(ct, values[k] ?? ''))
        : JSON.stringify({ ...values, blocking: m.blocking === true, source: 'askerdo' });
      /* the content type field is the one place for it: a header of that name in any case would double it */
      const own = Object.fromEntries(Object.entries(d.headers || {}).filter(([k]) => k.toLowerCase() !== 'content-type'));
      return {
        url: d.url, method: 'POST',
        headers: { ...own, 'Content-Type': d.body ? ct : 'application/json' },
        body, handle: null,
      };
    },
    reason(status, body) {
      return String(body || '').trim().slice(0, 60);
    },
    take() { return null; },
  },
});
