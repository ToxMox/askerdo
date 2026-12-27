/* The AskerDo pane (its Home and Tracks tabs) and the AskUserQuestion redraw under `claude plugin test`, on the terminal and the desktop. */
import { describe, expect, test } from 'claude-code/testing'
import { COLD_START, HEAVY, plain, pressAgain, start, world } from './world.ts'
import { CELL_NARROW, paneCells } from '../fold.tsx'
import { qrPicture } from '../settings.tsx'
import { cellPx } from '../../../lib/mod-core.mjs'

const PLUGIN = 'askerdo'
const PANE_ID = 'askerdo'
const SURFACES = ['terminal', 'desktop'] as const
const PANE = {
  title: 'Tracks', isFocused: true, bodyColumns: 100, placement: 'dock',
  scroll: { offset: 0, bodyRows: 30 }, view: {},
}
/* the AskerDo pane, on its Tracks tab unless another is asked for */
async function mount($: any, surface: string, tab = 'tracks', id = PANE_ID, props = PANE) {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface, component: 'Pane', requestId: id, props })
  if (tab) await pressAgain(ui, 'tab-' + tab)
  return ui
}

/* In WS-11: TR-3 held here, TR-5 held by another session, TR-6 waiting, TR-8 parked, TR-7 done;
   TR-4 parked, so on the shelf of another workstream. */
function shelfWorld(on: any) {
  const w = world(on)
  w.questions = []
  const t = (id: string, name: string, state: string, more: any = {}) => ({ id, key: 'trk' + id.slice(3) + 'abcd', name, state, workstream: 'WS-11',
    text: '0 running, 1 ready, 2 to go', tasks: [], now: [], handoffs: [], ...more })
  w.tracks.push(
    t('TR-5', 'other line', 'active', { session: 'sess-2' }),
    t('TR-6', 'next line', 'waiting', { handoffs: [{ id: 'TR-6.1', status: 'waiting', focus: 'write the tests' }] }),
    t('TR-7', 'finished', 'done'),
    t('TR-8', 'side line', 'parked', { parkReason: 'after the merge' }),
  )
  w.shelf.push(
    { track: 'TR-6', handoff: 'TR-6.1', name: 'next line', state: 'waiting', workstream: 'WS-11', age: '1h', focus: 'write the tests', resume: '/askerdo resume TR-6' },
    { track: 'TR-8', handoff: null, name: 'side line', state: 'parked', workstream: 'WS-11', age: '', parkReason: 'after the merge', noHandoff: true, resume: '/askerdo resume TR-8' },
  )
  return w
}

/* the held card and the tiles, in the order drawn */
const trackKeys = async (ui: any) => (await ui.findAll({ type: 'Box' })).map((b: any) => String(b.key)).filter((k: string) => /^trk-(held|tile)-/.test(k))
const textOf = async (ui: any, key: string) => plain((await ui.find({ key }))?.text)

