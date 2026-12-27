/* The main depth meter, the agent guard and the marker
 *  under `claude plugin test`, fed synthetic `session.measure` and
 * step usage figures, the status line drawn on the terminal and the desktop. */
import { describe, expect, test } from 'claude-code/testing'
import { COLD_START, HEAVY, pressAgain, start } from './world.ts'
import { STOP_FIRST } from '../../../lib/mod-core.mjs'
import { PLUGIN, SURFACES, world, mount, measure, meter, guardTip, notes, agentNotes, step, guardOn } from './depth-kit.ts'

describe('the main depth meter', () => {
  for (const surface of SURFACES) {
    test('nothing below 30 percent, the window note at 30, the insistence at 40, each once (' + surface + ')', COLD_START, async ($: any, on: any) => {
      const w = world(on)
      await start($, w)
      const ui = await mount($, surface)
      /* the desktop's number turns amber from the handoff mark */
      const tones = surface === 'desktop' ? ['inactive', 'warning', 'error'] : ['dim', 'bright', 'warning']
      await measure($, w, 12)
      await measure($, w, 29.9)
      expect(await meter(ui)).toEqual(['29%', tones[0]])
      expect(notes(w)).toEqual([])
      await measure($, w, 30.4)
      expect(await meter(ui)).toEqual(['30%', tones[1]])
      expect(notes(w).length).toBe(1)
      /* the note waits for the loop's next call, never a row appended mid-turn */
      expect([w.told.at(-1).via, w.appends.length]).toEqual(['call', 0])
      expect(notes(w)[0]).toStartWith('CONTEXT DEPTH (main session): 304k tokens (304000), 30 percent of the 1000k window')
      expect(notes(w)[0]).toContain('The user\'s 30 percent mark: pick the handoff boundary')
      /* the window note asks for the where-we-were in the model's own words */
      expect(notes(w)[0]).toContain('whereWeWere in your own words')
      await measure($, w, 35)
      expect(notes(w).length).toBe(1)
      await measure($, w, 41)
      expect(await meter(ui)).toEqual(['41%', tones[2]])
      expect(notes(w).length).toBe(2)
      expect(notes(w)[1]).toContain('The user\'s 40 percent wrap line: start nothing new')
      await measure($, w, 44)
      expect(notes(w).length).toBe(2)
      /* running work continues; only what the session started is stopped, at the handoff */
      for (const n of notes(w)) expect(n.replace(STOP_FIRST, '')).not.toMatch(/\b(stop|cancel|abandon)\b/i)
      await ui.unmount()
    })
  }

})

