/* The answers a prompt already tells in the user's own message (T3's panel sends them, or the user typed 4a), so the
   inbox's copy of the same answer stays out of that chat. Pure: the hooks module loads it. The message form is transcript.ts's. */
import { typedAnswers } from '../integration/t3/typed-answers.mjs';
import { placedRelay } from './mod-core.mjs';

const quoted = String.raw`"(?:[^"\\]|\\.)*"`;
const HEAD = new RegExp(String.raw`^Board(?: TR-\d+)?(?: \[[\w-]+\])? \u00b7 ` + quoted + '$');
const SAID = new RegExp(String.raw`^I (answered|changed my answer to) (Q\d+) \(${quoted}\): (?:\d+([a-z]), ${quoted}\.(?: My note: (${quoted}))?|(${quoted}))$`);
const WORK = /^The work is on the board as (T-\d+)\b/;
const MARK = 'said:';
/* a board on another machine keeps its own clock */
const SKEW = 60_000;
/* the board cuts a row's long note, so two notes are the same by their opening */
const opening = (note) => String(note || '').replace(/\s+/g, ' ').trim().slice(0, 190);

export function answersIn(text) {
  const lines = String(text || '').split('\n');
  return lines.flatMap((line, i) => {
    const m = i > 0 && HEAD.test(lines[i - 1]) && SAID.exec(line);
    if (!m) return [];
    let note = '';
    try { note = JSON.parse(m[4] || m[5] || '""'); } catch { return []; }
    const work = WORK.exec(lines[i + 1] || '');
    return [{ id: m[2], pick: m[3] || '', amended: m[1] !== 'answered', note: opening(note), ...(work && { work: work[1] }) }];
  });
}

/* The marks a prompt leaves among the delivered keys: its answers' inbox lines may land after it. A typed one lands
   once the T3 reader saved it, however long the turn that carried it ran. */
export const saidMarks = (session, text, at) => [...answersIn(text),
  ...typedAnswers(text).filter((a) => !a.unclear).map((a) => ({ id: a.question, pick: a.pick, typed: true }))].map((a) => MARK + JSON.stringify({ session, at, ...a }));

function readMark(key, session) {
  if (typeof key !== 'string' || !key.startsWith(MARK)) return null;
  try { const m = JSON.parse(key.slice(MARK.length)); return m.session === session ? { key, m } : null; } catch { return null; }
}
/* A mark that found its line stands for that line alone, so the same answer given again later is still told. */
function tells(m, e) {
  const r = e.raw || {};
  if (r.kind !== 'answer' || r.id !== m.id) return false;
  if (m.line) return !!e.orig && m.line === e.orig.key;
  if (m.typed) return r.pick === m.pick && r.by === 'user:' + m.session;
  return (r.pick || '') === m.pick && (r.amended === true) === m.amended && opening(r.note) === m.note && !(Date.parse(r.at) > m.at + SKEW);
}

/* `events` without what the marks tell: `rest` is still to tell, `said` is not, and `kept` is the delivered keys
   with each mark tied to its line. What a placement's answer created stays in the plugin's words unless the message named it. */
export function withoutSaid(events, kept, session) {
  const marks = kept.map((key) => readMark(key, session)).filter(Boolean);
  if (!marks.length) return { rest: events, said: [], kept };
  const out = new Map();
  const tied = new Map();
  events.forEach((e, i) => {
    const hit = marks.find(({ key, m }) => tells(tied.get(key) || m, e));
    if (!hit) return;
    if (!hit.m.line && e.orig) tied.set(hit.key, { ...hit.m, line: e.orig.key });
    /* an earlier answer the told one replaced is no news beside it */
    events.slice(0, i + 1).forEach((x) => { if (x === e || (x.raw && x.raw.kind === 'answer' && x.raw.id === e.raw.id)) out.set(x, hit.m); });
  });
  const said = [];
  const rest = events.flatMap((e) => {
    if (!out.has(e)) return [e];
    const placed = placedRelay(e);
    const c = e.raw.created;
    if (placed && !(c && c.id && c.id === out.get(e).work && e.raw.how !== 'step')) return [{ ...e, line: placed, raw: { at: e.raw.at, by: e.raw.by } }];
    said.push(e);
    return [];
  });
  return { rest, said, kept: kept.map((key) => (tied.has(key) ? MARK + JSON.stringify(tied.get(key)) : key)) };
}
