// Work this thread sent to another PC that no task of T3 follows. T3 makes no task of a message that starts a new run
// there while the thread's first task is still open, and none for a thread that was launched. Its one notice for a
// launch covers the first run, waits in memory and is lost when T3 restarts. All are found in the thread's own calls,
// and kept in one file, since T3's read leaves older calls out.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { writeAtomic } from '../../lib/store-io.mjs';
import { linkedKey } from './worker-waits.mjs';

const KEPT = 50, HOUR = 3_600_000, WEEK = 168 * HOUR;
const list = v => Array.isArray(v) ? v : [];
const valid = s => typeof s === 'string' && s.length > 0 && s.length <= 1024 && !/[\x00-\x1f\x7f]/.test(s);
const text = (s, n) => typeof s === 'string' ? s.slice(0, n) : '';
const tool = name => /(?:^|[._])t3_thread_(launch|send|read|wait)(?:_attachments)?$/.exec(name ?? '')?.[1];
const there = (row, key) => row.remoteChild != null && linkedKey(row.remoteChild) === key;
const notice = 'message:launch-notice:';
// A long call's input is cut and its PC with it, which the link T3 answered with still names.
const pcOf = ({ input, output }) => input?.environmentId ?? (input?.truncated && /t3-thread:\/\/v2\/([^/)\s]+)\//.exec(output?.link)?.[1]);

export function linkedSends(file) {
  let saved = '[]', sends = new Map();
  try {
    saved = readFileSync(file, 'utf8');
    sends = new Map(JSON.parse(saved).map(one => [linkedKey(one), one]));
  } catch { /* None yet, or a broken file starts over. */ }
  // When this thread last read each linked thread itself: what it saw there, nobody tells it again.
  const seen = new Map();
  let taken = new Set();
  const last = one => one.sent.at(-1)?.id ?? 'launch';
  return {
    collect({ thread, runs, turnItems, subagents }, here, now = Date.now()) {
      for (const item of list(turnItems)) {
        const did = item?.type === 'dynamic_tool' && item.threadId === thread.id && item.status === 'completed' && !item.output?.isError && tool(item.toolName);
        const at = Date.parse(item?.completedAt), { input, output } = item ?? {};
        const environmentId = did && pcOf(item);
        // A call without this names a thread of this PC.
        if (!(at > now - WEEK) || !valid(environmentId) || environmentId === here) continue;
        const threadId = output?.threadId ?? output?.thread?.threadId ?? input.threadId;
        if (!valid(threadId)) continue;
        const key = linkedKey({ environmentId, threadId });
        let one = sends.get(key);
        if (did === 'read' || did === 'wait') seen.set(key, Math.max(at, seen.get(key) ?? 0));
        else if (did === 'launch') {
          // `own`: a thread of its own, which has its tasks in its own hand there (lib/t3-started.mjs). `from`: it is this thread's agent, so its later runs are too. `notify`: T3 was asked to bring the first.
          const from = !!input.truncated || input.delegatedFrom?.threadId === thread.id, notify = !!input.truncated || input.notifyOnCompletion === true;
          if (!one && (from || notify)) sends.set(key, { environmentId, threadId, at, launch:true, from, notify, own:!input.delegatedFrom, sent:[],
            title:text(input.title, 300), prompt:text(input.message, 300), driver:text(input.modelSelection?.instanceId, 40) });
        } else if (valid(output?.messageId)) {
          const row = list(subagents).findLast(row => there(row, key));
          if (!one && row) sends.set(key, one = { environmentId, threadId, at, sent:[], title:text(row.title, 300), prompt:text(row.prompt, 300), driver:text(row.driver, 40) });
          if (one && !one.sent.some(m => m.id === output.messageId)) one.sent = [...one.sent, { id:output.messageId, at, prompt:text(input.message, 300) }].slice(-KEPT);
        }
      }
      // T3's notice is an item of the turn it joined, or the message that started one. It is only for the first run there.
      for (const one of sends.values()) one.notice ||= list(runs).some(run => run?.userMessageId?.startsWith?.(notice + one.environmentId + ':' + one.threadId + ':')) ||
        list(turnItems).some(item => item?.type === 'notification' && item.source?.launchedThreadId === one.threadId) || undefined;
      for (const [key, one] of sends) if (now - Math.max(one.at, one.over?.at ?? 0, one.sent.at(-1)?.at ?? 0) > WEEK) sends.delete(key);
      sends = new Map([...sends].slice(-KEPT));
      taken = new Set(list(subagents).flatMap(row => row.remoteChild?.runId ?? []));
    },
    // The linked threads to follow, each with the pick of its latest run that is this thread's and nobody's task. A task's
    // later run there brings the thread's news by itself. A launched agent can go on unasked, so it is followed an hour more.
    open: (now = Date.now()) => [...sends.values()].filter(one => one.over?.last !== last(one) || (one.from && now - one.over.at < HOUR)).map(one => ({ environmentId:one.environmentId, threadId:one.threadId,
      pick:runs => runs.slice(runs.findLastIndex(run => taken.has(run.id)) + 1).findLast(run => one.sent.some(m => m.id === run.by) ||
        (one.launch && run.ordinal === 1) || (one.from && !run.typed)) })),
    // `states` holds what each stream says of its picked run. One that ended stands until another run is picked.
    rows(states, now = Date.now()) {
      const rows = [];
      for (const [key, one] of sends) {
        const state = states.get(key);
        if (state && state !== 'unread') {
          one.run = state.run;
          if (one.over?.last !== last(one) || one.over.state.run?.id !== state.run?.id) one.over = undefined;
          if (!one.over && (state.ended || (state.idle && !state.run))) one.over = { last:last(one), at:now, state };
        }
        const now_ = one.over?.last === last(one) ? one.over.state : state;
        const run = now_ === 'unread' ? one.run : now_?.run;
        if (!run) continue;
        const message = one.sent.find(m => m.id === run.by), mine = !taken.has(run.id);
        const shown = { run:run.id, at:message?.at ?? one.at, prompt:message?.prompt ?? one.prompt, ended:now_.ended, since:now_.since };
        // More work can reach the agent before its last run settled, or T3 take that run after all. Its board run ends then too.
        if (one.shown && !one.shown.ended && (!mine || one.shown.run !== run.id)) one.past = [...one.past ?? [], { ...one.shown, ended:'completed', since:now }].slice(-5);
        one.shown = mine ? shown : undefined;
        for (const past of one.past ?? []) rows.push({ ...one, ...past, first:one.prompt, seen:true });
        // T3's own notice can come after a restart was feared, and settles it.
        if (mine) rows.push({ ...one, ...shown, first:one.prompt, unread:now_ === 'unread', seen:seen.get(key) >= now_.since || (one.launch && run.ordinal === 1 && (one.notice || !one.notify)) });
      }
      const next = JSON.stringify([...sends.values()]);
      if (file && next !== saved) try {
        mkdirSync(dirname(file), { recursive:true, mode:0o700 });
        writeAtomic(file, next);
        saved = next;
      } catch { /* The next read tries again. */ }
      return rows;
    },
  };
}
