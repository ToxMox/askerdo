/* The board tools save a call with a wrong or missing detail: what can be read another way is
   put right, the smallest part that is still wrong is left out, and the answer names both. A call is refused only when
   what it is for is missing. Pure: the hooks module loads it. */
import { partsOf, without } from './handoff-payload.mjs';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const flat = (v) => text(v).replace(/\s+/g, ' ');
const opening = (v, max = 120) => { const s = flat(v), one = (s.match(/^.*?[.!?](?=\s|$)/) || [s])[0]; return one.length > max ? one.slice(0, max - 3) + '...' : one; };
const first = (...vs) => vs.map(text).find(Boolean) || '';

const ID = new Set(['id', 'task', 'track', 'workstream', 'review', 'scope', 'question', 'edits', 'onto', 'nextTrack', 'record']);
const IDS = new Set(['after', 'before', 'gates', 'tasks', 'tracks', 'workstreams', 'supersedes', 'revisits', 'cites']);
const LISTS = new Set(['evidence', 'files', 'commands', 'labels', 'addLabels', 'removeLabels', 'refs']);
const NUMBER = new Set(['check', 'step', 'tier']);
const LINE = new Set(['name', 'title', 'whyElsewhere', 'last', 'unplaced', 'newTrack', 'unparkWhen', 'wake', 'why', 'word', 'problem', 'change', 'ifDropped', 'size']);
const idOf = (v) => {
  if (typeof v !== 'string') return v;
  const m = /^(TR|WS|T|K|Q|L)-?(\d+(?:\.\d+)?)$/i.exec(v.trim());
  return m ? m[1].toUpperCase() + (/^[QL]$/i.test(m[1]) ? '' : '-') + m[2] : v.trim();
};
/* a step that only describes itself is named by its opening words */
const named = (s) => (s.name === undefined && s.task === undefined && s.check === undefined && text(s.description) ? { ...s, name: opening(s.description) } : s);
/* the same call in the shape the checks read: an id's case and dash, one value where a list goes, a number as text */
export function tidied(v, key) {
  if (Array.isArray(v)) return v.map((x) => (key === 'leftovers' && isObj(x) ? named(tidied(x)) : IDS.has(key) ? idOf(x) : isObj(x) ? tidied(x) : key === 'done' && /^\d+$/.test(text(x)) ? Number(x) : x));
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, IDS.has(k) && typeof x === 'string' ? x.split(/[\s,]+/).filter(Boolean).map(idOf)
    : LISTS.has(k) && typeof x === 'string' ? [x] : ID.has(k) ? idOf(x) : NUMBER.has(k) && /^\d+$/.test(text(x)) ? Number(x) : LINE.has(k) && text(x) ? flat(x)
      : isObj(x) || Array.isArray(x) ? tidied(x, k) : x]));
}

/* What each tool's call lacks, filled from what it says. `say` names what the user or the session would not expect. */
const MEND = {
  ask(p, say) {
    const kinds = ['look', 'choice', 'go', 'todo', 'general'], options = Array.isArray(p.options) ? p.options.filter(isObj) : [];
    if (/^to[ _-]?do$/i.test(text(p.kind))) p.kind = 'todo';
    if (!kinds.includes(p.kind)) { p.kind = p.try || (p.where && !p.steps) ? 'look' : p.where ? 'todo' : p.runs ? 'go' : options.length > 1 ? 'choice' : 'general'; say('kind was read as ' + p.kind); }
    if ((p.kind === 'choice' || p.kind === 'go') && options.length < 2) { p.kind = 'general'; say('it has fewer than two answers, so it is a general question'); }
    if (text(p.ask) && !text(p.ask).endsWith('?')) p.ask = text(p.ask).replace(/[.:;!,\s]+$/, '') + '?';
    if (!text(p.name)) p.name = flat(p.ask).split(' ').slice(0, 8).join(' ');
    if (typeof p.blocking !== 'boolean') { p.blocking = p.blocking === 'true'; if (!p.blocking) say('blocking was not said, so nothing waits on it'); }
    if (p.kind === 'general' && !text(p.why) && first(p.context, p.gist, p.crux)) { p.why = first(p.context, p.gist, p.crux); for (const k of ['context', 'gist', 'crux']) if (text(p[k]) === p.why) delete p[k]; }
    if (Array.isArray(p.revisits) && p.revisits.length && !text(p.reversal)) { p.reversal = 'What changed since the ruling was not said.'; say('reversal was missing: reword the question (edits) with what changed'); }
    const types = options.map((o) => text(o.type).toLowerCase());
    if (options.length && !(types.every((t) => /^[a-z]$/.test(t)) && new Set(types).size === types.length)) {
      const at = options.findIndex((o) => o.type === p.pick);
      options.forEach((o, i) => { o.type = String.fromCharCode(97 + i); });
      if (at >= 0) p.pick = options[at].type;
      say('the answers were lettered again, in order');
    } else options.forEach((o, i) => { o.type = types[i]; });
    if (typeof p.pick === 'string') p.pick = p.pick.trim().toLowerCase();
  },
  answer(p, say) {
    const pick = text(p.pick).toLowerCase(), token = /^([ql]?\d+)?([a-z])$/.exec(pick), id = text(p.id).toLowerCase();
    /* 12b sent is unclear, so nothing is saved on either */
    if (token && token[1] && ![id, id.replace(/^[ql]/, ''), 'q' + id].includes(token[1])) return;
    if (token) p.pick = token[2];
    else if (pick) { p.note = [text(p.pick), text(p.note)].filter(Boolean).join('. '); delete p.pick; }
    if (p.drop === true && p.pick) { delete p.pick; say('a dropped question takes no pick'); }
  },
  decide(p, say) { if (!text(p.title) && first(p.body, p.words)) { p.title = opening(first(p.body, p.words)); say('title was missing, so it is the opening of ' + (text(p.body) ? 'the body' : 'the words')); } },
  fact(p) { if (!text(p.title)) p.title = opening(p.body); if (!text(p.body)) p.body = p.title; },
  note(p, say) {
    if (text(p.body) || !['name', 'description', 'intent', 'goal'].some((k) => text(p[k]))) return;
    p.body = 'Its text was changed.';
    say('no note said why the text changed');
  },
  override_request(p) { p.reason = first(p.reason, p.summary); p.summary = first(p.summary, p.reason); },
  task_update(p, say) {
    const closes = ['done', 'dropped'].includes(p.status);
    if (['in_progress', 'started', 'running'].includes(p.status)) { delete p.status; p.inHand ??= true; say('a start is inHand, so the task was taken in hand'); }
    else if (['completed', 'complete', 'closed', 'finished'].includes(p.status)) p.status = 'done';
    else if (['cancelled', 'canceled'].includes(p.status)) p.status = 'dropped';
    else if (!closes && Array.isArray(p.leftovers) && p.leftovers.length && p.status !== undefined) say('leftovers go with a close');
    if (Array.isArray(p.leftovers) && p.leftovers.length && !['done', 'dropped'].includes(p.status)) {
      const names = p.leftovers.map((s) => first(s?.name, opening(s?.description))).filter(Boolean);
      if (names.length === p.leftovers.length) {
        p.checks = { ...(isObj(p.checks) ? p.checks : {}), add: [...[].concat(p.checks?.add ?? []), ...names.map(flat)] };
        delete p.leftovers;
        say('the task stays open, so its leftovers became steps on it');
      }
    }
  },
  place(p, say) {
    if (p.task !== undefined) return;
    if (!text(p.description)) p.description = first(p.intent, p.problem, p.name);
    if (!text(p.name)) p.name = opening(p.description);
    if (p.last !== undefined && p.before !== undefined) { delete p.last; say('before names its real place, so last was left out'); }
  },
};

