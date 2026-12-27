/* What a T3 thread asked for while agents it started still work: a change of track, or its handoff. It is kept here and
   carried out once the last agent is done; what came of it waits for the thread's next answer. */
import { readFileSync } from 'node:fs';
import { writeAtomic } from './store-io.mjs';

/* `running(thread)` names the agents still at work. `carry[kind](thread, input, jobs)` does one and answers with the words
   to tell, or nothing to be asked again. A handoff goes before a change of track, which it leaves nothing to park. */
export function createLater({ file, running, carry, log = () => {}, every = 5000, unread = 8000 }) {
  const KINDS = ['handoff', 'track'];
  const kept = new Map(), news = new Map();
  let timer = null, busy = null, stopped = false;
  try {
    const was = JSON.parse(readFileSync(file, 'utf8'));
    for (const [thread, row] of was.kept) kept.set(thread, row);
    for (const [thread, text] of was.news) news.set(thread, text);
  } catch {}
  const save = () => { try { writeAtomic(file, JSON.stringify({ kept: [...kept], news: [...news] }) + '\n', 0o600); } catch (e) { log('t3 later: not saved: ' + e.message); } };
  const wait = () => {
    if (timer || stopped || !kept.size) return;
    timer = setTimeout(() => { timer = null; busy = look().catch((e) => log('t3 later: ' + e.message)).finally(() => { busy = null; wait(); }); }, every);
    timer.unref?.();
  };
  async function look() {
    for (const [thread, row] of [...kept]) {
      const jobs = await running(thread).catch(() => null);
      if (!jobs || jobs.length) { if (jobs) row.jobs = jobs; continue; }
      for (const kind of KINDS) {
        const input = row[kind];
        if (!input || stopped) continue;
        /* one thread's failure leaves the others their turn */
        const text = await Promise.resolve(carry[kind](thread, input, row.jobs ?? [])).catch((e) => log('t3 later: ' + ((e && e.message) || e)));
        if (!text) break;
        /* a newer request that came meanwhile stays */
        if (kept.get(thread)?.[kind] === input) drop(thread, kind);
        news.set(thread, [news.get(thread), text].filter(Boolean).join('\n\n'));
        save();
      }
    }
  }
  function drop(thread, kind) {
    const row = kept.get(thread);
    if (!row?.[kind]) return false;
    delete row[kind];
    if (!KINDS.some((k) => row[k])) kept.delete(thread);
    save();
    return true;
  }
  /* A connection is mostly up within seconds, so a caller waits that long to learn whether agents work. Null is still unknown. */
  async function known(thread) {
    for (const end = Date.now() + unread; ; await new Promise((ok) => setTimeout(ok, 250))) {
      const jobs = await running(thread).catch(() => []);
      if (jobs || Date.now() > end || stopped) return jobs;
    }
  }
  return {
    known, drop,
    kept: (thread) => kept.get(thread),
    keep(thread, kind, input, jobs) { kept.set(thread, { ...kept.get(thread), [kind]: input, jobs }); save(); wait(); },
    /* what was carried out since the thread last asked, told once */
    told(thread) { const text = news.get(thread) ?? ''; if (news.delete(thread)) save(); return text; },
    start: wait,
    async stop() { stopped = true; clearTimeout(timer); await busy; },
  };
}
