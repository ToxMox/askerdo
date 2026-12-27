/* Question shapes by kind: the fields each kind takes, one reading of any sent or stored
   question, the gist an older reader finds, and the block a reply pastes. Pure: the hooks module loads it. */

export const KINDS = Object.freeze(['look', 'choice', 'go', 'general']);
export const KIND_WORDS = Object.freeze({ look: 'Look', choice: 'Choice', go: 'Go-ahead', general: 'Question' });
export const KIND_EMOJI = Object.freeze({
  look: String.fromCodePoint(0x1F440), choice: String.fromCodePoint(0x1F500), go: String.fromCodePoint(0x25B6, 0xFE0F), general: String.fromCodePoint(0x1F4AC),
});
const PIN = String.fromCodePoint(0x1F4CD), DONE = String.fromCodePoint(0x2705), LOCK = String.fromCodePoint(0x1F512), WARN = String.fromCodePoint(0x26A0, 0xFE0F);
const MID = ' · ';

/* a look asks for the user's own judgment, so the board supplies its two verdicts and no pick */
export const LOOK_ANSWERS = Object.freeze([
  Object.freeze({ type: 'a', option: 'Looks right', then: 'Nothing more to do.' }),
  Object.freeze({ type: 'b', option: 'Something is off', then: 'Write what is off, and the work goes on with it.' }),
]);
/* a look stored before a change of the words beside its answers is the same look */
export const lookAnswers = (options) => Array.isArray(options) && options.length === LOOK_ANSWERS.length && LOOK_ANSWERS.every((a, i) => options[i]?.type === a.type && options[i].option === a.option);

export const KIND_REQUIRED = 'kind is required: look, choice, go or general';

/* the fields each kind takes beside the shared ones */
const KIND_FIELDS = Object.freeze({ look: ['where', 'try', 'checked', 'offscreen'], choice: ['because'], go: ['runs', 'checked', 'unchecked'], general: ['why', 'steps'] });
export const SHAPE_KEYS = Object.freeze(['kind', 'waits', 'undo', ...new Set(Object.values(KIND_FIELDS).flat())]);

/* the free fields the shapes replace, each refusal naming the field that takes its job */
const OLD_FIELDS = Object.freeze({
  gist: 'a general question says why in why; a choice says why its pick in because',
  crux: 'the ask says what decides it, or a general question\'s why does',
  stakes: 'what waits goes in waits, how hard it is to undo in undo, and a go\'s steps in runs',
  whileThisWaits: 'what waits on the answer goes in waits',
  context: 'the kind\'s own fields say it, and links go in evidence',
});
const OLD_OPTION = Object.freeze({
  getsYou: 'what happens after a press goes in then',
  costsYou: 'what it costs goes in catch',
  headline: 'the answer says what it does in option and then',
  whyPick: 'a choice says why its pick in because',
  whyNot: 'what an answer costs goes in catch',
  undo: 'how hard it is to undo goes in catch ("one-way" when it cannot be taken back)',
});

/* this build's counts, where the mocks' longest real lines sit; past them a note, never a refusal */
const ASK_WORDS = 25, NAME_WORDS = 10, WHY_SENTENCES = 3, LINE_CHARS = 200;
const COUNTS = Object.freeze({ choice: [2, 6], go: [2, 4], general: [0, 6], try: [1, 10], runs: [1, 12], steps: 10, checked: 6, offscreen: 4, unchecked: 4 });

const flat = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (s) => flat(s).split(' ').filter(Boolean).length;
const sentences = (s) => (flat(s).match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g) || []).filter((x) => x.trim()).length;
const LETTER = /^[a-z]$/;
const letterOf = (pick) => (typeof pick === 'string' ? (pick.match(/^(?:\d+)?([a-z])$/) || [])[1] || '' : '');

/* a list of lines: a list of strings, or one text with a line each */
const linesOf = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\r?\n/) : []).map((x) => (typeof x === 'string' ? flat(x) : '')).filter(Boolean);

