/* The agent guard's agents in flight under `claude plugin test`: the status row and Home while
 * agents and background work run, the stop's refusals, and the runs kept over a reopen, a /clear and a reload. */
import { describe, expect, test } from 'claude-code/testing'
import { HEAVY, pageRefusals, start } from './world.ts'
import { fitRow } from '../home.tsx'
import { AGENTS_COUNT, faultHoldBook, liveSetsBook } from '../status.tsx'
import { liveBook } from '../agentline.tsx'
import { PLUGIN, HINT, world, mount, CALLS, live, bar, wallSteps, step, deskHost, guardOn } from './depth-kit.ts'

describe('the agent guard', () => {
  /* the agents segment draws only while an agent runs, its card the job, model, its running time,
     calls and depth, amber past the warning point; Home's section unfolds from its press; a
     finished one waits in a fold of its own, shut until pressed, under the running ones */
  test('an agent in flight shows on the status row and Home, and leaves when it ends', HEAVY, async ($: any, on: any) => {
    /* Agents shut under the saved key stays shut after the update, though nothing saved opens it */
    const card = { id: 'Q106', name: 'store shape', gist: 'One file or many?', blocking: true, pick: 'b',
      options: [{ type: 'a', option: 'one file', getsYou: 'simple', costsYou: 'churn' }, { type: 'b', option: 'many files', getsYou: 'isolation', costsYou: 'more files', headline: 'Each record is its own file.' }] }
    const w = world(on, { store: { agentsOpen: false, told: { 'tu-0': card, 'tu-9': { ...card, id: 'Q107', name: 'another question' } }, toldAt: { 'msg-1': ['tu-0'], 'msg-2': ['tu-9'] } } })
    /* a hard limit apart from the default, so Home and the row name the same one */
    guardOn(w, { hard: 400000 })
    on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
    let replies = 0
    const drew: Record<string, number> = {}
    on('ui.render', { component: 'AssistantMessage' }, ($: any, e: any) => { replies++; drew[e.requestId] = (drew[e.requestId] || 0) + 1; return { type: 'Box', props: { key: 'engine-reply' }, children: [] } })
    let n = 0
    on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'ag-' + ++n }))
    /* the mod's asks to draw the pane or the band again */
    let asks = 0
    const wrote: Record<string, number> = {}
    on('state.set', ($: any, e: any, next: any) => {
      if (e.key === 'drawn') wrote[e.id] = (wrote[e.id] || 0) + 1
      if (e.key === 'drawn' && (e.id === 'pane' || e.id === 'band')) asks++
      return next(e)
    })
    /* the flights' store writes, and the pane checks (each builds Home's tree) */
    let saves = 0, checks = 0, open = w.open
    w.stored = new Proxy(w.stored, { set: (t: any, k: string, v: any) => { if (k === 'flights:sess-1') saves++; t[k] = v; return true } })
    Object.defineProperty(w, 'open', { get: () => { checks++; return open }, set: (v: any) => { open = v } })
    await start($, w)
    await $.agent.spawn({ description: 'Band lane, whose card row keeps its height as it wraps', prompt: 'Go.', tool_use_id: 'tu-1' })
    await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'ag-1' })
    await step($, w, 'ag-1', 280000)
    const term = await mount($, 'terminal')
    expect((await term.find({ key: 'status-agents' }))?.text).toMatch(/1.*Band lane[^(]*\(Opus 5\.5, \D*\d+s, 1 [a-z ]*call, 280k of 400k[^)]*\)/)
    await term.unmount()
    const ui = await mount($, 'desktop')
    const count = async () => (await ui.find({ type: 'Text', in: 'status-agents-count' }))?.props.color
    expect(await count()).toBe('suggestion')
    const pane = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'Pane', requestId: 'askerdo', props: { title: 'AskerDo', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
    expect([await live(pane, 'agents-line'), !!(await bar(pane, 'agents-line')), await pane.find({ key: 'agent-ag-1' })]).toEqual([expect.stringContaining('deepest 280k of 400k'), true, undefined])
    /* the running time turns over each second on the status row, never a card under a reply */
    const hint = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'PromptHint', props: HINT })
    const reply = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'AssistantMessage', requestId: 'msg-1', props: { text: 'Q106 waits.', isFirstOfReply: true } })
    await w.clock.settle()
    expect(await reply.find({ key: 'qhead-Q106' })).toBeDefined()
    /* a board load's redraw lands within the cooldown, before the count */
    await w.clock.advance(1000)
    await w.clock.settle()
    /* a press on one card's option draws that card, never another question's card */
    const reply2 = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'AssistantMessage', requestId: 'msg-2', props: { text: 'Q107 waits.', isFirstOfReply: true } })
    await w.clock.settle()
    const others = drew['msg-2']
    const cardWas = wrote['q Q106'] || 0
    await reply.press({ key: 'pick-106a' })
    await w.clock.settle()
    /* a press is an interaction, its card's count written at once with no clock moved, once */
    expect([!!(await reply.find({ key: 'qstrip-Q106' })), !!(await reply2.find({ key: 'qhead-Q107' })), drew['msg-2'] - others, wrote['q Q106'] - cardWas]).toEqual([true, true, 0, 1])
    await reply.press({ key: 'qcancel-Q106' })
    await w.clock.settle()
    /* so does a press on one card's option ring */
    await reply.press({ key: 'unfold-106b' })
    await w.clock.settle()
    expect([!!(await reply.find({ key: 'slot-106b-headline' })), drew['msg-2'] - others]).toEqual([true, 0])
    await reply2.unmount()
    const [hints, drawn] = [w.hints, replies]
    for (let i = 0; i < 3; i++) { await w.clock.advance(1000); await w.clock.settle() }
    expect([w.hints > hints, replies - drawn]).toEqual([true, 0])
    await reply.unmount()
    await hint.unmount()
    await ui.press({ key: 'status-agents-open' })
    await w.clock.settle()
    expect(await live(pane, 'agent-line-ag-1')).toMatch(/Opus 5\.5, \D*\d+s,/)
    /* the app replaces the pane's and the band's whole drawing on each render, dropping a
       hover; ticks, a call and a context growing across bar steps and the warning point draw them again only
       when they would differ, while the running rows (Home's, the band's agents card) and the agents' count ask
       for their own props */
    w.open = ['askerdo']
    asks = 0
    checks = 0
    const bars = async () => [await bar(pane, 'agent-line-ag-1'), await bar(ui, 'card-row-line-ag-1')]
    const first = await bars()
    /* the last step crosses the 350k soft limit, where the row turns amber */
    for (const tokens of [300000, 330000, 360000]) { await w.clock.advance(1000); await step($, w, 'ag-1', tokens) }
    await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'ag-1' })
    await w.clock.advance(1000)
    await w.clock.settle()
    const was = [await live(pane, 'agent-line-ag-1'), await live(ui, 'card-row-line-ag-1')]
    /* Home's line and the card's row hold the rows their width gave them while their words turn over
       (the app faults one that resizes itself) */
    const heldOf = async (at: any, key: string) => (await at.findAll({ type: 'Box', in: key })).map((b: any) => b.props.height).find((n: any) => n !== undefined)
    const rows = async () => [await heldOf(pane, 'agent-line-ag-1'), await heldOf(ui, 'card-row-line-ag-1')]
    const rowsWere = await rows()
    /* the card's narrow row keeps the whole job on its two lines */
    expect(was[1]).toContain('as it wraps')
    /* each piece shows the answer from before its tick's wall second, a clock the kit's frame clock does not
       move, so the frame and the wall step together until every piece shows the call and the tone, read once */
    const turned = await wallSteps([pane, ui], async () => [await live(pane, 'agent-line-ag-1'), await live(ui, 'card-row-line-ag-1'), await count()],
      (got) => CALLS(2).test(String(got[0])) && CALLS(2).test(String(got[1])) && got[2] === 'warning')
    expect([asks, checks, was, ...turned, rowsWere.every((n) => Number(n) > 0) && String(await rows()) === String(rowsWere)])
      .toEqual([0, 0, [expect.stringMatching(CALLS(1)), expect.stringMatching(CALLS(1))], expect.stringMatching(CALLS(2)), expect.stringMatching(CALLS(2)), 'warning', true])
    expect((await bars()).map((b, i) => !!b && !!first[i] && b !== first[i])).toEqual([true, true])
    /* each live line's own tree is one the app's page draws */
    expect([await pageRefusals(pane, await pane.find({ key: 'home' })), await pageRefusals(ui, await ui.find({ key: 'band-and-box' }))]).toEqual([{}, {}])
    /* the desktop counts a render against the piece whose state was set and clears that count only on the
       piece's own timer fire or props (the kit clears every piece's on any tick, so it never faults). Home's pieces as
       the pane drew them, the status copy's count first, run on the desktop's rule: each piece sets only its own state
       on its own tick, never another's or in a render, at most once a second, and the ruling: no piece draws an
       answer where it lands, so the drawing turns over in one tick a second, every piece the same answer (the host has
       one frame clock: the spread between the pieces' turns is 0 here and the timers' alignment on the desktop) */
    const deskKeys = [AGENTS_COUNT, 'agents-line', 'agent-line-ag-1']
    const deskProps = await Promise.all(deskKeys.map(async (k) => ((await pane.find({ type: 'Client', key: k })) || (await ui.find({ type: 'Client', key: k })))?.props.props))
    const desk = deskHost(deskProps, 6000)
    const deskOnce = deskKeys.every((k) => desk.sets.filter((x) => x.k === k).every((x, i, all) => !i || x.at - all[i - 1].at >= 900))
    const deskSpread = [1, 2, 3, 4].map((n) => { const at = desk.turns.filter((x) => x.n === n).map((x) => x.at); return at.length === deskKeys.length ? Math.max(...at) - Math.min(...at) : -1 })
    /* once named the drawing asks once a second, on the wall second (300 ms off the host's clock): the first
       asks, well past it, step onto the following one, not a full second on */
    const deskAsks = desk.asks.slice(deskKeys.length)
    const deskOnWall = deskAsks.every((t, i) => (t + 700) % 1000 <= 100 && (!i || t - deskAsks[i - 1] === 1000)) && deskAsks[0] < 2000
    expect([deskProps.every(Boolean), desk.faults, desk.sets.filter((x) => !x.own).map((x) => x.k + ' ' + x.at), deskOnce, deskSpread,
      liveBook().pieces.flatMap((x: any) => x.ring).filter((r: any) => r[0] !== 'tick' || r[2] > 5), desk.running, deskOnWall, deskAsks.length])
      .toEqual([true, [], [], true, [0, 0, 0, 0], [], [1, 1, 1], true, 5])
    /* the asker (the count) unmounts just after its ask, as on Home, another tab, Home again: the engine tells the
       module nothing, so a mate asks once the dead piece's beat is 1.5 s old, at most one second's ask missed, and the
       drawing still asks once a wall second */
    const goneAt = 3400
    const goneRun = deskHost(deskProps, 9000, { from: 100000, g: 'desk-gone', gone: goneAt })
    const goneAfter = goneRun.drawn.filter((t) => t > 100000 + goneAt)
    const goneSeconds = goneRun.drawn.map((t) => Math.floor((t + 700) / 1000))
    expect([goneRun.faults, goneAfter[0] - (100000 + goneAt) <= 2000, new Set(goneSeconds).size === goneSeconds.length,
      goneAfter.every((t, i) => (t + 700) % 1000 <= 100 && (!i || t - goneAfter[i - 1] === 1000)), goneRun.asker !== AGENTS_COUNT])
      .toEqual([[], true, true, true, true])
    /* a frame clock that stalls 1.5 s and catches up fires the asker's timer twice back to back: it asks once
       in that wall second, and the drawing asks on after the stall */
    const stallRun = deskHost(deskProps, 9000, { from: 200000, g: 'desk-stall', stall: [4050, 1500] })
    const stallSeconds = stallRun.drawn.map((t) => Math.floor((t + 700) / 1000))
    expect([stallRun.faults, new Set(stallSeconds).size === stallSeconds.length, stallRun.drawn.filter((t) => t > 200000 + 5550).length >= 3])
      .toEqual([[], true, true])
    /* in the kit every piece shows the answer from before its tick's second: a call shows within three seconds; the
       drawing's asks ride the next band read's live row */
    const liveAsks = async () => {
      w.change()
      await w.clock.settle()
      const url = String(w.reads.filter((r: any) => String(r.url).includes('/local/band?')).pop().url)
      return (JSON.parse(new URLSearchParams(url.split('?')[1]).get('rings') || '[]').find((r: any) => r.x === 'live') || { n: 0 }).n
    }
    await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'ag-1' })
    const [shownIn2] = await wallSteps([pane], async () => [await live(pane, 'agent-line-ag-1')], (got) => CALLS(3).test(String(got[0])))
    await liveAsks()
    for (let i = 0; i < 4; i++) await pane.advance(1000)
    const asks4 = await liveAsks()
    expect([shownIn2, asks4 <= 4]).toEqual([expect.stringMatching(CALLS(3)), true])
    expect(await pane.find({ key: 'agents-done' })).toBeUndefined()
    await $.agent.spawn({ description: 'Pane lane', name: 'pane-lane', prompt: 'T-40: go.', tool_use_id: 'tu-2' })
    for (let i = 0; i < 10; i++) await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'ag-2' })
    await step($, w, 'ag-2', 380000)
    await $.turn.complete({ answer: 'Leg 1 done.\nCONTINUE: docs/pane-state.md, leg 2', durationMs: 5, isAborted: false, turnId: 't-ag-2', reason: 'answer', agentId: 'ag-2' })
    /* Home follows what no press asked for within the redraw cooldown */
    await w.clock.advance(1000)
    await w.clock.settle()
    expect([(await pane.find({ key: 'agents-done-head' }))?.text, await pane.find({ key: 'agent-ag-2' }), !!(await pane.find({ key: 'agent-ag-1' })), asks > 0])
      .toEqual([expect.stringMatching(/1 done.*Pane lane/), undefined, true, true])
    /* its end ends its run as the session that opened it, handed on with its report and CONTINUE line */
    const ends = () => w.verbs.filter((v: any) => v.name === 'endRun' && v.body.input.agentId === 'ag-2')
      .map((v: any) => [v.body.input.how, /Leg 1 done/.test(v.body.input.report), /leg 2/.test(v.body.input.continueLine), v.body.session])
    expect(ends()).toEqual([['handed_on', true, true, 'sess-1']])
    await pane.press({ key: 'agents-done-fold' })
    await w.clock.settle()
    expect([(await pane.find({ key: 'agent-ag-2' }))?.text, !!(await pane.find({ key: 'agent-ag-1' }))]).toEqual([expect.stringContaining('done'), true])
    /* the card's finished row keeps its detail to the card's one line, the depth's limit cut first, where Home's wide row keeps it */
    expect([(await ui.find({ key: 'card-row-ag-2' }))?.text, (await pane.find({ key: 'agent-ag-2' }))?.text]).toEqual([expect.stringMatching(/done.*380k(?! of)/), expect.stringContaining('380k of 400k')])
    /* the drawn text gives each row as fitted where it drew: the card's cut, Home's whole */
    const drawnRead = async (part: string) => String((await $.tool.call({ tool: 'mcp__askerdo__drawn', part })).result)
    const cardRead = (await drawnRead('status')).split('\n').find((l) => l.includes('- agents:')) || ''
    expect([/Pane lane \([^)]*380k(?! of)/.test(cardRead), /Pane lane: [^\n]*380k of 400k/.test(await drawnRead('pane'))]).toEqual([true, true])
    /* a running row ticked into and out of a tool, a short name or a long one, keeps the same parts in the
       same places and its lines at each width, in the card and on Home; the tool takes what room is left, cut where it is short */
    const tickRow = (tool: string) => ({ id: 'ag-9', job: 'Tick lane', stem: 'Opus 5.5', depth: '212k of 450k', done: false,
      tool: tool ? 'in ' + tool : '', detail: 'Opus 5.5, 14m, 41 calls, 212k of 450k' + (tool ? ', in ' + tool : '') })
    const tickBlinks = [] as string[]
    const tickTools = new Set<string>()
    /* one rule for every tool: where the long MCP name shows three letters or more, PowerShell shows, cut where it must */
    const tickMissed = [] as string[]
    let tickCut = false
    for (let cols = 16; cols <= 70; cols++) for (const stop of [false, true]) {
      const bare = fitRow(tickRow(''), cols, true, stop)
      const shown = {} as Record<string, string>
      for (const tool of ['Bash', 'PowerShell', 'search_the_issue_tracker_for_open_items']) {
        const r = fitRow(tickRow(tool), cols, true, stop)
        if (!r.detail.startsWith(bare.detail) || r.lines !== bare.lines) tickBlinks.push(tool + ' ' + cols)
        if (!stop && /212k, in PowerShell$|212k, in search\S*…$/.test(r.detail)) tickTools.add(tool)
        shown[tool] = r.detail.slice(bare.detail.length)
      }
      if (/in sea/.test(shown.search_the_issue_tracker_for_open_items) && !/in Po/.test(shown.PowerShell)) tickMissed.push(cols + ' ' + stop)
      if (/in Po\S*…$/.test(shown.PowerShell)) tickCut = true
    }
    expect([tickBlinks, tickTools.size]).toEqual([[], 2])
    expect([tickMissed, tickCut]).toEqual([[], true])
    /* past the hour and 99 calls, and nested two deep with a longer model name, a row keeps the same parts and lines */
    const tickParts = (r: any) => [r.detail.includes('212k'), r.detail.includes('of 450k'), r.lines].join()
    const tickGrown = [] as string[]
    for (let cols = 16; cols <= 50; cols++) for (const stop of [false, true]) for (const [under, stem] of [[0, 'Opus 5.5'], [2, 'Sonnet 4.5']] as const) {
      const ran = ['3m, 8 calls', '1h 12m, 123 calls'].map((t) =>
        tickParts(fitRow({ ...tickRow(''), under, stem, detail: stem + ', ' + t + ', 212k of 450k' }, cols, true, stop)))
      if (new Set(ran).size > 1) tickGrown.push([cols, stop, under].join())
    }
    expect(tickGrown).toEqual([])
    /* a wait on you keeps its words whole on its line, the depth giving way first, at every width */
    const waitBroken = [] as string[]
    for (let cols = 20; cols <= 70; cols++) {
      const r = fitRow({ ...tickRow(''), detail: 'Opus 5.5, 3m, 10 calls, 212k of 450k, waits on you', tail: 'waits on you', waits: true }, cols, true, true)
      if (!r.detail.endsWith('waits' + String.fromCharCode(160) + 'on' + String.fromCharCode(160) + 'you')) waitBroken.push(cols + ' ' + r.detail)
    }
    expect(waitBroken).toEqual([])
    /* the once-a-second gate: agents starting, calling and ending in a burst inside one second draw each surface at most once.
       The gate measures its cooldown on the real clock and waits on the test's, so each 750 real ms a loaded machine
       spends in the burst may open it once more */
    const wall = Date.now()
    await w.clock.advance(1000)
    await w.clock.settle()
    const wroteWas = { ...wrote }
    const savesWas = saves
    for (let i = 3; i <= 5; i++) {
      await $.agent.spawn({ description: 'Burst lane ' + i, prompt: 'Go.', tool_use_id: 'tu-b' + i })
      await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'ag-' + i })
      await $.turn.complete({ answer: 'done', durationMs: 5, isAborted: false, turnId: 't-ag-' + i, reason: 'answer', agentId: 'ag-' + i })
      await w.clock.advance(200)
      await w.clock.settle()
    }
    const most = 1 + Math.floor((Date.now() - wall) / 750)
    expect(['hint', 'band', 'pane'].map((s) => (wrote[s] || 0) - (wroteWas[s] || 0) <= most)).toEqual([true, true, true])
    /* and the flights' store is written once in that second, holding every end once it is out */
    const inSecond = saves - savesWas
    await w.clock.advance(1000)
    await w.clock.settle()
    expect([inSecond, w.stored['flights:sess-1'].list.filter((f: any) => /^ag-[345]$/.test(f.id) && f.done).length]).toEqual([1, 3])
    await $.turn.complete({ answer: 'done', durationMs: 5, isAborted: false, turnId: 't-ag-1', reason: 'answer', agentId: 'ag-1' })
    await w.clock.advance(1000)
    await w.clock.settle()
    expect([await ui.find({ key: 'status-agents' }), await pane.find({ key: 'agents' })]).toEqual([undefined, undefined])
    /* a resume opens a new run under the agent's id, on the tasks its last run served */
    await $.tool.call({ tool: 'SendMessage', to: 'pane-lane', message: 'Go on.' })
    await $.agent.spawn({ description: 'Pane lane', name: 'pane-lane', prompt: 'Go on.', tool_use_id: 'tu-3', resume: true })
    await w.clock.settle()
    expect(w.verbs.filter((v: any) => v.name === 'openRun').slice(-1).map((v: any) => [v.body.input.job, v.body.input.tasks, !!v.body.input.agentId]))
      .toEqual([['pane-lane', undefined, true]])
    /* a live piece's fault words carry its drawing's pieces and the piece's last state sets, each cause with its
       ms since the piece's own render and tick, as the asker's ask carried them (the kit raises no fault on a piece) */
    const faultBook = liveSetsBook()
    const faultSite = { surface: 'desktop', component: 'Pane', requestId: 'askerdo' }
    faultBook.keep({ ...faultSite, element: AGENTS_COUNT, data: { line: true, keys: [AGENTS_COUNT, 'agents-line', 'agent-line-ag-1'], sets: { 'agents-line': [['mount', 0, 0], ['hand', 12, 980], ['hand', 9, 1490]] } } })
    const faultWords = faultBook.words({ ...faultSite, element: 'agents-line' })
    expect([/3 pieces/.test(faultWords), /mount\D+0\D+0\D+hand\D+12\D+980\D+hand\D+9\D+1490/.test(faultWords), faultBook.words({ ...faultSite, element: 'agent-line-ag-1' }).includes('hand')]).toEqual([true, true, false])
    /* a render the app's frame missed under load (the app tears down every piece of the frame) holds the pieces as
       text only past the burst: the burst's later faults keep one hold, a burst soon after the return holds longer, a quiet
       spell starts over, and a module that failed to load stays text (the kit raises no ui.fault, so the book is driven) */
    const holds = faultHoldBook(10, 100)
    const burst = [holds.heard('Pane desktop', 'render', 0), holds.heard('Pane desktop', 'render', 5)]
    holds.back('Pane desktop', 15)
    const again = holds.heard('Pane desktop', 'render', 50)
    holds.back('Pane desktop', 70)
    expect([burst, again, holds.heard('Pane desktop', 'render', 500), holds.heard('Hint desktop', 'load', 0), holds.heard('Hint desktop', 'render', 9)])
      .toEqual([[10, 10], 20, 10, undefined, undefined])
    /* past the hold the pieces wait for the mod's ticks to keep time for a spell (a field session came back four
       times into a busy PC, each torn down again); the hold reads held for the reason line, a module's failure never does */
    const calmBook = faultHoldBook(10000, 600000, 60000)
    const ticks = (from: number, to: number, late: boolean) => { for (let t = from; t < to; t += 250) calmBook.beat(t, late) }
    const quietBefore = calmBook.calm(0)
    ticks(0, 30000, true)
    calmBook.heard('Pane desktop', 'render', 30000)
    const busyPast = [calmBook.calm(40000), calmBook.held('Pane desktop')]
    ticks(30000, 80000, false)
    const stillBusy = calmBook.calm(80000)
    ticks(80000, 95000, false)
    const calmAt = calmBook.calm(95000)
    calmBook.back('Pane desktop', 95000)
    expect([quietBefore, busyPast, stillBusy, calmAt, calmBook.held('Pane desktop'), holds.held('Hint desktop')]).toEqual([true, [false, true], false, true, false, false])
    /* while the rows draw plain their ticking words are read at most every 10 s, so a busy spell's Home is not drawn
       fresh each second; words that stood still change at once */
    const said = [[0, '12s'], [1000, '13s'], [9000, '21s'], [10000, '22s'], [40000, '22s'], [40500, '23s']].map(([t, w]) => calmBook.words('Pane desktop', w as string, t as number))
    expect(said).toEqual(['12s', '12s', '12s', '22s', '22s', '23s'])
    await pane.unmount()
    await ui.unmount()
  })

  /* an agent the main loop's sweep finds killed and one stopped from its row each get the lane note
     and their run's end once (handed on, by agent id), and a turn end after the stop adds neither. Its
     own case, so the minute tick it waits on comes soon after the session starts (the kit's clock holds each
     timer's hook call open until its next fire, which the engine skips past 10 s). One the engine ends while
     the main loop is idle, with no turn, ends at the watch, a hand-back it gave first riding its run's end */

  /* background work rows under Background on Home and counts on the agents chip; its stop arms on
     the first press and runs TaskStop with the person's words on the second, a refusal staying on the row;
     the engine's list at a Stop ends what it no longer runs */

  /* a dispatch onto a task another session's open run holds is refused before
     it starts, naming that run, and opens no run */
  test('a dispatch onto a task another session\'s run holds is refused naming the run, and opens nothing', async ($: any, on: any) => {
    const w = world(on)
    let spawned = 0
    on('agent.spawn', () => { spawned++; return { model: 'claude-opus-5-5', agentId: 'ag-' + spawned } })
    let launched = 0
    const [launch, several] = ['mcp__t3-code__t3_thread_launch', 'mcp__t3-code__create_threads']
    for (const tool of [launch, several]) on('tool.call', { tool }, () => { launched++; return { result: 'started' } })
    const at = new Date(Date.now() - 600000).toISOString()
    w.boardRuns.push({ run: 1, worker: 'agent', agentId: 'ag-x', job: 'other-lane', session: 'other-sess', pc: 'PC-2', started: at, heard: at, ended: null, tasks: ['T-42'] })
    await start($, w)
    let res: any
    try { res = await $.agent.spawn({ description: 'mine', name: 'mine', prompt: 'T-42: go.', tool_use_id: 'tu-1' }) } catch (err: any) { res = String((err && err.message) || err) }
    await w.clock.settle()
    const said = JSON.stringify(res)
    expect([/run 1\b/.test(said), said.includes('other-lane'), said.includes('PC-2'), spawned, w.verbs.filter((v: any) => v.name === 'openRun').length]).toEqual([true, true, true, 0, 0])
    /* a dispatch opens on the task its prompt names, never on a run of the same job; one
       naming none takes this session's own open run of that job, never another session's */
    for (const [tu, prompt] of [['tu-2', 'T-43: go.'], ['tu-3', 'T-44: go.'], ['tu-4', 'Carry on.']]) {
      await $.agent.spawn({ description: 'other-lane', name: 'other-lane', prompt, tool_use_id: tu })
      await w.clock.settle()
    }
    expect(w.verbs.filter((v: any) => v.name === 'openRun').map((v: any) => v.body.input.tasks)).toEqual([['T-43'], ['T-44'], ['T-43', 'T-44']])
    /* so is a T3 thread this one would start on it, one of several included */
    w.env.T3CODE_THREAD_ID = 'thread:root'
    await start($, w)
    const sent = [await w.call($, { tool: launch, title: 'Tray', message: 'T-42 is your task.' }),
      await w.call($, { tool: several, threads: [{ title: 'Free', prompt: 'T-50: go.' }, { title: 'T-42 Tray', prompt: 'Go.' }] })]
    expect([launched, ...sent.map((x: any) => /run 1\b/.test(String(x.deny)))]).toEqual([0, true, true])
    await w.call($, { tool: launch, title: 'Tray', message: 'Read what T-42 left. T-50 is next.' })
    expect(launched).toBe(1)
  })

  /* the local server takes the tasks (lib/t3-started.mjs); the plugin asks it and passes its words on */
  test('a T3 thread that another thread started asks for its tasks at its first message, and at its next call when nobody answered', async ($: any, on: any) => {
    const w = world(on)
    w.env.T3CODE_THREAD_ID = 'mcp:launch:one'
    on('tool.call', { tool: 'Read' }, () => ({ result: 'sample' }))
    const asked: any[] = []
    let answer: any = { again: true, text: '' }
    w.fetchBy['/local/t3-tool'] = (e: any) => { asked.push(JSON.parse(e.init.body)); return { ok: true, status: 200, text: JSON.stringify({ ok: true, result: answer }) } }
    await start($, w)
    await $.prompt.submit({ text: 'T-43 is your task.' })
    answer = { tasks: ['T-43'], text: 'Took T-43 in hand.' }
    for (let i = 0; i < 2; i++) await w.call($, { tool: 'Read', file_path: 'sample.txt' })
    await $.prompt.submit({ text: 'Go on.' })
    expect(asked).toEqual(Array(2).fill({ op: 'started', thread: 'mcp:launch:one' }))
    expect(w.told.filter((t: any) => t.content[0].text.includes('Took T-43')).length).toBe(1)
    /* the next minute renews the run it now has */
    w.verbs.length = 0
    await w.clock.advance(60000)
    await w.clock.settle()
    expect(w.verbs.some((v: any) => v.name === 'renewLease')).toBe(true)
    /* a thread the user opened asks nothing */
    asked.length = 0
    w.env.T3CODE_THREAD_ID = 'thread:root'
    await start($, w)
    await $.prompt.submit({ text: 'T-43 is your task.' })
    expect(asked).toEqual([])
  })

  /* a worker's end keeps its unsettled run until the settling write, and no stop is ever held for it */

  /* two agents ending together each keep their unsettled run; the store's edits run in turn */

  /* a load in another process under the same id is a reopen. The old process's agent run ends
     handed on and its workflow row drops; the session's own run, left open by the app's end, is renewed by the first
     tick, so its task reads running again with no new run and nothing taken back. The app's end ends no run */
  test('a reopened session\'s first tick renews its own runs with no new run, and the app\'s end ends none', HEAVY, async ($: any, on: any) => {
    const at = Date.now() - 600000
    const wf = { id: 'w9', kind: 'workflow', job: 'Two lookups', start: at }
    const w = world(on, { store: { procSessions: { 'sess-1': 'old-proc' }, 'flights:sess-1': { at, proc: 'old-proc', list: [{ id: 'ag-o', job: 'Old lane', model: '', calls: 1, tokens: 0, start: at }], bg: [wf] } } })
    w.tasks = [{ id: 'T-41', name: 'Cut the tray' }, { id: 'T-42', name: 'Draw the band' }]
    const was = new Date(at).toISOString()
    w.boardRuns.push({ run: 1, worker: 'session', agentId: null, job: null, session: 'sess-1', pc: 'PC-1', started: was, heard: was, ended: null, tasks: ['T-41'] },
      { run: 2, worker: 'agent', agentId: 'ag-o', job: 'Old lane', session: 'sess-1', pc: 'PC-1', started: was, heard: was, ended: null, tasks: ['T-42'] },
      /* a T3 helper is a chat of its own, so only T3 can say it ended */
      { run: 3, worker: 'agent', agentId: 't3-worker-' + 'a'.repeat(64), job: 'Claude delegate', session: 'sess-1', pc: 'PC-1', started: was, heard: was, ended: null, tasks: ['T-43'] },
      /* a run that says where its agent lives: another Claude process, gone, and a T3 thread, still there */
      { run: 4, worker: 'agent', agentId: 'ag-p', lives: 'claude:old-proc', job: 'Old scan', session: 'sess-1', pc: 'PC-1', started: was, heard: was, ended: null, tasks: [] },
      { run: 5, worker: 'agent', agentId: 'codex-1', lives: 't3', job: 'Codex scan', session: 'sess-1', pc: 'PC-1', started: was, heard: was, ended: null, tasks: [] })
    w.tasks.push({ id: 'T-43', name: 'Fold the pane' })
    w.tracks[0].tasks.push('T-43')
    w.questions = []
    on('agent.list', () => ({ value: [] }))
    await start($, w)
    await w.clock.settle()
    expect(w.boardRuns[2].ended).toBe(null)
    const renewed = w.verbs.filter((v: any) => v.name === 'renewLease').at(-1).body.input.agentIds
    await $.prompt.submit({ text: 'go on' })
    await w.clock.settle()
    await $.session.end({ reason: 'other', sessionId: 'sess-1' })
    await w.clock.settle()
    const own = w.boardRuns[0]
    expect([w.boardRuns[3].how, w.boardRuns[4].ended]).toEqual(['handed_on', null])
    expect([own.ended, own.heard > was, w.boardRuns[1].how, renewed.includes('w9'), w.boardRuns.length, w.verbs.some((v: any) => v.name === 'openRun'), w.last('task update')])
      .toEqual([null, true, 'handed_on', false, 5, false, undefined])
  })

  /* Claude renames a T3 thread's conversation at a /clear and in a new process, and the board knows the thread alone */

  /* a /clear the app ran in a new process; the earlier id's agent died with its process, so
     its run ends handed on as that id and its flights go, and the lease renews under the new id, which holds the track */

  /* the board hears a real start and every end for a one-session bypass; a hot reload runs
     session.start again in the same process and must not clear a live switch */

  /* a hot reload empties the module; the load rebuilds from the store's copy and the
     engine's list, so the agent still running counts, its own helper under it, and its end lands.
     The board's open runs are matched against the list: the listed live one renewed, the listed
     ended one ended, the one the list does not name left out of the renewal, so its last heard stops moving */
  test('a reload keeps the session\'s agents, a helper under the agent that started it', HEAVY, async ($: any, on: any) => {
    const kept = { id: 'ag-r', job: 'Rehearsal', model: 'claude-opus-5-5', calls: 4, tokens: 1000, start: Date.now() - 60000 }
    const w = world(on, { store: { 'flights:sess-1': { at: Date.now() - 60000, list: [kept] } } })
    const reloadHelper = { id: 'ag-h', parentId: 'ag-r', description: 'Helper', type: 'general-purpose', status: 'running' }
    const reloaded = { id: 'ag-r', description: 'Rehearsal', type: 'general-purpose', status: 'running' }
    on('agent.list', () => ({ value: [reloaded, reloadHelper,
      { id: 'ag-d', description: 'Done lane', type: 'general-purpose', status: 'completed' }] }))
    on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'ag-r' }))
    const was = new Date(Date.now() - 600000).toISOString()
    for (const [run, agentId, task] of [[1, 'ag-r', 'T-51'], [2, 'ag-d', 'T-52'], [3, 'ag-g', 'T-53']] as const)
      w.boardRuns.push({ run, worker: 'agent', agentId, job: 'lane-' + run, session: 'sess-1', pc: 'PC-1', started: was, heard: was, ended: null, tasks: [task] })
    await start($, w)
    await w.clock.settle()
    await w.clock.advance(60000)
    await w.clock.settle()
    const runOf = (id: string) => w.boardRuns.find((r: any) => r.agentId === id)
    expect([runOf('ag-r').heard !== was, runOf('ag-d').how, runOf('ag-g').heard, runOf('ag-g').ended, w.verbs.filter((v: any) => v.name === 'endRun').map((v: any) => v.body.input.agentId),
      w.verbs.filter((v: any) => v.name === 'renewLease').at(-1).body.input.agentIds.includes('ag-g')])
      .toEqual([true, 'finished', was, null, ['ag-d'], false])
    const pane = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'Pane', requestId: 'askerdo', props: { title: 'AskerDo', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
    expect([await live(pane, 'agents-line'), await live(pane, 'agent-line-ag-r'), !!(await pane.find({ key: 'agent-ag-h' }))])
      .toEqual([expect.stringMatching(/1 running/), expect.stringMatching(CALLS(4)), true])
    /* the engine lists an agent that has reported as completed */
    reloadHelper.status = 'completed'
    await $.turn.complete({ answer: 'done', durationMs: 5, isAborted: false, turnId: 't-ag-h', reason: 'answer', agentId: 'ag-h' })
    /* the store takes the flights at most once a second */
    await w.clock.advance(1000)
    await w.clock.settle()
    expect([await live(pane, 'agents-line'), w.stored['flights:sess-1'].list.map((f: any) => [f.id, !!f.done])])
      .toEqual([expect.stringMatching(/1 running, 1 done(?!,)/), [['ag-r', false], ['ag-h', true], ['ag-d', true]]])
    await pane.unmount()
    /* a /clear after the reload: the run opened under the old id is still renewed as it, and ends at the agent's end */
    await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { id: 'sess-1' } })
    w.sid = 'sess-2'
    const heard = runOf('ag-r').heard
    await w.clock.advance(60000)
    await w.clock.settle()
    const renewed = runOf('ag-r').heard !== heard
    reloaded.status = 'completed'
    await $.turn.complete({ answer: 'done', durationMs: 5, isAborted: false, turnId: 't-ag-r', reason: 'answer', agentId: 'ag-r' })
    await w.clock.advance(1000)
    await w.clock.settle()
    expect([renewed, runOf('ag-r').how, w.verbs.filter((v: any) => v.name === 'endRun').at(-1).body.session]).toEqual([true, 'finished', 'sess-1'])
    /* resumed after the /clear, it opens as the session of its last run, where the board finds that run */
    await $.tool.call({ tool: 'SendMessage', to: 'Rehearsal', message: 'Go on.' })
    await $.agent.spawn({ description: 'Rehearsal', name: 'Rehearsal', prompt: 'Go on.', tool_use_id: 'tu-r2', resume: true })
    await w.clock.settle()
    expect(w.verbs.filter((v: any) => v.name === 'openRun').map((v: any) => v.body.session)).toEqual(['sess-1'])
    /* the unlisted run, silent since the reload, is ended handed on by the session's own call, its task left open */
    const r = await $.tool.call({ tool: 'mcp__askerdo__task_update', id: 'T-53', runEnded: 'handed_on' })
    expect([r.deny, runOf('ag-g').how, w.verbs.filter((v: any) => v.name === 'endRun').at(-1).body, w.last('task update')])
      .toEqual([undefined, 'handed_on', { input: { run: 3, how: 'handed_on' }, session: 'sess-1' }, undefined])
  })

})
