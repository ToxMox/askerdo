/* The board's Notifications page, drawn on the
   server from the notifyView verb. Every control is a plain form, so a save works with the script off; the
   script posts it and swaps the page in place. A key is never typed here: its links open the PC's own page. */
import { esc } from './draw.mjs';
import { PATH, pageHref } from './notifications.mjs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const attr = (k, v) => ' ' + k + '="' + esc(v) + '"';
const hidden = (k, v) => '<input type="hidden"' + attr('name', k) + attr('value', v) + '>';
const pad2 = (n) => String(n).padStart(2, '0');
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
const sentence = (s) => cap(s).replace(/\.$/, '') + '.';
const plural = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
const listed = (l) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);

const svg = (inner) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + inner + '</svg>';
const PHONE = svg('<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>');
const ICONS = {
  popup: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  pushover: PHONE, ntfy: PHONE,
  slack: svg('<path d="M5 9h15M4 15h15M10 4 8 20M16 4l-2 16"/>'),
  discord: svg('<path d="M4 5h16v11h-9l-5 4v-4H4z"/><path d="M9 10.5h.01M15 10.5h.01"/>'),
  webhook: svg('<path d="M8 5 2.5 12 8 19M16 5l5.5 7L16 19M13.5 4l-3 16"/>'),
};
const LOCK = svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>');

/* ---- times, on the board's clock ---- */

const dayOf = (d) => MONTHS[d.getMonth()] + ' ' + d.getDate();
function whenWords(stamp, now) {
  const d = new Date(stamp);
  if (!Number.isFinite(d.getTime())) return '';
  const time = d.getHours() + ':' + pad2(d.getMinutes());
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  return d.toDateString() === new Date(now).toDateString() ? time : d.toDateString() === before.toDateString() ? 'yesterday ' + time : dayOf(d);
}
/* a key's day comes as a plain date, which Date would read in UTC */
const dateWords = (day) => { const m = /^\d{4}-(\d\d)-(\d\d)/.exec(String(day || '')); return m ? MONTHS[m[1] - 1] + ' ' + Number(m[2]) : ''; };

/* ---- controls ---- `fk` names a control across a redraw, so the focus comes back to it */

/* `open` is the card open now, which a save anywhere leaves open; `at` is the card the form is on */
const form = (st, what, inner, { id = '', at = id, open = st.edit, cls = '' } = {}) => '<form method="post"' + attr('action', PATH + '/' + what) + (cls ? attr('class', cls) : '') + '>'
  + (id ? hidden('id', id) : '') + (at ? hidden('at', at) : '') + (open ? hidden('open', open) : '') + inner + '</form>';
const flip = (name, prefix, on, label, words = '') => '<button type="submit" class="tog"' + attr('name', name) + attr('value', prefix + (on ? 'off' : 'on'))
  + attr('data-fk', name + ' ' + prefix) + ' role="switch" aria-checked="' + on + '"' + (words ? '' : attr('aria-label', label)) + '><span class="sw' + (on ? ' on' : '') + '"></span>' + esc(words) + '</button>';
const seg = (name, value, choices, label) => '<span class="seg" role="group"' + attr('aria-label', label) + '>' + choices.map(([v, words]) => '<button type="submit"' + attr('name', name) + attr('value', v)
  + attr('data-fk', name + ' ' + v) + (v === value ? ' class="on" aria-pressed="true"' : '') + '>' + esc(words) + '</button>').join('') + '</span>';
/* the browser's own Save: the script saves a field as it is left, and hides this one */
const SAVE = '<button type="submit" class="gbtn nojs">Save</button>';
const field = (name, value, more = '') => '<input class="fld"' + attr('name', name) + attr('value', value) + attr('data-drawn', value) + more + '>';
const times = (q, label) => [['from', 'quietFrom', q.from, ' from'], ['to', 'quietTo', q.to, ' until']]
  .map(([word, name, value, aria]) => '<span class="nw">' + word + ' ' + field(name, value, ' type="time" data-save' + attr('aria-label', label + aria)) + '</span>').join(' ') + SAVE;
/* a link to this PC's own page for keys: the script knows its address and shows it */
const onPc = (query, words, cls = 'gbtn') => '<a' + attr('class', cls) + attr('data-pc', query) + ' hidden>' + esc(words) + '</a>';
const note = (words, bad = true) => '<div class="note ' + (bad ? 'no' : 'ok') + '" role="' + (bad ? 'alert' : 'status') + '">' + words + '</div>';
const row = (name, hint, value) => '<div class="ner"><div class="k">' + esc(name) + (hint ? '<span>' + esc(cap(hint)) + '</span>' : '') + '</div><div class="v">' + value + '</div></div>';