/* A kind payload's structure refusals and its notes: lines that run long, and parts left out,
   since a question with its ask and answers is asked as it stands. ignoreLegacy: the board, which
   recomputes the legacy fields an older mod reads and so ignores any sent (a look's options among them). */
export function checkShape(p, { ignoreLegacy = false } = {}) {
  const errors = [], notes = [];
  if (!isObj(p)) return { errors: ['a question is an object: kind, name, ask, blocking and the kind\'s fields'], notes };
  const kind = p.kind;
  if (!KINDS.includes(kind)) return { errors: [kind === undefined ? KIND_REQUIRED : 'kind is one of look, choice, go or general'], notes };
  const long = (at, v) => { if (typeof v === 'string' && flat(v).length > LINE_CHARS) notes.push(at + ' runs ' + flat(v).length + ' characters (a line reads in ' + LINE_CHARS + ' or fewer); stored as sent'); };
  const lacks = (k, what) => notes.push(k + ' is missing, which the user judges the question by: ' + what);
  const line = (k, need, what) => {
    if (p[k] === undefined) { if (need) lacks(k, what); return; }
    if (!isText(p[k])) errors.push(k + ' is ' + what);
    else long(k, p[k]);
  };
  const lines = (k, max, what) => {
    if (p[k] === undefined) return;
    if (!(typeof p[k] === 'string' || (Array.isArray(p[k]) && p[k].every((x) => typeof x === 'string')))) { errors.push(k + ' is a list of lines: ' + what); return; }
    const ls = linesOf(p[k]);
    if (ls.length > max) errors.push(k + ' takes at most ' + max + ' lines: ' + what);
    ls.forEach((l, i) => long(k + '[' + i + ']', l));
  };
  const items = (k, [min, max], parts, what) => {
    if (p[k] === undefined || (Array.isArray(p[k]) && p[k].length < min)) { lacks(k, what); return; }
    if (!Array.isArray(p[k])) { errors.push(k + ' is a list: ' + what); return; }
    if (p[k].length > max) errors.push(k + ' takes at most ' + max + ' items: ' + what);
    p[k].forEach((x, i) => {
      const at = k + '[' + i + ']';
      if (!isObj(x)) { errors.push(at + ' is ' + what); return; }
      for (const [f, need] of parts) {
        if (x[f] === undefined && !need) continue;
        if (x[f] === undefined && f !== parts[0][0]) lacks(at + '.' + f, what);
        else if (!isText(x[f])) errors.push(at + '.' + f + (need ? ' is required' : ' must be text'));
        else long(at + '.' + f, x[f]);
      }
    });
  };

  if (!ignoreLegacy) for (const [f, use] of Object.entries(OLD_FIELDS)) if (p[f] !== undefined) errors.push(f + ' is not a field: ' + use);
  const own = KIND_FIELDS[kind];
  for (const f of SHAPE_KEYS.slice(3)) {
    if (p[f] !== undefined && !own.includes(f)) errors.push(f + ' is a field of ' + KINDS.filter((k) => KIND_FIELDS[k].includes(f)).map((k) => 'a ' + k).join(' or ') + ' question, not of a ' + kind);
  }
  if (!isText(p.name) || /[\r\n]/.test(p.name)) errors.push('name is required: a short one-line hook');
  else if (words(p.name) > NAME_WORDS) notes.push('name runs ' + words(p.name) + ' words (aim for 8 or fewer); stored as sent');
  const ask = isText(p.ask) ? flat(p.ask) : '';
  if (!ask.endsWith('?')) errors.push('ask is required: one short spoken sentence ending in "?" that names no options; the answers carry them');
  else if (words(ask) > ASK_WORDS) notes.push('ask runs ' + words(ask) + ' words (aim for 20 or fewer); stored as sent');
  if (typeof p.blocking !== 'boolean') errors.push('blocking is required: true or false');
  line('waits', false, 'one line: what waits on the answer');
  line('undo', false, 'one line: how hard the answer is to undo');

  if (kind === 'look') {
    line('where', true, 'one line: where to look');
    items('try', COUNTS.try, [['do', true], ['expect', true]], '{ do, expect }: one short action and what the user should see');
    lines('checked', COUNTS.checked, 'what the session already checked');
    lines('offscreen', COUNTS.offscreen, 'what the user cannot see from here, and why');
  } else if (kind === 'go') {
    items('runs', COUNTS.runs, [['step', true], ['note', false]], '{ step, note?, oneWay? }: the steps a go runs, in order');
    if (Array.isArray(p.runs)) p.runs.forEach((r, i) => { if (isObj(r) && r.oneWay !== undefined && typeof r.oneWay !== 'boolean') errors.push('runs[' + i + '].oneWay is true or false'); });
    lines('checked', COUNTS.checked, 'what is checked');
    lines('unchecked', COUNTS.unchecked, 'what is not checked or not reviewed');
  } else if (kind === 'general') {
    if (!isText(p.why)) lacks('why', 'at most three plain sentences on why the question came up and what decides it');
    else if (sentences(p.why) > WHY_SENTENCES) notes.push('why runs ' + sentences(p.why) + ' sentences (at most ' + WHY_SENTENCES + ' plain ones); stored as sent');
    lines('steps', COUNTS.steps, 'things to do or check before answering');
  }

  /* the answers: none on a look; then on every choice and go answer */
  const letters = [];
  if (kind === 'look') {
    if (!ignoreLegacy && p.options !== undefined) errors.push('a look takes no options: the board supplies its two verdicts, looks right and something is off');
    if (!ignoreLegacy && p.pick !== undefined && p.pick !== null) errors.push('a look takes no pick: the user judges the work unprompted');
  } else {
    const [min, max] = COUNTS[kind];
    const opts = p.options === undefined ? [] : p.options;
    const thenNeeded = kind !== 'general';
    if (!Array.isArray(opts)) errors.push('options is a list of { type, option, then, catch }');
    else {
      if (opts.length < min || opts.length > max) errors.push('a ' + kind + ' takes ' + min + ' to ' + max + ' options' + (thenNeeded ? ', each with then' : ''));
      opts.forEach((o, i) => {
        const at = 'options[' + i + ']';
        if (!isObj(o)) { errors.push(at + ' is { type, option, then, catch }'); return; }
        if (!(typeof o.type === 'string' && LETTER.test(o.type))) errors.push(at + '.type must be one lowercase letter (a to z)');
        else if (letters.includes(o.type)) errors.push(at + '.type "' + o.type + '" is used twice');
        else letters.push(o.type);
        if (!isText(o.option)) errors.push(at + '.option is required: the answer in the user\'s voice');
        else long(at + '.option', o.option);
        if (o.then === undefined) { if (thenNeeded) lacks(at + '.then', 'what happens after a press, one line'); }
        else if (typeof o.then !== 'string') errors.push(at + '.then must be text: what happens after a press');
        else long(at + '.then', o.then);
        if (o.catch !== undefined) { if (typeof o.catch !== 'string') errors.push(at + '.catch must be text'); else long(at + '.catch', o.catch); }
        if (o.go !== undefined && o.go !== true) errors.push(at + '.go is true on the answer that frees the moves, or left out');
        if (!ignoreLegacy) for (const [f, use] of Object.entries(OLD_OPTION)) if (o[f] !== undefined) errors.push(at + '.' + f + ' is not a field: ' + use);
      });
      if (opts.filter((o) => isObj(o) && o.go === true).length > 1) errors.push('go marks one answer at most');
    }
    if (letters.length) {
      if (p.pick === undefined) lacks('pick', 'the letter you recommend, or null for none on purpose');
      else if (p.pick !== null && !letters.includes(letterOf(p.pick))) errors.push('pick must name one of the options by its letter (' + letters.join(', ') + '), or be null');
    } else if (p.pick !== undefined && p.pick !== null) errors.push('pick names an option, and there are no options');
    if (kind === 'choice') {
      if (letterOf(p.pick) && !isText(p.because)) lacks('because', 'why the pick, in one line');
      else line('because', false, 'one line: why the pick');
    }
  }
  return { errors, notes };
}