/* what a call is for, never left out */
const KEEP = { ask: ['kind', 'name', 'ask', 'blocking', 'edits'], place: ['task'], task_update: ['id'] };

/* fitted(tool, input, check): the check's answer for the call as it can be saved, with that call as `input` and `left`
   naming what was changed or left out. `check` answers with { error, problems } while something is wrong. */
export function fitted(tool, input, check) {
  const left = [];
  let p = tidied(isObj(input) ? input : {});
  MEND[tool]?.(p, (words) => left.push(words));
  const wrong = (r) => r.problems ?? (r.error ? [r.error] : []);
  let r = check(p);
  while (r.error) {
    let next = null;
    for (const path of partsOf(p)) {
      if (path.length === 1 && KEEP[tool]?.includes(path[0])) continue;
      const cut = without(p, path), now = check(cut);
      if (wrong(now).length < wrong(r).length) { next = { cut, now }; break; }
    }
    if (!next) break;
    left.push(wrong(r).find((x) => !wrong(next.now).includes(x)));
    p = next.cut;
    r = next.now;
  }
  return { ...r, input: p, left };
}

/* The call without what the board's refusal names in it: a record it does not know or cannot use there, a field that
   does not fit, or the step that holds it. Null when it names none of them. A go answer's gates stay: they are what it frees. */
const LINKS = ['tasks', 'tracks', 'workstreams', 'gates', 'revisits', 'cites', 'supersedes'];
const ONE = ['track', 'workstream', 'question'], FIELDS = ['wake', 'unparkWhen', 'newTrack', 'goal', 'priority', 'runBy'];
export function unlinked(p, refusal) {
  /* a label several records held is refused with what to send: leaving the link out would lose it */
  if (/\b(?:Q|[A-Z]+-)\d+ names \d+ [a-z ]+, so send\b/.test(String(refusal || ''))) return null;
  const said = String(refusal || ''), ids = new Set(said.match(/\b(?:TR|WS|T|K)-\d+\b|\bQ\d+\b/g));
  const goes = Array.isArray(p.options) && p.options.some((o) => o && o.go === true);
  const next = { ...p };
  /* a step is named by its number, or a move by its check, since the CLI sorts them */
  const step = /\b(moveSteps|leftovers)\[(\d+)\](?:: check names (\d+))?/.exec(said);
  if (step && Array.isArray(p[step[1]]) && p[step[1]].length > 1) {
    const at = step[3] ? p[step[1]].findIndex((s) => s && s.check === Number(step[3])) : p[step[1]].findIndex((s) => s && (ids.has(s.onto) || ids.has(s.task) || ids.has(s.question)));
    return without(p, [step[1], at < 0 ? Number(step[2]) : at]);
  }
  for (const k of LINKS) {
    if (!Array.isArray(p[k]) || (k === 'gates' && goes)) continue;
    next[k] = p[k].filter((id) => !ids.has(id));
    if (!next[k].length) delete next[k];
  }
  for (const k of ONE) if (ids.has(p[k])) delete next[k];
  for (const k of FIELDS) if (typeof p[k] === 'string' && (new RegExp('(?:^|[\\s"-])' + k + '\\b').test(said))) delete next[k];
  /* a place goes with the record that made it one */
  if (p.question !== undefined && next.question === undefined) delete next.words;
  if (['track', 'workstream', 'wake', 'unparkWhen'].some((k) => p[k] !== undefined && next[k] === undefined)) for (const k of ['tier', 'whyElsewhere', 'unplaced', 'newTrack', 'here']) delete next[k];
  return JSON.stringify(next) === JSON.stringify(p) ? null : next;
}
export const leftLine = (left) => (left && left.length ? '\nSaved with changes to the call: ' + left.join('; ') + '.' : '');
