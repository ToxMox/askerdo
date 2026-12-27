// A comment on an answer becomes work: left as a note it is easily missed by whoever does the task.
// Pure and small: Claude's hooks module, the tools and the providers' own hook load it.
import { typedAnswers } from './typed-answers.mjs';

export const COMMENT_STEPS = 'If the comment changes the work, write that into the task it bears on now: steps in your own words that say what to do (`task_update` checks.add), or its description where the work itself changed. ' +
  'Never paste the comment as a step or leave it only in a note. A comment that changes nothing needs neither.';

// The panel's form, the board's, and an answer in words alone. A bare pick has no comment.
const WORDED = /^I (?:answered|changed my answer to) ([QL]\d+) \(.*?\): (?:.* My note: \S|(?!L?\d+[a-z][,.])\S)/;
const LEADS = /^\s*\d+[a-f]\b/;

// The questions whose answer in this message carries the user's own words.
export function commentsIn(text) {
  if (typeof text !== 'string') return [];
  return [...new Set([...text.split('\n').flatMap(line => WORDED.exec(line)?.[1] ?? []),
    ...typedAnswers(text).filter(a => a.note && !a.unclear && (!a.loose || LEADS.test(text))).map(a => a.question)])];
}
export const commentAdvice = ids => ids.length ? 'AskerDo: the user commented on ' + ids.join(', ') + '. ' + COMMENT_STEPS : '';
