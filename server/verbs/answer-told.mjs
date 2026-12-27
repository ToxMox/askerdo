/* an answer pressed in T3 reaches its thread as the user's own message, and the thread reads the same answer
   from the board. The window that sends the message may be on another PC, so the board keeps the one mark that says
   which of the two tells it. In meta, not a table of its own: the schema stays put, and no activity row is written. */
import { tx } from '../db.mjs';
import { actorOf, getMeta, setMeta } from '../records.mjs';
import { givenElsewhere } from '../paths.mjs';
import { show } from './questions.mjs';

/* how long the window that saved an answer has to hand T3 its message */
const HOLD_MS = 60000;
const parsed = (s) => { try { return JSON.parse(s); } catch { return null; } };

/* answerTold { id, session, pick, amended, by: 'message' | 'board', step: 'sent' | 'unsent' }: with no step the caller
   asks to tell the answer, and `yours` says it may; `kept` that the mark holds the other way back. `sent`: T3 has the message. An answer replaced since has no mark. */
export function answerTold(db, input = {}, actor, opts) {
  const { id, session, pick, amended, by, step } = input, now = actorOf(actor, opts).date.getTime();
  return tx(db, () => {
    const { key } = show(db, { id }, actor, opts);
    const row = db.stmt("SELECT seq, line FROM activity WHERE record = ? AND verb IN ('answer','amend') ORDER BY seq DESC LIMIT 1").get(key);
    const line = row && parsed(row.line);
    /* given elsewhere: no window has it in hand yet, and each session it reaches has its own mark */
    const here = line?.by === 'user:' + session;
    if (!line || !(here || givenElsewhere(line.by, session)) || (line.changes?.chosen?.[1] ?? '') !== (pick ?? '') || (line.verb === 'amend') !== !!amended) return { yours: true };
    const name = 't3.told.' + key + (here ? '' : '.' + session), kept = parsed(getMeta(db, name)), mark = kept?.seq === row.seq ? kept : null;
    const save = (m) => { setMeta(db, name, { seq: row.seq, at: now, ...m }); return { yours: true, kept: true }; };
    if (by === 'message') {
      if (step) return save(step === 'sent' ? { by, sent: true } : {});
      return mark?.by === 'board' || mark?.sent ? { yours: false } : save({ by });
    }
    if (mark?.by === 'board') return { yours: true };
    if (mark?.sent) return { yours: false, sent: true };
    /* the window that saved it sends it at once, before it has asked for anything */
    const since = !mark ? (here ? Date.parse(line.ts) : -Infinity) : mark.by ? mark.at : -Infinity;
    return now - since < HOLD_MS ? { yours: false } : save({ by: 'board' });
  });
}
