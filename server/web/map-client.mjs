/* The board owns both the graph and the values. No changes are optimistic. */
import { esc } from './draw.mjs';

const root = document.getElementById('ad-focus');
const q = s => root.querySelector(s);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const groups = {
  'Quick controls': ['agent.on', 'main.on', 'dispatch.stateNote'],
  'Session continuity': ['main.on', 'main.strategy', 'main.window', 'main.wrap'],
  'Agent continuity': ['agent.on', 'agent.strategy', 'agent.soft', 'agent.hard', 'agent.remind'],
  'Agent briefs': ['dispatch.stateNote', 'dispatch.outputRule', 'dispatch.inject'],
  'Tests and review': ['tests.policy', 'tests.pinWording', 'review.depth', 'review.tasks', 'review.ignore'],
  'Workspace': ['doctor.drift', 'pointers.knowledge', 'placement.mode', 'band.colour', 'session.name'],
};
let group = Object.keys(groups)[0];
let model = JSON.parse(document.getElementById('gdata').textContent);
let nodes, busy = false, sequence = 0, draft = null;
const pages = [0, 0];
const all = () => [...nodes.values()];
const node = id => nodes.get(id);
const status = message => { q('.status').textContent = message; };
const kind = n => n.kind === 'default' ? 'Default' : cap(n.kind);
const word = n => ['default', 'project'].includes(n.kind) ? kind(n) : kind(n) + ' ' + n.id.split(':')[0];
const count = (n, term) => n + ' ' + term + (n === 1 ? '' : 's');
const display = (v, r) => typeof v === 'boolean' ? v ? 'On' : 'Off'
  : Array.isArray(v) ? v.join(', ') || 'None' : r.choices?.[v] ?? ((String(v) || 'Empty') + (r.kind === 'percent' ? '%' : ''));
const label = n => esc(n.name);

root.innerHTML = '<h1>Settings map</h1><div class="tools">'
  + '<button id="ad-back" aria-label="Previous selection" disabled>←</button>'
  + '<input type="search" aria-label="Find project, workstream, track or task" placeholder="Find by name or ID" autocomplete="off">'
  + '<a id="ad-global" href="/settings/map" data-go="default">Everywhere</a><a href="/settings">All settings</a></div>'
  + '<div class="results" hidden></div><div class="status" role="status"></div>'
  + '<div class="field"><svg class="lines" aria-hidden="true"></svg><div class="side left"></div>'
  + '<section class="here" aria-label="Selected settings"></section><div class="side right"></div></div>'
  + '<div class="foot"><small>Choose a connected item to edit its settings. Reset follows the wider setting again.</small>'
  + '<a href="/settings?tab=rules">Rules</a><a href="/settings?tab=pc">PC settings</a></div>'
  + '<dialog class="review" aria-labelledby="map-review"></dialog>';
const field = q('.field'), center = q('.here'), dialog = q('dialog'), search = q('input[type=search]');