/* the field a sent payload holds flat and a stored record in its shape */
const fieldOf = (q) => (k) => (isObj(q.shape) && q.shape[k] !== undefined ? q.shape[k] : q[k]);
export const kindOf = (q) => (q && KINDS.includes(q.kind) ? q.kind : null);

/* the stored shape: only the kind's fields, flattened; the board adds its own lines */
export function storedShape(p) {
  const kind = kindOf(p);
  if (!kind) return {};
  const out = {};
  for (const k of ['waits', 'undo']) if (isText(p[k])) out[k] = flat(p[k]);
  if (kind === 'look') {
    out.where = flat(p.where);
    out.try = (Array.isArray(p.try) ? p.try : []).filter(isObj).map((t) => ({ do: flat(t.do), expect: flat(t.expect) }));
  }
  if (kind === 'choice' && isText(p.because)) out.because = flat(p.because);
  if (kind === 'go') out.runs = (Array.isArray(p.runs) ? p.runs : []).filter(isObj).map((r) => ({ step: flat(r.step), ...(isText(r.note) ? { note: flat(r.note) } : {}), ...(r.oneWay === true ? { oneWay: true } : {}) }));
  if (kind === 'general') { out.why = flat(p.why); if (linesOf(p.steps).length) out.steps = linesOf(p.steps); }
  for (const k of ['checked', 'offscreen', 'unchecked']) if (KIND_FIELDS[kind].includes(k) && linesOf(p[k]).length) out[k] = linesOf(p[k]);
  return out;
}

