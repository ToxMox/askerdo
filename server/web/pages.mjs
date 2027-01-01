/* The board's web pages: the three views, written
   on the server as plain HTML, plus record pages, search, the open set and sign in.
   The picture alone is drawn by the page's script, which knows the box's width. */
import { HOLD_WORDS, asleepWake, doneWords, esc, farText, leftWords, mark, openSteps, parkedWords, readyWords, shortDate, stepsWords, waitingCount, wakeText } from './draw.mjs';
import { shortTitle } from './data.mjs';
import { runnerWords } from './feed.mjs';
import { KIND_WORDS, endedWord, pointsOf } from '../ask-shape.mjs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FACE_WORDS = {
  app: 'AskerDo', waiting: 'AskerDo mark, a question waits on you', quiet: 'AskerDo mark, nothing waiting on you',
  blocking: 'AskerDo mark, something blocks on you',
};

/* The page kit: the marks as data URLs, the picture's icons as markup, and the asset paths with their versions. */
export function pageKit({ marks, assets, version = '', icons = {} }) {
  const face = (kind, size = 20) => '<img class="face" src="' + marks[kind] + '" width="' + size + '" height="' + size + '" alt="' + FACE_WORDS[kind] + '" title="' + FACE_WORDS[kind] + '">';
  return { marks, assets, face, version, icons };
}

const r = (label) => '/r/' + encodeURIComponent(label);
/* A record by its key when the row knows it: labels rest and are reused. */
const idLink = (label, cls = 'id', key = null) => '<a class="' + cls + '" href="' + (key ? r(key) : r(label)) + '">' + esc(label) + '</a>';
const dayOf = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(String(iso || '')) ? String(iso).slice(0, 10) : '');
const pad2 = (n) => String(n).padStart(2, '0');
const clock = (iso) => { const d = new Date(iso); return d.getHours() + ':' + pad2(d.getMinutes()); };
// "today" by the calendar day in the board's zone, so last evening is never today
const when = (iso, now) => (iso ? (new Date(iso).toDateString() === new Date(now).toDateString() ? 'today ' + clock(iso) : shortDate(iso)) : '');
const dateOf = (iso) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear() : String(iso || ''); };
function ago(iso, now) {
  const m = Math.round((now - Date.parse(iso)) / 60000);
  if (!Number.isFinite(m)) return '';
  if (m < 60) return Math.max(0, m) + 'm ago';
  if (m < 60 * 24) return Math.round(m / 60) + 'h ago';
  return Math.round(m / 1440) + 'd ago';
}
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

/* Labels in prose become links: `Q12`, `T-5`, `WS-3`, `TR-7`, `TH-4.2`. Each names its holder on
   the day the words were written (`at`), or the key a field holds; text inside a tag or
   an existing link is left alone, so a link never nests another. */
const LABEL_RE = /\b(Q\d+|(?:WS|TR|TH|PR|T|P|K)-\d+(?:\.\d+)?)\b/g;
const linkLabels = (escaped, at = '', keys = null) => escaped.split(/(<a\b[^>]*>[\s\S]*?<\/a>|<[^>]*>)/).map((part, i) => (i % 2 ? part
  : part.replace(LABEL_RE, (m) => '<a href="' + (keys && keys[m] ? r(keys[m]) : r(m) + (at ? '?at=' + at : '')) + '" class="nw">' + m + '</a>'))).join('');
/* "(holds T-1, T-2)": the word and the brackets keep to their ids, a line breaking only after a comma */
const holdsHtml = (gates, open = '', close = '') => gates.map((g, n) => '<span class="nw">' + (n ? '' : open + 'holds ')
  + linkLabels(esc(g)) + (n < gates.length - 1 ? ',' : close) + '</span>').join(' ');

/* ---- the shell ------------------------------------------------------------------ */

const NAV = [['overview', 'Overview'], ['ws', 'Workstream'], ['track', 'Track'], ['needs', 'Needs you'], ['activity', 'Activity'], ['rulings', 'Rulings'], ['settings', 'Settings'], ['notifications', 'Notifications']];
const FIXED = { overview: '/', needs: '/needs-you', activity: '/activity', rulings: '/rulings', settings: '/settings', notifications: '/notifications' };

export function shell(kit, { title, view, main, seq, face = 'app', links = {}, data = null, status = 200, script = true, live = {} }) {
  const nav = NAV.map(([v, name]) => {
    const href = FIXED[v] || links[v];
    if (!href) return '';
    return '<a href="' + esc(href) + '"' + (view === v ? ' class="on" aria-current="page"' : '') + '>' + name + '</a>';
  }).join('');
  /* when the page drew, and its run words' turn and unheard runs, which its script watches */
  const lives = (live.at ? ' data-at="' + live.at + '"' : '') + (Number.isFinite(live.turn) ? ' data-turn="' + live.turn + '"' : '')
    + (live.unheard && live.unheard.length ? ' data-unheard="' + live.unheard.join(',') + '"' : '');
  const json = data ? '<script type="application/json" id="gdata">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script>' : '';
  return {
    status,
    html: '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
      + '<title>' + esc(title) + '</title>\n<link rel="icon" id="favicon" href="' + kit.marks[face] + '">\n'
      + '<link rel="stylesheet" href="' + kit.assets.css + '">\n</head>\n<body data-seq="' + (seq || 0) + '"' + lives + '>\n<div class="wrap">\n'
      + '<header class="top"><a class="brand" href="/"><img width="20" height="20" alt="AskerDo" src="' + kit.marks.app + '"><span>AskerDo board</span></a>'
      + '<nav class="nav" id="nav">' + nav + '</nav>'
      + '<form class="find" action="/search" role="search"><input type="search" name="q" placeholder="Search, or a label" aria-label="Search the board"></form></header>\n'
      + '<main id="view" data-face="' + face + '">' + main + json + '</main>\n'
      + (kit.version ? '<footer class="foot">AskerDo board ' + esc(kit.version) + '</footer>\n' : '') + '</div>\n'
      + (script ? '<script type="module" src="' + kit.assets.client + '"></script>\n' : '') + '</body>\n</html>\n',
  };
}

/* ---- the graph's words ------------------------------------------------------------ */

/* a record's status in words, the one wording every page row uses */
const statusWords = (s) => String(s || '').replace(/_/g, ' ');
const stateChip = (T) => '<span class="chip ' + T.state + '">' + T.state + '</span>' + (T.stalled ? '<span class="chip stalled">stalled ' + T.days + ' days</span>' : '');
const dotFor = (T) => (T.stalled ? 'stalled' : T.state);

/* The inbox turns amber once its open tasks sit unmoved past the stall setting; its count opens the list.
   the tasks whose wake came, counted amber */
const inboxHref = (ws) => '/ws/' + encodeURIComponent(ws.id) + '#inbox';
const dueWords = (n) => (n ? '<span class="amber">, ' + n + ' due</span>' : '');
/* an inbox row's wake, the record it waits on opening its page */
const wakeHtml = (t) => linkLabels(esc(wakeText(t.wake, t.due)), '', t.wake && t.wake.id ? { [t.wake.id]: t.wake.key } : null);
const inboxWords = (ws, days) => '<span' + (ws.inboxStalled ? ' class="amber"' : '') + '>'
  + (ws.inbox ? '<a class="link" href="' + inboxHref(ws) + '">Inbox ' + ws.inbox + '</a>' + dueWords(ws.inboxDue) : 'Inbox 0')
  + (ws.inboxStalled ? ', stalled: nothing moved for over ' + plural(days, 'day', 'days') : '')
  + (ws.inbox ? ', waiting for a triage pass with you' : '') + '</span>';

/* A lease unseen past the quiet setting: still held, and open to a take over. */
const quietOf = (tr) => (tr && tr.lease && tr.lease.quiet) || null;
const quietWords = (tr, now) => '<span class="amber">held, quiet since ' + esc(when(quietOf(tr), now)) + '</span>';