function context(id, requested = model.project) {
  return node(id)?.projects.includes(requested) ? requested : '';
}
function address(id, project = context(id)) {
  const query = new URLSearchParams({ focus: id });
  if (project) query.set('project', project);
  return '?' + query.toString();
}
function face(n, side = false) {
  const own = n.own.filter(k => groups[group].includes(k)).length;
  const flag = side && n.kind !== 'default' && (own || n.drops)
    ? '<small class="exception">' + [own ? count(own, 'local setting') : '', n.drops ? count(n.drops, 'profile exclusion') : ''].filter(Boolean).join(' · ') + '</small>' : '';
  return '<span class="symbol" aria-hidden="true"><i></i></span><span><span class="kind">' + esc(word(n)) + '</span>'
    + '<strong>' + label(n) + '</strong>' + flag + '</span>';
}
function link(n, text, cls = 'link') {
  return '<a class="' + cls + '" href="' + esc(address(n.id)) + '" data-go="' + esc(n.id) + '" data-type="' + kind(n) + '">' + text + '</a>';
}
function side(items, index) {
  const start = pages[index] * 4;
  return items.slice(start, start + 4).map(n => link(n, face(n, true), 'node')).join('')
    + (items.length > 4 ? '<button class="more" data-side="' + index + '">Next · ' + (start + 1) + '-' + Math.min(start + 4, items.length) + ' of ' + items.length + '</button>' : '');
}
/* The saved value stays in its control. These name the limit in force and what raised it. */
const rowOf = key => model.rows.find(r => r.key === key);
const origin = (source, name = label) => source === model.focus ? 'set here' : source ? 'from ' + name(node(source)) : 'built-in default';
function adjusted(r) {
  if (!r.adjusted) return '';
  const by = rowOf(r.adjusted.by);
  return '<div><small>Effective limit <strong>' + esc(display(r.adjusted.value, r)) + '</strong>. Raised because ' + esc(by.label)
    + ' is ' + esc(display(by.value, by)) + ' (' + origin(by.source, n => link(n, label(n))) + ').</small></div>';
}
function limitChange(limit, impact, edited) {
  const r = rowOf(limit.key), own = limit.key === edited.key;
  if (!limit.by && (own ? limit.before === impact.before && limit.after === impact.after : limit.before === limit.after)) return '';
  const after = '<strong>' + esc(display(limit.after, r)) + '</strong>';
  let why = own ? ' The value above applies without adjustment.' : ' Its configured value applies without adjustment.';
  if (limit.by) {
    const by = rowOf(limit.by), changed = limit.by === edited.key;
    const source = changed ? impact.source : by.source;
    why = ' Raised because ' + esc(by.label) + (changed ? ' will be ' : ' is ') + esc(display(changed ? impact.after : by.value, by))
      + ' (' + origin(source) + ').';
  }
  return '<p>Effective ' + esc(r.label) + ': ' + (limit.before === limit.after ? 'stays ' : esc(display(limit.before, r)) + ' → ') + after + '.' + why + '</p>';
}
function row(r) {
  const own = r.source === model.focus;
  const explain = own ? '<span class="own">Set here · </span><button class="link" data-reset="' + r.key + '" aria-label="Reset ' + esc(r.label) + '">Reset</button>'
    : r.source ? '<small>From </small>' + link(node(r.source), label(node(r.source))) : '<small>Built-in default</small>';
  const action = ' data-edit="' + r.key + '" aria-label="' + esc(r.label) + '"';
  const control = r.kind === 'bool'
    ? '<button class="flip" role="switch" aria-checked="' + r.value + '"' + action + '>' + display(r.value, r) + '<span></span></button>'
    : '<button class="link"' + action + '>' + esc(display(r.value, r)) + '</button>';
  return '<div class="row"><div><b title="' + esc(r.line) + '">' + esc(r.label) + '</b>' + explain + adjusted(r) + '</div>' + control + '</div>';
}
function draw() {
  const r = field.getBoundingClientRect(), c = center.getBoundingClientRect();
  let lines = '';
  for (const el of field.querySelectorAll('.node')) {
    const a = el.getBoundingClientRect(), left = el.parentNode.classList.contains('left');
    const vertical = root.clientWidth < 760;
    const x = (vertical ? a.left + a.width / 2 : left ? a.right : a.left) - r.left;
    const y = (vertical ? left ? a.bottom : a.top : a.top + a.height / 2) - r.top;
    const X = (vertical ? c.left + c.width / 2 : left ? c.left : c.right) - r.left;
    const Y = (vertical ? left ? c.top : c.bottom : c.top + c.height / 2) - r.top;
    const mx = (x + X) / 2, my = (y + Y) / 2;
    const points = vertical ? [x, my, X, my] : [mx, y, mx, Y];
    lines += '<path d="M' + x + ' ' + y + ' C' + points.join(' ') + ' ' + X + ' ' + Y + '" stroke="var(--line-2)" stroke-width="2" fill="none"/>'
      + '<circle cx="' + x + '" cy="' + y + '" r="3" fill="var(--ink-3)"/>';
  }
  q('.lines').innerHTML = lines;
}
const rects = () => new Map([...field.querySelectorAll('.node,.here')].map(el => [el.dataset.go || el.dataset.item, el.getBoundingClientRect()]));
function render(move = false) {
  const old = rects();
  nodes = new Map(model.nodes.map(n => [n.id, n]));
  const n = node(model.focus), left = n.parents.map(node), right = all().filter(t => t.parents.includes(n.id));
  q('#ad-back').disabled = !history.state?.mapDepth;
  if (n.kind === 'default') q('#ad-global').setAttribute('aria-current', 'page');
  else q('#ad-global').removeAttribute('aria-current');
  center.inert = false;
  field.className = 'field' + (!right.length ? ' one' : !left.length ? ' one end' : '');
  q('.left').innerHTML = side(left, 0);
  q('.right').innerHTML = side(right, 1);
  center.dataset.item = n.id;
  center.dataset.type = kind(n);
  const options = (list, selected, title) => list.map(k => '<option value="' + esc(k) + '"' + (k === selected ? ' selected' : '') + '>' + esc(title(k)) + '</option>').join('');
  const project = model.projects.length > 1 ? '<label class="context"><small>Preview in project</small><select id="ad-project">'
    + options(model.projects, model.project, id => node(id).name) + '</select></label>' : '';
  center.innerHTML = '<div class="heading" tabindex="-1">' + face(n) + '</div>' + project
    + '<div class="categories"><select aria-label="Settings group" id="ad-group">' + options(Object.keys(groups), group, k => k) + '</select></div>'
    + '<div class="switches">' + groups[group].map(key => model.rows.find(r => r.key === key)).filter(Boolean).map(row).join('') + '</div>';
  draw();
  if (!move || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const next = rects();
  for (const el of field.querySelectorAll('.node,.here')) {
    const id = el.dataset.go || el.dataset.item, a = old.get(id), b = next.get(id);
    const dx = a ? a.left + a.width / 2 - b.left - b.width / 2 : 0;
    const dy = a ? a.top + a.height / 2 - b.top - b.height / 2 : 0;
    el.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + (a ? Math.min(a.width / b.width, 1) : 0.85) + ')', opacity: a ? 0.85 : 0 },
      { transform: 'none', opacity: 1 }], { duration: 280, easing: 'ease-out' });
  }
  q('.lines').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320 }).finished.then(draw, draw);
}
function find() {
  const text = search.value.trim().toLowerCase();
  const hits = all().filter(n => [n.kind, n.name, n.id].some(v => v.toLowerCase().includes(text)));
  const results = q('.results');
  results.hidden = !text;
  results.innerHTML = !text ? '' : hits.slice(0, 40).map(n => link(n, esc(word(n)) + ' · ' + label(n))).join('')
    + (hits.length > 40 ? '<small>First 40 of ' + hits.length + ' matches. Keep typing to narrow the list.</small>' : hits.length ? '' : 'No matching items.');
}
async function request(path, form) {
  const response = await fetch('/settings/map/' + path, { mode: 'same-origin', redirect: 'error', cache: 'no-store',
    ...(form ? { method: 'POST', body: new URLSearchParams(form) } : {}) });
  if (response.status === 401) throw new Error('Sign in to the board again.');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not read the settings. Reload the map.');
  return result;
}
async function navigate(query, push = true, message = '') {
  const mine = ++sequence;
  dismiss();
  center.inert = true;
  status('Loading settings...');
  try {
    const next = await request('data' + query);
    if (mine !== sequence) return;
    if (push) history.pushState({ mapDepth: (history.state?.mapDepth || 0) + 1 }, '', query);
    model = next;
    pages.fill(0);
    search.value = '';
    findFresh();
    render(push);
    q('.heading').focus({ preventScroll: true });
    status(message);
  } catch (e) {
    if (mine !== sequence) return;
    status((message ? message + ' ' : '') + e.message + ' Reload the map.');
    if (push && q('#ad-project')) q('#ad-project').value = model.project;
  }
}
function findFresh() { q('.results').hidden = true; q('.results').replaceChildren(); }
function dismiss() {
  draft = null;
  dialog.close();
}
function show(content) {
  dialog.innerHTML = '<h2 id="map-review">' + esc(draft.row.label) + '</h2><p>' + esc(draft.row.line) + '</p>'
    + content + '<p class="notice" role="alert"></p>';
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('input,select,button')?.focus();
}
const cancel = '<button type="button" data-cancel>Cancel</button>';
function edit(key, reset) {
  const row = model.rows.find(r => r.key === key);
  draft = { row, form: { key, focus: model.focus, project: model.project, revision: model.revision, op: reset ? 'unset' : 'set' } };
  if (reset || row.kind === 'bool') return preview(reset ? '' : row.value ? 'off' : 'on');
  const v = Array.isArray(row.value) ? row.value.join('\n') : row.value;
  const field = row.kind === 'choice' ? '<select name="value">' + row.values.map(k => '<option value="' + esc(k) + '"' + (row.value === k ? ' selected' : '') + '>' + esc(row.choices[k]) + '</option>').join('') + '</select>'
    : row.kind === 'texts' ? '<textarea name="value" rows="4">' + esc(v) + '</textarea>'
      : '<input name="value" value="' + esc(v) + '"' + (row.min != null ? ' type="number" min="' + row.min + '" max="' + row.max + '" required' : '') + '>';
  show('<form><label>' + esc(row.label) + (row.kind === 'texts' ? ' (one per line)' : row.kind === 'tokens' ? ' (tokens)' : row.kind === 'percent' ? ' (%)' : '') + field + '</label>'
    + '<div class="actions">' + cancel + '<button class="primary">Review change</button></div></form>');
}
async function preview(value) {
  const d = draft, { row, form } = d;
  form.value = row.kind === 'texts' ? JSON.stringify(value.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) : value;
  show('<p>Checking what changes...</p>' + cancel);
  try {
    const impact = await request('preview', form);
    if (draft !== d) return;
    const focus = node(form.focus);
    const counts = new Map();
    for (const n of impact.affected) counts.set(n.kind, (counts.get(n.kind) || 0) + 1);
    const summary = [...counts].map(([k, n]) => k === 'default' ? 'Everywhere' : count(n, k)).join(', ');
    const outside = impact.affected.filter(n => n.outside);
    const names = impact.affected.map(n => '<li>' + esc(word(n)) + ' · ' + label(n) + (n.outside ? ' (shared profile)' : '') + '</li>').join('');
    form.confirmation = impact.confirmation;
    show('<p><strong>' + esc(word(focus)) + ' · ' + label(focus) + '</strong></p><p>' + esc(display(impact.before, row)) + ' → <strong>' + esc(display(impact.after, row)) + '</strong></p>'
      + (form.op === 'unset' ? '<p>Will use ' + (impact.source ? label(node(impact.source)) : 'the built-in default') + '.</p>' : '')
      + (impact.limits || []).map(limit => limitChange(limit, impact, row)).join('')
      + (summary ? '<details><summary>Value or source changes for ' + esc(summary) + '</summary><ul>' + names + '</ul></details>' : '<p>No effective change.</p>')
      + (impact.exceptions ? '<p>' + count(impact.exceptions, 'exception') + ' left unchanged.</p>' : '')
      + (outside.length ? '<p class="notice">Shared profile <strong>' + esc(impact.profile) + '</strong> also changes ' + count(outside.length, 'item') + ' outside this selection.</p>' : '')
      + '<p>' + esc(row.takes || '') + '</p><div class="actions">' + cancel + '<button class="primary" data-save>' + (outside.length ? 'Confirm shared change' : form.op === 'unset' ? 'Confirm reset' : 'Save change') + '</button></div>');
  } catch (e) {
    if (draft === d) show('<p>' + esc(e.message) + '</p>' + cancel + '<button data-reload>Reload map</button>');
  }
}
async function save() {
  if (busy || !dialog.open || !draft?.form.confirmation || center.inert) return;
  busy = true;
  const d = draft;
  show('<p>Saving...</p>');
  try {
    await request('save', d.form);
    await navigate(location.search, false, d.row.label + ' saved.');
  } catch (e) {
    if (draft === d) show('<p>' + esc(e.message) + ' Reload to check the saved value.</p>' + cancel + '<button data-reload>Reload map</button>');
    else status('Reload to check the saved value.');
  } finally { busy = false; }
}
root.addEventListener('click', e => {
  const b = e.target.closest('a,button');
  if (!b || busy || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button) return;
  const a = b.dataset;
  if (a.go) { e.preventDefault(); navigate(address(a.go)); }
  else if (b.id === 'ad-back') history.back();
  else if (a.side) {
    if (center.inert) return;
    const list = +a.side ? all().filter(n => n.parents.includes(model.focus)) : node(model.focus).parents;
    pages[+a.side] = (pages[+a.side] + 1) % Math.ceil(list.length / 4);
    render();
  } else if (a.edit || a.reset) edit(a.edit || a.reset, !!a.reset);
  else if ('cancel' in a) dismiss();
  else if ('save' in a) save();
  else if ('reload' in a) location.reload();
});
search.addEventListener('input', find);
search.addEventListener('keydown', e => {
  if (e.key === 'Escape') { search.value = ''; findFresh(); }
  if (e.key === 'Enter') q('.results a')?.click();
});
root.addEventListener('change', e => {
  if (e.target.id === 'ad-group') { group = e.target.value; render(); q('#ad-group').focus(); }
  if (e.target.id === 'ad-project') navigate(address(model.focus, e.target.value));
});
dialog.addEventListener('submit', e => { e.preventDefault(); preview(e.target.elements.value.value); });
dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); else draft = null; });
window.addEventListener('popstate', () => navigate(location.search, false));
render();
new ResizeObserver(draw).observe(field);