describe('the AskerDo pane', () => {
  /* a hooks worker respawn starts a fresh copy with its memory gone; a copy before it ran
     this session, so the first draw reads the local server's band and draws it, never the loading line;
     the file's first case, so it takes the cold load */
  test('after a respawn the pane draws the local band at once, never the loading line; a draw that throws keeps its last drawing', COLD_START, async ($: any, on: any) => {
    const w = world(on)
    w.questions = [{ id: 'Q106', name: 'store shape', ask: 'One file or many?', blocking: true, track: 'TR-3', subscribers: ['other'], pick: 'b',
      options: [{ type: 'a', option: 'one file' }, { type: 'b', option: 'many files' }] }]
    /* a snapshot whose shape does not apply is dropped and written over, and the pane draws */
    on('state.get', ($: any, e: any, next: any) => (e.key === 'snapshot' ? { value: { value: { v: 1, starts: 1, view: { tab: 'home', unfolded: 5 } }, version: 1 } } : next(e)))
    let snaps = 0
    on('state.set', ($: any, e: any, next: any) => { if (e.key === 'snapshot') snaps++; return next(e) })
    /* the load the start kicks waits on the clock; the pane draws before it runs */
    await $.session.start({ cwd: w.cwd, surface: null, isInteractive: false })
    const ui = await mount($, 'terminal', '')
    /* the band's loading lines; Home's activity is its own read, which lands at the gate */
    expect(await ui.find({ text: /Reading the (tracks|questions)/ })).toBeUndefined()
    await pressAgain(ui, 'tab-questions')
    expect(await ui.find({ key: 'qcard-Q106' })).toBeDefined()
    await w.clock.settle()
    expect(snaps).toBeGreaterThan(0)
    /* a press's ring row names the surface its own redraw drew first and the writes the mod asked there */
    await pressAgain(ui, 'tab-home')
    const sentFrom = w.reads.length
    w.marker += '+'
    await w.clock.settle()
    const tab = w.reads.slice(sentFrom).map((r: any) => decodeURIComponent(String(r.url)))
      .flatMap((u: string) => { const m = /[?&]rings=([^&]*)/.exec(u); try { return m ? JSON.parse(m[1]) : [] } catch { return [] } })
      .find((r: any) => r && r.c === 'tab' && r.k === 'questions')
    expect([tab && tab.f, tab && tab.a && tab.a.pane > 0, tab && !!tab.d.pane]).toEqual(['pane', true, true])
    /* the press's own time and the pane's first ask, at or before its first draw */
    expect([tab && tab.z > 0, tab && tab.q && tab.q.pane >= 0 && tab.q.pane <= tab.d.pane[2]]).toEqual([true, true])
    /* the pane's drawn size in characters and the tab it drew */
    expect([tab && tab.d.pane[6] > 1000, tab && tab.v]).toEqual([true, 'questions'])
    /* the case below finds Questions as the tab left open */
    await pressAgain(ui, 'tab-questions')
    await w.clock.settle()
    await ui.unmount()
    /* a pane draw that throws (the fault knob names the site) keeps the last good drawing
       (Questions), is logged, and rides the next band read */
    const before = w.reads.length
    w.env.ASKERDO_DRAW_FAULT = 'pane terminal'
    w.change()
    await w.clock.advance(2000)
    await w.clock.settle()
    const again = await mount($, 'terminal', 'home')
    expect(await again.find({ key: 'qcard-Q106' })).toBeDefined()
    expect(w.debugLogs.some((l: string) => l.includes('a draw threw, pane terminal'))).toBe(true)
    await again.unmount()
    /* a band model whose questions are not a list draws the band's count row, which says it could not read them */
    delete w.env.ASKERDO_DRAW_FAULT
    w.near = (s: string, p: string, l = '') => { const b = w.bandOf(s, p, l); return { ...b, model: { ...b.model, questions: 5 } } }
    w.change()
    await w.clock.advance(2000)
    await w.clock.settle()
    const band = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 12, bodyColumns: 100, scroll: { offset: 0, bodyRows: 11 }, view: {} } })
    expect(!!(await band.find({ key: 'count-unread' }))).toBe(true)
    await band.unmount()
    w.near = (s: string, p: string, l = '') => w.bandOf(s, p, l)
    w.marker += '+'
    w.change()
    await w.clock.advance(15000)
    await w.clock.settle()
    const reads = w.reads.slice(before).map((r: any) => decodeURIComponent(String(r.url))).filter((u: string) => u.includes('/local/band?'))
    /* the fault rows leave on their own flush, never paced by band reads */
    const flushedRows = () => w.fetches.filter((f: any) => String(f.url).endsWith('/local/faults')).map((f: any) => f.body.faults || [])
    const sentFaults = [...reads.filter((u: string) => u.includes('faults=')), ...flushedRows().flat()]
    expect(sentFaults.filter((t: string) => t.includes('pane terminal')).length).toBe(1)
    expect(sentFaults.some((t: string) => t.includes('band model'))).toBe(true)
    /* a burst of 80 faults at once leaves in one flush with none lost; the kit raises no ui.fault on call,
       so 80 replies' draws throw, each its own site in the same book the app's faults go to; each drew once
       first, so a throw keeps that drawing */
    const burstReply = (i: number, text: string) => $.ui.render({ surface: 'terminal', component: 'AssistantMessage', requestId: 'burst-' + i, props: { text: text + i, isFirstOfReply: true } })
    for (let i = 0; i < 80; i++) await burstReply(i, 'burst ')
    w.env.ASKERDO_DRAW_FAULT = 'reply'
    w.change()
    await w.clock.advance(2000)
    await w.clock.settle()
    const flushesBefore = flushedRows().length
    const readsBefore = w.reads.length
    for (let i = 0; i < 80; i++) await burstReply(i, 'burst again ')
    await w.clock.advance(1000)
    await w.clock.settle()
    delete w.env.ASKERDO_DRAW_FAULT
    w.change()
    const burstFlushes = flushedRows().slice(flushesBefore)
    expect(burstFlushes.length).toBe(1)
    expect(new Set((burstFlushes[0] || []).map((t: string) => (/burst-\d+/.exec(t) || [''])[0]).filter(Boolean)).size).toBe(80)
    expect(w.reads.slice(readsBefore).some((r: any) => String(r.url).includes('faults='))).toBe(false)
  })

  /* a lag tick that ran late rides the band read beside the ring rows; a block past a second
     also names what the thread entered before it, so the wait is the 250 ms tick plus 1 s, no less;
     its own case; each says whether the worker's own beat ran in the hold (idle: the host
     held the tick) or not (busy), what ran at the due time and the due time; real holds, past the 5 s limit */

  /* a hold in one of the mod's named bodies says which ran at the due time; three real
     1.3 s holds plus the kit's work, 9 to 11 s in a full run, so it takes the long limit */

  /* the band's copy on Home; this project's activity on a tab of its own, newest first by day;
     words in the filter widen it to every project's lines */
  test('Home holds the band\'s copy and the Activity tab this project\'s activity; the filter widens it; the tabs redraw in place', COLD_START, async ($: any, on: any) => {
    const w = shelfWorld(on)
    let paneAsks = 0
    on('state.set', ($: any, e: any, next: any) => { if (e.key === 'drawn' && e.id === 'pane') paneAsks++; return next(e) })
    let ag = 0
    on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'ag-' + ++ag }))
    on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
    const ask = 'One file or many?'
    w.questions = [{ id: 'Q106', key: 'kq106ab', boardUrl: 'http://192.0.2.7:17480/r/kq106ab', name: 'store shape', ask, gist: ['**Seen** two writers at once', '**Built** one file each'].join(String.fromCharCode(10)), blocking: true, track: 'TR-3', subscribers: ['other'], pick: 'b',
      options: [{ type: 'a', option: 'one file' }, { type: 'b', option: 'many files' }] }]
    w.calls = [{ kind: 'look', record: 'k5', id: 'T-5', text: 'T-5 landed', presses: [{ label: 'Close', verb: 'editRecord', input: {} }] }]
    /* the store stamps local time, as the console reads it */
    const two = (n: number) => String(n).padStart(2, '0')
    const at = (h: number) => {
      const d = new Date(Date.now() - h * 3600000)
      return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + 'T' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':00'
    }
    /* a name past the pane's edge ends at a word with an ellipsis */
    const long = 'the pane ' + 'longword '.repeat(20)
    /* the local server's browser root: the pane's links go through its sign-in paths, which
       the desktop links as plain localhost */
    w.boardUrl = 'http://askerdo.localhost:7777/' + 'a'.repeat(32) + '/'
    /* the board on the LAN mints plain http pages, which the desktop does not open */
    const lan = 'http://192.0.2.7:17480/r/'
    w.feed = [
      { ts: at(0), kind: 'task', verb: 'update', id: 'T-54', key: 'k54abcde', name: long, project: 'C:/src/proj', ws: 'WS-11', changes: { status: ['open', 'in_progress'] }, href: lan + 'k54abcde' },
      { ts: at(0), kind: 'question', verb: 'create', id: 'Q106', name: 'store shape', project: 'C:/src/proj', ws: 'WS-11', href: lan + 'Q106' },
      { ts: at(1), kind: 'plan', verb: 'create', id: 'P-9', name: 'elsewhere', project: 'C:/src/other' },
      { ts: at(30), kind: 'question', verb: 'answer', id: 'Q48', name: 'one pane', project: 'C:/src/proj', ws: 'WS-11', href: lan + 'Q48' },
    ]
    /* a snoozed question too, which Home leaves to the Questions tab with the open one */
    w.near = (s: string, p: string, l: string) => ({ ...w.bandOf(s, p, l), graph: null, asleep: [{ id: 'Q110', name: 'nap one', wake: 'until Nov 20' }] })
    await start($, w)
    const kept: Record<string, number> = {}
    for (const surface of SURFACES) {
      const ui = await mount($, surface, 'home')
      /* Home draws no question: no row, count, mark or snoozed one; the board's call and the status row stay */
      const copyText = JSON.stringify(await ui.find({ key: 'home-band' }))
      expect([await ui.find({ key: 'name-Q106' }), await ui.find({ key: 'status-mark' }), ['Q106', 'store shape', 'Q110', 'nap one'].filter((s) => copyText.includes(s)),
        copyText.includes('landed')]).toEqual([undefined, undefined, [], true])
      /* the desktop's drawn header carries the status row, the shelf on its Tracks tab */
      expect([!!(await ui.find({ key: 'status-shelf-open' })), !!(await ui.find({ key: 'pane-head' }))]).toEqual([surface === 'terminal', surface === 'desktop'])
      expect(await ui.find({ key: 'askerdo-open' })).toBeUndefined()
      /* Home draws no Activity; its foot keeps the Guide line */
      expect([await ui.find({ key: 'feed' }), await ui.find({ key: 'feed-filter' }), (await ui.find({ key: 'home-guide' })) !== undefined]).toEqual([undefined, undefined, true])
      await pressAgain(ui, 'tab-activity')
      await w.clock.settle()
      expect(plain((await ui.find({ key: 'feed' }))!.text)).toMatch(/Today[\s\S]*T-54[\s\S]*now in progress/)
      expect((await ui.find({ key: 'feed' }))!.text).not.toContain('P-9')
      expect(plain((await ui.find({ key: 'feed' }))!.text)).toMatch(/the pane (longword )*longword…/)
      kept[surface] = (plain((await ui.find({ key: 'feed' }))!.text).match(/longword/g) || []).length
      /* every row's id and name open its record: a page through the local server's sign-in route,
         an open question the Questions tab at its card */
      const feedTree = JSON.stringify(await ui.find({ key: 'feed' }))
      const page = 'http://localhost:7777/' + 'a'.repeat(32) + '/r/'
      expect([page + 'k54abcde', page + 'Q48'].map((u) => feedTree.split('"href":"' + u + '"').length - 1)).toEqual([2, 2])
      expect(feedTree.includes('192.0.2.7')).toBe(false)
      const qpress = (await ui.findAll({ type: 'Button' })).map((b: any) => String(b.key)).filter((k: string) => /^f(id|name)p-.*Q106/.test(k))
      expect(qpress.length).toBe(2)
      /* a second open question drawn first, so a press that only opened the tab pins the wrong card */
      const one = w.questions
      w.questions = [{ id: 'Q105', key: 'kq105ab', name: 'log shape', ask: 'Rotate the log?', blocking: true, subscribers: ['other'], options: [{ type: 'a', option: 'daily' }] }, ...one]
      w.change()
      await w.clock.settle()
      /* the row's id and its name each open the card, through the press the row draws */
      for (const key of qpress) {
        await pressAgain(ui, 'tab-activity')
        await w.clock.settle()
        await ui.press({ key })
        await w.clock.settle()
        expect([key, (await ui.findAll({ type: 'Box' })).map((b: any) => String(b.key)).filter((k: string) => k.startsWith('qcard-'))]).toEqual([key, ['qcard-Q106']])
      }
      w.questions = one
      w.change()
      await w.clock.settle()
      await pressAgain(ui, 'tab-home')
      /* the copy draws no hover cards, call row and status row alike (the dock pane
         draws them in place) */
      /* the fold ring's lit drawing is hidden in place, never a placed card */
      const tree = await ui.find({ key: 'home-band' })
      const cards = (n: any): number => (!n || typeof n !== 'object' ? 0 : (n.props && n.props.position === 'absolute' && n.props.display === 'none' ? 1 : 0)
        + (n.children || []).flat().reduce((s: number, c: any) => s + cards(c), 0))
      expect([cards(tree), JSON.stringify(tree).includes(ask)]).toEqual([0, false])
      /* the lit drawing hangs from a Box 0 wide on the rest one, never pulled back by cells */
      const hung: any[] = []
      const walk = (n: any, up: any): void => {
        if (!n || typeof n !== 'object') return
        const kids = (n.children || []).flat()
        const hov = n.hover || (n.props && n.props.hover)
        if (hov && hov.display === 'flex' && kids.some((c: any) => c && c.type === 'Svg')) hung.push([up, n])
        kids.forEach((c: any) => walk(c, n))
      }
      walk(tree, null)
      expect([hung.length > 0, hung.every(([up, lit]) => up.props.width === 0 && !up.props.marginLeft && !lit.props.marginLeft)]).toEqual([surface === 'desktop', true])
      if (surface === 'desktop') {
        /* a call's arrow unfolds its fact card under its row, kept across the redraw */
        await pressAgain(ui, 'cunfold-look:k5@')
        expect(!!(await ui.find({ key: 'cunfolded-look:k5@' }))).toBe(true)
        await pressAgain(ui, 'cunfold-look:k5@')
      }
      /* a status row that fits the pane splits as the band's does */
      expect(!!(await ui.find({ key: 'askerdo-status-left' }))).toBe(surface === 'terminal')
      /* the local board has no picture, so where we stand draws nothing and one line says why;
         the desktop keeps the held track's two ways back, each its board page's link with nothing to draw */
      /* the desktop opens on Right now, which draws in place of the why */
      expect([!!(await textOf(ui, 'graph-why')), await ui.find({ key: 'graph-pic' })]).toEqual([surface !== 'desktop', undefined])
      for (const key of ['graph-mine', 'graph-all']) expect(/"href":"[^"]+\/r\//.test(JSON.stringify(await ui.find({ key })) || '')).toBe(surface === 'desktop')
      /* the board link follows the tab: Home and Tracks the overview, Questions this project's open set */
      const links = []
      /* a card's and a track's page on a plain-http LAN board go through the same route */
      const pages: string[] = []
      for (const tab of ['home', 'questions', 'tracks', 'settings']) {
        await pressAgain(ui, 'tab-' + tab)
        links.push(JSON.stringify(await ui.find({ key: 'pane-board' })).match(/"href":"([^"]+)"/)![1])
        if (tab === 'questions' || tab === 'tracks') pages.push((await ui.findAll({ type: 'Link' })).map((l: any) => l.props.href).join(' '))
      }
      const signed = 'http://localhost:7777/' + 'a'.repeat(32) + '/'
      /* the card's and the held track's pages (the key is trk3abcd) */
      expect(pages.map((t, i) => t.includes(signed + 'r/' + ['kq106ab', 'trk3abcd'][i]) && !t.includes('192.0.2.7'))).toEqual([true, true])
      expect(links).toEqual([signed, signed + 'needs-you?repo=' + encodeURIComponent('github.com/owner/proj'), signed, signed])
      await ui.unmount()
    }
    /* the desktop's proportional words fill more of the same columns than one cell a character */
    expect(kept.desktop > kept.terminal).toBe(true)
    expect(w.last('activity --limit 300 --places --project').args).toContain('--project')
    /* the header is drawn for each width it is given, 238 to 1400 px, a press over each tab, the board and
       each band part, inside the picture; a part's press opens its card under it and a second shuts it, its key handed over */
    for (const px of [238, 438, 900, 1400]) {
      const cols = Math.floor(px / cellPx())
      const hd = await mount($, 'desktop', 'home', PANE_ID, { ...PANE, bodyColumns: cols })
      const drawn = (await hd.find({ key: 'pane-head-drawn' }))!.children[0].props
      const presses = (await hd.findAll({ type: 'Button' })).map((b: any) => String(b.key)).filter((k: string) => /^(tab|head)-/.test(k))
      const parts = presses.filter((k: string) => k.startsWith('head-'))
      /* laid at the body's full width, past the floor of its cells, so its edge meets the rows' under it */
      expect([Math.abs(Number(/width="(\d+)"/.exec(drawn.source)![1]) - cols * cellPx()) < 1, (await hd.find({ key: 'pane-head-pic' }))!.props.width,
        presses.filter((k: string) => k.startsWith('tab-')).length, parts.length > 1, !!(await hd.find({ key: 'pane-board' }))]).toEqual([true, '100%', 6, true, true])
      /* the picture's Box holds the picture's height itself (20 px rows), scaled up to a cell wider, its loaded picture taken out or not */
      const tall = Number(/height="(\d+)"/.exec(drawn.source)![1]), kept = Number((await hd.find({ key: 'pane-head-pic' }))!.props.minHeight) * 20
      expect(kept >= tall && kept <= tall * (1 + 1.01 / cols) + 1).toBe(true)
      const part = parts.find((k: string) => k !== 'head-mark')!
      await pressAgain(hd, part)
      expect([!!(await hd.find({ key: part + '~' })), !!(await hd.find({ key: 'head-card-' + part.slice(5) }))]).toEqual([true, true])
      await pressAgain(hd, part)
      expect(await hd.find({ key: 'head-card-' + part.slice(5) })).toBeUndefined()
      await hd.unmount()
    }
    /* the track's press opens its card where its progress squares draw beside it; once the track goes its card
       shuts, and taken again it stays shut until pressed */
    const was = w.tracks[0].session
    const away = async () => { delete w.tracks[0].session; w.change(); await w.clock.advance(1000); await w.clock.settle() }
    const retake = async () => {
      w.tracks[0].state = 'waiting'
      await $.command.run({ command: 'askerdo', args: 'resume TR-3' })
      w.change()
      await w.clock.advance(1000)
      await w.clock.settle()
    }
    Object.assign(w.tracks[0], { done: 3, total: 7 })
    w.change()
    await w.clock.advance(1000)
    await w.clock.settle()
    const hd = await mount($, 'desktop', 'home', PANE_ID, { ...PANE, bodyColumns: Math.floor(438 / cellPx()) })
    const heads = (await hd.findAll({ type: 'Button' })).map((b: any) => String(b.key))
    expect([heads.filter((k: string) => k === 'head-thread').length, /<circle [^>]*hf-green/.test((await hd.find({ key: 'pane-head-drawn' }))!.children[0].props.source)]).toEqual([1, true])
    await pressAgain(hd, 'head-thread')
    expect(!!(await hd.find({ key: 'head-card-thread' }))).toBe(true)
    await away()
    const gone = !(await hd.find({ key: 'head-card-thread' }))
    await retake()
    expect(w.tracks[0].session).toBe(was)
    /* its key stays handed over */
    const back = (await hd.findAll({ type: 'Button' })).some((b: any) => /^head-thread~?$/.test(String(b.key)))
    expect([gone, back, await hd.find({ key: 'head-card-thread' })]).toEqual([true, true, undefined])
    await hd.unmount()
    const ui = await mount($, 'desktop', 'activity')
    /* a board change whose Activity read lands past the gather draws the tab once, with what it read */
    const routed = w.serverBy['/local/cli']
    w.serverBy['/local/cli'] = async (e: any) => { if (JSON.parse(e.init.body).argv[0] === 'activity') await w.clock.sleep(400); return routed(e) }
    await w.clock.advance(2000)
    await w.clock.settle()
    paneAsks = 0
    w.calls = []
    w.feed.unshift({ ts: at(0), kind: 'task', verb: 'update', id: 'T-60', key: 'k60abcde', name: 'late line', project: 'C:/src/proj', ws: 'WS-11' })
    w.marker += '+'
    for (let i = 0; i < 6; i++) { await w.clock.advance(500); await w.clock.settle() }
    expect([paneAsks, (await ui.find({ key: 'feed' }))!.text.includes('late line')]).toEqual([1, true])
    w.serverBy['/local/cli'] = routed
    /* on Home, agents starting, calling and ending while a slow check runs fold into the next gate, one check a gate */
    await pressAgain(ui, 'tab-home')
    await w.clock.settle()
    const burst = async () => {
      await $.agent.spawn({ description: 'Lane ' + (ag + 1), prompt: 'Go.', tool_use_id: 'tu-' + (ag + 1), background: true })
      await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'ag-' + ag })
    }
    await burst()
    w.panesWait = 1500
    const asked = w.panesAsked
    await w.clock.advance(1000)
    for (let i = 0; i < 2; i++) { await burst(); await w.clock.advance(600) }
    await w.clock.settle()
    const during = w.panesAsked - asked
    await w.clock.advance(400)
    await w.clock.settle()
    expect([during, w.panesAsked - asked]).toEqual([1, 1])
    w.panesWait = 0
    for (let i = 0; i < 4; i++) { await w.clock.advance(500); await w.clock.settle() }
    await pressAgain(ui, 'tab-activity')
    await w.clock.settle()
    await ui.input({ key: 'feed-filter', text: 'plan', kind: 'change' })
    await w.clock.settle()
    expect((await ui.find({ key: 'feed' }))!.text).toContain('P-9')
    expect(w.last('activity --limit 300').args).not.toContain('--project')
    await pressAgain(ui, 'tab-tracks')
    expect(await ui.find({ key: 'tracks-counts' })).toBeDefined()
    await ui.unmount()
  })

  /* the held track's lines by default, the switch the whole workstream; a press
     selects and fills the strip, the second opens; the picture fits the width the pane reports */

  /* a claimed spare starts in the spare's folder with the held track's rows; no line is read there,
     and the project's own line shows once the session is moved */

  /* after the claim moves the root, a command and a band load before any turn read and write nothing by the spare's folder */

  /* the session's font read failed for the first time since one worked: Home says so; a read that worked says nothing */

  /* System draws in the OS's face, which is Segoe UI only on some PCs: a Box holding a picture's room never passes the picture
     where the cell is wider (Microsoft YaHei UI's 8.203 px), or the press lit around it sits off its mark */

  /* the folder and branch in the pane's title, and on the AskerDo button's card;
     the folder's name with its parent in brackets, fitted to the pane's width */

  /* the Settings tab draws the settings verb's rows under its sub-tabs; the chip's
     picker picks the layer and a save sends settings set there; both surfaces in one case, so a loaded CPU
     takes it past 5 s */
  test('the Settings tab lists the rows from settings --json, and a save sends settings set at the layer picked', HEAVY, async ($: any, on: any) => {
    const w = shelfWorld(on)
    const place = (level: string, record: string, scope: string, more: any = {}) => ({ level, record, scope, reaches: 'whom it reaches', profiles: [], profile: null, ...more })
    const copy = (label: string) => ({ label, line: label + ' in one plain line.', changes: 'What it changes.', takes: 'Within seconds.' })
    const rows = [
      { key: 'main.window', tab: 'sessions', ...copy('Handoff window'), kind: 'percent', min: 1, max: 99, builtIn: 30, value: 25, layer: 'track', record: 'TR-3', profile: 'settings-tr-3',
        scope: 'this track only', editable: true, changed: true, overridden: [], example: { kind: 'at', text: 'At 25%.' },
        places: [place('default', 'default', 'everywhere', { profiles: ['solo'], profile: 'solo', value: 30, overridden: [{ level: 'track', count: 1 }] }),
          place('track', 'TR-3', 'this track only', { profiles: ['settings-tr-3'], profile: 'settings-tr-3', value: 25, overridden: [] })] },
      { key: 'contract.weather', tab: 'replies', ...copy('Weather icon'), kind: 'bool', builtIn: true, value: true, layer: 'built-in', record: null, profile: null, scope: 'built-in',
        editable: true, changed: false, overridden: [], example: { kind: 'pair', a: ['Off', 'no icon'], b: ['On', 'an icon'] }, places: [place('default', 'default', 'everywhere')] },
      { key: 'session.name', tab: 'sessions', ...copy('Session name'), kind: 'text', max: 120, builtIn: '', value: '', layer: 'built-in', record: null, profile: null, scope: 'built-in',
        editable: true, changed: false, overridden: [], legend: [{ token: '{track}', words: 'the track' }, { token: '{leg}', words: 'the leg' }], example: { kind: 'text', text: 'A name.' },
        places: [place('default', 'default', 'everywhere')] },
    ]
    const tabs = [['replies', 'Replies'], ['sessions', 'Sessions'], ['agents', 'Agents'], ['tests', 'Tests'], ['rules', 'Rules'], ['pc', 'This PC']]
      .map(([tab, name]) => ({ tab, name, summary: name + ' in one sentence.', changed: rows.filter((r) => r.tab === tab && r.changed).length }))
    const fake = w.cli
    /* a minted link lives 20 s here; its rows a 21-module code */
    const qr = Array.from({ length: 21 }, (_, y) => Array.from({ length: 21 }, (_, x) => ((x * y + x) % 3 ? '0' : '1')).join(''))
    w.cli = (args: string[], stdin?: string, env?: any) => {
      if (args[0] === 'login') return { exitCode: 0, stdout: JSON.stringify({ url: 'http://board.lan:17481/login/once', expires: new Date(Date.now() + 20000).toISOString(), qr }) + '\n', stderr: '' }
      if (args[0] !== 'settings') return fake(args, stdin, env)
      if (args[1] === 'set' && args[3] === '120') return { exitCode: 1, stdout: '', stderr: 'AskerDo: main.window takes 1 to 99\n' }
      if (args[1] === 'set') return { exitCode: 0, stdout: JSON.stringify({ key: args[2], value: 20, profile: 'solo', created: false, added: false, reaches: [] }) + '\n', stderr: '' }
      if (args[1] === 'rule' && args[3] === 'taken') return { exitCode: 1, stdout: '', stderr: 'AskerDo: taken is a built-in line\n' }
      if (args[1] === 'rule') return { exitCode: 0, stdout: JSON.stringify({ profile: 'solo', op: args[2], slug: args[3] }) + '\n', stderr: '' }
      return { exitCode: 0, stdout: JSON.stringify({ record: 'TR-3', board: true, rows, tabs, lists: [], held: [], home: 'solo', drops: ['naming'] }) + '\n', stderr: '' }
    }
    await start($, w)
    /* a field is keyed afresh when it resets, so it is found by the start of its key */
    const field = async (ui: any, key: string) => (await ui.findAll({ type: 'Input' })).find((n: any) => String(n.key).startsWith(key))
    const type = async (ui: any, key: string, text: string) => ui.input({ key: (await field(ui, key)).key, text, kind: 'change' })
    for (const surface of SURFACES) {
      const ui = await mount($, surface, 'settings')
      await w.clock.settle()
      expect(w.last('settings --json').args).toContain('--track')
      /* the tab's view outlives a mount, as it outlives a redraw */
      await pressAgain(ui, 'set-sub-replies')
      expect((await ui.find({ key: 'set-tab-replies' }))!.text).toContain('Weather icon')
      /* a setting's fold opens on the ring (the terminal's arrow); its choice tiles take widths from bodyColumns, never 0 */
      await pressAgain(ui, 'set-more-contract.weather')
      const tiles = (await ui.findAll({ type: 'Box' })).filter((b: any) => /^set-ex-contract\.weather-/.test(String(b.key))).map((b: any) => b.props.width)
      expect([tiles.length, tiles.every((n: number) => n > 0), tiles.reduce((a: number, n: number) => a + n + 1, 0) <= PANE.bodyColumns]).toEqual([2, true, true])
      if (surface === 'desktop') expect((await ui.findAll({ type: 'Svg' })).some((n: any) => n.props.alt === 'Open: press to shut')).toBe(true)
      await pressAgain(ui, 'set-more-contract.weather')
      await pressAgain(ui, 'set-sub-sessions')
      expect((await ui.find({ key: 'set-row-main.window' }))!.text).toContain('Handoff window')
      /* a held track the session took in an earlier run names its leg from the track's newest handoff, never "?" */
      const named = (await ui.find({ key: 'set-name-session.name' }))!.text
      expect([/TR-\W?3\.2/.test(named), named.includes('?')]).toEqual([true, false])
      await pressAgain(ui, 'set-chip-main.window')
      expect((await ui.find({ key: 'set-pick-main.window' }))!.text).toContain('overridden on 1 track')
      await pressAgain(ui, 'set-at-main.window-default')
      await type(ui, 'set-in-main.window', '20')
      await pressAgain(ui, 'set-save-main.window')
      await w.clock.settle()
      const set = w.last('settings set').args
      expect([set.slice(0, 4), set.slice(set.indexOf('--at'), set.indexOf('--at') + 2)]).toEqual([['settings', 'set', 'main.window', '20'], ['--at', 'default']])
      expect((await ui.find({ key: 'set-note-main.window' }))!.text).toContain('solo')
      /* a refused save puts the field back to the stored value and keeps the refusal under it */
      const was = (await field(ui, 'set-in-main.window')).key
      await type(ui, 'set-in-main.window', '120')
      await pressAgain(ui, 'set-save-main.window')
      await w.clock.settle()
      const back = await field(ui, 'set-in-main.window')
      expect([back.props.value, back.key !== was, (await ui.find({ key: 'set-note-main.window' }))!.text.includes('1 to 99')]).toEqual(['25', true, true])
      /* a rule add empties the form, its fields drawn afresh; a refused one keeps the words typed */
      await pressAgain(ui, 'set-sub-rules')
      const add = async (slug: string) => {
        const before = (await field(ui, 'set-line-text')).key
        await type(ui, 'set-line-slug', slug)
        await type(ui, 'set-line-text', 'A line of ' + slug + '.')
        await pressAgain(ui, 'set-line-add')
        await w.clock.settle()
        const text = await field(ui, 'set-line-text')
        return [(await field(ui, 'set-line-slug')).props.value, text.props.value, text.key !== before]
      }
      expect(await add('mine')).toEqual(['', '', true])
      expect(w.last('settings rule').args.slice(0, 4)).toEqual(['settings', 'rule', 'add', 'mine'])
      expect(await add('taken')).toEqual(['taken', 'A line of taken.', false])
      /* a line home dropped is listed with Bring back, which clears the drop on home */
      expect((await ui.find({ key: 'set-drow-naming' }))!.text).toContain('naming')
      await pressAgain(ui, 'set-back-naming')
      await w.clock.settle()
      const bring = w.last('settings rule').args
      expect([bring.slice(0, 4), bring[bring.indexOf('--profile') + 1]]).toEqual([['settings', 'rule', 'clear', 'naming'], 'solo'])
      /* This PC's phone row mints through login --qr and draws the code (the desktop an Svg with its
         quiet zone, the terminal the link) until the link expires, then the press again */
      await pressAgain(ui, 'set-sub-pc')
      await pressAgain(ui, 'set-phone')
      await w.clock.settle()
      expect(w.last('login').args.slice(0, 3)).toEqual(['login', '--qr', '--json'])
      const code = async () => (await ui.findAll({ type: 'Svg' })).find((n: any) => String(n.props.alt).startsWith('QR code'))
      if (surface === 'desktop') expect((await code())!.props.source).toContain('viewBox="0 0 29 29"')
      else expect((await ui.find({ key: 'set-phone-url' }))!.text).toContain('/login/once')
      /* at the narrowest pane under the System font (31 cells of 7.547 px) a sign-in code stays inside its card */
      expect(qrPicture(Array(37).fill('1'.repeat(37)), 31).width).toBeLessThanOrEqual((31 - 3) * CELL_NARROW)
      expect((await ui.find({ key: 'set-row-phone' }))!.text).toContain('once, until')
      await w.clock.advance(21000)
      await w.clock.settle()
      await w.clock.advance(1000)
      await w.clock.settle()
      expect([!!(await code()), !!(await ui.find({ key: 'set-phone-url' })), !!((await ui.find({ key: 'set-phone' })) || (await ui.find({ key: 'set-phone~' })))]).toEqual([false, false, true])
      await pressAgain(ui, 'set-sub-sessions')
      await ui.unmount()
    }
  })

  /* the Guide tab lists the README, then the guide pages in the order the README
     links them, each linking to the page on GitHub at the installed version's tag */

  /* a page marked public only after the installed release has no link to a missing page: its path and its sections as words */

  /* the bottom line, this session's track as a card, the
     tracks to pick up, the one another session runs, the parked under a fold naming them, shut
     with nothing saved */
  test('the Tracks tab draws the bottom line, the held card, the tiles by section and the parked fold', async ($: any, on: any) => {
    const w = shelfWorld(on)
    /* the user's hold on the held track, which the board's view sends */
    w.decisions = [{ id: 'K-9', labels: ['hold'], tracks: ['TR-3'], created: '2026-11-01T00:00:00Z' }]
    await start($, w)
    for (const surface of SURFACES) {
      const ui = await mount($, surface)
      expect(await textOf(ui, 'tracks-lead')).toContain('mod core')
      expect(await textOf(ui, 'trk-held-TR-3')).toContain('on hold')
      /* the closed one nowhere, the parked ones in the fold */
      expect(await trackKeys(ui)).toEqual(['trk-held-TR-3', 'trk-tile-TR-6', 'trk-tile-TR-5'])
      expect(await textOf(ui, 'parked-names')).toMatch(/parked line.*side line/)
      /* one session holds one track: a waiting one is copied for a new session; another's live one has no press */
      expect((await ui.find({ key: 'trk-press-TR-6' }))?.props.label).toMatch(/^Copy resume/)
      expect([await ui.find({ key: 'trk-press-TR-5' }), await ui.find({ key: 'trk-press-TR-3' })]).toEqual([undefined, undefined])
      expect(await textOf(ui, 'trk-tile-TR-6')).toContain('write the tests')
      expect(await ui.find({ key: 'sect-count-elsewhere' })).toBeDefined()
      await pressAgain(ui, 'parked-fold')
      expect(await trackKeys(ui)).toEqual(['trk-held-TR-3', 'trk-tile-TR-6', 'trk-tile-TR-5', 'trk-tile-TR-4', 'trk-tile-TR-8'])
      await pressAgain(ui, 'parked-fold')
      expect(await ui.find({ key: 'trk-tile-TR-8' })).toBeUndefined()
      await ui.unmount()
    }
    /* a held track of 112 tasks in the narrowest pane: the bar, its 20 px lead and their
       one-cell gap fit inside the card's border and padding */
    w.tracks.find((t: any) => t.id === 'TR-3').tasks = Array.from({ length: 53 }, (_, i) => 'T-' + (100 + i))
    w.tracks.find((t: any) => t.id === 'TR-3').name = 'mod core and the sweep fixes'
    w.boardUrl = 'http://askerdo.localhost:7777/' + 'a'.repeat(32) + '/'
    w.near = (s: string, p: string, l: string) => {
      const b = w.bandOf(s, p, l)
      return { ...b, graph: { ...b.graph, view: { ...b.graph.view, tracks: b.graph.view.tracks.map((t: any) => (t.id === 'TR-3' || t.id === 'TR-6' ? { ...t, done: 59, total: 112 } : t)) } } }
    }
    w.change()
    await w.clock.advance(2000)
    await w.clock.settle()
    const cols = 24
    const narrow = await mount($, 'desktop', 'tracks', PANE_ID, { ...PANE, bodyColumns: cols })
    /* the tiles' bars too, by the same measure */
    const bars = (await narrow.findAll({ type: 'Svg' })).filter((s: any) => String(s.props.alt).startsWith('One cell per task'))
    expect(bars.length).toBeGreaterThan(1)
    for (const bar of bars) expect(bar.props.width + 20 + 8.453).toBeLessThanOrEqual((cols - 4) * 8.453)
    /* a heading wider than the row wraps with its count after the last word, in a box that gives way before the ring */
    const otherTitle = await narrow.find({ key: 'sect-head-elsewhere-title' })
    expect([/session\s+1$/.test(otherTitle!.text), otherTitle!.props.flexShrink, await narrow.find({ key: 'sect-count-elsewhere' })]).toEqual([true, 1, undefined])
    /* the counts line in rows fitted from the columns, each row inside them, no count split across two */
    const countRows = (await narrow.findAll({ type: 'Box' })).filter((b: any) => /^tracks-counts-\d+$/.test(String(b.key)))
    expect(countRows.length).toBeGreaterThan(1)
    for (const r of countRows) expect([paneCells(String(r.text)) <= cols, /^\d+ \D+( · \d+ \D+)*$/.test(String(r.text).trim())]).toEqual([true, true])
    /* the heading too, its full stop never a row alone, the name still its track's page */
    const leadRows = (await narrow.findAll({ type: 'Box' })).filter((b: any) => /^tracks-lead-\d+$/.test(String(b.key)))
    expect(leadRows.length).toBeGreaterThan(1)
    /* a row's words are its semibold runs, a link's href and press label aside */
    const runs = (n: any): string[] => (n && n.type === 'Text' && n.props?.weight === 'semibold' ? [String(n.text ?? (n.children || []).join(''))]
      : (n?.children || []).flatMap((c: any) => (typeof c === 'object' ? runs(c) : [])))
    const words = (r: any) => runs(r).join(' ')
    expect(leadRows.map(words).join(' ')).toContain('sweep fixes')
    for (const r of leadRows) expect([paneCells(words(r), 600) <= cols, words(r) === '.']).toEqual([true, false])
    expect(leadRows.some((r: any) => JSON.stringify(r).includes('"href"'))).toBe(true)
    /* beside a link the gap is a space in the words, never a cell's margin (2.8 spaces wide) */
    expect(leadRows.some((r: any) => /"margin(Left|Right)":1\b/.test(JSON.stringify(r)))).toBe(false)
    await narrow.unmount()
  })

  /* the copy press puts the command on the pressed surface's clipboard and says so; one
     that does not take gives the command to type (the one failure the user would hit) */

  /* the agent whose run the board holds on a task shows who runs it in the held card's running rows */
  /* each row says the board's word with who, where and since */

  test('holding none, Resume here does what /askerdo resume TR-n does and takes the track', async ($: any, on: any) => {
    const w = shelfWorld(on)
    delete w.tracks[0].session
    w.tracks[0].state = 'waiting'
    await start($, w)
    const ui = await mount($, 'desktop')
    expect((await ui.find({ key: 'trk-press-TR-6' }))?.props.variant).toBe('primary')
    await pressAgain(ui, 'trk-press-TR-6')
    expect(w.last('resume').args).toEqual(['resume', 'TR-6', '--session', 'sess-1', '--json'])
    /* Resume is the user's own act, so an idle session starts one turn carrying the kickoff */
    expect(w.prompts.at(-1)).toContain('Kickoff for TR-6.1')
    expect(w.markers().at(-1)).toBe('sess-1')
    await w.clock.settle()
    expect([!!(await ui.find({ key: 'trk-held-TR-6' })), await ui.find({ key: 'trk-press-TR-6' })]).toEqual([true, undefined])
    await ui.unmount()
  })
})