/* ---- 1. the switch, the pause and the quiet hours ---- */

function topPanel(v, st) {
  const pause = v.pause.label ? '<span class="bl"><b>Paused ' + esc(v.pause.label) + '</b><button type="submit" class="gbtn" name="pause" value="resume" data-fk="pause">Resume</button></span>'
    : '<span class="bl">Pause ' + seg('pause', '', [['hour', '1 hour'], ['tomorrow', 'Until tomorrow'], ['until-resume', 'Until I resume']], 'Pause') + '</span>';
  const none = !v.quiet.from || !v.quiet.to || v.quiet.from === v.quiet.to;
  return '<section class="panel">' + form(st, 'set', flip('on', '', v.on, '', 'Send notifications') + pause, { cls: 'nbar' })
    + '<div class="nline">' + form(st, 'set', '<b>Quiet</b> ' + times(v.quiet, 'Quiet') + '<span class="dim3">' + (none ? 'none set' : esc(v.zone) + ' time') + '</span>', { cls: 'nf' })
    + form(st, 'set', flip('blockers', '', v.quiet.blockers, '', 'Questions that hold up work still come through')) + '</div>'
    + (v.held === 'quiet' ? '<p class="nnow">It is quiet now, so nothing is sent' + (v.quiet.blockers ? ' but a question that holds up work' : '') + '.</p>' : '') + '</section>';
}

/* ---- 2. what goes where ---- */

const columns = (v) => [{ id: 'popup', name: 'Popup', kind: 'popup', on: v.popup.on }, ...v.places];
function ticksPanel(v, st) {
  const cols = columns(v);
  const head = '<thead><tr><th><span class="sr">What happened</span></th>' + cols.map((c) => '<th scope="col"' + (c.on ? '' : ' class="off"') + attr('title', c.name + (c.on ? '' : ', switched off')) + '>' + ICONS[c.kind] + '<span>' + esc(c.name) + '</span></th>').join('') + '</tr></thead>';
  let group = '';
  const rows = v.events.map((e) => {
    const top = e.group === group ? '' : '<tr class="grp"><td' + attr('colspan', cols.length + 1) + '><span class="eyebrow">' + esc(e.group) + '</span></td></tr>';
    group = e.group;
    return top + '<tr><td>' + esc(e.label) + (e.hint ? '<span>' + esc(e.hint) + '</span>' : '') + '</td>' + cols.map((c) => {
      const on = (v.ticks[c.id] || []).includes(e.key);
      const cell = c.id + '|' + e.key + '|';
      return '<td' + (c.on ? '' : ' class="off"') + '><button type="submit" class="nck' + (on ? ' on' : '') + '" name="tick"' + attr('value', cell + (on ? 'off' : 'on')) + attr('data-fk', 'tick ' + cell)
        + ' role="checkbox" aria-checked="' + on + '"' + attr('aria-label', e.label + ': ' + c.name) + '></button></td>';
    }).join('') + '</tr>';
  }).join('');
  return '<section class="panel" id="n-what"><h2>What goes where</h2>' + form(st, 'set', '<table class="mx"' + attr('style', '--n:' + cols.length) + '>' + head + '<tbody>' + rows + '</tbody></table>', { cls: 'mxw' }) + '</section>';
}

/* ---- 3. where they go ---- */

function card(st, id, { icon, name, kind, sum, on, open, switches, body, foot = '', line = '' }) {
  const edit = '<a class="gbtn"' + attr('href', pageHref(open ? {} : { edit: id }) + (open ? '' : '#p-' + id)) + attr('data-fk', 'edit ' + id) + ' data-swap aria-expanded="' + open + '">' + (open ? 'Close' : 'Edit') + '<span class="sr"> ' + esc(name) + '</span></a>';
  const test = form(st, 'test', '<button type="submit" class="gbtn" data-busy="Sending"' + attr('data-fk', 'test ' + id) + '>Test<span class="sr"> ' + esc(name) + '</span></button>', { id });
  return '<div class="npl' + (open ? ' open' : '') + (on ? '' : ' dimmed') + '"' + attr('id', 'p-' + id) + '><div class="hd"><div class="ic">' + icon + '</div><div class="tx"><div class="nm">' + esc(name) + (kind ? ' <small>' + esc(kind) + '</small>' : '')
    + '</div><div class="sm">' + esc(sum) + '</div></div><div class="ac">' + test + edit + switches + '</div></div>' + line + (open ? '<div class="ned">' + body + '</div>' : '') + foot + '</div>';
}

