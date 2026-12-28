// The records and procedures of a thread's project, as the triggers lib/t3-records.mjs
// matches and the notes it says. A matching call never records a run.
import { createHash } from 'node:crypto';
import { pointerNotes } from '../../lib/mod-core.mjs';
import { procNote, repoRoots } from '../../lib/proc-match.mjs';
import { checkoutOf, normDir, sharedName, topOf } from '../../lib/project-id.mjs';
import { cardsOfProject } from '../../server/verbs/proc-cards.mjs';

const launcher = 'node "$HOME/.claude/askerdo/cli.mjs" ';
// A plain shell has no askerdo command. Only the note's own closing words change, never a title.
// A decision without a body closes on no command, and a confirmed one shows only its title.
function readable(note, id) {
  const named = note.replace(/\baskerdo (?=show K-(?:n|\d+) reads (?:it|one) whole[.)]$)/, launcher);
  return named === note ? note + ' Read the whole entry with ' + launcher + 'show ' + id + '.' : named;
}

export async function ownerPointers(call, cwd, knowledge) {
  const project = sharedName(cwd);
  if (!project) return;
  let unavailable = false;
  function missing() { unavailable = true; return []; }
  const [records, cards] = await Promise.all([
    call('decisionTriggers', { project }).catch(missing),
    call('triggerCards', {}).catch(missing),
  ]);
  // A card names another repo by its place beside the main checkout.
  const entries = new Map(), main = checkoutOf(cwd);
  function add(row, procedure) {
    const id = createHash('sha256').update(JSON.stringify([procedure, row])).digest('hex');
    const { commands, files, live } = row;
    entries.set(id, { row, procedure, pattern: { id, commands, files, ...(procedure && { procedure, live, repos: repoRoots(main, row.repos) }) } });
  }
  for (const row of records) {
    if (row.type && row.type !== 'decision' && !knowledge) continue;
    add(row, false);
  }
  const local = new Set(cardsOfProject(cards, { project: cwd, repo: project }));
  for (const card of cards) {
    if (card.everywhere || local.has(card)) add(card, true);
  }
  const top = topOf(cwd);
  return {
    unavailable,
    // Only a subfolder needs a different base for project-relative file patterns.
    root: top && normDir(top) !== normDir(cwd) ? top : undefined,
    get patterns() { return Array.from(entries.values(), v => v.pattern); },
    recordOf(id) { return entries.get(id)?.row.id; },
    // whys says what matched each id, subject names the call.
    notes(whys, subject) {
      const decisions = [], procedures = [];
      for (const [id, why] of whys) {
        if (!entries.has(id)) continue;
        const { row, procedure } = entries.get(id);
        if (procedure && !local.has(row)) procedures.push(
          'AskerDo procedure ' + row.id + ' (' + row.name + ') applies here. Find its steps with ' + launcher + 'proc find ' + row.slug + '.');
        else if (procedure) procedures.push(procNote({ ...row, project: top || cwd }, why, { adviceOnly: true }));
        else decisions.push({ decision: row, why, fact: !!row.type && row.type !== 'decision' });
      }
      return [...pointerNotes(decisions, subject).map((note, i) => readable(note, decisions[i].decision.id)), ...procedures].join('\n');
    },
  };
}