/* A verify-first repo with the check the handoff write ran on it. */
const vfRow = (v) => '<span>' + (v.ok === true ? '<span class="ok">ok</span> ' : v.ok === false ? '<span class="bad">fails</span> ' : '')
  + '<code>' + esc(v.repo) + '</code>' + (v.branch ? ' on <code>' + esc(v.branch) + '</code>' : '') + (v.commit ? ' at <code>' + esc(v.commit) + '</code>' : '')
  + (v.problems && v.problems.length ? ': <span class="bad">' + esc(v.problems.join('; ')) + '</span>' : '') + '</span>';
const growthHtml = (lines) => (lines && lines.length ? '<div class="vf">' + lines.map((l) => '<span>' + linkLabels(esc(l)) + '</span>').join('') + '</div>' : '');

/* ---- Overview --------------------------------------------------------------------- */

/* ---- what waits on you: one list, read by every view ---- */

/* The band's presses as words, a press that opens a page as its link. */
/* an override is pressed on its card under the reply that asked, and on Home; every other call on Home */
const pressWords = (i) => i.presses.map((p) => (p.url ? '<a class="link sky" href="' + esc(p.url) + '">' + esc(p.label) + '</a>' : esc(p.label))).join(' or ')
  + (i.kind === 'override' ? ' on its card or on Home in the app' : ' on Home in the app');

/* An item's own line: the question, the handoff's words, the request, the call. */
function needLine(i) {
  if (i.kind === 'question') return idLink(i.id, 'id', i.key) + ' ' + esc(i.text);
  if (i.kind === 'handoff') return linkLabels(esc(i.text));
  if (i.kind === 'override') return '<a class="id" href="/override/' + i.request + '">Override #' + i.request + '</a> ' + esc(i.text);
  return (i.id && !i.text.startsWith(i.id) ? idLink(i.id, 'id', i.key) + ' ' : '') + linkLabels(esc(i.text));
}

/* What it is beside its line, in brackets, in a list short enough for a card. */
function needAside(i) {
  if (i.kind === 'question') return i.gates.length ? holdsHtml(i.gates, '(', ')') : '';
  if (i.kind === 'handoff') return '(' + idLink(i.handoff, 'nw', i.handoffKey) + ' on ' + idLink(i.id, 'nw', i.key) + ')';
  return '(' + pressWords(i) + ')';
}

/* the picture's block, which the page's script draws: the since line, the box with its
   crumbs and controls, the address, the strip and the legend. It sits right in #view, so a swap keeps it. */
const PICTURE = '<div id="pic"><div class="since" hidden></div><div class="gbox"><div class="gbar"><div class="crumbs"></div><div class="vpctl">'
  + '<button type="button" class="gbtn" data-k="out" aria-label="Zoom out">−</button><button type="button" class="gbtn" data-k="in" aria-label="Zoom in">+</button>'
  + '<button type="button" class="copy" data-k="copy">Copy link</button></div></div><div class="gview"></div></div>'
  + '<div class="urlline"></div><div class="pslot"></div><div class="legend"></div></div>';

/* The data a picture page carries: P, the page it is, and the real favicon the drawing nests. */
export const pictureData = (kit, P, page) => ({ P, page, icons: { fav: kit.icons.fav } });

export function overviewPage(kit, m) {
  let agents = 0; let stalled = 0; let parked = 0; let live = 0;
  for (const { g, D } of m.cards) {
    for (const tr of g.tracks) {
      const T = D.tracks[tr.id];
      agents += T.agents;
      if (T.stalled) stalled += 1;
      if (T.state === 'parked') parked += 1;
      if (T.state === 'active') live += 1;
    }
  }
  // a workstream with only an inbox is a pill in the picture already, so it is not listed again
  const drawn = new Set(((m.picture && m.picture.ov) || []).map((o) => o.id));
  const quiet = m.quiet.filter((q) => !drawn.has(q.id)).map((q) => '<a class="link" href="/ws/' + encodeURIComponent(q.id) + '"><b>' + esc(q.id) + '</b> ' + esc(q.name) + '</a>'
    + (q.inbox ? ', <a class="link' + (q.inboxStalled ? ' amber' : '') + '" href="' + inboxHref(q) + '">inbox ' + q.inbox + (q.inboxStalled ? ', stalled' : '') + '</a>' + dueWords(q.inboxDue) : '')
    + (q.needs ? ', <a class="link amber" href="/needs-you">' + (q.needs === 1 ? '1 thing needs you' : q.needs + ' things need you') + '</a>' : '')).join(' &middot; ');
  return '<h1>Where every line of work stands</h1><p class="lede plede">Every workstream with open work, the one a session is on first. Press a pill to see what it waits on, press again to open its map.</p>'
    + (m.picture && m.picture.ov.length ? PICTURE : '<p class="empty">No workstream has a track yet.</p>')
    + '<div class="strip">'
    + '<div class="stat sky"><b>' + live + '</b><span>' + (live === 1 ? 'session on a track' : 'sessions on a track') + '</span></div>'
    + '<div class="stat sky"><b>' + agents + '</b><span>' + (agents === 1 ? 'agent running' : 'agents running') + '</span></div>'
    + '<a class="stat amber" href="/needs-you"><b>' + m.needs.count + '</b><span>' + (m.needs.count === 1 ? 'thing needs you' : 'things need you') + '</span></a>'
    + '<div class="stat amber"><b>' + stalled + '</b><span>' + (stalled === 1 ? 'line stalled' : 'lines stalled') + '</span></div>'
    + '<div class="stat lav"><b>' + parked + '</b><span>' + (parked === 1 ? 'line parked' : 'lines parked') + '</span></div></div>'
    + (quiet ? '<p class="quiet">No tracks yet: ' + quiet + '</p>' : '')
    + proceduresHtml(m.procedures);
}

/* At most three reasons, each cut short: the card's own page has them whole. */
const SHOWN_REASONS = 3;
const reasonsText = (list) => list.slice(0, SHOWN_REASONS).map((x) => (x.length > 180 ? x.slice(0, 177).trimEnd() + '...' : x)).join('; ')
  + (list.length > SHOWN_REASONS ? '; and ' + (list.length - SHOWN_REASONS) + ' more on its page' : '');

/* the procedure cards, read only, the stale and flagged first with the reasons why. */
function proceduresHtml(p) {
  if (!p || !p.cards.length) return '';
  const rows = p.cards.map((c) => '<div class="r"><span class="chip ' + c.badge.replace(/\s+/g, '-') + '">' + esc(c.badge) + '</span><span>' + idLink(c.id, 'id', c.key) + ' ' + esc(c.name)
    + (c.project ? ' <span class="dim3">' + esc(c.project) + '</span>' : '')
    + (c.reasons.length ? '<br><span class="amber">' + esc(reasonsText(c.reasons)) + '</span>'
      : c.verifiedAt ? '<br><span class="dim">verified ' + esc(shortDate(c.verifiedAt)) + ', ' + plural(c.runs, 'run', 'runs') + '</span>' : '')
    + '</span></div>').join('');
  return '<section class="panel procs"><h2>Procedures</h2><div class="rows">' + rows + '</div>'
    + (p.retired ? '<p class="dim3 procs-f">' + plural(p.retired, 'retired card', 'retired cards') + ' not listed</p>' : '') + '</section>';
}

/* ---- Workstream ------------------------------------------------------------------- */

/* A switcher's chips in a row; on a phone (board.css, under 640 px) the current one and
   the rest one press away, so the page's own title stays on the first screen. */
function switcher(cls, chips, current, [one, many]) {
  const row = '<div class="' + cls + ' sw-wide">' + chips.join('') + '</div>';
  if (chips.length < 2) return row;
  return row + '<details class="sw-narrow"><summary><span class="cur">' + current + '</span><span class="more">'
    + plural(chips.length - 1, one, many) + '</span></summary><div class="' + cls + '">' + chips.join('') + '</div></details>';
}