const SOUND_WORDS = { Default: 'Default', IM: 'Instant message', Mail: 'Mail', Reminder: 'Reminder', SMS: 'Text message', silent: 'No sound' };
function soundWords(name) {
  const m = /^Looping\.(Alarm|Call)(\d*)$/.exec(name);
  return m ? m[1] + ' ' + (m[2] || '1') : SOUND_WORDS[name] || name;
}

function popupCard(v, st) {
  const pcs = v.popup.pcs;
  const shows = pcs.filter((p) => p.on && p.draws).map((p) => p.pc);
  const facts = (p) => [!p.draws ? 'cannot show a popup' : '', p.connected ? '' : 'not connected now'].filter(Boolean).join(', ');
  const rows = pcs.map((p) => '<div class="npcr"><span class="w"><b>' + esc(p.pc) + '</b>' + (facts(p) ? '<small>' + facts(p) + '</small>' : '') + '</span>'
    + form(st, 'set', flip('pcOn', p.pc + '|', p.on, '', 'Popup') + flip('pcSound', p.pc + '|', p.sound, '', 'Sound'), { at: 'popup' }) + '</div>').join('');
  const names = [...v.popup.soundNames.filter((s) => s !== 'silent'), 'silent'];
  const ticked = v.events.filter((e) => (v.ticks.popup || []).includes(e.key));
  const sounds = ticked.map((e) => '<label><span>' + esc(e.label) + '</span><select class="fld"' + attr('name', 'sound.' + e.key) + attr('data-fk', 'sound ' + e.key) + ' data-save>'
    + names.map((s) => '<option' + attr('value', s) + (s === (v.popup.sounds[e.key] || 'Default') ? ' selected' : '') + '>' + esc(soundWords(s)) + '</option>').join('') + '</select></label>').join('');
  const body = (rows || '<p class="nnow">No PC has said hello to this board yet. Each one shows here once its AskerDo is updated.</p>')
    + (sounds ? '<h3>Sounds</h3><p class="ft">The same on every Windows PC. A Mac plays its own alert sound.</p>' + form(st, 'set', sounds + SAVE, { at: 'popup', cls: 'nsnd' }) : '');
  return card(st, 'popup', {
    icon: ICONS.popup, name: 'Popup', kind: 'on your PCs', on: v.popup.on, open: st.edit === 'popup', body,
    sum: shows.length ? 'Shows on ' + listed(shows) + '.' : 'Shows on no PC.',
    switches: form(st, 'set', flip('popup', '', v.popup.on, 'Popup on'), { at: 'popup' }), line: saidOf('popup', st),
  });
}

const WAITS = [['0', 'At once'], ['2', 'After 2 min'], ['5', 'After 5 min'], ['15', 'After 15 min']];
const QUIETS = [['same', 'Same as above'], ['own', 'Own times'], ['none', 'None']];
const LOUD = { normal: 'Normal', high: 'High', emergency: 'Repeat until I answer' };

const lastPart = (k) => String(k).split(/[\\/]/).filter(Boolean).pop() || String(k);
/* what a place is held to, by name; a closed one keeps its place in the list until it is taken out */
function chosenOf(v, only) {
  const project = (k) => (v.choices.projects.find((p) => p.key === k) || { name: lastPart(k) }).name;
  const track = (k) => { const t = v.choices.tracks.find((x) => x.key === k); return t ? t.id + ' ' + t.name : 'a closed track'; };
  return { projects: only.projects.map((k) => [k, project(k)]), tracks: only.tracks.map((k) => [k, track(k)]) };
}

function placeSum(v, p) {
  const s = [p.wait ? 'If unanswered after ' + p.wait + ' min' : 'At once'];
  if (p.only) { const c = chosenOf(v, p.only); const l = [...c.projects, ...c.tracks].map((x) => x[1]); s.push(l.length ? 'only ' + listed(l) : 'only the projects you choose, none yet'); } else s.push('all projects');
  if (p.quiet.mode !== 'same') s.push(p.quiet.mode === 'own' ? 'own quiet times' : 'no quiet times');
  if (p.detail === 'discreet') s.push('without names');
  return s.join(', ') + '.';
}

