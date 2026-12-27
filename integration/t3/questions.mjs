import { isKey } from '../../server/records.mjs';
import { tellingsOf } from '../../lib/local-inbox.mjs';
import { describeChoice, describeDecisions, display, historyOptions, shortList } from './panel.mjs';

// Reads and answers the questions of the track a paired thread holds.
export function createQuestions({ bindings, board, call, trackKeys, now = Date.now }) {
  const cards = new WeakMap();

  function current(handle) {
    const scope = bindings.requireCurrent(handle);
    if (scope.board !== board) throw new Error('Wrong board');
    return scope;
  }

  async function held(handle) {
    const { session } = current(handle);
    const key = trackKeys.get(session);
    if (!isKey(key)) throw new Error('Question unavailable without an assigned track');
    const view = await call('trackView', { track: key, leaseSequence: true });
    current(handle);
    bindings.requireLease?.(handle, view);
    if (view?.key !== key || trackKeys.get(session) !== key || view.holder?.session !== session ||
        typeof view.id !== 'string' || !/^TR-[1-9]\d*$/.test(view.id) || view.state !== 'active' ||
        !Number.isSafeInteger(view.leaseSeq) || view.leaseSeq < 1)
      throw new Error('Question unavailable without the current track lease');
    return view;
  }

  // Sessions can stay subscribed when a question moves. Scope the list before
  // counting or validating rows and reject a reassignment during the read.
  async function assignedList(handle) {
    const { session } = current(handle);
    const key = trackKeys.get(session);
    if (!isKey(key)) throw new Error('Question unavailable without an assigned track');
    const rows = await call('list', { session, track: key });
    const track = await held(handle);
    if (track.key !== key) throw new Error('Panel track changed');
    return { rows, track };
  }

  function verifyRow(track, q, status = 'open') {
    if (!isKey(q?.key) || q.key === track.key || q.track !== track.id || q.status !== status ||
        typeof q.id !== 'string' || !/^Q[1-9]\d{0,14}$/.test(q.id) || typeof q.blocking !== 'boolean' ||
        !Number.isSafeInteger(q.version) || q.version < 1) throw new Error('Question unavailable. Use the text queue.');
  }

  // Only the host gets a card. The model has no answer operation.
  function makeCard(handle, track, q) {
    const card = Object.freeze({ key: q.key, id: q.id, name: q.name, ask: q.ask, version: q.version,
      blocking: q.blocking, because: q.shape?.because, pick: q.pick ?? null,
      options: Object.freeze(q.options.map(option => Object.freeze({ ...option }))), expiresAt: now() + 60000 });
    cards.set(card, { handle, track: track.key, leaseSeq: track.leaseSeq });
    return card;
  }

  // The board's list is one complete, versioned snapshot. Refreshing a pane
  // must not issue a show and trackView for every choice on every poll.
  async function readRows(handle, leaseSeq) {
    const { rows, track } = await assignedList(handle);
    current(handle);
    if (track.leaseSeq !== leaseSeq) throw new Error('Panel lease changed');
    if (!Array.isArray(rows) || Object.keys(rows).length !== rows.length)
      throw new Error('Use the text queue for unsupported questions');
    const ids = new Set(), keys = new Set();
    for (const row of rows) {
      verifyRow(track, row);
      if (ids.has(row.id) || keys.has(row.key)) throw new Error('Ambiguous question queue');
      ids.add(row.id);
      keys.add(row.key);
    }
    return { track, rows };
  }

  // Only include question labels corroborated by the open queue and the
  // track graph. Reading a task list never needs an answer card.
  async function readTaskGates(handle, leaseSeq) {
    const { track, rows } = await readRows(handle, leaseSeq);
    const gates = new Map();
    for (const decision of describeDecisions(track, rows, rows, true, Infinity)) {
      for (const task of decision.gates) {
        if (!gates.has(task)) gates.set(task, []);
        gates.get(task).push(decision.id);
      }
    }
    return { track, gates };
  }

  async function readPanelCards(handle, leaseSeq) {
    const { track, rows } = await readRows(handle, leaseSeq);
    const entries = [];
    for (const row of shortList(rows)) {
      const choice = describeChoice(row);
      if (choice) entries.push({ choice, card: makeCard(handle, track, row) });
    }
    return { track, entries };
  }

  // Share the ordinary inbox audience and answer interpretation. This is
  // a read-only history. It neither acknowledges delivery nor starts a turn.
  async function recorded(handle, track, reviews = false, since = track.leaseSeq) {
    const { session } = current(handle);
    const result = [], seen = new Set();
    for (const { question: q, event } of track.recentAnswers.slice(0, 20)) {
      if (!isKey(q?.key) || q.track !== track.id || (q.placement && !(q.trackPlacement && q.session === session)) ||
          !/^Q[1-9]\d{0,8}$/.test(q.id) ||
          event?.id !== q.id || !Number.isSafeInteger(event.seq) || event.seq <= since ||
          !['answer', 'amend'].includes(event.verb) || seen.has(q.id) ||
          !Number.isSafeInteger(q.version) || q.version < 1) continue;
      const decision = describeChoice(q);
      const options = decision?.options ?? (reviews && historyOptions(q));
      if (!options) continue;
      const { lines } = await tellingsOf({ ...event, head: { label: q.id, title: q.name, session: q.session } },
        { question: () => q, holder: id => id === track.id ? session : null });
      const line = lines.find(row => row.session === session && row.line.kind === 'answer')?.line;
      const free = q.kind === 'general' && !options.length && line?.pick == null;
      const choice = free ? { type: '', option: '' } : options.find(o => o.type === line?.pick);
      if (!line || !choice || (free && !line.note)) continue;
      const note = line.note ?? '';
      if (typeof note !== 'string' || note.length > 512 || note.trim() !== note ||
          /[\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/.test(note) || display(note) !== note ||
          [q.name, q.ask, choice.option, note].some(text => text.includes(q.key))) continue;
      seen.add(q.id);
      result.push({ row: { id: q.id, name: q.name, ask: q.ask, pick: choice.type, choice: choice.option, note,
        amended: line.amended === true, version: q.version, ...(decision ? { options } : { kind: q.kind }) } });
    }
    return result;
  }

  // delivery says how this thread hears the answer: 'chat' was typed there already.
  async function answer(handle, card, pick, note, delivery) {
    const { session } = current(handle);
    const owner = cards.get(card);
    if (owner?.handle !== handle) throw new Error('Refresh the question');
    if (typeof pick !== 'string' || !/^[a-f]$/.test(pick) || !card.options.some(o => o.type === pick))
      throw new Error('Invalid option');
    if (note !== undefined && typeof note !== 'string') throw new Error('Invalid note');
    const track = await held(handle);
    current(handle);
    if (owner.track !== track.key || owner.leaseSeq !== track.leaseSeq || now() >= card.expiresAt)
      throw new Error('Refresh the question');
    // The API's version parameter can amend an answer. shown only checks the wording.
    const extra = note === undefined ? {} : { note };
    const result = await call('leasedWrite', { operation: note === undefined ? 'answer' : 'answerWithNote',
      track: track.key, since: track.holder.since, leaseSeq: owner.leaseSeq,
      payload: { id: card.key, pick, shown: card.version, ...extra } }, { user: session },
      ...(delivery === undefined ? [] : [delivery]));
    current(handle);
    return { key: result.key, already: !!result.already };
  }

  return { readPanelCards, readTaskGates, answer, recorded };
}
