/* The rules block's text, pure: the board's renderer (verbs/profile-rules.mjs) and the
   mod's dispatch (lib/mod-core.mjs) both build it here, so a role's block reads the same. */

/* what the mod looks for, so one revision's block is appended once */
export const RULES_HEAD = 'Rules in force (AskerDo rev ';

/* a role is one word, as a subagent type or a task label reads lowercased */
export const ROLE_RE = /^[a-z0-9][a-z0-9:_-]{0,39}$/;

function revisionOf(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

export function blockOf(record, rows, who) {
  const body = rows.map((r) => '- ' + r.text + ' [' + r.source + ']');
  const revision = revisionOf(body.join('\n'));
  return { revision, text: [RULES_HEAD + revision + ', for ' + record + (who ? ', ' + who : '') + '):', ...body].join('\n') };
}

/* The roles a dispatch plays: its subagent type and the labels of the tasks it serves. */
export function dispatchRoles(type, labels = []) {
  return [...new Set([type, ...(labels || [])].map((x) => String(x || '').trim().toLowerCase()).filter((x) => ROLE_RE.test(x)))];
}

/* The agents' block for a dispatch playing these roles: every agents line, and each line
   bound to one of its roles. No role line matching, it is the plain agents block. */
export function agentsBlockFor(b, roles = []) {
  if (!b || !Array.isArray(b.rows)) return b && b.agents ? b.agents : null;
  const mine = new Set(roles);
  const hit = b.rows.filter((r) => r.role && mine.has(r.role));
  if (!hit.length) return b.agents || null;
  const rows = b.rows.filter((r) => r.for !== 'session' && (!r.role || mine.has(r.role)));
  return blockOf(b.record, rows, 'its ' + [...new Set(hit.map((r) => r.role))].join(' and ') + ' agents');
}

/* What a session is told once a rule changes: the change alone, so one line costs one line and not the whole
   block. It counts on the block it already has, so whoever keeps that record drops it when a compaction or a
   rewind may have taken the block away, and the whole one goes again. */
export const RULES_CHANGED = 'Rules changed (AskerDo rev ';
const GONE = 'Not in force for you:';
const NEW = 'In force from now on:';
const NONE = 'None. No rule from any earlier AskerDo rules block applies to you now.';
const REST = 'Every other line of the rules you already have stands. A whole rules block with a later as-of time replaces all of them.';
const ROW = /^- (.*) \[[^\[\]\n]*\]$/;

/* A block's or a change's lines, by text alone: moving a line between profiles changes nothing for its reader, and
   Codex's own file leaves out a line's pointer at its detail record. */
export const linesOf = (text) => String(text || '').split('\n').filter((l) => ROW.test(l));
export const DETAIL = / ?[(]detail: [A-Z]+-[0-9]+[)]/g;
const said = (line) => ((ROW.exec(line) || [])[1] ?? line).replace(DETAIL, '');

/* text without the change notes in it that are not among `kept`: a whole block given since holds what they said. */
const STAMP = /^(.*?)(As of \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.)$/;
export function withoutChanges(text, kept) {
  const lines = String(text).split('\n'), out = [];
  for (let i = 0; i < lines.length; i++) {
    const at = STAMP.exec(lines[i]);
    if (!at || !lines[i + 1]?.startsWith(RULES_CHANGED)) { out.push(lines[i]); continue; }
    let end = i + 2;
    while (end < lines.length && ([NONE, REST, GONE, NEW].includes(lines[end]) || ROW.test(lines[end]))) end++;
    if (kept.includes([at[2], ...lines.slice(i + 1, end)].join('\n'))) { out.push(lines[i]); continue; }
    if (at[1]) out.push(at[1]);
    else if (lines[end] === '') end++;
    i = end - 1;
  }
  return out.join('\n');
}

/* had: the lines the reader has, or null when it has none on record; now: the block in force, '' for none.
   Answers '' when nothing changed. */
export function sayRules(had, now) {
  const want = linesOf(now);
  if (!had) return want.length ? now : '';
  const has = new Set(had.map(said));
  const keeps = new Set(want.map(said));
  const added = want.filter((l) => !has.has(said(l)));
  const gone = [...new Set(had)].filter((l) => !keeps.has(said(l)));
  if (!added.length && !gone.length) return '';
  const head = String(now).split('\n')[0].startsWith(RULES_HEAD) ? String(now).split('\n')[0].slice(RULES_HEAD.length) : 'none):';
  if (!want.length) return RULES_CHANGED + head + '\n' + NONE;
  return [RULES_CHANGED + head, REST, ...(gone.length ? [GONE, ...gone] : []), ...(added.length ? [NEW, ...added] : [])].join('\n');
}