const pick = (name, key, on, words) => '<button type="submit" class="npk' + (on ? ' on' : '') + '"' + attr('name', name) + attr('value', key + '|' + (on ? 'off' : 'on')) + attr('data-fk', name + ' ' + key) + ' aria-pressed="' + on + '">' + esc(words) + '</button>';
function onlyRow(v, p, f) {
  let more = '';
  if (p.only) {
    const c = chosenOf(v, p.only);
    const rest = v.choices.projects.filter((x) => !p.only.projects.includes(x.key));
    const free = v.choices.tracks.filter((t) => !p.only.tracks.includes(t.key));
    more = f('<span class="picks">' + [...c.projects.map(([k, n]) => pick('project', k, true, n)), ...rest.map((x) => pick('project', x.key, false, x.name)), ...c.tracks.map(([k, n]) => pick('track', k, true, n))].join('') + '</span>')
      + (free.length ? f('<select class="fld" name="track" data-save' + attr('data-fk', 'add track') + ' aria-label="Add a track"><option value="">Add a track</option>'
        + free.map((t) => '<option' + attr('value', t.key + '|on') + '>' + esc(t.id + ' ' + t.name) + '</option>').join('') + '</select>' + SAVE) : '');
  }
  return row('Projects', '', f(seg('only', p.only ? 'some' : 'all', [['all', 'All projects'], ['some', 'Only these']], 'Projects')) + more);
}

/* the kind's own fields that are no key, drawn from its table, so a kind added later needs nothing here */
function fieldRow(k, x, p, f) {
  const value = String(p[x.key] ?? '');
  const name = 'field.' + x.key;
  if (x.type === 'choice') {
    const loud = k.kind === 'pushover' && x.key === 'blockers';
    return row(loud ? 'A question that holds up work' : x.label, loud ? 'How loud Pushover makes it.' : x.hint, f(seg(name, value, x.choices.map((c) => [c.value, loud ? LOUD[c.value] || c.label : c.label]), x.label)));
  }
  const more = attr('data-fk', name) + attr('aria-label', x.label) + ' spellcheck="false"';
  const input = x.type === 'template' ? '<textarea class="fld" rows="3"' + attr('name', name) + attr('data-drawn', value) + more + '>\n' + esc(value) + '</textarea>'
    : field(name, value, more + (x.def ? attr('placeholder', x.def) : ''));
  return row(x.label, x.hint, f(input + '<button type="submit" class="gbtn">Save</button>', 'nf wide'));
}

/* A press that cannot be taken back asks once more, in the card. */
function sure(st, p, ask, words, doing, what, fields) {
  const at = (q) => pageHref({ edit: p.id, ...q }) + '#p-' + p.id;
  if (st.edit !== p.id || st.ask !== ask) return '<a class="gbtn"' + attr('href', at({ ask })) + attr('data-fk', 'ask ' + ask) + ' data-swap>' + words + '</a>';
  return form(st, what, fields + '<button type="submit" class="gbtn nwarn"' + attr('data-fk', 'ask ' + ask) + '>' + doing + '</button>', { id: p.id, ...(what === 'place' ? { open: '' } : {}) })
    + '<a class="gbtn"' + attr('href', at({})) + ' data-swap>Keep it</a>';
}

function keyRow(x, p, st) {
  const k = p.keys[x.key] || { set: false };
  const state = k.again ? '<span class="red">Must be entered again: the board can no longer open it</span>' : k.set ? '<span>Saved' + (k.at ? ' ' + dateWords(k.at) : '') + '</span>' : '<span>Not set' + (x.required ? '' : ', not needed') + '</span>';
  return row(x.label, '', state + onPc('place=' + p.id + '&field=' + x.key, k.set ? 'Replace' : 'Enter') + (k.set ? sure(st, p, 'key.' + x.key, 'Delete', 'Delete this key', 'key', hidden('key', x.key)) : ''));
}