describe('the AskUserQuestion redraw', () => {
  const QUESTIONS = [{
    question: 'Which store shape?', header: 'Store', multiSelect: false,
    options: [
      { label: 'One file', description: 'Gets you: a simple layout. Costs you: merge churn.' },
      { label: 'Many files (Recommended)', description: 'Isolation per record. **Pros:** no churn; **Cons:** more files to scan', preview: 'tree' },
      { label: 'Keep as is', description: 'Nothing changes for now.' },
    ],
  }]

  test('rewritten props reach the engine\'s own dialog, never a tree, its options the card\'s cells', async ($: any, on: any) => {
    const w = world(on)
    await start($, w)
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'AskUserQuestion', props: { tool: 'AskUserQuestion', questions: QUESTIONS } })
    /* the engine's own dialog drew, handed the mod's props: a tree would never reach it */
    expect(w.dialogs.length).toBe(1)
    const [q] = w.dialogs[0].questions
    expect(q.question).toBe('Which store shape?')
    /* each label the letter, the star on the recommended one, the title */
    expect(q.options[0].label).toMatch(/^a .*One file/)
    expect(q.options[0].label).not.toContain('\u2605')
    expect(q.options[1].label).toMatch(/^b \u2605 Many files/)
    expect(q.options[1].label).not.toContain('Recommended')
    expect(q.options[2].label).toMatch(/^c .*Keep as is/)
    expect(q.options[0].description).toContain('Catch: merge churn')
    expect(q.options[1].description).toContain('What happens: no churn')
    expect(q.options[1].preview).toBe('tree')
    expect(q.options[2].description).toBe(QUESTIONS[0].options[2].description)
    await ui.unmount()
  })

  })