/* Rule 15: a choice that is hard to undo says "one-way" in its catch. */
export const oneWayUndo = (undo) => /^one-way\b/i.test(flat(undo));
export function catchOf(costs, undo) {
  const c = flat(costs);
  if (!oneWayUndo(undo) || /\bone-way\b/i.test(c)) return c;
  return c ? c + ' (one-way)' : 'one-way';
}
/* an older answer's folded slots, in their fixed order; the headline has no label of its own */
export const SLOTS = Object.freeze([['headline', ''], ['whyPick', 'Why pick it'], ['whyNot', 'Why not'], ['undo', 'Undo']]);

/* the top line's two facts, derived where the session left them out */
const gatesWait = (gates) => (gates.length === 1 ? gates[0] + ' waits on this'
  : gates.length === 2 ? gates[0] + ' and ' + gates[1] + ' wait on this'
    : gates[0] + ', ' + gates[1] + ' and ' + (gates.length - 2) + ' more wait on this');
export function factsOf(q) {
  const src = q || {};
  const f = fieldOf(src);
  const kind = kindOf(src);
  const gates = (Array.isArray(src.gates) ? src.gates : []).map(flat).filter(Boolean);
  const oneWayRun = kind === 'go' && (Array.isArray(f('runs')) ? f('runs') : []).some((r) => isObj(r) && r.oneWay === true);
  const given = kind ? flat(f('undo')) : '';
  const waits = (kind && flat(f('waits'))) || (src.blocking === true ? 'Work stops until you answer' : gates.length ? gatesWait(gates) : 'Nothing waits on this');
  const undo = given || (oneWayRun ? 'One step cannot be taken back' : kind === 'look' ? 'Something is off reopens the work' : '');
  return { waits, undo, oneWay: oneWayRun || /\bone-way\b|cannot be taken back/i.test(given) };
}

/* Any question in one form: a tool payload, a stored record with a kind, or one with none,
   which reads as a general question keeping its crux, gist lines, stakes and folded slots. */