describe('the agent guard', () => {
  test('the shield chip says the guard\'s state, off by default; a press toggles it through /askerdo guard\'s path', async ($: any, on: any) => {
    const w = world(on)
    await start($, w)
    const ui = await mount($, 'desktop')
    expect(await guardTip(ui)).toMatch(/Off.*Press to turn it on/)
    await ui.press({ key: 'status-guard-toggle' })
    await w.clock.settle()
    expect(w.toasts.at(-1)).toContain('The agent guard is on for this project')
    expect(await guardTip(ui)).toMatch(/On \(this project\).*350k.*450k.*Press to turn it off/)
    const run = w.runs.filter((r: any) => r.script.endsWith('depth-marker.mjs')).at(-1)
    expect(run.args).toEqual(['--cwd', 'C:/src/proj', '--session', 'sess-1', '--track', 'trk3abcd', '--project', 'on', '--json'])
    expect((await $.command.run({ command: 'askerdo', args: 'guard off' })).text).toContain('The agent guard is off for this project. Turn it on with /askerdo guard on.')
    expect(await guardTip(ui)).toMatch(/Off.*Press to turn it on/)
    expect((await $.command.run({ command: 'askerdo', args: 'guard maybe' })).text).toContain('Usage: /askerdo guard')
    await ui.unmount()
  })

  /* T3 holds a pause sent mid-turn until the turn ends, so the ask goes behind it, as the owner's reminders do.
     A turn cut short while the queue is read leaves the next one its own ask */

  test('on: a subagent crossing soft gets the CONTINUE note naming its state note, then reminders and the urgent one', async ($: any, on: any) => {
    const w = world(on)
    guardOn(w)
    await start($, w)
    w.agentMessages['ag-1'] = [{ role: 'assistant', text: '', toolUses: [{ tool_use_id: 'u1', tool: 'Write', input: { file_path: 'C:/x/lane-9-state.md', content: 'x' } }] }]
    await step($, w, 'ag-1', 340000)
    expect((await agentNotes($, w, 'ag-1'))).toEqual([])
    await step($, w, 'ag-1', 352000)
    const soft = (await agentNotes($, w, 'ag-1'))
    expect(soft.length).toBe(1)
    expect(soft[0]).toContain('CONTEXT DEPTH 352k tokens, past the soft limit of 350k')
    expect(soft[0]).toContain('The state note you have been writing is C:/x/lane-9-state.md.')
    expect(soft[0]).toContain('CONTINUE: <your state note path>')
    expect(soft[0]).toContain('after which this reminder turns urgent')
    await step($, w, 'ag-1', 370000)
    expect((await agentNotes($, w, 'ag-1')).length).toBe(1)
    await step($, w, 'ag-1', 378000)
    expect((await agentNotes($, w, 'ag-1')).length).toBe(2)
    await step($, w, 'ag-1', 451000)
    const all = (await agentNotes($, w, 'ag-1'))
    expect(all.length).toBe(3)
    expect(all[2]).toMatch(/^URGENT: CONTEXT DEPTH 451k tokens, past the hard floor of 450k/)
    for (const n of all) expect(n).not.toMatch(/\b(stop|cancel|abandon|abort|kill|terminate|halt|interrupt)\b/i)
    /* the main loop hears none of it */
    expect(notes(w)).toEqual([])
  })

  /* the handoff freezes the band, so only the dispatch can see the CLI resume and the profile edit */

  /* the desktop page drops a drawing past 2000 nodes or 262,144 characters without a word and keeps the old one,
     its Buttons dead; a Home built past both goes out under them, a line for each part that gave way, its presses alive */
  test('a Home past the desktop page\'s bounds is drawn under them, saying what gave way, and still takes presses', HEAVY, async ($: any, on: any) => {
    const t0 = Date.now() - 600000
    const list: any[] = []
    for (let i = 0; i < 260; i++) list.push({ id: 'ag-' + i, job: 'Lane ' + i + ' reads the store and writes its report', model: 'claude-opus-5-5', calls: 4, tokens: 1000, start: t0 })
    for (let i = 0; i < 120; i++) list.push({ id: 'dn-' + i, job: 'Finished lane ' + i, model: 'claude-opus-5-5', calls: 9, tokens: 5000, start: t0, done: true })
    const w = world(on, { store: { 'flights:sess-1': { at: Date.now() - 60000, list } } })
    on('agent.list', () => ({ value: list.filter((f) => !f.done).map((f) => ({ id: f.id, description: f.job, type: 'general-purpose', status: 'running' })) }))
    const at = new Date(Date.now() - 3600000)
    const ts = at.getFullYear() + '-' + String(at.getMonth() + 1).padStart(2, '0') + '-' + String(at.getDate()).padStart(2, '0') + 'T' + String(at.getHours()).padStart(2, '0') + ':00:00'
    w.feed = Array.from({ length: 300 }, (_, i) => ({ ts, kind: 'task', verb: 'update', id: 'T-' + (1000 + i), key: 'k' + i + 'x'.repeat(400), name: 'row ' + i, project: 'C:/src/proj', ws: 'WS-11',
      changes: { status: ['open', 'in_progress'] }, href: 'http://192.0.2.7:17480/r/k' + i + 'x'.repeat(400) }))
    await start($, w)
    await w.clock.settle()
    const pane = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'Pane', requestId: 'askerdo', props: { title: 'AskerDo', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
    await w.clock.settle()
    await pressAgain(pane, 'tab-home')
    await w.clock.advance(1000)
    await w.clock.settle()
    if (await pane.find({ key: 'agents-done-fold' })) await pane.press({ key: 'agents-done-fold' })
    await w.clock.settle()
    /* counted apart from the mod's own count: every element and string, and every name and string the drawing carries, which is past the page's count */
    const nodes = (n: any): number => (typeof n === 'string' ? 1 : !n || typeof n !== 'object' ? 0 : Array.isArray(n) ? n.reduce((s: number, c: any) => s + nodes(c), 0) : 1 + nodes(n.children))
    const root = await pane.find({ key: 'askerdo-pane' })
    const read = String((await $.tool.call({ tool: 'mcp__askerdo__drawn', part: 'pane' })).result)
    console.log('size guard, kit: ' + read.split('\n').filter((l) => /drawing:|left out/.test(l)).join(' | '))
    const text = (n: any): number => (typeof n === 'string' ? n.length : !n || typeof n !== 'object' ? 0 : Array.isArray(n) ? n.reduce((s: number, c: any) => s + text(c), 0) : text(n.children))
    const all = (n: any): number => (typeof n === 'string' ? n.length : !n || typeof n !== 'object' ? 0 : Array.isArray(n) ? n.reduce((s: number, c: any) => s + all(c), 0) : Object.entries(n).reduce((s: number, [k, v]: any) => s + k.length + all(v), 0))
    expect([nodes(root) < 2000, all(root) < 262144 && text(root) < 100000, /left out so the drawing stays whole: .*finished agents/.test(read), /before it gave way/.test(read)]).toEqual([true, true, true, true])
    /* each part that gave way says so on Home itself; Home draws no Activity */
    expect(await pane.find({ key: 'feed' })).toBeUndefined()
    const said = [await pane.find({ key: 'agents-done-cut' }), await pane.find({ key: 'agents-run-more' })].filter(Boolean)
    expect(said.length > 0 && said.every((n: any) => /\d+ /.test(String(n.text)))).toBe(true)
    /* its presses land: the fold shuts and the tabs switch */
    await pane.press({ key: 'agents-toggle' })
    await w.clock.settle()
    expect(await pane.find({ key: 'agent-ag-0' })).toBeUndefined()
    /* the Activity tab gives way by its oldest rows, its line saying how many, and never to the last drawing */
    await pressAgain(pane, 'tab-activity')
    await w.clock.settle()
    const act = await pane.find({ key: 'askerdo-pane' })
    expect([nodes(act) < 2000, all(act) < 262144 && text(act) < 100000, /\d+ older rows/.test(String((await pane.find({ key: 'feed-more' }))?.text)), await pane.find({ key: 'too-large' })])
      .toEqual([true, true, true, undefined])
    await pressAgain(pane, 'tab-tracks')
    await w.clock.settle()
    expect(await pane.find({ key: 'feed' })).toBeUndefined()
    await pane.unmount()
  })

  /* a long track once took every agent, background task and the picture off Home together, and one oversized draw
     kept them off */
  test('a busy Home on a long track gives way mildest first, and each draw takes back what fits again', HEAVY, async ($: any, on: any) => {
    const t0 = Date.now() - 600000
    const list = Array.from({ length: 18 }, (_, i) => ({ id: 'ag-' + i, job: 'Lane ' + i + ' reads the store and writes its report', model: 'claude-opus-5-5', calls: 4, tokens: 1000, start: t0, ...(i > 11 ? { done: true } : {}) }))
    const w = world(on, { store: { 'flights:sess-1': { at: Date.now() - 60000, list } } })
    on('agent.list', () => ({ value: list.filter((f) => !f.done).map((f) => ({ id: f.id, description: f.job, type: 'general-purpose', status: 'running' })) }))
    const ids = Array.from({ length: 60 }, (_, i) => 'T-' + (700 + i))
    w.near = (s: string, p: string, l: string) => {
      const b = w.bandOf(s, p, l)
      return { ...b, graph: { ...b.graph, view: { ...b.graph.view, tracks: b.graph.view.tracks.map((t: any) => (t.id !== 'TR-3' ? t : { ...t, readySet: [{ id: ids[0] }],
        tasks: ids.map((id) => ({ id, key: 'k' + id, name: 'Step ' + id + ' of a long line', status: 'open' })), critical: { length: ids.length, path: ids }, edges: ids.slice(1).map((id, i) => ({ task: id, on: ids[i] })) })) } } }
    }
    await start($, w)
    await w.clock.settle()
    /* what Home leaves out under a ceiling, on a fresh mount as the pane opened again */
    const at = async (ceiling: number | null, press?: string) => {
      if (ceiling) w.env.ASKERDO_DRAW_CEILING = String(ceiling)
      else delete w.env.ASKERDO_DRAW_CEILING
      w.change()
      await w.clock.advance(1000)
      await w.clock.settle()
      const pane = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'Pane', requestId: 'askerdo', props: { title: 'AskerDo', isFocused: true, bodyColumns: 51, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
      await w.clock.settle()
      if (press) { await pressAgain(pane, press); await w.clock.settle() }
      const has = async (key: string) => !!(await pane.find({ key }))
      const keys = (await pane.findAll({ type: 'Button' })).map((b: any) => String(b.key))
      const pic = await has('graph-pic')
      const out = { cuts: [pic && (await has('graph-cut')) && (await has('graph-later') || await has('graph-later~')) ? 'window' : '', pic && !keys.some((k) => k.startsWith('gzp-stn:')) ? 'presses' : '', await has('agents-done-cut') ? 'finished' : '',
        await has('agents-run-more') ? 'running' : '', pic ? '' : 'picture'].filter(Boolean), stations: keys.filter((k) => k.startsWith('gzp-stn:')).map((k) => k.split('-').slice(1, 3).join('-')) }
      await pane.unmount()
      return out
    }
    const whole = await at(null, 'graph-mine')
    expect([whole.cuts, whole.stations.length >= ids.length]).toEqual([[], true])
    const seen: string[][] = []
    const ceilings = Array.from({ length: 30 }, (_, i) => 0.95 * 0.93 ** i)
    for (const c of ceilings) seen.push((await at(c)).cuts)
    const first = (k: string) => seen.findIndex((s) => s.includes(k))
    const order = ['window', 'presses', 'finished', 'running', 'picture'].map(first)
    expect(order.every((n) => n >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    /* the window alone goes first, and the rows are back once the picture has gone */
    expect(seen.find((s) => s.length)).toEqual(['window'])
    expect(seen[first('picture')]).not.toContain('running')
    /* after the harshest draw the next takes the mildest that fits, and under the ceiling Home is whole */
    const mild = ceilings[first('window')]
    const part = await at(mild)
    expect([part.cuts, part.stations.length > 0 && part.stations.length < ids.length]).toEqual([['window'], true])
    const later = await at(mild, 'graph-later')
    expect([later.cuts, later.stations.length > 0 && later.stations.every((k) => !part.stations.includes(k))]).toEqual([['window'], true])
    expect((await at(null)).cuts).toEqual([])
  })

  /* Activity's rows stay cheap (by this count 854 nodes for 50 before the cut and 704 after);
     on a tab of its own, which draws every one of 50 */

  /* the Tracks and Questions tabs give way in their own order, each part's line on the tab, before the last drawing */

  /* the band's hover cards grow with the questions from elsewhere and the running agents; past the bounds
     they give way, each card saying how many it left out, and the band's presses still land */
  })

describe('the resolved profiles', () => {
  const PROFILE = { on: false, source: null, guard: null, main: { on: true, window: 5, wrap: 10 } }

  test('checkpoint marks keep the same session, rearming only on its own compact event', async ($: any, on: any) => {
    const w = world(on)
    w.guard = { ...PROFILE, main: { ...PROFILE.main, strategy: 'checkpoint' } }
    await start($, w)
    await measure($, w, 4)
    expect(notes(w)).toEqual([])
    await measure($, w, 6)
    expect(notes(w)[0]).toContain('Record a short checkpoint')
    await measure($, w, 11)
    expect(notes(w)[1]).toContain('refresh the checkpoint')
    for (const e of [{ session_id: 'elsewhere' }, { session_id: w.sid, agent_id: 'child' }]) {
      await $.classic.SessionStart({ source: 'compact', ...e })
      await measure($, w, 1)
      await measure($, w, 12)
      expect(notes(w).length).toBe(2)
    }
    await $.classic.SessionStart({ source: 'compact', session_id: w.sid })
    await measure($, w, 12)
    expect(notes(w).length).toBe(3)
    for (const line of notes(w)) {
      expect(line).toContain('Continue the current assignment')
      expect(line).not.toMatch(/handoff_write|start nothing|pick the handoff/i)
    }
  })

  test('the meter and its notes follow main.window and main.wrap from the marker', async ($: any, on: any) => {
    const w = world(on)
    w.guard = { ...PROFILE, sources: { 'main.window': 'deep-code on WS-3' } }
    await start($, w)
    const ui = await mount($, 'terminal')
    await measure($, w, 4)
    expect(await meter(ui)).toEqual(['4%', 'dim'])
    const depthTool = async (why?: string) => String((await $.tool.call({ tool: 'mcp__askerdo__depth', ...(why ? { why } : {}) })).result)
    /* a mark's told state: the parenthesis after its number */
    const state = (text: string, p: number) => (new RegExp('\\b' + p + '\\D*?\\(([^)]*)\\)').exec(text) || [])[1]
    /* before the first note no number without why, and the percent alone with it */
    const gated = await depthTool()
    expect([/\d/.test(gated), gated.includes('why')]).toEqual([false, true])
    const asked = await depthTool('the user asked')
    expect([asked.includes('4 percent'), asked.includes('Marks'), asked.includes('told')]).toEqual([true, false, false])
    /* the drawn status row withholds the figure the depth tool withholds, and gives it once a note is told */
    const drawn = async () => String((await $.tool.call({ tool: 'mcp__askerdo__drawn', part: 'status' })).result)
    const before = await drawn()
    await measure($, w, 6)
    expect([/\bcontext\b/.test(before), /\b4\s*%/.test(before), /\b6\s*%/.test(await drawn())]).toEqual([true, false, true])
    expect(await meter(ui)).toEqual(['6%', 'bright'])
    expect(notes(w)[0]).toContain('The user\'s 5 percent mark: pick the handoff boundary')
    /* the session reads its own depth, as the band shows it, and its marks */
    const depth = await depthTool()
    expect(['6 percent', '60000 tokens', 'deep-code on WS-3'].every((x) => depth.includes(x))).toBe(true)
    /* the crossed 5 mark is told now, the 10 mark not yet */
    expect([!!state(depth, 5), !!state(depth, 10), state(depth, 5) !== state(depth, 10)]).toEqual([true, true, true])
    await measure($, w, 12)
    expect(await meter(ui)).toEqual(['12%', 'warning'])
    expect(notes(w).length).toBe(2)
    await ui.unmount()
  })

  })