const NO_PC = '<p class="ft nopc">Keys are entered on one of your PCs, never on this page: there, open Notifications from AskerDo\'s icon and press Edit.</p>';
function placeCard(v, p, st) {
  const k = v.kinds.find((x) => x.kind === p.kind) || { kind: p.kind, label: p.kind, fields: [] };
  const open = st.edit === p.id;
  const f = (inner, cls = 'nf') => form(st, 'place', inner, { id: p.id, cls });
  const secret = k.fields.filter((x) => x.secret);
  const label = (key) => (k.fields.find((x) => x.key === key) || { label: key }).label.toLowerCase();
  const body = !open ? '' : row('Name', '', f(field('name', p.name, ' maxlength="40" aria-label="Name" data-fk="name"') + '<button type="submit" class="gbtn">Save</button>', 'nf wide'))
    + row('Wait first', 'Answer in time and nothing is sent.', f(seg('wait', String(p.wait), WAITS, 'Wait first')))
    + onlyRow(v, p, f)
    + row('Quiet times', '', f(seg('quiet', p.quiet.mode, QUIETS, 'Quiet times')) + (p.quiet.mode === 'own' ? f(times(p.quiet, 'Own quiet times')) : ''))
    + row('What it says', 'Without names shows only that something waits.', f(seg('detail', p.detail, [['full', 'Full'], ['discreet', 'Without names']], 'What it says')))
    + k.fields.filter((x) => !x.secret).map((x) => fieldRow(k, x, p, f)).join('') + secret.map((x) => keyRow(x, p, st)).join('')
    + row('Remove this place', 'Its settings and keys go with it.', sure(st, p, 'remove', 'Remove', 'Remove ' + esc(p.name), 'place', hidden('op', 'remove'))) + NO_PC;
  const foot = p.needs.length ? '<p class="ft bad">Cannot send yet: it needs its ' + esc(listed(p.needs.map(label))) + '. ' + onPc('place=' + p.id, 'Enter it', 'link sky') + '</p>'
    : p.failing ? '<p class="ft bad">Stopped: ' + esc(p.failing.reason || 'the service refused it') + '. It sends again once you edit it or its Test passes.</p>'
      : p.lastOk ? '<p class="ft ok"><b>Works.</b> Last sent ' + esc(whenWords(p.lastOk, st.now)) + '.</p>' : '<p class="ft">Nothing sent yet.</p>';
  return card(st, p.id, {
    icon: ICONS[p.kind] || ICONS.webhook, name: p.name, kind: p.name === k.label ? '' : k.label, sum: placeSum(v, p), on: p.on, open, body, foot, line: saidOf(p.id, st),
    switches: form(st, 'place', flip('on', '', p.on, p.name + ' on'), { id: p.id }),
  });
}

/* What a Test or a refused save of this card came to. */
function saidOf(id, st) {
  if (st.refused && st.refused.id === id) return note('<b>Not saved.</b> ' + esc(sentence(st.refused.why)));
  const t = st.tested;
  if (!t || t.id !== id) return '';
  if (!t.ok) return note('<b>The test did not go out.</b> ' + esc(sentence(t.why || 'the service refused it')));
  return note(id === 'popup' ? 'The test shows on ' + esc(listed(t.pcs)) + ' now.' : 'The test was sent.', false);
}

/* The PCs that still keep places of their own, and the ones too old to hand them over. */
function movingLines(v, st) {
  const own = v.popup.pcs.filter((p) => p.places.length).map((p) => {
    const names = p.places.map((x) => x.name || x.kind);
    const away = p.places.filter((x) => x.away).map((x) => x.name || x.kind);
    return '<div class="nmove"><span><b>' + esc(p.pc) + '</b> has ' + plural(p.places.length, 'place') + ' of its own: ' + esc(listed(names)) + '.'
      + (away.length ? ' ' + esc(listed(away)) + ' sent only while you were away; here ' + (away.length === 1 ? 'it sends' : 'they send') + ' always.' : '') + '</span>'
      + (p.moving ? '<span class="dim3">' + (p.connected ? 'Moving now' : 'Moves when ' + esc(p.pc) + ' is next on') + '</span>'
        : form(st, 'set', '<button type="submit" class="gbtn" name="move"' + attr('value', p.pc) + attr('data-fk', 'move ' + p.pc) + '>Move them here</button>')) + '</div>';
  });
  const old = v.older.length ? ['<div class="nmove"><span><b>' + esc(listed(v.older)) + '</b> ' + (v.older.length === 1 ? 'runs an older AskerDo and sends by itself until it is updated' : 'run an older AskerDo and send by themselves until they are updated') + '.</span></div>'] : [];
  return [...own, ...old].join('');
}