export function shapeOf(q) {
  const src = q || {};
  const f = fieldOf(src);
  const kind = kindOf(src);
  const legacy = !kind;
  let body;
  if (kind === 'look') {
    body = { where: flat(f('where')), try: (Array.isArray(f('try')) ? f('try') : []).filter(isObj).map((t) => ({ do: flat(t.do), expect: flat(t.expect) })),
      checked: linesOf(f('checked')), offscreen: linesOf(f('offscreen')) };
  } else if (kind === 'choice') body = { because: flat(f('because')) };
  else if (kind === 'go') {
    body = { runs: (Array.isArray(f('runs')) ? f('runs') : []).filter(isObj).map((r) => ({ step: flat(r.step), note: flat(r.note), oneWay: r.oneWay === true })),
      checked: linesOf(f('checked')), unchecked: linesOf(f('unchecked')) };
  } else if (kind === 'general') body = { why: isText(f('why')) ? [flat(f('why'))] : [], steps: linesOf(f('steps')) };
  else body = { why: linesOf(src.gist), decides: flat(src.crux), stakes: linesOf(src.stakes), steps: [] };
  body.board = linesOf(f('board'));
  const opts = (Array.isArray(src.options) ? src.options : []).filter((o) => isObj(o) && LETTER.test(o.type || ''));
  const answers = kind === 'look' && !opts.length
    ? LOOK_ANSWERS.map((a) => ({ type: a.type, option: a.option, then: a.then, catch: '' }))
    : opts.map((o) => {
      const a = { type: o.type, option: flat(o.option), then: flat(o.then ?? o.getsYou), catch: legacy ? catchOf(o.costsYou, o.undo) : flat(o.catch ?? o.costsYou) };
      if (o.go === true) a.go = true;
      if (legacy) {
        if (flat(o.undo)) a.undo = flat(o.undo);
        a.slots = SLOTS.filter(([k]) => flat(o[k])).map(([k, label]) => ({ id: k, label, text: flat(o[k]) }));
      }
      return a;
    });
  const pick = kind === 'look' ? null : letterOf(src.pick) || null;
  return { kind: kind || 'general', legacy, ask: flat(src.ask), name: flat(src.name), blocking: src.blocking === true, facts: factsOf(src), body, answers, pick };
}

/* the answers' letters, a look's two included */
export const answerLetters = (q) => shapeOf(q).answers.map((a) => a.type);

const numbered = (list) => list.map((x, i) => (i + 1) + '. ' + x).join('\n');
const labelled = (lead, label, ls) => (!ls.length ? '' : ls.length === 1 ? lead + '**' + label + ':** ' + ls[0] : lead + '**' + label + ':**\n' + ls.map((l) => '- ' + l).join('\n'));
const runLine = (r) => r.step + (r.note ? ': ' + r.note : '');
/* a try item on one line: its action, its own stop dropped before the colon, then what to expect */
export const tryLine = (t) => { const d = flat(t && t.do), e = flat(t && t.expect); return e ? d.replace(/[.!?;:,]+$/, '') + ': ' + e : d; };

