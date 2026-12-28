// Everything the user did not write as their own words is blanked in place,
// so a token inside it never counts: code, quotes, pasted cards and links.
const blank = text => text.replace(/[^\n]/g, ' ');
// A pasted block between matching tags. An opening tag with no end is plain text.
function untagged(text) {
  const open = /<([a-z][\w-]{0,63})\b[^>\n]{0,512}>/gi, never = new Set();
  let out = '', from = 0;
  for (let m; (m = open.exec(text));) {
    const close = '</' + m[1] + '>';
    const end = never.has(close) ? -1 : text.indexOf(close, open.lastIndex);
    if (end < 0) { never.add(close); continue; }
    out += text.slice(from, m.index) + blank(text.slice(m.index, end + close.length));
    from = open.lastIndex = end + close.length;
  }
  return out + text.slice(from);
}
// Without what the user only passes on: pasted cards, quoted lines, code blocks and a question's own lines.
const unquoted = text => untagged(text)
  .replace(/^[ \t]*(```+|~~~+)[^\n]*(?:\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|(?![\s\S])))?/gm, blank)
  .replace(/^(?:Test board|Board|AskerDo)\b[^\n]*\n(?:I answered|I changed my answer to) [^\n]*/gm, blank)
  .replace(/^[ \t]*(?:>|\||(?:#{1,6}[ \t]+)?❓|\*\*|[-*+][ \t]+\*\*Q?\d+[a-z]\*\*).*$/gm, blank);
function own(text) {
  return unquoted(text)
    .replace(/^(?: {4}|\t).*$/gm, blank)
    .replace(/(`+)[^`][\s\S]*?\1/g, blank)
    .replace(/"[^"]*"|“[^”]*”|«[^»]*»/g, blank)
    .replace(/\S+/g, word => /[\\/]/.test(word) ? blank(word) : word);
}

const TOKEN = /(?<![^\s(\[,;:])(Q?)([1-9]\d{0,8})([a-f])(?=$|[\s,;:!?)\]]|\.(?:\s|$))/g;
const ALONE = /^[ \t]*(Q?)([1-9]\d{0,8})[ \t]*([a-fA-F])[ \t]*\.?[ \t]*$/;
// Words that make the token a mention and not an answer.
const DOUBT = /\b(?:not|never|no|nor|or|if|unless|without|versus|vs|what|why|how|which|about|instead|rather|than|between|maybe|perhaps|considering|\w+n['’]t)\b/i;
const FILLER = /^(?:(?:ok(?:ay)?|yes|sure|please|so|i|i['’]ll|i['’]d|we|will|would|let['’]s|my|the|answers?|is|are|picks?|choose|take|go|do|with|for|and|plus|&|then|thanks|thank you)[\s,:;.!-]*)+$/i;
const NOTE_MAX = 8000;

const tidy = text => {
  const note = text.replace(/\r\n?/g, '\n').replace(/^[\s,;:.)\]-]+|[\s,;(\[]+$/g, '').trim();
  return FILLER.test(note) || !/[\p{L}\p{N}]/u.test(note) ? '' : note;
};

// Whether T3 recorded a message as the user's own, sent from one of its windows.
export const byTheUser = m => m.createdBy === 'user' && (m.creationSource === 'web' || m.creationSource === 'mobile') &&
  m.streaming === false && m.senderThreadId == null && m.linkedSender == null && m.scheduledTaskId == null &&
  m.workflowScript == null && m.notification == null && m.delegatedCompletion == null;

// T3 gives a typed message a plain id. One the panel posts has the panel's own, and can tell an agent's end.
const TYPED_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isTyped = m => byTheUser(m) && TYPED_ID.test(m.id);

// What a message says once T3 put its own parts around it for the provider: picture marks, file notes and context.
export const typedText = text => String(text ?? '').split(/\n\n(?:\[Attached |<t3_context\b)/)[0]
  .replace(/!\[[^\]\n]*\]\(t3-context:[^)\s]*\)|\[[A-Z][\w ]*: [^\]\n]*; ref=[^\]\n]*\]/g, ' ').replace(/\s+/g, ' ').trim();

// The user's own words in a message, where a line they quote or forward is somebody else's.
export const ownWords = text => typedText(unquoted(String(text ?? '')));

// The answers typed in one message of the user's. `loose` is a bare token in
// running text, which counts only for a question this chat knows. `unclear`
// names why a token was read as a mention.
export function typedAnswers(message) {
  if (typeof message !== 'string' || message.length > 200000) return [];
  const text = message.trim().replace(/^\/askerdo[ \t]+/, '');
  const mine = own(text);
  const found = [];
  let at = 0;
  for (const line of mine.split('\n')) {
    const alone = ALONE.exec(line);
    if (alone) found.push({ from: at, to: at + line.length, question: 'Q' + alone[2], pick: alone[3].toLowerCase(), alone: true, named: !!alone[1] });
    else for (const m of line.matchAll(TOKEN)) {
      const before = line.slice(0, m.index), after = line.slice(m.index + m[0].length);
      const clause = /[^,;.!?]*$/.exec(before)[0];
      const asks = /^[^.!?\n]*\?/.test(after);
      found.push({ from: at + m.index, to: at + m.index + m[0].length, question: 'Q' + m[2], pick: m[3], named: !!m[1],
        ...((asks || DOUBT.test(clause)) && { unclear: asks ? 'question' : 'mention' }) });
    }
    at += line.length + 1;
  }
  // A line of tokens alone is as plain as one token on its own line.
  const left = found.reduceRight((rest, t) => rest.slice(0, t.from) + rest.slice(t.to), mine);
  const sure = !left.split(/[\s,;.&+]+/).some(word => word && !/^(?:and|plus|then)$/i.test(word));
  const picks = new Map();
  for (const t of found) picks.set(t.question, (picks.get(t.question) ?? new Set()).add(t.pick));
  const seen = new Set();
  const answers = found.filter(t => !seen.has(t.question) && seen.add(t.question));
  return answers.map((t, i) => {
    const twice = picks.get(t.question).size > 1;
    // A token inside a sentence stays in the note, so the sentence still reads.
    const inside = /\S[^\n]*$/.test(text.slice(0, t.from)) && /^[^\n]*[\p{L}\p{N}]/u.test(text.slice(t.to));
    const note = answers.length === 1 && found.length === 1 ? inside ? text : tidy(text.slice(0, t.from) + ' ' + text.slice(t.to)) :
      twice ? '' : tidy(text.slice(t.to, answers[i + 1]?.from));
    return { question: t.question, pick: t.pick, ...(note && note.length <= NOTE_MAX && { note }),
      ...((twice || t.unclear) && { unclear: twice ? 'two' : t.unclear }),
      ...(!t.named && !t.alone && !sure && { loose: true }) };
  });
}