/* Only what holds: the words follow where the unlocking key really is. */
function keyWords(s) {
  const never = 'You can replace or delete a key, but it is never shown again, not even to you.';
  if (s.problem) return '<span class="red">Keys cannot be used now: ' + esc(s.problem.replace(/\.$/, '')) + '.</span>';
  if (s.where === 'memory') return 'This board has no data folder, so it forgets its keys when it stops. ' + never;
  return 'Keys are kept encrypted, in a private file where your board runs. ' + never
    + (s.weak ? ' What opens that file lies in the same folder, so a copy of the whole folder holds both. To keep it apart, give the board\'s container the setting <code>ASKERDO_NOTIFY_KEY</code> (32 random bytes in base64); it moves over by itself.' : '');
}

function placesPanel(v, st) {
  const adds = v.kinds.map((k) => onPc('add=' + k.kind, k.label)).join('');
  return '<section class="panel" id="n-where"><h2>Where they go</h2>' + popupCard(v, st) + v.places.map((p) => placeCard(v, p, st)).join('') + movingLines(v, st)
    + '<div class="nadd"><span>Add a place</span>' + adds + '<span class="nopc">from one of your PCs: there, open Notifications from AskerDo\'s icon.</span></div>'
    + '<p class="nlock">' + LOCK + '<span>' + keyWords(v.sealing) + ' ' + onPc('', 'Keys and the editor on this PC', 'link sky') + '</span></p></section>';
}

/* ---- 4. the last notifications ---- */

const LEADS = {
  blocking: 'Holds up work', open: 'Question', woken: 'Back from a snooze', closed: 'Settled', 'needs-you': 'Waits on you', handoff: 'Handoff',
  track: 'Woke up', depth: 'Nearly full', 'task-completed': 'Done', 'task-dropped': 'Dropped', 'plan-closed': 'Closed',
};
const WHY = { settled: 'answered in time', quiet: 'quiet hours', paused: 'paused', off: 'switched off', late: 'the board was not running', many: 'too many at once', nobody: 'no PC was connected' };
/* a question back on its day waits these out */
const HOLDS = { quiet: ' waits for the quiet hours to end', paused: ' waits for the pause to end' };
function wentWords(to) {
  const sent = to.filter((t) => t.how === 'sent').map((t) => esc(t.name) + (t.after ? ', after ' + t.after + ' min' : ''));
  const waits = to.filter((t) => t.how === 'waiting').map((t) => esc(t.name) + (HOLDS[t.why] || (t.after ? ' waits ' + t.after + ' min first' : ' is on its way')));
  const not = new Map();
  for (const t of to.filter((x) => x.how === 'not')) { const w = WHY[t.why] || t.said || 'it failed'; not.set(w, [...(not.get(w) || []), t.name]); }
  return [sent.length ? '<span>' + sent.join(sent.some((s) => s.includes(',')) ? '; ' : ', ') + '</span>' : '', ...waits.map((w) => '<span class="no">' + w + '</span>'),
    ...[...not].map(([w, names]) => '<span class="no">Not sent to ' + esc(listed(names)) + ': ' + esc(w) + '</span>')].join('');
}
function lastPanel(v, now) {
  const rows = v.sent.map((s) => '<li><time' + attr('datetime', s.at) + '>' + esc(whenWords(s.at, now)) + '</time><span class="w">' + (LEADS[s.event] ? LEADS[s.event] + ': ' : '') + esc(s.title) + '</span><span class="to">' + wentWords(s.to) + '</span></li>').join('');
  return '<section class="panel"><h2>Last notifications</h2>' + (rows ? '<ul class="nlg">' + rows + '</ul>' : '<p class="nnow">Nothing yet. What the board sends, and what it held back, shows here.</p>') + '</section>';
}

/* `st`: { edit, ask, now, refused: { id, why }, tested: { id, ok, why, pcs } } */
export function notificationsPage(v, st) {
  const lost = st.refused && !(st.refused.id === 'popup' || v.places.some((p) => p.id === st.refused.id)) ? note('<b>Not saved.</b> ' + esc(sentence(st.refused.why))) : '';
  return '<div class="nt"' + attr('data-back', pageHref(st)) + '><h1>Notifications</h1><p class="lede">The board sends these, so you set them up once for every PC. A PC that is off never stops them.</p>'
    + lost + topPanel(v, st) + ticksPanel(v, st) + placesPanel(v, st) + lastPanel(v, st.now) + '</div>';
}