/* The plain rendering in the body's gist slot, so an older reader finds the question there. */
export function gistOf(shape, kind) {
  const s = isObj(shape) ? shape : {};
  const k = KINDS.includes(kind) ? kind : s.where !== undefined || s.try ? 'look' : s.runs ? 'go' : s.why !== undefined ? 'general' : 'choice';
  const out = [];
  if (k === 'look') {
    if (flat(s.where)) out.push('**Where:** ' + flat(s.where));
    const tries = (Array.isArray(s.try) ? s.try : []).filter(isObj);
    if (tries.length) out.push('**Try:**', numbered(tries.map(tryLine)));
    if (linesOf(s.checked).length) out.push('**I already checked:** ' + linesOf(s.checked).join('; '));
    if (linesOf(s.offscreen).length) out.push('**Not on screen:** ' + linesOf(s.offscreen).join('; '));
  } else if (k === 'choice') {
    if (flat(s.because)) out.push('**Why my pick:** ' + flat(s.because));
  } else if (k === 'go') {
    const runs = (Array.isArray(s.runs) ? s.runs : []).filter(isObj);
    if (runs.length) out.push('**A go runs:**', numbered(runs.map((r) => runLine({ step: flat(r.step), note: flat(r.note) }) + (r.oneWay === true ? ' (one-way)' : ''))));
    if (linesOf(s.checked).length) out.push('**Checked:** ' + linesOf(s.checked).join('; '));
    if (linesOf(s.unchecked).length) out.push('**Not checked:** ' + linesOf(s.unchecked).join('; '));
  } else {
    if (flat(s.why)) out.push(flat(s.why));
    if (linesOf(s.steps).length) out.push('**Steps:**', numbered(linesOf(s.steps)));
  }
  out.push(...linesOf(s.board));
  return out.join('\n');
}

/* The fields a board one release behind reads: a gist, and each answer's two columns.
   Spread over the kind payload, so a current board, which ignores them, still finds then and catch. */
export function legacyOf(p) {
  const s = shapeOf(p);
  const kind = kindOf(p);
  if (!kind) return {};
  return {
    gist: gistOf(storedShape(p), kind) || s.ask,
    options: s.answers.map((a) => ({ type: a.type, option: a.option, then: a.then, ...(a.catch ? { catch: a.catch } : {}), getsYou: a.then, costsYou: a.catch, ...(a.go ? { go: true } : {}) })),
    ...(kind === 'look' ? { pick: null } : {}),
  };
}

/* the header that opens the block, labels it on the phone and is where the desktop cuts from */
export const tellMarker = (id, name) => '❓ ' + id + (flat(name) ? ' (' + flat(name) + ')' : '');
const token = (id, letter) => String(id).replace(/^Q/, '') + letter;
const cell = (s) => String(s == null ? '' : s).replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '\\|').trim();
/* an older ask names its options by letter; the told line names them by token */
export const tellAsk = (q, letters) => String((q && q.ask) || '').replace(/\((\s*)([a-z])(?=\s*[,)])/g, (m, sp, l) => (letters.includes(l) ? '(' + sp + token(q.id, l) : m));
const LIST_MARK = /^(?:[-*+]\s|\d+[.)]\s)/;
const bullets = (ls) => ls.map((l) => (LIST_MARK.test(l) ? l : '- ' + l)).join('\n');

/* an older question's table as it always read: its slots in the cells, a catch column only when one is filled */
function legacyTable(q) {
  const opts = (Array.isArray(q.options) ? q.options : []).filter((o) => o && o.option);
  if (!opts.length) return '';
  const said = (o, ids) => SLOTS.filter(([f]) => ids.includes(f) && flat(o[f])).map(([f, label]) => (label ? label + ': ' : '') + flat(o[f]));
  const gets = (o) => [flat(o.getsYou), ...said(o, ['headline', 'whyPick', 'whyNot'])].filter(Boolean).join('; ');
  const catches = (o) => [catchOf(o.costsYou, o.undo), ...(oneWayUndo(o.undo) ? [] : said(o, ['undo']))].filter(Boolean).join('; ');
  const four = opts.some((o) => catches(o));
  const pick = letterOf(q.pick);
  const row = (o) => '|' + (LETTER.test(o.type || '') ? token(q.id, o.type) : cell(o.type)) + (o.type && pick === o.type ? ' *' : '')
    + '|' + cell(o.option) + '|' + cell(gets(o)) + '|' + (four ? cell(catches(o)) + '|' : '');
  return [four ? '|type|option|what happens|catch|' : '|type|option|what happens|', four ? '|-|-|-|-|' : '|-|-|-|', ...opts.map(row)].join('\n');
}

/* The block a reply pastes: the header with the kind and its facts, the reversal line, the
   ask in bold, the kind's body in numbered lists, the board's lines, and the answer table last. */
