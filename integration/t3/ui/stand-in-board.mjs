// This PC's local server, as far as the panel sees it: one thread view, and the routes that change it.
// Source for the fixture of a panel check, which brings threadClient, calls and now.
// window.taken: the thread read the answer from the board before any message. window.hold: a save that waits for window.release. window.fails: 'lost' on the way there, 'kept' with only its reply
// lost, 'unread' for lost with a board that cannot be read either, 'cut' for saved with neither reply nor read, or 'refused'.
export const standInBoard = String.raw`  function boardOf(scene, seen) {
    const row = ({ from, ticket: _, receipt: __, path, ...q }) => ({ ...q, path, version: q.version ?? 1, track: from?.track, ...(from?.pc && { pc: from.pc }) });
    let view = { v: 1, thread: 't', live: true, now, at: { board: now }, board: 'ready', host: { here: true }, post: [], agents: [], handoffs: [], working: [], dropped: scene.takenBack ?? [],
      track: scene.alone ? null : { id: 'TR-19', name: 'Panel rebuild', version: 1 }, saved: scene.saved ?? [], typed: scene.typed ?? [],
      questions: (scene.mine ?? []).map(row), asleep: scene.asleep ? [{ id: 'Q150', version: 1, name: 'Dark mode names', kind: 'look', ask: 'Do the names read well in dark mode?', wakes: 'When Plan the Mac build finishes' }] : [],
      answers: (scene.answered ?? []).map(({ pick, ...q }) => ({ ...row(q), chosen: pick })) };
    let others = scene.others ?? [];
    const next = change => { view = { ...view, now: view.now + 1, ...change }; };
    const without = id => ({ questions: view.questions.filter(q => q.id !== id), asleep: view.asleep.filter(q => q.id !== id), dropped: view.dropped.filter(q => q.id !== id) });
    const kept = new Map();
    async function call(...asked) {
      const fails = window.fails, reply = await handle(...asked);
      if (['kept', 'cut'].includes(fails) && asked[0] !== 'read' && asked[0] !== 'told') throw new Error('lost');
      return reply;
    }
    async function handle(route, _, body) {
      if (route === 'read') { if (['unread', 'cut'].includes(window.fails)) throw new Error('away'); return view; }
      calls.push([route, body]);
      if (route === 'told') return window.taken ? { yours: false, told: true } : { yours: true };
      if (window.hold) await new Promise(done => { window.release = done; });
      await new Promise(done => setTimeout(done, 40));
      if (window.fails === 'lost' || window.fails === 'unread') throw new Error('lost');
      if (window.fails === 'refused') return { status: 'refused', why: 'The board needs this answered on its own page.' };
      const id = body.question, had = view.questions.find(q => q.id === id) ?? view.answers.find(q => q.id === id) ?? kept.get(id), far = others.find(q => q.id === id);
      if (route === 'answer' || route === 'change') {
        if (far) { others = others.filter(q => q !== far); return { status: 'saved', posts: false, to: { track: far.from.track, pc: far.from.pc }, view }; }
        const option = had.options.find(o => o.type === body.pick)?.option, version = had.version + 1, { chosen: _, ...rest } = had;
        next({ ...without(id), answers: [{ ...rest, version, chosen: body.pick ?? null, note: body.note, at: Date.now(), how: 'pressed', ...(route === 'change' && { amended: true }) }, ...view.answers.filter(q => q.id !== id)] });
        return { status: 'saved', posts: true, view, post: { id: id + '-' + version, at: Date.now(), question: { id, name: had.name, ask: had.ask }, pick: body.pick, option, note: body.note, ...(route === 'change' && { amended: true }),
          ...(had.placement && { filed: { task: 'T-801', track: 'TR-21', where: 'TR-21 (Mixer layout), after T-88 (Meter colors), before T-90 (next release)' } }) } };
      }
      if (route === 'undo' && body.record) { next({ saved: view.saved.flatMap(r => r.id !== body.record ? [r] : [{ ...r, state: 'undone' }]) }); return { status: 'saved', record: body.record, view }; }
      if (route === 'undo') { const q = kept.get(id) ?? { id, name: [...view.asleep, ...view.dropped].find(q => q.id === id)?.name ?? id, kind: 'general', blocking: false, ask: 'Which names?', because: '', pick: null, options: [], askedAt: now, track: 'TR-19' }; next({ ...without(id), questions: [{ ...q, version: 3 }, ...view.questions] }); return { status: 'saved', view }; }
      kept.set(id, had);
      next({ ...without(id), ...(route === 'drop' ? { dropped: [{ id, version: 2, name: had.name, kind: had.kind, ask: had.ask }] } : { asleep: [{ id, version: 2, name: had.name, kind: had.kind, ask: had.ask, wakes: 'When it is time' }] }) });
      return { status: 'saved', version: 2, view };
    }
    return { call, next, view: () => view, others: () => others, client: threadClient({ call }, { thread: 't', environment: 'e' }, () => undefined, () => seen()) };
  }
`;