/* `at`: the track the picture opens on (?at=TR-n), whose stations the lede then speaks of */
export function workstreamPage(kit, m, at = null) {
  const { g, D, ws } = m;
  const bar = switcher('wsbar', m.switcher.map((x) => '<a href="/ws/' + encodeURIComponent(x.id) + '"' + (x.id === ws.id ? ' class="on"' : '') + ' title="' + esc(x.name) + '">' + esc(x.id) + '</a>'),
    esc(ws.id), ['other workstream', 'other workstreams']);
  const W = m.picture && m.picture.ws[ws.id];
  const cp = W ? W.crit : { n: 0 };
  const needs = m.needs.items.map((i) => { const a = needAside(i); return '<div class="r">' + mark('gated') + '<span>' + needLine(i) + (a ? ' <span class="dim">' + a + '</span>' : '') + '</span></div>'; });
  const held = g.tracks.filter((tr) => D.tracks[tr.id].state === 'parked' || D.tracks[tr.id].stalled || quietOf(tr)).map((tr) => {
    const T = D.tracks[tr.id];
    return '<div class="r"><span class="dot ' + dotFor(T) + '" style="margin-top:5px"></span><a class="link" href="' + r(tr.id) + '"><span class="id">' + esc(tr.id) + '</span> ' + esc(tr.name) + ': '
      + (T.state === 'parked' ? '<span class="lav">' + esc(parkedWords(tr)) + '</span>' : quietOf(tr) ? quietWords(tr, m.now) + ', open to a take over' : '<span class="dim">' + T.state + '</span>')
      + (T.stalled ? ', <span class="amber">nothing moved for ' + T.days + ' days</span>' : '') + '</a></div>';
  });
  const graph = W && W.tracks.length ? PICTURE
    : '<p class="empty">' + (g.tracks.length ? 'Every line here is finished: nothing left to draw.' : 'No tracks in this workstream yet.') + '</p>';
  return bar + '<h1>' + esc(ws.name) + '</h1>'
    + '<p class="chain"><a class="link sky" href="/rulings?ws=' + encodeURIComponent(ws.id) + '">Rulings</a><a class="link sky" href="/activity?ws=' + encodeURIComponent(ws.id) + '">Activity</a>' + mapLink(ws.id) + '</p>'
    + '<p class="lede plede"><span class="id">' + esc(ws.id) + '</span> &middot; where we stand: '
    + (at ? 'each station a task on its line, what it waits on before it.' : 'each track a pill on the workstream line, in the order they wait on each other.')
    + ' Press one to see what it waits on and frees; ' + (at ? 'once pressed, the ↗ on its row opens its page and a second press clears it; a task listed in its folder unfolds there on a press and folds back on the next. ' :'press again to open it. ')
    + (cp.n ? 'The longest chain left, the critical path, is <b style="color:var(--ink)">' + plural(cp.n, 'task', 'tasks') + '</b>, from ' + esc(cp.from) + ' to ' + esc(cp.to) + '. ' : '')
    + inboxWords(ws, m.stallDays) + '.</p>'
    + graph
    + '<div class="below">'
    + '<section class="panel"><h2 class="fh">' + kit.face(m.needs.face) + 'Needs you</h2><div class="rows">' + (needs.length ? needs.join('') : '<span class="empty">Nothing waits on you here.</span>') + '</div></section>'
    + '<section class="panel"><h2>Parked, stalled or quiet</h2><div class="rows">' + (held.length ? held.join('') : '<span class="empty">Every line is moving.</span>') + '</div></section>'
    + '<section class="panel" id="inbox"><h2>Inbox, ' + plural(m.inboxList.length, 'task', 'tasks') + ' on no track' + dueWords(m.ws.inboxDue) + '</h2>' + (m.inboxList.length
      ? '<ul class="tl-list">' + m.inboxList.map((t) => '<li><span class="mk">' + mark('waits') + '</span><div><div class="t1">' + idLink(t.id, 'id', t.key) + ' ' + esc(t.name) + '</div>'
        + '<div class="t2">' + (t.status && t.status !== 'open' ? esc(statusWords(t.status)) + ', ' : '') + (t.due ? '<span class="amber">' + wakeHtml(t) + '</span>' : wakeHtml(t)) + '</div></div><span class="side num">' + esc(t.created ? ago(t.created, m.now) : '') + '</span></li>').join('') + '</ul>'
      : '<p class="empty">Nothing waits for a triage pass.</p>') + '</section></div>';
}

/* ---- Track ------------------------------------------------------------------------ */

function waitsText(k) {
  return k.waits.map(farText).concat(k.gates);
}

function trackRow(t, k, crit, side) {
  const sub = [];
  // the second line carries only what the short title left out
  if (t.full && t.full !== t.title) sub.push(esc(t.full.startsWith(t.title + ': ') ? t.full.slice(t.title.length + 2) : t.full));
  const on = waitsText(k);
  if (on.length) sub.push('<span class="' + (k.gates.length ? 'amber' : 'dim') + '">after ' + linkLabels(esc(on.join(', '))) + '</span>');
  if (k.needed && k.needed.length) sub.push('<span class="dim">needed by ' + linkLabels(esc(k.needed.map(farText).join(', '))) + '</span>');
  let right = side || '';
  if (t.checklist && t.checklist.total) {
    right = '<span class="meter"><i style="width:' + Math.round((100 * t.checklist.done) / t.checklist.total) + '%"></i></span>' + t.checklist.done + ' of ' + t.checklist.total;
  }
  return '<li class="' + (crit ? 'crit' : '') + '"><span class="mk">' + mark(k.kind) + '</span><div><div class="t1">' + idLink(t.id) + ' ' + esc(t.title) + '</div>'
    + (sub.length ? '<div class="t2">' + sub.join(' &middot; ') + '</div>' : '') + '</div><span class="side num">' + right + '</span></li>';
}

function copyCmd(id, move = '') {
  const cmd = '/askerdo resume ' + id + (move ? ' ' + move : '');
  return '<div class="cmd"><code>' + esc(cmd) + '</code><button class="copy" type="button" data-copy="' + esc(cmd) + '">Copy</button></div>';
}

function handoffLi(h, isHere, trackId, now) {
  const live = h.live && isHere;
  const vf = h.verify.length ? '<div class="vf">' + h.verify.map(vfRow).join('') + '</div>' : '';
  const waiting = live && h.waitingOnUser.length ? '<div class="vf">' + h.waitingOnUser.map((w) => '<span class="amber">waits on you: ' + esc(w) + '</span>').join('') + '</div>' : '';
  return '<li class="' + (live ? 'live' : '') + '"><div class="hh">' + idLink(h.id, 'id', h.key) + '<span class="dim num">' + when(h.created, now) + '</span>'
    + (live ? '<span class="chip active">live</span>' : '<span class="dim3" style="font-size:13px">' + esc(h.status || '') + '</span>') + '</div>'
    + '<div class="hf">' + esc(h.focus) + '</div>' + waiting + growthHtml(h.growth) + vf + (live ? copyCmd(trackId) : '') + '</li>';
}

const HANDOFFS_SHOWN = 6;

