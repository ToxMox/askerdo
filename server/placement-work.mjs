/* What a placement question says about the work itself: the fields a filing gives it in, the text an older
   board stores and shows them as, and their reading back. Pure: the hooks module loads it. */

export const WORK_KEYS = Object.freeze(['problem', 'change', 'ifDropped', 'size']);
const NEEDED = Object.freeze({
  problem: 'problem (what is wrong or missing, who notices it and what they see)',
  change: 'change (what will be done about it)',
  ifDropped: 'ifDropped (what stays broken if nobody does it)',
});
const LABELS = Object.freeze({ change: 'To do', ifDropped: 'If dropped', size: 'Size' });
const EXAMPLE = 'problem "The pairing page shows no code, so nobody can add a second phone", change "show the code on that page", ifDropped "only the first phone can ever be paired"';
const FIELD_MAX = 300;

export const one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const given = (v) => typeof v === 'string' && v.trim() !== '';
const unstopped = (v) => one(v).replace(/[.;:,\s]+$/, '');
/* a line as a plain sentence: a capital first, a stop last */
export const sentence = (v) => { const s = one(v); return !s ? '' : s[0].toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? '' : '.'); };
/* the same words after a colon or mid-sentence, their last stop dropped */
export const clause = (v) => unstopped(v);
const sentencesOf = (v) => one(v).split(/(?<=[.!?])\s+(?=[A-Z"'(*])/).filter((s) => /\w/.test(s));
const firstPart = (v) => String(v ?? '').trim().split(/\r?\n\s*\r?\n/)[0];

/* where a task was found, which says nothing of the work: a lead such as "Field bug from X (TR-n, date)." */
const FOUND_LEAD = /^(?:captured|found|field bug|filed|measured|reported|seen)\b/i;
const FOUND_AT = /\s*\((?=[^()]*(?:\b(?:TR|WS)-\d+|\d{4}-\d{2}-\d{2}))[^()]*\)/g;

/* the labelled text back as its fields; null for any other text */
const LABEL = /(?:^|[.;!?]?\s+)(To do|If dropped|Size):\s+/i;
export function readWork(text) {
  const part = one(firstPart(text));
  /* a step's labelled text is one sentence, so what follows it on the same line is not the work's */
  return labelled(sentencesOf(part)[0] || '') || labelled(part);
}
function labelled(text) {
  const parts = text.split(LABEL);
  if (parts.length < 3) return null;
  const out = given(parts[0]) ? { problem: clause(parts[0]) } : {};
  for (let i = 1; i < parts.length; i += 2) {
    const k = Object.keys(LABELS).find((x) => LABELS[x].toLowerCase() === parts[i].toLowerCase());
    if (given(parts[i + 1])) out[k] = clause(parts[i + 1]);
  }
  return out.problem && (out.change || out.ifDropped) ? out : null;
}

const linesOf = (w, say) => [w.problem && say(sentence(w.problem)), ...Object.keys(LABELS).map((k) => w[k] && LABELS[k] + ': ' + say(w[k]))].filter(Boolean);
const workLine = (w) => linesOf(w, (v) => clause(v) + '.').join(' ');
/* one sentence, since a board that reads a description for its question takes the first alone */
const workSentence = (w) => linesOf(w, (v) => sentencesOf(v).map(unstopped).join('; ')).join('; ') + '.';

/* The work as a question tells it: its fields where the text holds them, else { said }, the description's
   opening and then the intent, whole sentences. `f` is a draft's fields or a record's capitalized sections. */
const SAID_SENTENCES = 4, OPENING_SENTENCES = 3, OPENING_CHARS = 320;
export function workOf(f = {}, name = '') {
  const intent = f.intent ?? f.Intent, description = f.description ?? f.Description;
  const read = readWork(intent) || readWork(description);
  if (read) return read;
  const said = [];
  let chars = 0;
  for (const s of sentencesOf(description).map((x) => x.replace(FOUND_AT, '').trim())) {
    if (said.length === OPENING_SENTENCES || (said.length && chars + s.length > OPENING_CHARS)) break;
    if (!/\w/.test(s) || FOUND_LEAD.test(s) || clause(s).toLowerCase() === clause(name).toLowerCase()) continue;
    said.push(s);
    chars += s.length;
  }
  const key = (s) => clause(s).toLowerCase();
  for (const s of sentencesOf(intent)) if (said.length < SAID_SENTENCES && !said.some((x) => key(x) === key(s))) said.push(s);
  return said.length ? { said: said.map(sentence).join(' ') } : {};
}

/* The work in a line, for a view that names it: the intent, else what is wrong or the description's opening sentence. */
export function workSummary(f = {}, name = '') {
  const intent = f.intent ?? f.Intent;
  const w = workOf(f, name);
  return w.problem ? sentence(w.problem) : one(intent) || sentencesOf(w.said)[0] || '';
}

/* ---- the filing side ---- */

/* a call for a place the board asks the user about, settled in no talk yet */
export const asksUser = (f) => f.question === undefined
  && ([f.last, f.whyElsewhere, f.wake, f.unparkWhen].some((v) => v !== undefined) || [3, 4].includes(Number(f.tier)));

/* a description that lets a user judge the work with no fields: a few sentences, not a line */
const enough = (f) => {
  if (REASONS.some((k) => splitReason(f[k]).work)) return true;
  const text = [f.description, f.intent].filter(given).join(' ');
  return Boolean(readWork(f.intent) || readWork(f.description)) || (one(text).split(' ').length >= 30 && sentencesOf(text).length >= 3);
};

/* What a filing the user is asked about lacks for them to judge it, in words the filing's answer carries, or ''. */
export function workLacks(f) {
  const miss = Object.keys(NEEDED).filter((k) => !given(f[k]));
  if (!miss.length || (miss.length === Object.keys(NEEDED).length && enough(f))) return '';
  return 'the user decides on this from its card alone, and it lacks ' + miss.map((k) => NEEDED[k]).join(', ') + '. Say that in your reply beside the question. For example: ' + EXAMPLE;
}

/* each work field sent is one short line */
export const workProblems = (f) => WORK_KEYS.filter((k) => f[k] !== undefined && !(given(f[k]) && !/[\r\n]/.test(f[k].trim()) && f[k].trim().length <= FIELD_MAX))
  .map((k) => k + ' is one line of at most ' + FIELD_MAX + ' characters');

/* the line the question gives as the reason, by the field it came in (the board reads them in this order) */
export const REASONS = Object.freeze(['last', 'whyElsewhere', 'unplaced']);
const TAIL = ' The work: ';
/* a reason back in its two parts, for a filing that had no text of its own to carry the work */
export function splitReason(v) {
  const s = one(v), at = s.lastIndexOf(TAIL);
  const work = at > 0 ? s.slice(at + TAIL.length) : '';
  return work ? { reason: s.slice(0, at), work: readWork(work) || { said: work } } : { reason: s, work: null };
}
const withTail = (f, text) => {
  const k = REASONS.find((r) => given(f[r]));
  return k ? { ...f, [k]: sentence(f[k]) + TAIL + text } : f;
};

/* A filing with its work fields as text every board takes: new work's in `into` (its intent, or a step's
   description, whose layout takes no intent), any other's after its reason. Done once, it does nothing again. */
export function foldWork(f, into = 'intent') {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return f;
  const w = Object.fromEntries(WORK_KEYS.filter((k) => given(f[k])).map((k) => [k, clause(f[k])]));
  const rest = Object.fromEntries(Object.entries(f).filter(([k]) => !WORK_KEYS.includes(k)));
  const fresh = f.task === undefined && f.onto === undefined && f.check === undefined;
  if (!Object.keys(w).length) {
    /* the present board shows an intent alone, so new work told in its description opens with that */
    const said = fresh && into === 'intent' && asksUser(f) && !readWork(f.intent) ? workOf({ description: f.description }, f.name).said : '';
    return said && !one(f.intent).startsWith(said) ? { ...rest, intent: [said, given(f.intent) ? f.intent.trim() : ''].filter(Boolean).join('\n\n') } : rest;
  }
  if (!fresh) return REASONS.some((k) => given(f[k])) || !asksUser(f) ? withTail(rest, workLine(w)) : f;
  const text = into === 'intent' ? workLine(w) : workSentence(w);
  return { ...rest, [into]: [text, given(rest[into]) ? rest[into].trim() : ''].filter(Boolean).join('\n\n') };
}
export const foldSteps = (list) => (Array.isArray(list) ? list.map((s) => foldWork(s, 'description')) : list);
/* an existing task's own words, after the reason: the board there may show its intent alone */
export const tellRecord = (f, sections, name) => {
  const { said } = workOf(sections, name);
  return said && !REASONS.some((k) => one(f[k]).includes(TAIL)) ? withTail(f, said) : f;
};
