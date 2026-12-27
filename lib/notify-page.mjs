/* The notifications page: one served page where
   each category says whether it shows and with which sound. A change is ONE
   POST of ONE value and the control repaints from the answer. */
import {
  CATEGORY_KEYS, SOUNDS, collapseAlert, questionAlert, workAlert,
} from './notify.mjs';

/* ---- small helpers ----------------------------------------------------- */

/* A value the page script reads, embedded as a JavaScript literal. '<' is
   escaped so a payload can never open a tag out of a script body, and the two
   unicode line separators end a line in JavaScript but not in JSON. */
export function literal(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ---- the sample cards the Test button raises ---------------------------- */

/* `Q0`, `T-0` and `P-0` are ids the store can never mint, so a test card names no
   real record and still passes the id gates of the production builders. */
const Q = 'Q0';

const GISTS = Object.freeze({
  blocking: 'a test is asking nothing here: this is the shape a question that blocks work '
    + 'arrives in.\nthe second line is the second line of the gist, which is where a real '
    + 'question would carry the rest of its ask.',
  open: 'a test preference, so nothing is stuck and nothing is waiting on you.',
  closed: 'a test closing a question it never opened, so the close line reads first and the '
    + 'gist second.',
  woken: 'a test of a snoozed question waking, to show the open card off the woken row.',
});

/* One per category row; the label and hint are the row's words. A shape whose
   key CATEGORY_KEYS lacks draws no row. */
export const SAMPLE_SHAPES = Object.freeze([
  {
    key: 'blocking',
    label: 'a blocking question opened',
    hint: 'the card a question that blocks work raises',
    builder: 'question',
    event: { kind: 'open', id: Q, name: 'test blocking', blocking: true, gist: GISTS.blocking },
  },
  {
    key: 'open',
    label: 'a question opened',
    hint: 'the same card for a preference: nothing is stuck',
    builder: 'question',
    event: { kind: 'open', id: Q, name: 'test', blocking: false, gist: GISTS.open },
  },
  {
    key: 'closed',
    label: 'a question closed',
    hint: 'what the board raises when a question is answered',
    builder: 'question',
    event: { kind: 'closed', id: Q, name: 'test', status: 'answered', gist: GISTS.closed },
  },
  {
    key: 'woken',
    label: 'a question woken',
    hint: 'a snoozed question coming back: the open card, off the woken gate',
    builder: 'question',
    event: { kind: 'open', id: Q, name: 'test woken', blocking: false, gist: GISTS.woken, woken: true, wokenName: 'test task, completed' },
  },
  {
    key: 'task-completed',
    label: 'a task completed',
    hint: 'the work half: a terminal ending a session authored',
    builder: 'work',
    event: { id: 'T-0', name: 'test', ending: 'done' },
  },
  {
    key: 'task-dropped',
    label: 'a task dropped',
    hint: 'the other terminal status a task can land on',
    builder: 'work',
    event: { id: 'T-0', name: 'test', ending: 'dropped' },
  },
  {
    key: 'plan-closed',
    label: 'a plan closed',
    hint: 'a close carries its outcome into the line',
    builder: 'work',
    event: { id: 'P-0', name: 'test', ending: 'closed', outcome: 'shipped' },
  },
  {
    key: 'needs-you',
    label: 'a session is waiting on you',
    hint: 'a session ended its turn with its hand raised',
    builder: 'alert',
    event: { kind: 'needs-you', title: 'test track', whereNames: { project: 'test' } },
  },
  {
    key: 'collapse',
    label: 'the collapse summary',
    hint: 'the last card of a burst over the cap of five, on its own',
    builder: 'collapse',
    event: { more: 2 },
  },
]);

export function sampleShape(key) {
  return SAMPLE_SHAPES.find((s) => s.key === String(key)) || null;
}

/* The alert request through the production builder the shape names and no
   other route, wearing the sound on screen; a sample names no record, so it
   asks for no files. */
export function sampleAlert(shape, sound) {
  const s = shape || {};
  if (s.builder === 'collapse') return collapseAlert((s.event || {}).more, sound);
  /* a mod's own alert, as it posts to api/alert */
  if (s.builder === 'alert') {
    const e = s.event || {};
    return { kind: e.kind, title: e.title, whereNames: { ...e.whereNames }, blocking: false, sound, files: false };
  }
  const alert = s.builder === 'work' ? workAlert(s.event, sound) : questionAlert(s.event, sound);
  return { ...alert, files: false };
}

/* ---- the category rows ------------------------------------------------- */

/* ONE OVERRIDE on the sample's words: `plan-closed` is the single row for a
   plan and a workstream closing, so its label says both. */
const LABEL_OVERRIDE = Object.freeze({
  'plan-closed': 'a plan or workstream closed',
});

export const NOTIFY_ROWS = Object.freeze(CATEGORY_KEYS.map((key) => {
  const shape = sampleShape(key) || {};
  return Object.freeze({
    key,
    label: LABEL_OVERRIDE[key] || String(shape.label || key),
    hint: String(shape.hint || ''),
  });
}));

/* ---- the sound set, with the words a person reads over it -------------- */

/* The readable word for a Windows sound name. The looping families are derived
   rather than listed, so this can never fall out of step with SOUNDS. */
const SOUND_WORDS = Object.freeze({
  Default: 'default',
  IM: 'instant message',
  Mail: 'mail',
  Reminder: 'reminder',
  SMS: 'text message',
});

export function soundLabel(value) {
  const name = String(value === undefined || value === null ? '' : value);
  if (name === 'silent') return 'silent, no sound';
  if (SOUND_WORDS[name]) return SOUND_WORDS[name];
  const m = /^Looping\.(Alarm|Call)(\d*)$/.exec(name);
  if (m) return (m[1] === 'Alarm' ? 'alarm ' : 'call ') + (m[2] || '1');
  return name;
}

/* The sound select's whole vocabulary, in the order it is shown. It is EXACTLY
   the set the settings route validates against, which is what makes a stale
   page impossible to save from. */
export const SOUND_VALUES = Object.freeze([...SOUNDS, 'silent']);

/* ---- the chrome -------------------------------------------------------- */

/* house.css carries the tokens every rule below resolves through. THE HINT
   REGISTER IS --ink-2 AND NOT --ink-3: every word on a settings surface is
   load-bearing, and --ink-3 measures 3.6:1 against a 4.5:1 floor. */
function chrome() {
  return [
    '.board-head, .lab-main, .nf-foot { max-width: 900px;'
      + ' margin-left: auto; margin-right: auto; }',
    '.board-head { margin-bottom: 18px; }',
    '.board-head h1 { margin: 0 0 8px; font-weight: 700; letter-spacing: -0.02em;'
      + ' background: linear-gradient(100deg, var(--teal-acc), var(--blue-acc));'
      + ' -webkit-background-clip: text; background-clip: text; color: transparent; }',
    '.board-hint { font-size: var(--fs-small); color: var(--ink-2); margin: 8px 0 0; }',
    /* the way out */
    '.lab-ctl { display: flex; align-items: center; gap: 14px; flex-wrap: wrap;'
      + ' margin: 14px 0 0; }',
    '.lab-ctl a { color: var(--blue); font-weight: 600; text-decoration: none;'
      + ' font-size: var(--fs-small); }',
    '.lab-ctl a:hover { color: var(--blue-acc); }',
    '.lab-err { color: var(--red); font-size: var(--fs-small); margin: 0 0 12px; }',
    '.lab-err:empty { display: none; }',
    /* the master switch and the quiet hours, above the rows and in one card */
    '.nf-top { background: var(--card); border: 1px solid var(--line);'
      + ' border-radius: var(--r-card); padding: 14px 16px; margin: 0 0 16px;'
      + ' box-shadow: var(--shadow-card); }',
    '.nf-main-sw { display: flex; align-items: center; gap: 9px; font-weight: 650;'
      + ' color: var(--ink); cursor: pointer; }',
    /* the pause, between the master switch and the quiet hours: one row of
       buttons and the words the SERVER built for the state they wrote */
    '.nf-pause { display: flex; align-items: center; gap: 8px; flex-wrap: wrap;'
      + ' margin: 12px 0 0; font-size: var(--fs-small); color: var(--ink-2); }',
    '.nf-pause .nf-b { padding: 4px 10px; }',
    '.nf-pause-now { color: var(--ink); font-weight: 650; }',
    '.nf-mute { color: var(--ink); font-weight: 650; margin: 0 0 16px; }',
    '.nf-pause-now:empty { display: none; }',
    '.nf-quiet { display: flex; align-items: center; gap: 10px; flex-wrap: wrap;'
      + ' margin: 12px 0 0; font-size: var(--fs-small); color: var(--ink-2); }',
    '.nf-quiet label { display: flex; align-items: center; gap: 7px; }',
    '.nf-h { font-size: var(--fs-small); color: var(--ink-2); font-weight: 400; }',
    '.nf-top .nf-h { display: block; margin: 7px 0 0; }',
    /* one card per category: the words on the left, the two controls and the
       two buttons on the right, wrapping under them at a narrow width */
    '.nf-rows { display: flex; flex-direction: column; gap: 10px; }',
    '.nf-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap;'
      + ' background: var(--card); border: 1px solid var(--line);'
      + ' border-radius: var(--r-card); padding: 11px 14px;'
      + ' box-shadow: var(--shadow-card); }',
    '.nf-row:hover { border-color: var(--line-2); }',
    '.nf-name { flex: 1 1 240px; min-width: 0; color: var(--ink); font-weight: 650; }',
    '.nf-name .nf-h { display: block; margin-top: 2px; }',
    '.nf-f { display: flex; align-items: center; gap: 6px; font-size: var(--fs-small);'
      + ' color: var(--ink-2); }',
    '.nf-f select { font: inherit; font-size: var(--fs-small); color: var(--ink);'
      + ' background: var(--card-flat); border: 1px solid var(--line-2);'
      + ' border-radius: var(--r-ctl); padding: 5px 8px; cursor: pointer; }',
    '.nf-quiet input[type="time"] { font: inherit; font-size: var(--fs-small);'
      + ' color: var(--ink); background: var(--card-flat);'
      + ' border: 1px solid var(--line-2); border-radius: var(--r-ctl);'
      + ' padding: 5px 8px; }',
    /* an "on" control wears the house teal: the palette rule leaves no green */
    '.nf-row input[type="checkbox"], .nf-top input[type="checkbox"] {'
      + ' accent-color: var(--teal); width: 15px; height: 15px; cursor: pointer; }',
    '.nf-show { display: flex; align-items: center; gap: 7px; font-size: var(--fs-small);'
      + ' color: var(--ink-2); cursor: pointer; }',
    '.nf-b { font: inherit; font-size: var(--fs-small); font-weight: 600;'
      + ' color: var(--ink); background: var(--card-flat);'
      + ' border: 1px solid var(--line-2); border-radius: var(--r-ctl);'
      + ' padding: 5px 12px; cursor: pointer; }',
    '.nf-b:hover { border-color: var(--blue); color: var(--blue-acc); }',
    '.nf-play { padding: 5px 9px; }',
    '.nf-foot { margin-top: 26px; font-size: var(--fs-small); color: var(--ink-2); }',
    /* the destinations: the away line, one card per destination, the Add
       buttons and the one form, every box free to wrap at the pane's narrowest */
    '.nf-dest { margin-top: 16px; }',
    '.nf-away { display: flex; align-items: center; gap: 6px 12px; flex-wrap: wrap;'
      + ' margin: 10px 0 0; font-size: var(--fs-small); color: var(--ink-2); }',
    '.nf-away label { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }',
    '.nf-away-now { color: var(--ink); font-weight: 650; }',
    '.nf-away input, .nf-df input, .nf-df select, .nf-df textarea { font: inherit;'
      + ' font-size: var(--fs-small); color: var(--ink); background: var(--card-flat);'
      + ' border: 1px solid var(--line-2); border-radius: var(--r-ctl); padding: 5px 8px; }',
    '.nf-away input { width: 4.5em; }',
    '.nf-dlist { display: flex; flex-direction: column; gap: 10px; margin: 14px 0 0; }',
    '.nf-dc { display: flex; flex-direction: column; gap: 9px; min-width: 0;'
      + ' background: var(--card-flat); border: 1px solid var(--line);'
      + ' border-radius: var(--r-tile); padding: 10px 12px; }',
    '.nf-dc-head, .nf-dctl { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; }',
    '.nf-dc .nf-name { flex: 1 1 160px; overflow-wrap: anywhere; }',
    '.nf-dev { display: flex; flex-wrap: wrap; gap: 5px 14px; }',
    '.nf-dev .nf-show { min-width: 0; }',
    '.nf-dfail, .nf-dform-err { color: var(--red); font-size: var(--fs-small); margin: 0;'
      + ' overflow-wrap: anywhere; }',
    '.nf-dform-err:empty { display: none; }',
    '.nf-dnote { font-size: var(--fs-small); color: var(--ink-2); overflow-wrap: anywhere; }',
    '.nf-b.nf-warn { border-color: var(--red-line); color: var(--red); }',
    '.nf-dadd { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0 0; }',
    '.nf-dform { display: flex; flex-direction: column; gap: 10px; margin: 14px 0 0;'
      + ' padding: 12px; border: 1px solid var(--line-2); border-radius: var(--r-tile); }',
    '.nf-dform[hidden] { display: none; }',
    '.nf-dform-h { color: var(--ink); font-weight: 650; }',
    '.nf-df { display: flex; flex-direction: column; gap: 4px; min-width: 0;'
      + ' font-size: var(--fs-small); color: var(--ink-2); }',
    '.nf-df input, .nf-df select, .nf-df textarea { width: 100%; min-width: 0;'
      + ' box-sizing: border-box; }',
    '.nf-df textarea { font-family: var(--font-mono); resize: vertical; }',
    /* a secret header list is masked as a password field is */
    '.nf-df .nf-secret { -webkit-text-security: disc; }',
    '.nf-dbtn { display: flex; gap: 8px; flex-wrap: wrap; }',
    /* the openers, at the foot: one card in the master switch's own shape, two
       text fields wide enough to read a whole template in */
    '.nf-open-h { font-size: var(--fs-small); font-weight: 700; margin: 0 0 4px;'
      + ' text-transform: uppercase; letter-spacing: 0.16em; color: var(--ink-2); }',
    '.nf-ed { display: flex; flex-direction: column; gap: 9px; margin: 10px 0 0;'
      + ' font-size: var(--fs-small); color: var(--ink-2); }',
    '.nf-ed label { display: flex; align-items: center; gap: 7px; }',
    '.nf-ed input { flex: 1 1 auto; min-width: 0; font: inherit;'
      + ' font-family: var(--font-mono); font-size: var(--fs-small);'
      + ' color: var(--ink); background: var(--card-flat);'
      + ' border: 1px solid var(--line-2); border-radius: var(--r-ctl); padding: 5px 10px; }',
    '.nf-open .nf-h code { font-family: var(--font-mono); color: var(--ink);'
      + ' word-break: break-all; }',
  ].join('\n  ');
}

/* The tab's mark, with NO dot on it, the file viewer's reason: the dot is
   question-driven and this page reads no question queue, so it wears the face
   that claims the least. */
const FAVICON = 'favicon-quiet.svg';

/* `css` is a page's own rules after the shared ones (the Add a PC page) */
export function shell(assetBase, title, css = '') {
  const base = String(assetBase || '');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">\n'
    + '<title>' + esc(title) + '</title>\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    + '<meta name="color-scheme" content="dark">\n'
    + '<link rel="icon" href="' + esc(base) + '/' + FAVICON + '">\n'
    + '<link rel="stylesheet" href="' + esc(base) + '/house.css">\n'
    + '<style>\n  ' + chrome() + (css ? '\n  ' + css : '') + '\n</style>\n</head>\n<body>\n';
}

/* ---- the page script --------------------------------------------------- */

/* One paint off the GET, one POST per change, one repaint off the answer.
   Every value the script sets is a PROPERTY or TEXT: the settings are the
   server's own words. No keyboard work: the controls are real controls. */
function pageScript() {
  return [
    '(function () {',
    '  var err = document.getElementById("nf-err");',
    '  var busy = false;',
    '  var pending = null;',
    '  function rows() { return document.querySelectorAll(".nf-row"); }',
    '  function field(row, name) { return row.querySelector("[data-f=\\"" + name + "\\"]"); }',
    '  function paint(s) {',
    '    if (!s || typeof s !== "object") return;',
    '    document.getElementById("nf-enabled").checked = s.enabled !== false;',
    '    document.getElementById("nf-from").value = typeof s.quietFrom === "string" ? s.quietFrom : "";',
    '    document.getElementById("nf-to").value = typeof s.quietTo === "string" ? s.quietTo : "";',
    /* THE PAUSE'S OWN WORDS ARE THE SERVER'S: this page formats no time
       of its own, so the two surfaces cannot say a pause two ways. An empty
       label is no pause, which is what greys Resume. */
    '    var lab = typeof s.pauseLabel === "string" ? s.pauseLabel : "";',
    '    document.getElementById("nf-pause-now").textContent = lab ? "Paused " + lab : "";',
    '    document.getElementById("nf-resume").disabled = !lab;',
    /* the editor's two templates, painted the way every other
       value here is: a PROPERTY the answer set, never markup this page built. */
    '    var ed = s.editor && typeof s.editor === "object" ? s.editor : {};',
    '    document.getElementById("nf-ed-file").value = typeof ed.file === "string" ? ed.file : "";',
    '    document.getElementById("nf-ed-folder").value = typeof ed.folder === "string" ? ed.folder : "";',
    '    var cats = s.categories || {};',
    '    var list = rows();',
    '    for (var i = 0; i < list.length; i += 1) {',
    '      var row = list[i];',
    '      var c = cats[row.getAttribute("data-cat")];',
    '      if (!c) continue;',
    '      field(row, "show").checked = c.show !== false;',
    /* a Mac has one alert sound, so every name of Windows' reads as it there */
    '      field(row, "sound").value = NF.mac && c.sound !== "silent" ? "Default" : c.sound;',
    '    }',
    '    paintDest(s);',
    '    volume(s);',
    '  }',
    /* a Mac's alert volume at zero silences every card; an answer without the reading leaves the line */
    '  function volume(s) {',
    '    if (NF.mac && typeof s.alertsMuted === "boolean") document.getElementById("nf-mute").hidden = !s.alertsMuted;',
    '  }',
    '  if (NF.mac) window.addEventListener("focus", function () {',
    '    fetch(NF.get, { headers: { Accept: "application/json" } })',
    '      .then(function (r) { return r.json(); }).then(volume, function () {});',
    '  });',
    '  function load() {',
    '    return fetch(NF.get, { headers: { Accept: "application/json" } })',
    '      .then(function (r) { return r.json(); })',
    '      .then(paint, function () { err.textContent = "the board did not answer"; });',
    '  }',
    /* A CHANGE MADE WHILE A POST IS IN FLIGHT IS QUEUED, NOT DROPPED: it joins
       a pending patch and goes out the moment that POST settles, or the page
       could keep a value on screen the board was never asked for. */
    '  function merge(into, patch) {',
    '    for (var k in patch) {',
    '      if (!Object.prototype.hasOwnProperty.call(patch, k)) continue;',
    /* the editor's two templates are two controls, so a change queued on one
       must not take the other's queued change down with it */
    '      if (k === "editor") {',
    '        var ed = patch.editor || {};',
    '        into.editor = into.editor || {};',
    '        for (var tpl in ed) {',
    '          if (Object.prototype.hasOwnProperty.call(ed, tpl)) into.editor[tpl] = ed[tpl];',
    '        }',
    '        continue;',
    '      }',
    '      if (k !== "categories") { into[k] = patch[k]; continue; }',
    '      var cats = patch.categories || {};',
    '      into.categories = into.categories || {};',
    '      for (var c in cats) {',
    '        if (!Object.prototype.hasOwnProperty.call(cats, c)) continue;',
    '        var one = cats[c] || {};',
    '        into.categories[c] = into.categories[c] || {};',
    '        for (var f in one) {',
    '          if (!Object.prototype.hasOwnProperty.call(one, f)) continue;',
    '          into.categories[c][f] = one[f];',
    '        }',
    '      }',
    '    }',
    '    return into;',
    '  }',
    /* THE ONE PLACE busy IS CLEARED, and the chain reaches it down BOTH arms,
       so a throw inside paint cannot wedge the page with a queue that never
       goes out. */
    '  function reset() {',
    '    busy = false;',
    '    var next = pending;',
    '    pending = null;',
    '    if (next) save(next);',
    '  }',
    /* ONE POST OF ONE VALUE, and the answer is what the page repaints from:
       what is on screen is what was written, never what was asked for */
    '  function save(patch) {',
    '    if (busy) { pending = merge(pending || {}, patch); return; }',
    '    busy = true;',
    '    err.textContent = "";',
    '    fetch(NF.post, {',
    '      method: "POST",',
    '      headers: { "Content-Type": "application/json" },',
    '      body: JSON.stringify(patch),',
    '    }).then(function (r) {',
    '      return r.json().then(function (j) { return { ok: r.ok, body: j }; },',
    '        function () { return { ok: r.ok, body: {} }; });',
    '    }).then(function (out) {',
    '      if (out.ok) return paint(out.body.settings);',
    '      err.textContent = out.body.error || "the setting was refused";',
    '      return load();',
    '    }, function () {',
    '      err.textContent = "the board did not answer";',
    '    }).then(reset, reset);',
    '  }',
    /* THE TEST BUTTON AND THE PLAY ARROW: a popup card down a write-nothing
       path, with no gate of any kind, because you clicked */
    '  function test(body) {',
    '    err.textContent = "";',
    '    fetch(NF.test, {',
    '      method: "POST",',
    '      headers: { "Content-Type": "application/json" },',
    '      body: JSON.stringify(body),',
    '    }).then(function (r) {',
    '      if (r.ok) return null;',
    '      return r.json().then(function (j) {',
    '        err.textContent = j.error || "the test was refused";',
    '      }, function () { err.textContent = "the test was refused"; });',
    '    }, function () { err.textContent = "the board did not answer"; });',
    '  }',
    destScript(),
    '  document.addEventListener("change", function (ev) {',
    '    var t = ev.target;',
    '    if (!t || !t.closest) return;',
    '    if (t.id === "nf-enabled") return save({ enabled: t.checked });',
    '    if (t.id === "nf-from") return save({ quietFrom: t.value });',
    '    if (t.id === "nf-to") return save({ quietTo: t.value });',
    '    if (t.id === "nf-ed-file") return save({ editor: { file: t.value } });',
    '    if (t.id === "nf-ed-folder") return save({ editor: { folder: t.value } });',
    '    if (t.id === "nf-away-min") return save({ away: { afterMin: Number(t.value) } });',
    '    var dc = t.closest(".nf-dc");',
    '    if (dc) return destChange(dc, t);',
    '    var row = t.closest(".nf-row");',
    '    if (!row) return undefined;',
    '    var name = t.getAttribute("data-f");',
    '    if (!name) return undefined;',
    '    var one = {};',
    '    one[name] = name === "show" ? t.checked : t.value;',
    '    var patch = { categories: {} };',
    '    patch.categories[row.getAttribute("data-cat")] = one;',
    '    return save(patch);',
    '  });',
    '  document.addEventListener("click", function (ev) {',
    '    if (!ev.target.closest) return;',
    '    var b = ev.target.closest("button[data-do]");',
    '    if (!b) return;',
    /* the pause buttons are the SAME save() the switches use, one verb per
       button, and the answer is what the words repaint from */
    '    var p = b.getAttribute("data-pause");',
    '    if (p !== null) return save({ pause: p });',
    '    var act = b.getAttribute("data-do");',
    '    if (act.indexOf("d-") === 0) return destClick(b, act);',
    '    var row = b.closest(".nf-row");',
    '    if (!row) return;',
    '    var sound = field(row, "sound").value;',
    '    if (b.getAttribute("data-do") === "play") return test({ sound: sound });',
    '    return test({ category: row.getAttribute("data-cat"), sound: sound });',
    '  });',
    '  load();',
    '}());',
  ].join('\n');
}

/* The Destinations section, drawn whole from the GET's view and its two tables
   (destinationKinds, destinationEvents), so a kind or a field added later needs
   no change here. A secret arrives as { set } and is never shown: its field is
   a password field, and left empty it sends no value, which keeps the stored one. */
function destScript() {
  return [
    '  var kinds = [];',
    '  var events = [];',
    '  var dests = [];',
    '  var tested = {};',
    '  var arming = "";',
    '  var editing = null;',
    '  var dbusy = false;',
    '  var dq = [];',
    '  var AWAY = { here: "here", away: "away", unknown: "cannot tell" };',
    '  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }',
    '  function el(tag, cls, text) {',
    '    var e = document.createElement(tag);',
    '    if (cls) e.className = cls;',
    '    if (text !== undefined) e.textContent = String(text);',
    '    return e;',
    '  }',
    '  function kindOf(k) {',
    '    for (var i = 0; i < kinds.length; i += 1) if (kinds[i] && kinds[i].kind === k) return kinds[i];',
    '    return null;',
    '  }',
    '  function destOf(id) {',
    '    for (var i = 0; i < dests.length; i += 1) if (dests[i] && dests[i].id === id) return dests[i];',
    '    return null;',
    '  }',
    '  function fieldsOf(k) { return k && Array.isArray(k.fields) ? k.fields : []; }',
    /* whatever a secret's place holds, only its being set is ever read */
    '  function isSet(v) { return !!(v && typeof v === "object" ? v.set : v); }',
    '  function secretKey(k, key) {',
    '    var f = fieldsOf(k);',
    '    for (var i = 0; i < f.length; i += 1) if (f[i] && f[i].key === key) return !!f[i].secret;',
    '    return false;',
    '  }',
    /* the stored flat fields to send back on a set: no id, no failure, no secret */
    '  function plain(d) {',
    '    var k = kindOf(d.kind);',
    '    var out = {};',
    '    for (var key in d) {',
    '      if (!own(d, key) || key === "id" || key === "failing" || secretKey(k, key)) continue;',
    '      var v = d[key];',
    '      if (v && typeof v === "object" && !Array.isArray(v) && own(v, "set")) continue;',
    '      out[key] = v;',
    '    }',
    '    return out;',
    '  }',
    '  function paintDest(s) {',
    '    if (!s || typeof s !== "object") return;',
    '    if (typeof s.held === "string") paintHeld(s);',
    '    if (s.away && typeof s.away === "object") {',
    '      document.getElementById("nf-away-state").textContent = AWAY[s.away.state] || AWAY.unknown;',
    '      if (typeof s.away.afterMin === "number") document.getElementById("nf-away-min").value = String(s.away.afterMin);',
    '    }',
    '    var any = false;',
    '    if (Array.isArray(s.destinationKinds)) { kinds = s.destinationKinds; paintAdd(); any = true; }',
    '    if (Array.isArray(s.destinationEvents)) { events = s.destinationEvents; any = true; }',
    '    if (Array.isArray(s.destinations)) { dests = s.destinations; any = true; }',
    '    if (any) paintCards();',
    '  }',
    /* the master gate the server applies to every destination send, worded here */
    '  function paintHeld(s) {',
    '    var why = s.held === "off" ? "notifications are switched off above"',
    '      : s.held === "paused" ? "notifications are paused " + (typeof s.pauseLabel === "string" && s.pauseLabel ? s.pauseLabel : "above")',
    '      : s.held === "quiet" ? "the quiet hours set above are running" : "";',
    '    var line = document.getElementById("nf-dest-held");',
    '    line.textContent = why ? "Nothing is sent to your destinations right now: " + why + ". Test still sends." : "";',
    '    line.hidden = !why;',
    '  }',
    '  function paintAdd() {',
    '    var box = document.getElementById("nf-dest-add");',
    '    box.textContent = "";',
    '    for (var i = 0; i < kinds.length; i += 1) {',
    '      var k = kinds[i];',
    '      if (!k || typeof k.kind !== "string") continue;',
    '      var b = el("button", "nf-b", "Add " + (k.label || k.kind));',
    '      b.setAttribute("data-do", "d-add");',
    '      b.setAttribute("data-kind", k.kind);',
    '      box.appendChild(b);',
    '    }',
    '  }',
    '  function check(name, value, on, words) {',
    '    var lab = el("label", "nf-show");',
    '    var cb = el("input");',
    '    cb.type = "checkbox";',
    '    cb.setAttribute("data-d", name);',
    '    if (value !== undefined) cb.value = value;',
    '    cb.checked = !!on;',
    '    lab.appendChild(cb);',
    '    lab.appendChild(document.createTextNode(" " + words));',
    '    return lab;',
    '  }',
    '  function choose(name, words, opts, value) {',
    '    var lab = el("label", "nf-f", words + " ");',
    '    var s = el("select");',
    '    s.setAttribute("data-d", name);',
    '    for (var i = 0; i < opts.length; i += 1) {',
    '      var o = el("option", "", opts[i][1]);',
    '      o.value = opts[i][0];',
    '      s.appendChild(o);',
    '    }',
    '    s.value = value;',
    '    lab.appendChild(s);',
    '    return lab;',
    '  }',
    '  function button(act, words, cls) {',
    '    var b = el("button", "nf-b" + (cls ? " " + cls : ""), words);',
    '    b.setAttribute("data-do", act);',
    '    return b;',
    '  }',
    '  function card(d) {',
    '    var k = kindOf(d.kind) || { label: d.kind, fields: [] };',
    '    var c = el("div", "nf-dc");',
    '    c.setAttribute("data-id", String(d.id));',
    '    var head = el("div", "nf-dc-head");',
    '    var nm = el("span", "nf-name", d.name || k.label || d.kind);',
    '    var keys = [];',
    '    var f = fieldsOf(k);',
    '    for (var i = 0; i < f.length; i += 1) {',
    '      if (f[i] && f[i].secret) keys.push((f[i].label || f[i].key) + (isSet(d[f[i].key]) ? " set" : " not set"));',
    '    }',
    '    nm.appendChild(el("span", "nf-h", (k.label || d.kind) + (keys.length ? ": " + keys.join(", ") : "")));',
    '    head.appendChild(nm);',
    '    head.appendChild(check("enabled", undefined, d.enabled !== false, "on"));',
    '    c.appendChild(head);',
    '    if (d.failing && typeof d.failing === "object") {',
    '      c.appendChild(el("p", "nf-dfail", "Paused by a failure: " + (d.failing.reason || "the service refused")'
      + ' + ". It sends again once it is edited or its Test passes."));',
    '    }',
    '    var on = Array.isArray(d.events) ? d.events : [];',
    '    var ev = el("div", "nf-dev");',
    '    for (var j = 0; j < events.length; j += 1) {',
    '      var e = events[j];',
    '      if (!e || typeof e.key !== "string") continue;',
    '      ev.appendChild(check("event", e.key, on.indexOf(e.key) >= 0, e.label || e.key));',
    '    }',
    '    c.appendChild(ev);',
    '    var ctl = el("div", "nf-dctl");',
    '    ctl.appendChild(choose("when", "send", [["always", "always"], ["away", "only while I am away"]], d.when));',
    '    ctl.appendChild(choose("detail", "words", [["full", "full"], ["discreet", "discreet"]], d.detail));',
    '    ctl.appendChild(button("d-edit", "Edit"));',
    /* an optional secret that is set can be cleared: a set with it as null */
    '    for (var x = 0; x < f.length; x += 1) {',
    '      if (!f[x] || !f[x].secret || f[x].required || !isSet(d[f[x].key])) continue;',
    '      var cb = button("d-clear", "Clear " + String(f[x].label || f[x].key).toLowerCase());',
    '      cb.setAttribute("data-key", f[x].key);',
    '      ctl.appendChild(cb);',
    '    }',
    '    ctl.appendChild(button("d-test", "Test"));',
    '    ctl.appendChild(arming === d.id ? button("d-remove", "Remove for good", "nf-warn") : button("d-remove", "Remove"));',
    '    c.appendChild(ctl);',
    '    if (tested[d.id]) c.appendChild(el("span", "nf-dnote", tested[d.id]));',
    '    return c;',
    '  }',
    '  function paintCards() {',
    '    var list = document.getElementById("nf-dest-list");',
    '    list.textContent = "";',
    '    if (!dests.length) list.appendChild(el("span", "nf-h", "No destinations yet: alerts reach the popup on this computer alone."));',
    '    for (var i = 0; i < dests.length; i += 1) if (dests[i] && dests[i].id) list.appendChild(card(dests[i]));',
    '  }',
    /* ONE POST PER CHANGE, in order: a change made while one is in flight waits
       its turn and is built against the view the last answer painted */
    '  function dsend(make, form) {',
    '    if (dbusy) { dq.push([make, form]); return; }',
    '    var body = make();',
    '    if (!body) return dnext();',
    '    dbusy = true;',
    '    err.textContent = "";',
    '    fetch(NF.dest, {',
    '      method: "POST",',
    '      headers: { "Content-Type": "application/json" },',
    '      body: JSON.stringify(body),',
    '    }).then(function (r) {',
    '      return r.json().then(function (j) { return { ok: r.ok, body: j }; },',
    '        function () { return { ok: r.ok, body: {} }; });',
    '    }).then(function (out) {',
    '      if (out.ok) { if (form) closeForm(); return paintDest(out.body.settings); }',
    '      var why = out.body.error || "the destination was refused";',
    '      if (form && editing) { formErr(why); return undefined; }',
    '      err.textContent = why;',
    '      return load();',
    '    }, function () {',
    '      if (form && editing) formErr("the board did not answer");',
    '      else err.textContent = "the board did not answer";',
    '    }).then(dnext, dnext);',
    '  }',
    '  function dnext() {',
    '    dbusy = false;',
    '    var n = dq.shift();',
    '    if (n) dsend(n[0], n[1]);',
    '  }',
    '  function setOne(id, name, value, on) {',
    '    arming = "";',
    '    return dsend(function () {',
    '      var d = destOf(id);',
    '      if (!d) return null;',
    '      var b = plain(d);',
    '      if (name === "event") {',
    '        var list = Array.isArray(b.events) ? b.events.slice() : [];',
    '        var at = list.indexOf(value);',
    '        if (on && at < 0) list.push(value);',
    '        if (!on && at >= 0) list.splice(at, 1);',
    '        b.events = list;',
    '      } else b[name] = value;',
    '      return { op: "set", id: id, destination: b };',
    '    });',
    '  }',
    '  function destChange(dc, t) {',
    '    var name = t.getAttribute("data-d");',
    '    if (!name) return undefined;',
    '    var id = dc.getAttribute("data-id");',
    '    if (name === "enabled") return setOne(id, name, t.checked);',
    '    if (name === "event") return setOne(id, name, t.value, t.checked);',
    '    return setOne(id, name, t.value);',
    '  }',
    /* the Test button: one sample through the real service, no gate; a pass
       clears a failure pause, so the view is read again */
    '  function dtest(id) {',
    '    tested[id] = "sending a test";',
    '    paintCards();',
    '    fetch(NF.dtest, {',
    '      method: "POST",',
    '      headers: { "Content-Type": "application/json" },',
    '      body: JSON.stringify({ id: id }),',
    '    }).then(function (r) {',
    '      return r.json().then(function (j) { return { ok: r.ok, body: j }; },',
    '        function () { return { ok: r.ok, body: {} }; });',
    '    }).then(function (out) {',
    '      var good = out.ok && out.body.ok !== false && !out.body.error;',
    '      tested[id] = good ? "The test was sent." : "The test failed: " + (out.body.error || "the service refused it");',
    '      paintCards();',
    '      return good ? load() : undefined;',
    '    }, function () { tested[id] = "The test failed: the board did not answer"; paintCards(); });',
    '  }',
    '  function formErr(why) {',
    '    var e = document.getElementById("nf-dest-form").querySelector(".nf-dform-err");',
    '    if (e) e.textContent = why;',
    '  }',
    '  function closeForm() {',
    '    var box = document.getElementById("nf-dest-form");',
    '    box.textContent = "";',
    '    box.hidden = true;',
    '    editing = null;',
    '  }',
    '  function text(v) { return v === undefined || v === null || typeof v === "object" ? "" : String(v); }',
    '  function fieldRow(f, v, adding) {',
    '    var lab = el("label", "nf-df");',
    '    lab.appendChild(el("span", "", (f.label || f.key) + (f.required ? "" : " (optional)")));',
    '    var input;',
    '    if (f.type === "choice") {',
    '      input = el("select");',
    '      var ch = Array.isArray(f.choices) ? f.choices : [];',
    '      for (var i = 0; i < ch.length; i += 1) {',
    '        var o = el("option", "", ch[i].label || ch[i].value);',
    '        o.value = text(ch[i].value);',
    '        input.appendChild(o);',
    '      }',
    '      input.value = adding || text(v) === "" ? text(f.def) : text(v);',
    '    } else if (f.type === "headers" || f.type === "template") {',
    '      input = el("textarea");',
    '      input.rows = 3;',
    '    } else {',
    '      input = el("input");',
    '      input.type = f.secret ? "password" : "text";',
    '    }',
    '    if (f.secret) {',
    '      input.value = "";',
    '      input.placeholder = isSet(v) ? "set: leave empty to keep it" : "not set";',
    '      input.setAttribute("autocomplete", "new-password");',
    '      input.setAttribute("data-s", "1");',
    '      if (input.type !== "password") input.className = "nf-secret";',
    '    } else if (f.type !== "choice") {',
    '      input.value = adding ? text(f.def) : f.type === "headers" ? headerText(v) : text(v);',
    '    }',
    '    input.setAttribute("data-k", f.key);',
    '    input.setAttribute("data-t", f.type || "text");',
    '    input.spellcheck = false;',
    '    lab.appendChild(input);',
    '    if (f.hint) lab.appendChild(el("span", "nf-h", f.hint));',
    '    return lab;',
    '  }',
    '  function headerText(v) {',
    '    if (!v || typeof v !== "object" || own(v, "set")) return "";',
    '    var out = [];',
    '    for (var k in v) if (own(v, k)) out.push(k + ": " + v[k]);',
    '    return out.join("\\n");',
    '  }',
    /* the form for a kind, drawn from its row of destinationKinds alone */
    '  function openForm(kindKey, id) {',
    '    var k = kindOf(kindKey);',
    '    if (!k) return;',
    '    var d = id ? destOf(id) : null;',
    '    editing = { kind: kindKey, id: d ? d.id : "" };',
    '    var box = document.getElementById("nf-dest-form");',
    '    box.textContent = "";',
    '    box.hidden = false;',
    '    box.appendChild(el("span", "nf-dform-h", (d ? "Edit " : "Add ") + (k.label || k.kind)));',
    '    var name = el("input");',
    '    name.type = "text";',
    '    name.maxLength = 40;',
    '    name.value = d ? text(d.name) : (k.label || k.kind);',
    '    name.setAttribute("data-k", "name");',
    '    name.setAttribute("data-t", "text");',
    '    var nl = el("label", "nf-df");',
    '    nl.appendChild(el("span", "", "Name"));',
    '    nl.appendChild(name);',
    '    box.appendChild(nl);',
    '    var f = fieldsOf(k);',
    '    for (var i = 0; i < f.length; i += 1) {',
    '      if (f[i] && typeof f[i].key === "string") box.appendChild(fieldRow(f[i], d ? d[f[i].key] : undefined, !d));',
    '    }',
    '    box.appendChild(el("p", "nf-dform-err"));',
    '    var bt = el("div", "nf-dbtn");',
    '    bt.appendChild(button("d-save", d ? "Save" : "Add"));',
    '    bt.appendChild(button("d-cancel", "Cancel"));',
    '    box.appendChild(bt);',
    '    if (box.scrollIntoView) box.scrollIntoView({ block: "nearest" });',
    '  }',
    /* what the form sends: a secret left empty is left out, so the stored one stays */
    '  function collect() {',
    '    var out = {};',
    '    var ins = document.getElementById("nf-dest-form").querySelectorAll("[data-k]");',
    '    for (var i = 0; i < ins.length; i += 1) {',
    '      var t = ins[i];',
    '      var key = t.getAttribute("data-k");',
    '      var type = t.getAttribute("data-t");',
    '      var v = String(t.value || "");',
    '      if (t.getAttribute("data-s") && !v.trim()) continue;',
    '      if (type === "headers") {',
    '        var h = {};',
    '        var lines = v.split(/\\r?\\n/);',
    '        for (var j = 0; j < lines.length; j += 1) {',
    '          var line = lines[j].trim();',
    '          if (!line) continue;',
    '          var at = line.indexOf(":");',
    '          if (at <= 0) return { error: "each header line is Name: value" };',
    '          h[line.slice(0, at).trim()] = line.slice(at + 1).trim();',
    '        }',
    '        out[key] = h;',
    '      } else out[key] = type === "template" ? v : v.trim();',
    '    }',
    '    return { value: out };',
    '  }',
    '  function saveForm() {',
    '    if (!editing) return;',
    '    var got = collect();',
    '    if (got.error) return formErr(got.error);',
    '    var kind = editing.kind;',
    '    var id = editing.id;',
    '    formErr("");',
    '    dsend(function () {',
    '      var v = got.value;',
    '      if (!id) {',
    '        var add = { kind: kind };',
    '        for (var a in v) if (own(v, a)) add[a] = v[a];',
    '        return { op: "add", destination: add };',
    '      }',
    '      var d = destOf(id);',
    '      if (!d) return null;',
    '      var b = plain(d);',
    '      for (var k in v) if (own(v, k)) b[k] = v[k];',
    '      return { op: "set", id: id, destination: b };',
    '    }, true);',
    '  }',
    '  function destClick(b, act) {',
    '    if (act === "d-add") return openForm(b.getAttribute("data-kind"), "");',
    '    if (act === "d-save") return saveForm();',
    '    if (act === "d-cancel") return closeForm();',
    '    var dc = b.closest(".nf-dc");',
    '    if (!dc) return undefined;',
    '    var id = dc.getAttribute("data-id");',
    '    var d = destOf(id);',
    '    if (!d) return undefined;',
    '    if (act === "d-edit") return openForm(d.kind, id);',
    '    if (act === "d-test") return dtest(id);',
    '    if (act === "d-clear") {',
    '      var key = b.getAttribute("data-key");',
    '      arming = "";',
    '      return dsend(function () {',
    '        var cur = destOf(id);',
    '        if (!cur) return null;',
    '        var body = plain(cur);',
    '        body[key] = null;',
    '        return { op: "set", id: id, destination: body };',
    '      });',
    '    }',
    '    if (act !== "d-remove") return undefined;',
    /* Remove asks twice: the first press arms it, the second sends */
    '    if (arming !== id) { arming = id; return paintCards(); }',
    '    arming = "";',
    '    return dsend(function () { return { op: "remove", id: id }; });',
    '  }',
  ].join('\n');
}

/* ---- the page ---------------------------------------------------------- */

function option(value, label) {
  return '<option value="' + esc(value) + '">' + esc(label) + '</option>';
}

/* What the page calls the program that shows alerts, its sounds and who runs an opener:
   a Mac has a menu bar app, one alert sound of the person's own and no lock to read. */
const ON_WINDOWS = Object.freeze({
  popup: 'the tray\'s popup',
  sounds: 'and which of Windows\' own sounds it rings',
  program: 'the tray exe',
  menu: 'the tray menu',
  away: 'A locked screen is away too. ',
  command: '<code>"C:/Program Files/Microsoft VS Code/Code.exe" {path}</code>: measured here, '
    + '<code>code {path}</code> is not found at all, and <code>code.cmd {path}</code> starts '
    + 'the editor too (it once reported success and opened nothing, while the child inherited '
    + 'the exe\'s handles; the exe nulls them now)',
  runs: 'The board never runs either template: it hands the '
    + 'tray exe a program and an argument list, and the exe runs them.',
  choices: SOUND_VALUES.map((s) => [s, soundLabel(s)]),
});
const ON_A_MAC = Object.freeze({
  popup: 'the menu bar app\'s popup',
  sounds: 'and whether it rings the alert sound chosen in the Mac\'s Sound settings',
  program: 'the menu bar app',
  menu: 'the menu bar app\'s menu',
  away: '',
  command: '<code>"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" {path}</code>',
  runs: 'AskerDo\'s server on this Mac runs it as a program and an argument list, never through a shell.',
  choices: [['Default', 'the Mac\'s alert sound'], ['silent', soundLabel('silent')]],
});

function row(r, w) {
  return '<div class="nf-row" data-cat="' + esc(r.key) + '">'
    + '<span class="nf-name">' + esc(r.label)
    + '<span class="nf-h">' + esc(r.hint) + '</span></span>'
    + '<label class="nf-show"><input type="checkbox" data-f="show"> show</label>'
    + '<label class="nf-f">sound '
    + '<select data-f="sound">'
    + w.choices.map(([s, label]) => option(s, label)).join('')
    + '</select></label>'
    + '<button class="nf-b nf-play" data-do="play" aria-label="play this sound"'
    + ' title="play this sound">&#9654;</button>'
    + '<button class="nf-b" data-do="test">Test</button>'
    + '</div>';
}

/* Everything the caller has to name. No store value reaches this renderer,
   because this page reads no store. */
export function renderNotify(meta) {
  const m = meta || {};
  const w = m.mac ? ON_A_MAC : ON_WINDOWS;
  const base = String(m.assetBase || '');
  const script = 'var NF = ' + literal({
    mac: m.mac === true,
    get: String(m.getUrl || ''),
    post: String(m.postUrl || ''),
    test: String(m.testUrl || ''),
    dest: String(m.destinationsUrl || ''),
    dtest: String(m.destinationTestUrl || ''),
  }) + ';\n' + pageScript();
  return shell(base, 'AskerDo notifications')
    + '<header class="board-head">\n'
    + '<h1>notifications</h1>\n'
    + '<p class="lede">One row per notification the board raises in ' + w.popup + ': '
    + 'whether it shows at all, ' + w.sounds + '. A change is saved '
    + 'the moment you make it, and the control repaints from what was written. Test draws '
    + 'that row\'s card with the sound on screen, and the arrow plays the sound on its own; '
    + 'neither writes anything.</p>\n'
    + '<p class="lab-ctl">'
    + (m.boardBase ? '<a href="' + esc(m.boardBase) + '">back to the board</a>' : '')
    + '</p>\n'
    + '</header>\n'
    + '<main class="lab-main">\n'
    + '<p class="lab-err" id="nf-err"></p>\n'
    + '<section class="nf-top">\n'
    + '<label class="nf-main-sw"><input type="checkbox" id="nf-enabled"> notifications on</label>'
    + '<span class="nf-h">Off silences every row below, and stops ' + w.program + ' being '
    + 'started for an alert at all.</span>\n'
    + '<div class="nf-pause">'
    + '<span>pause</span>'
    + '<button class="nf-b" data-do="pause" data-pause="hour">For 1 hour</button>'
    + '<button class="nf-b" data-do="pause" data-pause="tomorrow">Until 07:00 tomorrow</button>'
    + '<button class="nf-b" data-do="pause" data-pause="until-resume">Until I resume</button>'
    + '<button class="nf-b" data-do="pause" data-pause="" id="nf-resume" disabled>Resume now</button>'
    + '<span class="nf-pause-now" id="nf-pause-now"></span>'
    + '</div>'
    + '<span class="nf-h">A pause silences every row below until it ends, and ' + w.menu + ' '
    + 'carries the same four buttons. Test and the play arrow are never paused.</span>\n'
    + '<div class="nf-quiet">'
    + '<label>quiet hours, from <input type="time" id="nf-from"></label>'
    + '<label>to <input type="time" id="nf-to"></label>'
    + '</div>'
    + '<span class="nf-h">Empty means off. A window may cross midnight, and a window whose '
    + 'ends are equal is off.</span>\n'
    + '</section>\n'
    + (m.mac ? '<p class="nf-mute" id="nf-mute" role="status" hidden>This Mac\'s alert volume is at zero, so no card makes a '
      + 'sound. Turn it up in System Settings, Sound, under Sound Effects.</p>\n' : '')
    + '<section class="nf-rows">' + NOTIFY_ROWS.map((r) => row(r, w)).join('') + '</section>\n'
    /* THE DESTINATIONS: the script draws them from the GET's view; the
       keys stay in this PC's notify file and only whether one is set reaches here */
    + '<section class="nf-top nf-dest" id="nf-dest">\n'
    + '<h2 class="nf-open-h">destinations</h2>\n'
    + '<p class="nf-dfail" id="nf-dest-held" hidden></p>\n'
    + '<span class="nf-h">The same alerts, sent on to a phone or a chat channel. Each '
    + 'destination picks its own events from the list below it; the switch, the pause and '
    + 'the quiet hours above hold for them too, and Test sends one sample past all of them. '
    + 'The keys stay on this PC, and this page shows only whether one is set.</span>\n'
    + '<div class="nf-away"><span>this PC: <span class="nf-away-now" id="nf-away-state"></span></span>'
    + '<label>away after <input type="number" id="nf-away-min" min="1" max="60" step="1">'
    + ' minutes without input</label></div>'
    + '<span class="nf-h">' + w.away + 'A destination sent only while you are '
    + 'away also sends when this PC cannot tell.</span>\n'
    + '<div class="nf-dlist" id="nf-dest-list"></div>'
    + '<div class="nf-dadd" id="nf-dest-add"></div>'
    + '<div class="nf-dform" id="nf-dest-form" hidden></div>\n'
    + '</section>\n'
    /* THE OPENERS, at the FOOT of this page: the editor target is a setting
        and a setting on this board is edited on a page. The rule
       that matters holds: THE SERVER NEVER RUNS IT, the tray exe does (on a Mac
       the server is in the person's own login and does, lib/open-in.mjs). */
    + '<section class="nf-top nf-open">\n'
    + '<h2 class="nf-open-h">openers</h2>\n'
    + '<div class="nf-ed">'
    + '<label>a file <input type="text" id="nf-ed-file" spellcheck="false"'
    + ' autocomplete="off" autocapitalize="off"></label>'
    + '<label>a folder <input type="text" id="nf-ed-folder" spellcheck="false"'
    + ' autocomplete="off" autocapitalize="off"></label>'
    + '</div>'
    + '<span class="nf-h">The one editor the board opens a linked file in. A scheme '
    + 'url or a command line; {path}, {line} and {col} are filled in, and a :{line} or '
    + ':{col} tail leaves when the ref names neither. The defaults are '
    + '<code>vscode://file/{path}:{line}:{col}</code> and <code>vscode://file/{path}/</code>. '
    + 'A command line has to name the program in full, as in '
    + w.command + '. Empty means the control says so instead, and folder '
    + 'in editor leaves the overflow menu. ' + w.runs + '</span>\n'
    + '</section>\n'
    + '</main>\n'
    + (m.version ? '<p class="nf-foot">board ' + esc(m.version) + '</p>\n' : '')
    + '<script>\n' + script + '\n</script>\n'
    + '</body></html>\n';
}