export function trackPage(kit, m) {
  const { g, D, track: tv, ws } = m;
  const tr = g.tracks.find((x) => x.id === tv.id);
  const T = D.tracks[tv.id];
  // short names keep the switcher to a row or two on a phone; the full name is the hover
  const pick = switcher('trpick', m.pickList.map((x) => '<a href="' + r(x.key || x.id) + '" title="' + esc(x.name) + '"' + (x.id === tv.id ? ' class="on"' : '') + '>' + esc(x.id) + ' ' + esc(shortTitle(x.name)) + '</a>'),
    esc(tv.id) + ' ' + esc(shortTitle(tv.name)), ['other track', 'other tracks']);
  const mine = g.tasks.filter((t) => t.track === tv.id && D.tasks[t.id].kind !== 'done');
  const crit = new Set(T.path);
  // the rest in the track's own order: by how many of its tasks come before each, then by place
  const before = new Map(mine.map((t) => [t.id, []]));
  for (const [a, b] of g.edges) if (before.has(a) && before.has(b)) before.get(a).push(b);
  const depth = new Map();
  const col = (t) => {
    if (depth.has(t.id)) return depth.get(t.id);
    depth.set(t.id, 0); // a loop, refused at write, keeps a bad row from hanging the page
    const d = before.get(t.id).reduce((n, b) => Math.max(n, col({ id: b }) + 1), 0);
    depth.set(t.id, d);
    return d;
  };
  const now = mine.filter((t) => D.tasks[t.id].kind === 'now' || D.tasks[t.id].kind === 'left');
  const ready = mine.filter((t) => D.tasks[t.id].kind === 'ready');
  const rest = mine.filter((t) => !['now', 'left', 'ready'].includes(D.tasks[t.id].kind)).sort((a, b) => (col(a) - col(b)) || (a.pos - b.pos));

  const above = (li, html) => li.replace('<div class="t1">', '<div class="t2" style="margin:0 0 1px">' + html + '</div><div class="t1">');
  /* running says who and since when; unconfirmed who, where and when it was last heard */
  const nowHtml = now.length ? '<ul class="tl-list">' + now.map((t) => {
    const k = D.tasks[t.id];
    const w = t.word || {};
    const since = m.since[t.id] ? when(m.since[t.id], m.now) : '';
    const li = trackRow(t, k, crit.has(t.id), since ? (k.kind === 'now' ? 'since ' : 'heard ') + since : '');
    return above(li, k.kind === 'now' ? '<span class="agent">' + esc(runnerWords(w) + ', running') + '</span>'
      : '<span class="amber">' + esc(runnerWords(w) + (w.pc ? ' on ' + w.pc : '') + ', unconfirmed' + (since ? ': not heard since ' + since : '')) + '</span>');
  }).join('') + '</ul>' : '<p class="empty">Nothing running.</p>';
  /* ready to start, to continue or to settle, and since when */
  const readyHtml = ready.length ? '<ul class="tl-list">' + ready.map((t) => {
    const li = trackRow(t, D.tasks[t.id], crit.has(t.id), m.since[t.id] ? 'ready ' + when(m.since[t.id], m.now) : '');
    return above(li, '<span class="agent">' + esc(readyNext(t)) + '</span>');
  }).join('') + '</ul>'
    : '<p class="empty">Nothing ready: everything left waits on something.</p>';
  const restHtml = rest.length ? '<ul class="tl-list">' + rest.map((t) => trackRow(t, D.tasks[t.id], crit.has(t.id), '')).join('') + '</ul>' : '<p class="empty">Nothing else on this line.</p>';
  const doneHtml = m.done.length ? '<details class="done-f" id="done"><summary>' + m.done.length + ' done</summary><ul class="tl-list" style="margin-top:6px">'
    + m.done.map((t) => '<li><span class="mk">' + mark('done') + '</span><div><div class="t1 dim">' + idLink(t.id, 'id', t.key) + ' ' + esc(t.name) + (t.status === 'dropped' ? ' <span class="dim3">(dropped)</span>' : '') + '</div></div><span class="side"></span></li>').join('')
    + '</ul></details>' : '';

  const shown = m.handoffs.slice(0, HANDOFFS_SHOWN);
  const older = m.handoffs.slice(HANDOFFS_SHOWN);
  const olderHtml = older.length ? '<li class="before-li" style="list-style:none"><details class="done-f"><summary>' + plural(older.length, 'earlier handoff', 'earlier handoffs') + '</summary><div class="rows" style="margin-top:8px">'
    + older.map((h) => '<div class="r"><span class="dim num">' + esc(shortDate(h.created)) + '</span><span>' + idLink(h.id, 'id', h.key) + ' ' + esc(h.focus) + '</span></div>').join('') + '</div></details></li>' : '';
  const hoHtml = shown.length || m.before.length
    ? '<ul class="hand">' + shown.map((h) => handoffLi(h, true, tv.id, m.now)).join('') + olderHtml
      + (m.before.length ? '<li style="list-style:none" class="before-li"><div class="before">ON ' + esc(m.parent.id) + ', BEFORE THE JUNCTION</div></li>' + m.before.map((h) => handoffLi(h, false, tv.id, m.now)).join('') : '') + '</ul>'
    : '<p class="empty">No handoffs yet. A new track\'s kickoff is printed from its tasks and its junction alone.</p>' + copyCmd(tv.id);

  const qHtml = m.questions.length ? '<div class="rows">' + m.questions.map((q) => '<div class="r">' + mark(q.status === 'open' ? 'gated' : 'done') + '<span>' + idLink(q.id, 'id', q.key) + ' ' + esc(q.name) + ' '
    + (q.status === 'open' ? '<span class="amber">needs your answer' + (q.gates.length ? ', ' + holdsHtml(q.gates) : '') + '</span>'
      : '<span class="dim">' + esc(statusWords(q.status)) + (q.chosen ? ' ' + esc(q.chosen) : '') + '</span>') + '</span></div>').join('') + '</div>'
    : '<p class="empty">No questions asked on this line.</p>';

  const jHtml = '<div class="rows">'
    + (m.parent ? '<div class="r">' + mark('junction') + '<span>Splintered from'
      + (m.jtask ? ' ' + idLink(m.jtask.id, 'id', m.jtask.key) + ' ' + esc(m.jtask.name || '') : '') + ' on <a class="link" href="' + r(m.parent.key || m.parent.id) + '"><span class="id">' + esc(m.parent.id) + '</span> ' + esc(m.parent.name || '') + '</a>'
      + (m.parent.state === 'parked' ? ', which is <span class="lav">parked behind this</span>' : '')
      /* a closed parent takes no resume, as the finish and park results say */
      + (['done', 'dropped', 'folded'].includes(m.parent.state) ? ', which is <span class="dim">' + esc(m.parent.state) + '</span>. When this line finishes or parks, the board points you at the open tracks instead.</span></div>'
        : '. When this line finishes or parks, the board hands you that junction to go back on track.</span></div>')
      : '<div class="r">' + mark('waits') + '<span>A root line: no junction above it.</span></div>')
    + m.sides.map((k) => '<div class="r">' + mark('junction') + '<span>Side track <a class="link" href="' + r(k.key || k.id) + '"><span class="id">' + esc(k.id) + '</span> ' + esc(k.name) + '</a>'
      + (k.at ? ' leaves at ' + idLink(k.at, 'id', k.atKey) : '') + ': <span class="' + (k.state === 'active' ? 'sky' : '') + '">' + esc(k.state) + '</span>, ' + k.done + ' of ' + k.total + ' done</span></div>').join('')
    + '</div>';

  const lease = tr.lease;
  const quiet = T.state === 'active' && quietOf(tr);
  const stateLine = quiet ? quietWords(tr, m.now) + ' (a session' + (lease.pc ? ' on ' + esc(lease.pc) : '') + (lease.since ? ', since ' + esc(when(lease.since, m.now)) : '') + ')'
    : T.state === 'active' ? '<span class="sky">held by a session' + (lease && lease.pc ? ' on ' + esc(lease.pc) : '') + (lease && lease.since ? ' since ' + when(lease.since, m.now) : '') + '</span>'
    : T.state === 'parked' ? '<span class="lav">' + esc(parkedWords(tr)) + '</span>'
      : T.state === 'new' ? 'nobody has taken it up yet'
        : T.state === 'waiting' ? (T.noHandoff ? 'waiting, no handoff yet' : 'waiting since ' + esc(shortDate(tr.since || tr.last)) + ', no session on it') : esc(T.state);
  const trackOf = new Map(g.tasks.map((t) => [t.id, t.track]));
  const cp = T.path.map((id) => idLink(id) + (trackOf.has(id) && trackOf.get(id) !== tv.id ? ' <span class="dim">on ' + esc(trackOf.get(id)) + '</span>' : '')).join(' &rarr; ');
  const doneN = tv.done;
  const waiting = waitingCount({ open: T.open, running: T.running, unconfirmed: T.left, ready: T.ready });
  // under the map, what the drawn review covered, each a link to its page
  const covered = g.tasks.filter((t) => t.track === tv.id && t.review && t.kept).map((t) => '<div class="r">' + mark('reviewed') + '<span>' + idLink(t.id, 'id', t.key) + ' ' + esc(shortTitle(t.full || t.title))
    + ' covered ' + ((t.covers || []).map((c) => idLink(c.id, 'id', c.key) + ' ' + esc(shortTitle(c.name))).join(', ') || 'nothing') + '</span></div>').join('');
  // the picture opens on this track's stations, the review readout under it
  const W = m.picture && m.picture.ws[ws.id];
  const graph = (W && W.tracks.some((x) => x.id === tv.id) ? PICTURE : '') + (covered ? '<div class="rows covered">' + covered + '</div>' : '');

  return pick
    + '<div class="thead"><span class="id" style="font-size:15px">' + esc(tv.id) + '</span><h1 style="margin:0">' + esc(tv.name) + '</h1>' + stateChip(T) + (tv.hold ? '<span class="chip stalled">' + HOLD_WORDS + '</span>' : '') + '</div>'
    + '<div class="chain"><span>' + stateLine + '</span>' + mapLink(tv.id)
    + (tv.chain && tv.chain.includes(' under ') ? '<span>' + linkLabels(esc(tv.chain)) + '</span>' : '')
    + (m.record.goal && m.record.goal !== tv.name ? '<span class="dim3">' + esc(m.record.goal) + '</span>' : '')
    + '<a class="dim3" href="/ws/' + encodeURIComponent(ws.id) + '">' + esc(ws.id) + '</a></div>'
    + (quiet ? '<div class="quiet-to">Its session has gone quiet: a new session can take the track over.' + copyCmd(tv.id, '--take-over') + '</div>' : '')
    + '<div class="stats">'
    + '<div class="stat"><b>' + T.open + '</b><span>open</span></div>'
    + '<div class="stat sky"><b>' + T.running + '</b><span>running</span></div>'
    + (T.left ? '<div class="stat amber"><b>' + T.left + '</b><span>unconfirmed</span></div>' : '')
    + '<div class="stat sky"><b>' + T.ready + '</b><span>ready</span></div>'
    + (waiting ? '<div class="stat"><b>' + waiting + '</b><span>waiting</span></div>' : '')
    + '<div class="stat"><b>' + T.toGo + '</b><span>longest chain</span></div>'
    + '<div class="stat"><b>' + doneN + '</b><span>done</span></div></div>'
    + (T.path.length ? '<p class="critline"><b>Critical path, the longest chain left, ' + plural(T.toGo, 'task', 'tasks') + ':</b> ' + cp + '</p>' : '')
    + graph
    + '<div class="tgrid"><div class="col">'
    + '<section class="panel"><h2>Now</h2>' + nowHtml + '</section>'
    + '<section class="panel"><h2>Ready</h2>' + readyHtml + '</section>'
    + '<section class="panel"><h2>Then, in dependency order</h2>' + restHtml + doneHtml + '</section></div>'
    + '<div class="col">'
    + '<section class="panel"><h2>Handoffs</h2>' + hoHtml + '</section>'
    + '<section class="panel"><h2>Questions</h2>' + qHtml + '</section>'
    + '<section class="panel"><h2>Junction and side tracks</h2>' + jHtml + '</section></div></div>';
}