export function shapeBlock(q, letters) {
  const s = shapeOf(q);
  const b = s.body;
  const L = Array.isArray(letters) && letters.length ? letters : s.answers.map((a) => a.type);
  const parts = [[tellMarker(q.id, q.name), KIND_EMOJI[s.kind] + ' ' + KIND_WORDS[s.kind], s.facts.waits, s.facts.undo].filter(Boolean).join(MID)];
  const revisits = Array.isArray(q.revisits) ? q.revisits.filter(Boolean) : [];
  /* the register result's `reverses` names each ruling; without it the bare id */
  const named = (r) => { const v = (Array.isArray(q.reverses) ? q.reverses : []).find((x) => x && x.id === r); return v && flat(v.name) ? r + ' (' + flat(v.name) + ')' : r; };
  if (revisits.length) parts.push('**Reversal of ' + revisits.map(named).join(', ') + '**');
  const ask = flat(s.legacy ? tellAsk(q, L) : s.ask);
  if (ask) parts.push('**' + ask + '**');
  if (s.legacy) {
    if (b.decides) parts.push(b.decides);
    if (b.why.length) parts.push('**Why**\n' + bullets(b.why));
    if (b.stakes.length) parts.push('**Stakes**\n' + bullets(b.stakes));
  } else if (s.kind === 'look') {
    if (b.where) parts.push(PIN + ' **Where:** ' + b.where);
    if (b.try.length) parts.push('**Try these**\n' + numbered(b.try.map((t) => '**' + t.do + '**' + (t.expect ? ' ' + t.expect : ''))));
    parts.push(labelled(DONE + ' ', 'I already checked', b.checked), labelled(LOCK + ' ', 'Not on screen', b.offscreen));
  } else if (s.kind === 'go') {
    if (b.runs.length) parts.push('**A go runs, in order**\n' + numbered(b.runs.map((r) => runLine(r) + (r.oneWay ? ' ' + WARN + ' **Cannot be taken back.**' : ''))));
    parts.push(labelled(DONE + ' ', 'Checked', b.checked), labelled(WARN + ' ', 'Not checked', b.unchecked));
  } else if (s.kind === 'general') {
    if (b.why.length) parts.push('**Why:** ' + b.why.join(' '));
    if (b.steps.length) parts.push('**Steps**\n' + numbered(b.steps));
  } else if (s.kind === 'choice' && b.because) parts.push('**Why my pick:** ' + b.because);
  parts.push(...b.board);
  if (s.legacy) parts.push(legacyTable(q));
  else if (s.answers.length) {
    const tok = (a) => token(q.id, a.type) + (s.pick === a.type ? ' *' : '');
    if (s.kind === 'choice') {
      parts.push(['|type|option|' + DONE + ' you get|' + WARN + ' the catch|', '|-|-|-|-|',
        ...s.answers.map((a) => '|' + tok(a) + '|' + cell(a.option) + '|' + cell(a.then) + '|' + cell(a.catch) + '|')].join('\n'));
    } else {
      const four = s.answers.some((a) => a.catch);
      parts.push([four ? '|type|answer|what happens|catch|' : '|type|answer|what happens|', four ? '|-|-|-|-|' : '|-|-|-|',
        ...s.answers.map((a) => '|' + tok(a) + '|' + cell(a.option) + '|' + cell(a.then) + '|' + (four ? cell(a.catch) + '|' : ''))].join('\n'));
    }
  }
  return parts.filter(Boolean).join('\n\n');
}
// Generated by the board. A client replacing this line with an interactive
// warning must check the exact letter and the full task list first.
export const goWords = (letter, tasks) => '**Go:** answering ' + letter + ' lets the session working ' + tasks.join(' or ')
  + ' file and move work across tracks with no further question until ' + (tasks.length > 1 ? 'that task' : tasks[0]) + ' closes.';