/* ---- record pages --------------------------------------------------------------- */

/* Enough markdown for record bodies: headings, lists, tables, code, bold, links. */
export function md(text, { at = '', keys = null } = {}) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  let list = null;
  const inline = (s) => {
    const code = [];
    let t = esc(s).replace(/`([^`]+)`/g, (m0, c) => { code.push('<code>' + c + '</code>'); return '\u0000' + (code.length - 1) + '\u0000'; });
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m0, a, u) => '<a href="' + u + '" rel="noreferrer">' + a + '</a>')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    t = linkLabels(t, at, keys).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    return t.replace(/\u0000(\d+)\u0000/g, (m0, i) => code[Number(i)]);
  };
  const flush = () => {
    if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; }
    if (list) { out.push('<' + list.tag + '>' + list.items.map((i) => '<li>' + inline(i) + '</li>').join('') + '</' + list.tag + '>'); list = null; }
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush();
      const buf = [];
      /* a fenced line reads as written, without the stored heading guard */
      for (i += 1; i < lines.length && !/^```/.test(lines[i]); i++) buf.push(lines[i].replace(/^ (?= *#)/, ''));
      out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
      continue;
    }
    /* a stored text's guarded # line (records.mjs guardHeadings) is the writer's own heading, a level below the record's sections */
    const g = /^ (#{1,4})\s+(\S.*)$/.exec(line);
    if (g) { flush(); out.push('<h4 class="uh">' + inline(g[2]) + '</h4>'); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { flush(); if (h[2].trim()) out.push('<h3>' + inline(h[2]) + '</h3>'); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      const rows = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i]);
      i -= 1;
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const body = rows.filter((row) => !/^\s*\|[\s|:-]+\|\s*$/.test(row));
      const [head, ...rest] = body;
      out.push('<div class="tbl"><table><thead><tr>' + cells(head).map((c) => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>'
        + rest.map((row) => '<tr>' + cells(row).map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    const li = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) {
      const tag = li[1] ? 'ul' : 'ol';
      if (para.length || (list && list.tag !== tag)) flush();
      if (!list) list = { tag, items: [] };
      list.items.push(li[3]);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    if (list && /^\s+\S/.test(line)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue; }
    if (list) flush();
    para.push(line.trim());
  }
  flush();
  return '<div class="md">' + out.join('') + '</div>';
}

/* A stored section left out of the body when the page draws it itself. */
function withoutSection(body, heading) {
  const lines = String(body || '').split('\n');
  const at = lines.findIndex((l) => l.trimEnd() === '## ' + heading);
  if (at < 0) return body;
  let end = at + 1;
  while (end < lines.length && !lines[end].startsWith('## ')) end++;
  return lines.slice(0, at).concat(lines.slice(end)).join('\n');
}

/* the card's rule (lineSet in lib/mod-core.mjs): each stored line one list item,
   a line with its own marker keeping it, so a gist never welds into one paragraph */
const LIST_MARK = /^(?:[-*+]\s|\d+[.)]\s)/;
const lineSet = (text) => String(text || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  .map((l) => (LIST_MARK.test(l) ? l : '- ' + l));

/* a question's body as its card reads it: the old file store's link and heading
   dropped (the page draws the id and name), the gist under Why and the stakes as items. */
function questionBody(body) {
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const head = lines.findIndex((l) => l.startsWith('# ') || l.startsWith('## '));
  let i = head >= 0 && lines[head].startsWith('# ') ? head + 1 : 0;
  const gist = [];
  while (i < lines.length && !lines[i].startsWith('## ')) gist.push(lines[i++]);
  const out = gist.some((l) => l.trim()) ? ['## Why', ...lineSet(gist.join('\n')), ''] : [];
  while (i < lines.length) {
    const heading = lines[i++];
    const content = [];
    while (i < lines.length && !lines[i].startsWith('## ')) content.push(lines[i++]);
    out.push(heading, ...(heading.trim() === '## Stakes' ? lineSet(content.join('\n')).concat('') : content));
  }
  return out.join('\n');
}

/* a heading with nothing under it is not drawn */
function withoutEmpty(body) {
  const lines = String(body || '').split('\n');
  return lines.filter((l, i) => {
    if (!l.startsWith('## ')) return true;
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    return j < lines.length && !lines[j].startsWith('## ');
  }).join('\n');
}

/* A question's options with their slots, read only: the pick and the answer marked; a shaped one labels its two cells by kind. */
function optionsHtml(m) {
  if (!m.options || !m.options.length) return '';
  const pick = String((m.front && m.front.pick) || '').trim().toLowerCase();
  const [then, cost] = !m.shape ? ['gets you', 'costs you'] : m.shape.kind === 'choice' ? ['you get', 'the catch'] : ['what happens', 'catch'];
  const cells = (o) => [[then, o.getsYou], [cost, o.costsYou], ['why pick it', o.whyPick], ['why not', o.whyNot], ['undo', o.undo]].filter(([, v]) => v);
  return '<section class="panel"><h2>Options</h2><ul class="tl-list opts">' + m.options.map((o) => {
    const t = String(o.type || '').trim().toLowerCase();
    const tags = (t && t === pick ? ' <span class="chip">my pick</span>' : '') + (t && t === m.chosen ? ' <span class="chip active">answered</span>' : '');
    return '<li><span class="mk id">' + esc(o.type) + '</span><div><div class="t1">' + linkLabels(esc(o.option)) + tags + '</div>'
      + (o.headline ? '<div class="t2">' + linkLabels(esc(o.headline)) + '</div>' : '')
      + '<dl class="facts opt">' + cells(o).map(([k, v]) => '<dt>' + k + '</dt><dd>' + linkLabels(esc(v)) + '</dd>').join('') + '</dl></div><span class="side"></span></li>';
  }).join('') + '</ul></section>';
}

/* A shaped question's head as its card leads: the kind's word and the two facts as chips, then the ask. */
function shapeHead(s, at, keys) {
  const facts = [[s.facts.waits, s.blocking], [s.facts.undo, s.facts.oneWay]].filter(([t]) => t)
    .map(([t, warn]) => '<span class="chip' + (warn ? ' stalled' : '') + '">' + linkLabels(esc(t), at, keys) + '</span>').join('');
  return '<div class="kh"><span class="chip active">' + esc(KIND_WORDS[s.kind]) + '</span>' + facts + '</div>'
    + (s.ask ? '<p class="ask">' + linkLabels(esc(s.ask), at) + '</p>' : '');
}

/* The kind's parts as headed panels, then the board's own lines. */
function shapeSections(s, at, keys) {
  const b = s.body;
  const text = (t) => linkLabels(esc(t), at, keys);
  const panel = (head, html) => (html ? '<section class="panel"><h2>' + head + '</h2>' + html + '</section>' : '');
  const list = (tag, items) => (items.length ? '<' + tag + ' class="shape">' + items.map((i) => '<li>' + i + '</li>').join('') + '</' + tag + '>' : '');
  const lines = (ls) => list('ul', ls.map(text));
  let out = '';
  if (s.kind === 'look') {
    out = panel('Where', b.where ? '<p class="sp">' + text(b.where) + '</p>' : '')
      + panel('Try these', list('ol', b.try.map((t) => '<b>' + text(t.do) + '</b>' + (t.expect ? ' <span class="dim">' + text(t.expect) + '</span>' : ''))))
      + panel('I already checked', lines(b.checked)) + panel('Not on screen', lines(b.offscreen));
  } else if (s.kind === 'go') {
    out = panel('A go runs, in order', list('ol', b.runs.map((r) => text(r.step) + (r.note ? ' <span class="dim">' + text(r.note) + '</span>' : '')
      + (r.oneWay ? ' <span class="amber">cannot be taken back</span>' : ''))))
      + panel('Checked', lines(b.checked)) + panel('Not checked', lines(b.unchecked));
  } else if (s.kind === 'choice') out = panel('Why my pick', b.because ? '<p class="sp">' + text(b.because) + '</p>' : '');
  else out = pointsOf(b.why.join(' ')).map((p) => panel(p.label, '<p class="sp">' + text(p.text) + '</p>')).join('')
    + (pointsOf(b.why.join(' ')).length || !b.why.length ? '' : panel('Why', '<p class="sp">' + b.why.map(text).join(' ') + '</p>')) + panel('Where', b.where ? '<p class="sp">' + text(b.where) + '</p>' : '') + panel('Steps', list('ol', b.steps.map(text)));
  return out + (b.board.length ? '<section class="panel">' + md(b.board.join('\n\n'), { at, keys }) + '</section>' : '');
}

/* The files and links a question's answer rests on: a link opens, a path reads as code. */
const evidenceHtml = (list) => (Array.isArray(list) && list.length ? '<section class="panel"><h2>Evidence</h2><ul class="shape">'
  + list.map((e) => { const v = String(e); return '<li>' + (/^https?:\/\/\S+$/.test(v) ? '<a class="link" href="' + esc(v) + '" rel="noreferrer">' + esc(v) + '</a>' : '<code>' + esc(v) + '</code>') + '</li>'; }).join('')
  + '</ul></section>' : '');

/* a session reads as its name, else "a session", never its raw id, as the track page says it */
const SESSION_FACTS = new Set(['inHand', 'session', 'fromSession', 'resumedBy']);
const SKIP_FACTS = new Set(['id', 'key', 'name', 'status', 'labelHistory', 'subscribers', 'legacyId', 'focus', 'evidence', 'growth', 'depthAtHandoff', 'kind', 'shape', 'reworded', 'placement', 'stuck']);

function factValue(k, v, at, keys, named = {}) {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (SESSION_FACTS.has(k)) return named[k] ? esc(named[k]) : 'a session';
  if (k === 'claimants') return [].concat(v).length === 1 ? 'a session' : [].concat(v).length + ' sessions';
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? esc(JSON.stringify(x)) : linkLabels(esc(String(x)), at, keys))).join(', ');
  if (typeof v === 'object') return esc(JSON.stringify(v));
  if (/^\d{4}-\d{2}-\d{2}T/.test(String(v))) return esc(dateOf(v) + ' ' + clock(v));
  return linkLabels(esc(String(v)), at, keys);
}

/* A task's place beside its id: its track, and its workstream when that is another. */
const placeHtml = (d) => (d.track === 'the inbox' ? ' <span class="dim">in ' + (d.ws ? linkLabels(esc(d.ws)) + "'s" : 'the') + ' inbox</span>'
  : d.track ? ' <span class="dim">on ' + linkLabels(esc(d.track)) + (d.ws ? ' in ' + linkLabels(esc(d.ws)) : '') + '</span>' : '');

/* a task's chip says its word, any other record its status */
const chipOf = (m) => (m.kind === 'task' && m.front && m.front.word ? m.front.word.is : m.kind === 'question' ? endedWord({ ...m.front, status: m.status }) : m.status);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/* who a run's word names: its agent's job, else the session */
/* a ready task's next: to start, to continue after the run that handed on, or to settle what it finished */
function readyNext(t) {
  const w = t.word || {};
  if (w.next === 'settle') return 'ready to settle: ' + doneWords(runnerWords(w), w) + (openSteps(t) ? ', ' + stepsWords(openSteps(t)) : '');
  if (w.next === 'continue') return 'ready to continue: ' + leftWords(runnerWords(w), w.how);
  return readyWords(t) === 'ready' ? 'ready to start' : readyWords(t).replace(/^ready/, 'ready to start');
}

/* ready, or what holds it: open tasks it depends on, the questions gating it. */
function standsRow(m) {
  const open = (m.dependsOn || []).filter((d) => !['done', 'dropped'].includes(d.status));
  const holds = open.map((d) => idLink(d.label, 'id', d.key) + placeHtml(d))
    .concat((m.gatedBy || []).map((q) => idLink(q.label, 'id', q.key)));
  const w = m.readiness.word || {};
  const runs = w.is === 'running' || w.is === 'unconfirmed';
  const word = runs ? cap(runnerWords(w) + (w.is === 'running' ? ', running' : (w.pc ? ' on ' + w.pc : '') + ', unconfirmed'))
    : w.is === 'ready' ? cap(readyNext({ word: w })) : '';
  if (!holds.length) {
    if (w.is === 'waiting') return '<div class="r">' + mark('waits') + '<span>Waiting ' + esc(w.on.join(', ')) + '.</span></div>';
    return '<div class="r">' + mark(w.is === 'running' ? 'now' : w.is === 'unconfirmed' ? 'left' : word ? 'ready' : 'waits') + (word ? '<span class="sky">' + esc(word) + ': nothing holds it.</span>'
      : '<span>Not ready: it is ' + esc(statusWords(m.status)) + '.</span>') + '</div>';
  }
  return '<div class="r">' + mark(m.gatedBy && m.gatedBy.length ? 'gated' : 'waits') + '<span>' + (word ? word + ', ' : 'Not ready: ') + 'waits on ' + holds.join(', ') + '</span></div>';
}

function mapLink(id) {
  return '<a class="link sky" href="/settings/map?focus=' + encodeURIComponent(id) + '">Settings map</a>';
}

export function recordPage(kit, m, found) {
  // a shaped question draws its ask under the title, so the facts leave it out
  const facts = m.facts || Object.entries(m.front || {}).filter(([k]) => !SKIP_FACTS.has(k) && !(m.shape && k === 'ask'));
  // labels in prose as they stood when written: a note on its day, the body on the record's first
  const at = dayOf(m.created || (m.front && m.front.created));
  const rows = facts.map(([k, v]) => [k, factValue(k, v, dayOf(m.front && m.front.updated) || at, m.refs, m.named)]).filter(([, v]) => v);
  const also = found && found.holders.length
    ? '<p class="also">' + esc(found.label) + ' also named: ' + found.holders.map((h) => '<a class="link" href="' + r(h.key) + '">' + esc(h.kind) + ' ' + esc(h.name)
      + (h.now && h.now !== found.label ? ' (now ' + esc(h.now) + ')' : '') + '</a> <span class="dim3">' + esc(h.from) + (h.to ? ' to ' + esc(h.to) : ' on') + '</span>').join(' &middot; ') + '</p>'
    : '';
  const extra = [];
  if (found?.kind === 'task') extra.push('<div class="r">' + mapLink(found.key) + '</div>');
  if (m.track) extra.push('<div class="r">' + mark('waits') + '<span>On ' + idLink(m.track, 'id', m.trackKey) + '</span></div>');
  if (m.readiness) extra.push(standsRow(m));
  if (m.dependsOn && m.dependsOn.length) extra.push('<div class="r">' + mark('waits') + '<span>Depends on ' + m.dependsOn.map((d) => idLink(d.label, 'id', d.key) + placeHtml(d) + ' <span class="dim">' + esc(statusWords(d.status)) + '</span>').join(', ') + '</span></div>');
  if (m.neededBy && m.neededBy.length) extra.push('<div class="r">' + mark('waits') + '<span>Needed by ' + m.neededBy.map((d) => idLink(d.id, 'id', d.key) + ' ' + esc(d.name || '') + placeHtml(d)).join(', ') + '</span></div>');
  if (m.gatedBy && m.gatedBy.length) extra.push('<div class="r">' + mark('gated') + '<span>Gated by ' + m.gatedBy.map((q) => idLink(q.label, 'id', q.key) + ' ' + esc(q.title || '')
    + ' <span class="amber">' + (q.blocking ? 'blocks on you' : 'needs your answer') + '</span>').join(', ') + '</span></div>');
  if (m.procedures && m.procedures.length) extra.push('<div class="r">' + mark('waits') + '<span>Procedures ' + m.procedures.map((c) => idLink(c.id, 'id', c.key) + ' ' + esc(c.name || '')
    + ' <span class="' + (c.badge === 'fresh' ? 'dim' : 'amber') + '">' + esc(c.badge) + (c.reasons.length ? ': ' + esc(reasonsText(c.reasons)) : '') + '</span>').join(', ') + '</span></div>');
  if (m.citedBy && m.citedBy.length) extra.push('<div class="r">' + mark('waits') + '<span>Open tasks citing it: ' + m.citedBy.map((t) => idLink(t.label, 'id', t.key) + ' ' + esc(t.title || '')
    + ' <span class="dim">' + esc(statusWords(t.status)) + '</span>').join(', ') + '</span></div>');
  if (m.gates && m.gates.length) extra.push('<div class="r">' + mark('gated') + '<span>Holds ' + m.gates.map((g) => idLink(g.label, 'id', g.key)).join(', ') + '</span></div>');
  if (m.override) extra.push('<div class="r">' + mark('gated') + '<span><a class="link" href="/override/' + m.override + '">Override #' + m.override + '</a> <span class="amber">waits on your ' + (OVERRIDE_ACT[m.overrideKind] || 'press') + ' or Keep</span></span></div>');
  const checklist = m.checklist && m.checklist.length ? '<section class="panel"><h2>Checklist, ' + m.checklist.filter((c) => c.done).length + ' of ' + m.checklist.length + '</h2><ul class="tl-list">'
    + m.checklist.map((c) => '<li><span class="mk">' + mark(c.done ? 'done' : 'waits') + '</span><div><div class="t1' + (c.done ? ' dim' : '') + '">' + esc(c.text) + '</div></div><span class="side"></span></li>').join('') + '</ul></section>' : '';
  const waiting = m.waitingOnUser && m.waitingOnUser.length ? '<section class="panel"><h2>Waits on you</h2><div class="rows">' + m.waitingOnUser.map((w) => '<div class="r">' + mark('gated') + '<span>' + linkLabels(esc(w), at) + '</span></div>').join('') + '</div></section>' : '';
  const verify = m.verify && m.verify.length ? '<section class="panel"><h2>Verify first</h2><div class="vf">' + m.verify.map(vfRow).join('') + '</div></section>' : '';
  const growth = m.growth && m.growth.length ? '<section class="panel"><h2>Growth</h2>' + growthHtml(m.growth) + '</section>' : '';
  /* a shaped question's gist slot repeats its shape in prose for older readers: the page draws the shape instead */
  const stored = m.kind === 'question' ? (m.shape ? withoutSection(questionBody(m.body), 'Why') : questionBody(m.body)) : m.body;
  const body = withoutEmpty(m.options && m.options.length ? withoutSection(stored, 'Options') : stored);
  const shaped = m.shape ? shapeSections(m.shape, at, m.refs) : '';
  /* a placement question tells the work in short; the task whole, as a press files it, is here */
  const draft = m.kind === 'question' && m.front && m.front.placement && m.front.placement.draft;
  const files = draft && draft.description ? '<section class="panel"><h2>The task it files</h2>' + md(draft.description, { at }) + '</section>' : '';
  const notes = m.notes && m.notes.length ? '<section class="panel"><h2>Journal</h2><ul class="notes">' + m.notes.map((n) => '<li><div class="nh">' + esc(n.at ? dateOf(n.at) + ' ' + clock(n.at) : '') + (n.actor ? ' &middot; ' + esc(n.actor) : '') + '</div>' + md(n.body, { at: dayOf(n.at) }) + '</li>').join('') + '</ul></section>' : '';
  return '<div class="rec-h"><span class="id" style="font-size:15px">' + esc(m.label) + '</span><span class="chip">' + esc(m.kind) + '</span>' + (chipOf(m) ? '<span class="chip">' + esc(statusWords(chipOf(m))) + '</span>' : '') + '</div>'
    + '<h1>' + esc(m.title || m.label) + '</h1>' + (m.shape ? shapeHead(m.shape, at, m.refs) : '') + also
    + '<div class="tgrid"><div class="col">'
    + (body.trim() ? '<section class="panel">' + md(body, { at }) + '</section>' : '') + shaped + optionsHtml(m) + files + checklist + notes + historyHtml(m.history) + '</div>'
    + '<div class="col">' + (extra.length ? '<section class="panel"><div class="rows">' + extra.join('') + '</div></section>' : '') + waiting + growth + verify
    + (m.kind === 'question' ? evidenceHtml(m.front && m.front.evidence) : '')
    + (rows.length ? '<section class="panel"><h2>Fields</h2><dl class="facts">' + rows.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + v + '</dd>').join('') + '</dl></section>' : '')
    + '</div></div>';
}

/* the old words beside the new, for a record's history and an override's request. */
const beside = (head, text) => '<div><div class="nh">' + head + '</div>' + (text ? md(text) : '<p class="dim">(empty)</p>') + '</div>';

/* Every text change a record had, folded until opened. */
function historyHtml(rows) {
  if (!rows || !rows.length) return '';
  return '<details class="panel hist"><summary>History, ' + plural(rows.length, 'change', 'changes') + '</summary><ul class="notes">'
    + rows.map((h) => '<li><div class="nh">#' + h.id + ' &middot; ' + esc(dateOf(h.at) + ' ' + clock(h.at)) + (h.actor ? ' &middot; ' + esc(h.actor) : '') + ' &middot; ' + esc(h.field)
      + (h.why ? ' &middot; ' + esc(h.why) : '') + '</div><div class="ba">' + beside('Before', h.old) + beside('After', h.new) + '</div></li>').join('')
    + '</ul></details>';
}

/* What the request does, in its own count: a fix rewrites text, whatever found it wrong */
const OVERRIDE_CHIP = { fix: 'rewrite', withdraw: 'withdraw', scrub: 'scrub' };
/* the press that carries a request out names its act */
const OVERRIDE_ACT = { fix: 'Fix', withdraw: 'Withdraw', scrub: 'Scrub' };
function overrideWords(m) {
  const kinds = [...new Set(m.records.map((x) => x.kind).filter(Boolean))];
  const n = m.records.length;
  const what = kinds.length === 1 ? plural(n, kinds[0], kinds[0] + 's') : plural(n, 'record', 'records');
  /* each ruling is marked; the rest of a withdraw are an undone import's knowledge records */
  const rulings = m.records.filter((x) => x.reversal).length;
  const facts = n - rulings;
  return m.kind === 'withdraw' ? 'Withdraws ' + [rulings ? (rulings === 1 ? 'a ruling' : rulings + ' rulings') + ' you never made' : '',
    facts ? (facts === 1 ? 'a knowledge record' : facts + ' knowledge records') + ' an undone import wrote' : ''].filter(Boolean).join(' and ')
    : m.kind === 'scrub' ? 'Scrubs a secret or a personal detail from ' + what
      : 'Rewrites the text of ' + what + ' already in use';
}

/* An override request's whole before and after, read only: the presses live in the app.
   A scrub shows the after and never the text it removes. */
export function overridePage(kit, m) {
  const field = (x, f) => '<div class="nh" style="margin-top:8px">' + esc(f.field) + '</div>' + (x.removed
    ? '<p class="amber">The text this request removes is not shown here.</p><div class="ba one">' + beside('After', f.after) + '</div>'
    : '<div class="ba">' + beside('Before', f.before) + beside('After', f.after) + '</div>');
  const recs = m.records.map((x) => '<section class="panel"><h2 class="fh">' + idLink(x.id, 'id', x.key) + ' <span class="chip">' + esc(x.kind) + '</span>' + (x.reversal ? ' <span class="chip stale">a reversal of a ruling</span>' : '') + '</h2>'
    + '<p style="margin:0 0 10px">' + esc(x.name) + '</p>' + (x.gone ? '<p class="dim">This record is gone.</p>' : x.fields.map((f) => field(x, f)).join('')) + '</section>').join('');
  const facts = [['asked by', 'a session'], ['asked', dateOf(m.at) + ' ' + clock(m.at)], ['why', m.reason], ['measured', m.text]]
    .map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('');
  return '<div class="rec-h"><span class="id" style="font-size:15px">Override #' + m.request + '</span><span class="chip">' + esc(OVERRIDE_CHIP[m.kind] || m.kind) + '</span>'
    + (m.reversal ? '<span class="chip stale">a reversal of a ruling</span>' : '') + (m.stale ? '<span class="chip stale">' + esc(m.stale) + '</span>' : '') + '</div>'
    + '<h1>' + esc(m.summary) + '</h1>'
    + '<p class="lede">' + esc(overrideWords(m)) + '. ' + esc(OVERRIDE_ACT[m.kind] || 'Press') + ' or Keep it on its card in the app; this page only reads.</p>'
    + '<section class="panel" style="margin-bottom:14px"><dl class="facts">' + facts + '</dl>'
    + (m.unreached ? '<p class="dim" style="margin:10px 0 0">A scrub cannot reach ' + esc(m.unreached.join('; ')) + '. If it was a secret, rotate it.</p>' : '') + '</section>'
    + '<div style="display:flex;flex-direction:column;gap:14px">' + recs + '</div>';
}

/* ---- the open set, search, sign in, not found -------------------------------------- */

/* Each item's second line: what it waits on you for, where it sits and since when. */
function needMeta(i) {
  const where = i.kind === 'question' ? (i.ws ? [i.ws] : []) : i.wsIds;
  const head = i.kind === 'question' ? (i.blocking ? '<span class="amber">blocks on you</span>' : 'waits on you')
    : i.kind === 'handoff' ? 'waits on you, from handoff ' + idLink(i.handoff, 'nw', i.handoffKey) + ' on ' + idLink(i.id, 'nw', i.key)
      : pressWords(i) + (i.kind === 'override' ? ', ' + plural(i.count, 'record', 'records') : '');
  const at = i.kind === 'question' ? i.created : i.at;
  return [head, where.length ? linkLabels(esc(where.join(', '))) : '', i.kind === 'question' && i.project ? esc(i.project) : '', at ? esc(shortDate(at)) : '',
    i.kind === 'question' && i.gates.length ? holdsHtml(i.gates) : ''].filter(Boolean).join(' &middot; ');
}

/* a snoozed question by name, no id, its wake in the shared words with the waking record linked;
   read only, so no Wake press. Its project shows where the page holds every project */
function asleepRow(i, today, several) {
  const w = asleepWake(i.snooze, today);
  const words = w.pieces.map((x, n) => {
    const t = n ? x.text : x.text.charAt(0).toUpperCase() + x.text.slice(1);
    return x.record ? '<a class="nw" href="' + r(i.wakeKey || x.text) + '">' + esc(t) + '</a>' : esc(t);
  }).join('');
  return '<li><div><a href="' + r(i.key || i.id) + '">' + esc(i.text) + '</a></div><div class="t2 dim3">'
    + [words, several && i.project ? esc(i.project) : ''].filter(Boolean).join(' &middot; ') + '</div></li>';
}
const asleepFold = (m) => (m.asleep && m.asleep.length ? '<details class="panel asleep" id="asleep"><summary>Asleep (' + m.asleep.length + ')</summary><ul class="hits">'
  + m.asleep.map((i) => asleepRow(i, m.today, !m.project)).join('') + '</ul></details>' : '');

export function needsYouPage(kit, m) {
  const rows = m.items.map((i) => '<li><div>' + needLine(i) + '</div><div class="t2 dim">' + needMeta(i) + '</div></li>').join('');
  return '<h1 class="fh" style="display:flex;align-items:center;gap:10px">' + kit.face(m.face, 24) + 'Needs you' + (m.project ? ' in ' + esc(m.project) : '') + '</h1>'
    + '<p class="lede">Everything that waits on you' + (m.project ? ' in this project' : '') + ': open questions, the blocking ones first; what live handoffs say waits on you; '
    + 'then override requests, which you press on Home in the app or on the card, and tracks with a review due.' + (m.asleep && m.asleep.length ? ' Asleep, folded below: snoozed questions and what wakes each; they wait on no one until then.' : '')
    + (m.project ? ' <a class="link sky" href="/needs-you">Every project</a>.' : '') + '</p>'
    + '<section class="panel">' + (rows ? '<ul class="hits">' + rows + '</ul>' : '<p class="empty">Nothing waits on you.</p>') + '</section>' + asleepFold(m);
}

export function searchPage(kit, m) {
  const rows = m.hits.map((h) => '<li><div>' + idLink(h.id, 'id', h.key) + ' <span class="chip">' + esc(h.kind) + '</span> ' + esc(h.name) + '</div>'
    + (h.status || h.note ? '<div class="t2 dim">' + esc([h.status, h.note ? 'found in its journal' : ''].filter(Boolean).join(', ')) + '</div>' : '') + '</li>').join('');
  return '<h1>Search</h1><form class="find" action="/search" role="search" style="margin:0 0 16px"><input type="search" name="q" value="' + esc(m.text) + '" aria-label="Search the board" autofocus></form>'
    + '<section class="panel">' + (m.text ? (rows ? '<ul class="hits">' + rows + '</ul>' : '<p class="empty">Nothing matches ' + esc(m.text) + '.</p>') : '<p class="empty">Type words to find, or a label such as T-79.</p>') + '</section>';
}

/* The ways to a login link; one place, so the tray and CLI wording stays in step. */
export const SIGN_IN_STEPS = [
  'On a PC that has this board\'s device token, open the board from the AskerDo tray, or run askerdo login there.',
  'The link opens this page signed in, and the browser stays signed in for 90 days.',
  'For your phone, run askerdo login --print on the PC and open the link it prints on the phone within five minutes: each link works once.',
];

export function signInPage(kit) {
  return '<div class="signin"><h1 style="display:flex;align-items:center;gap:10px">' + kit.face('app', 24) + 'Sign in to the board</h1>'
    + '<p class="lede">This browser has no login yet, so the board shows nothing.</p><ol>' + SIGN_IN_STEPS.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol></div>';
}

export function notFoundPage(kit, what) {
  return '<h1>Nothing here</h1><p class="lede">' + esc(what) + '</p><p><a class="link sky" href="/">Back to the overview</a></p>';
}
