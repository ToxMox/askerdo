/* The first telling drawn by the mod, the mod's contract section and the board
 * kept out of an unengaged session
 * under `claude plugin test`, both surfaces. */
import { describe, expect, test } from 'claude-code/testing'
import { COLD_START, pressRow, start, twiceAtMost, world } from './world.ts'
import { GLYPHS } from '../../../lib/mod-core.mjs'
import { LINKED_HEAD } from '../../../lib/linked-chat.mjs'
import { PLUGIN, ASK, SURFACES, HAND, BAND, OPTIONS, CHOICE, STYLE, choice, compose, checked, replyRow, engineReply, mountReply, turnEnd, RULES } from './contract-kit.ts'

describe('the first telling', () => {
  /* the tool's row is collapsed in the transcript, so the card draws
     under the reply that asked, the turn's last text row, and the tool's row is the engine's */
  test('the card draws under the turn\'s last reply, not on the ask tool\'s row: the pane\'s card, the pick starred', COLD_START, async ($: any, on: any) => {
    const w = world(on)
    engineReply(on)
    on('ui.render', { component: 'ToolResult' }, () => ({ type: 'Box', props: { key: 'engine-row' }, children: [] }))
    await start($, w)
    await $.turn.start({ text: 'work', turnId: 't1' })
    const r = await w.call($, { tool: ASK, tool_use_id: 'tu-1', ...choice() })
    expect(r.result).toContain('Registered Q512')
    /* a reversal beside another ask of the turn keeps its marker and raises no flag */
    const second = await w.call($, { tool: ASK, tool_use_id: 'tu-2', ...choice({ name: 'back to one file', revisits: ['Q500'], reversal: 'Two machines write now.' }) })
    expect(second.deny).toBeUndefined()
    expect(second.result).toContain('Reversal of Q500')
    expect(second.result).not.toContain('Q512')
    await replyRow($, 'msg-1')
    await replyRow($, 'msg-2', 'And one more thing.')
    /* a reply on screen before its card is placed draws the card when the turn ends */
    const onScreen = await mountReply($, 'desktop', 'msg-2', 'And one more thing.')
    expect(await onScreen.find({ key: 'qhead-Q512' })).toBeUndefined()
    await turnEnd($, 't1')
    await w.clock.settle()
    /* the model's telling is passive, so the card lands at the once a second gate */
    await w.clock.advance(1000)
    await w.clock.settle()
    expect((await onScreen.find({ key: 'qmeta-Q512' }))?.text).toContain('store shape')
    await onScreen.unmount()
    for (const surface of SURFACES) {
      const ui = await mountReply($, surface, 'msg-2')
      expect(await ui.find({ key: 'engine-reply' })).toBeDefined()
      expect((await ui.find({ key: 'qmeta-Q512' }))?.text).toContain('store shape')
      expect((await ui.find({ key: 'qbecause-Q512' }))?.text).toContain('two writers at once')
      expect((await ui.find({ key: 'ogets-512a' }))?.text).toContain('simple')
      /* the pick starred; a one-way undo says so in the catch (rule 15) */
      expect((await ui.find({ key: 'otitle-512b' }))?.text).toContain('\u2605')
      expect((await ui.find({ key: 'ocatch-512b' }))?.text).toContain('one-way')
      expect(await ui.find({ key: 'ask-Q512' })).toBeDefined()
      /* no hotkeys in the transcript */
      expect((await ui.find({ key: 'pick-512a' }))?.props.hotkey).toBeUndefined()
      await ui.unmount()
      /* the earlier reply of the turn and the tool's own row keep the engine's drawing */
      const early = await mountReply($, surface, 'msg-1')
      expect(await early.find({ key: 'telling-Q512' })).toBeUndefined()
      await early.unmount()
      const row = await $.ui.mount({ plugin: PLUGIN, surface, component: 'ToolResult', requestId: 'tu-1',
        props: { tool_use_id: 'tu-1', tool: ASK, output: r.result, isErrored: false } })
      expect(await row.find({ key: 'telling-Q512' })).toBeUndefined()
      expect(await row.find({ key: 'engine-row' })).toBeDefined()
      await row.unmount()
    }
    /* the desktop keys a block by its API message id, which no hook is handed;
       the row's text finds the turn's last reply, and only that one */
    const desk = await mountReply($, 'desktop', 'msg_01Ab-t0', ' And one more thing. ', { columns: 98, rows: 40 })
    /* a choice's answers stand one under another however wide the reply is; the foot line names the session that asked, where the board link follows */
    expect(await desk.find({ key: 'qtiles-Q512' })).toBeDefined()
    expect((await desk.find({ key: 'qmeta-Q512' }))?.text).toContain('asked by this session')
    await desk.unmount()
    const deskEarly = await mountReply($, 'desktop', 'msg_01Cd-t0')
    expect(await deskEarly.find({ key: 'qhead-Q512' })).toBeUndefined()
    await deskEarly.unmount()

    /* reworded in place, Q512 keeps its id; the first card is one changed line with
       no chips, its press pins Q512 in the Questions tab, and the later reply draws the new card */
    await $.turn.start({ text: 'work', turnId: 't2' })
    const three = [...CHOICE, { type: 'c', option: 'a table', then: 'queries', catch: 'a server' }]
    const re = await w.call($, { tool: ASK, tool_use_id: 'tu-3', ...choice({ edits: 'Q512', ask: 'One file, many or a table?', options: three, pick: 'c' }) })
    expect(re.result).toContain('Q512')
    expect(w.last('question edit').args.slice(0, 3)).toEqual(['question', 'edit', 'Q512'])
    await replyRow($, 'msg-3', 'Q512 again, reworded.')
    await turnEnd($, 't2')
    await w.clock.settle()
    for (const surface of SURFACES) {
      const first = await mountReply($, surface, 'msg-2')
      expect(await first.find({ key: 'qchanged-Q512' })).toBeDefined()
      expect(await first.find({ key: 'pick-512a' })).toBeUndefined()
      await first.unmount()
      const later = await mountReply($, surface, 'msg-3', 'Q512 again, reworded.')
      expect((await later.find({ key: 'otitle-512c' }))?.text).toContain('a table')
      await later.unmount()
    }
    const first = await mountReply($, 'terminal', 'msg-2')
    await first.press({ key: 'qopen-Q512' })
    expect(w.panes.at(-1)?.focus).toBe(true)
  })

  /* an answer or a drop made off the card reaches it too */
  test('Pick answers through the CLI and marks the card answered; an answer or drop made elsewhere reaches the card at the band\'s next load', { timeoutMs: 15000 }, async ($: any, on: any) => {
    const w = world(on)
    for (const id of ['Q512', 'Q513', 'Q514']) w.questions.push({ id, name: 'store shape', blocking: true, workstream: 'WS-11', options: OPTIONS, pick: 'b' })
    engineReply(on)
    await start($, w)
    await $.turn.start({ text: 'work', turnId: 't2' })
    for (const tu of ['tu-2', 'tu-3', 'tu-4']) {
      await w.call($, { tool: ASK, tool_use_id: tu, ...choice() })
    }
    await replyRow($, 'msg-2')
    await turnEnd($, 't2')
    await w.clock.settle()
    const ui = await mountReply($, 'terminal', 'msg-2')
    expect((await ui.find({ key: 'qhead-Q512' }))?.text).toContain('Work stops')
    await ui.press({ key: 'pick-512b' })
    /* the reply's card answers through its strip too. Saving at the press, done once the write
       and its reload are in, and no surface asked more than twice */
    w.answerWait = 1000
    await ui.press({ key: 'qnow-Q512' })
    const saving = (await ui.find({ key: 'qdone-Q512' }))?.text
    await w.clock.advance(1000)
    await w.clock.settle()
    const cardDone = (await ui.find({ key: 'qdone-Q512' }))?.text
    w.answerWait = 0
    expect([saving?.includes(GLYPHS.pending), cardDone?.includes(GLYPHS.pending), cardDone?.includes('512b')]).toEqual([true, false, true])
    expect(w.last('answer').args.slice(0, 3)).toEqual(['answer', 'Q512', '--pick'])
    expect(w.last('answer').args[3]).toBe('b')
    expect(w.toasts.at(-1)).toContain('Answered Q512')
    expect((await ui.find({ key: 'qdone-Q512' }))?.text).toContain('512b')
    expect(await ui.find({ key: 'pick-512a' })).toBeUndefined()
    expect(twiceAtMost(await pressRow(w, 'answer', '512b'))).toBe(true)
    expect(await ui.find({ key: 'pick-513a' })).toBeDefined()
    /* a typed /askerdo 513a or a chat answer through the CLI, and a drop on the board */
    w.cli(['answer', 'Q513', '--pick', 'a', '--json'])
    w.cli(['drop', 'Q514', '--note', 'not needed', '--json'])
    await w.clock.advance(15000)
    await w.clock.settle()
    expect((await ui.find({ key: 'qdone-Q513' }))?.text).toContain('513a')
    expect(await ui.find({ key: 'pick-513a' })).toBeUndefined()
    expect((await ui.find({ key: 'qdone-Q514' }))?.text).toContain('Dropped')
    /* answered or ended, no head still says work waits on it */
    for (const id of ['Q512', 'Q513', 'Q514']) expect((await ui.find({ key: 'qhead-' + id }))?.text).not.toContain('Work stops')
    /* an ended card's press says its end */
    const toasted = w.toasts.length
    await ui.press({ key: 'stand-514a' })
    expect([w.toasts.length, w.toasts.at(-1).includes('Q514')]).toEqual([toasted + 1, true])
    expect(w.stored.told['tu-3'].answered).toBe('513a')
  })

  /* a reload or a resumed transcript has no memory of the ask */

  /* ANSWERLINES: the note is the board's, read for the cards drawn and kept in memory alone */
  const ANSWERED = 'msg-noted'
  const noted = (id: string, answer: string, more: any = {}) => ({ id, name: 'store shape', status: 'answered', options: OPTIONS, answer, ...more })
  const oldCard = (id: string, answered: string, more: any = {}) => ({ id, name: 'store shape', ask: 'One file or many?', options: OPTIONS, pick: 'b', answered, ...more })
  const shows = (w: any) => w.cliRuns().filter((r: any) => r.args[0] === 'show').length
  const said = async (ui: any, id: string) => (await ui.find({ key: 'qsaid-' + id }))?.text

  test('an answered card shows its saved note after a reload, then a correction and a removed note, with nothing new stored', { timeoutMs: 15000 }, async ($: any, on: any) => {
    const w = world(on, { store: { told: { 'tu-n': oldCard('Q77', '77b') }, toldAt: { [ANSWERED]: ['tu-n'] } } })
    w.answered.push(noted('Q77', '77b, many files. Why: Keep both until it lands.\n\nThen drop the old one.'))
    engineReply(on)
    await start($, w)
    const ui = await mountReply($, 'desktop', ANSWERED)
    await w.clock.advance(1500)
    await w.clock.settle()
    /* a second paragraph is part of the note */
    expect(await said(ui, 'Q77')).toBe('Your note: Keep both until it lands.\n\nThen drop the old one.')
    const reads = shows(w)
    await ui.unmount()
    const again = await mountReply($, 'terminal', ANSWERED)
    await w.clock.settle()
    expect([await said(again, 'Q77'), shows(w)]).toEqual(['Your note: Keep both until it lands.\n\nThen drop the old one.', reads])
    const correct = async (answer: string) => {
      w.answered[0].answer = answer
      w.marker += '+'
      await w.clock.advance(15000)
      await w.clock.settle()
      return [(await again.find({ key: 'qdone-Q77' }))?.text, await said(again, 'Q77')]
    }
    const earlier = '\n\nEarlier answer, given 2026-12-01T10:00:00-05:00 and replaced by the answer above on 2026-12-02T10:00:00-05:00: 77b, many files. Why: Keep both.'
    expect(await correct('77a, one file. Why: One is enough.' + earlier)).toEqual(['Answered 77a', 'Your note: One is enough.'])
    expect(await correct('77a, one file.' + earlier)).toEqual(['Answered 77a', undefined])
    expect(await correct('Neither: ask me again in May.' + earlier)).toEqual(['Answered Q77', 'Your answer: Neither: ask me again in May.'])
    expect(await correct('77b, many files. Why: Back to both.' + earlier)).toEqual(['Answered 77b', 'Your note: Back to both.'])
    /* the corrected token rides the field the record already had */
    expect([w.stored.told['tu-n'].answered, JSON.stringify(w.stored).includes('Back to both')]).toEqual(['77b', false])
    /* drawn on the card alone: no turn, no transcript row */
    expect(w.told.some((m: any) => /Back to both/.test(JSON.stringify(m)))).toBe(false)
  })

  /* the stored reply carries the whole question; the desktop draws it once, on the card */
  test('on the desktop the reply draws without the question\'s block under its card; the stored reply and the terminal keep it, and a reply without the block draws whole', async ($: any, on: any) => {
    const w = world(on)
    w.env.CLAUDE_CODE_HOST_SESSION_ID = 'local_row1'
    on('ui.render', { component: 'AssistantMessage' }, ($: any, e: any) => ({ type: 'Box', props: { key: 'engine-reply' },
      children: [{ type: 'Text', props: {}, children: [e.props.text] }] }))
    await start($, w)
    await $.turn.start({ text: 'work', turnId: 't9' })
    const asked = await w.call($, { tool: ASK, tool_use_id: 'tu-9', ...choice() })
    /* the reply pastes the block the result hands back; lines it put inside the block go with it */
    const block = String(asked.result).split('exactly, once:\n\n')[1].replace('**Why my pick:**', '- **Stakes:** a lost write\n**Why my pick:**')
    expect(block).toContain('Stakes')
    /* the block goes in the footer, under its label */
    const full = ['Body before.', '', HAND + ' **Needs you:** ' + block].join('\n')
    await replyRow($, 'msg-9', full)
    await w.clock.settle()
    /* the footer draws under the last card, the last thing in the reply, at every width */
    const order = async (ui: any) => (await ui.find({ key: 'askerdo-reply' }))!.children.map((c: any) => String(c.props.key).replace(/^telling-.*/, 'card'))
    const footer = async (ui: any) => String((await ui.find({ key: 'askerdo-reply-foot-text' }))?.props.text)
    const drawn = async (surface: string, id: string, text: string, px?: number) => {
      const ui = await mountReply($, surface, id, text, px ? { columns: Math.floor(px / 7.8), rows: 40 } : undefined)
      const r = { text: String((await ui.find({ key: 'engine-reply' }))?.text), card: !!(await ui.find({ key: 'qhead-Q512' })),
        order: surface === 'desktop' ? await order(ui) : [], footer: await footer(ui) }
      await ui.unmount()
      return r
    }
    for (const px of [238, 438, 900, 1400]) {
      const desk = await drawn('desktop', 'msg_09-t0', full, px)
      expect([desk.card, desk.order]).toEqual([true, ['engine-reply', 'card', 'askerdo-reply-foot']])
      expect([desk.text.includes('Body before.'), desk.text.includes('Needs you'), desk.text.includes('512a'), desk.text.includes('Crux'), desk.text.includes('Stakes')]).toEqual([true, false, false, false, false])
      expect([desk.footer.includes('Needs you'), /\bQ512\b/.test(desk.footer), desk.footer.includes('512a')]).toEqual([true, true, false])
    }
    expect(JSON.stringify(w.appends)).toMatch(/512b.{1,4} many files/)
    expect((await drawn('terminal', 'msg-9', full)).text).toBe(full)
    /* a reply whose block is not found: the card beside the text, whole */
    await $.turn.start({ text: 'work', turnId: 't10' })
    const cut = [] as string[]
    for (const tu of ['tu-10', 'tu-10b']) cut.push(String((await w.call($, { tool: ASK, tool_use_id: tu, ...choice() })).result).split('exactly, once:\n\n')[1])
    await replyRow($, 'msg-10', 'Pick 513a or 513b, on the card.')
    await turnEnd($, 't10')
    await w.clock.settle()
    expect((await drawn('desktop', 'msg_10-t0', 'Pick 513a or 513b, on the card.')).text).toBe('Pick 513a or 513b, on the card.')
    /* asked in a turn the user's message cut, the open question's card moves to the first later reply that
       carries its block, not to one that only names it, and stays there; one answered since moves with it */
    w.answered.push({ id: 'Q514', name: 'store shape', status: 'answered', options: OPTIONS, answer: '514b, many files.' })
    const names = '\u2753 Q513 (store shape) still waits.'
    const later = ['Back to your point.', '', HAND + ' **Needs you:**', '', ...cut].join('\n')
    const cardsUnder = async (id: string, text: string) => {
      const ui = await mountReply($, 'desktop', id, text)
      const r = { text: String((await ui.find({ key: 'engine-reply' }))?.text), has: [!!(await ui.find({ key: 'qhead-Q513' })), !!(await ui.find({ key: 'qhead-Q514' }))] }
      await ui.unmount()
      return r
    }
    for (const [turn, row, text] of [['t10b', 'msg-10b', names], ['t10c', 'msg-10c', later], ['t10d', 'msg-10d', later + '\nAgain.']]) {
      await $.turn.start({ text: 'and this', turnId: turn })
      await replyRow($, row, text)
      await turnEnd($, turn)
      await w.clock.settle()
    }
    const under = [await cardsUnder('msg_10-t0', 'Pick 513a or 513b, on the card.'), await cardsUnder('msg_10b-t0', names), await cardsUnder('msg_10c-t0', later), await cardsUnder('msg_10d-t0', later + '\nAgain.')]
    expect(under.map((u) => u.has)).toEqual([[false, false], [false, false], [true, true], [false, false]])
    expect([under[2].text.includes('513a'), under[2].text.includes('514a')]).toEqual([false, false])
    /* an override request's block hides the same way under its slim card, on the desktop only;
       the press named for its act (Fix here) decides it as the user's act through the band's press path */
    await $.turn.start({ text: 'work', turnId: 't11' })
    const ov = await w.call($, { tool: 'mcp__askerdo__override_request', tool_use_id: 'tu-11', kind: 'fix', record: 'K-3', body: 'The port is 17480.',
      summary: 'Fix the port an import wrote wrong', reason: 'the import cut a digit' })
    const said = ['Found a bad port.', '', ov.result.split('\n\n')[1], '', 'Back to the build after your answer.'].join('\n')
    await replyRow($, 'msg-11', said)
    await w.clock.settle()
    const ovDesk = await mountReply($, 'desktop', 'msg_11-t0', said)
    const deskText = String((await ovDesk.find({ key: 'engine-reply' }))?.text)
    expect([deskText.includes('Found a bad port.'), deskText.includes('Back to the build'), deskText.includes('fix K-3')]).toEqual([true, true, false])
    expect([(await ovDesk.find({ key: 'ovsummary-3' }))?.text, !!(await ovDesk.find({ key: 'ovlink-3' }))]).toEqual(['Fix the port an import wrote wrong', true])
    /* a one-field fix shows the words now and what they become under the summary */
    const words = [(await ovDesk.find({ key: 'ovnowwords-3' }))?.text, (await ovDesk.find({ key: 'ovbecomeswords-3' }))?.text]
    expect([words[0]?.includes('1748.'), words[1]?.includes('17480.')]).toEqual([true, true])
    expect([(await ovDesk.find({ key: 'ovpress-allow-3-face' }))?.text, (await ovDesk.find({ key: 'ovpress-keep-3-face' }))?.text].map((t) => String(t).trim())).toEqual(['Fix', 'Keep'])
    await ovDesk.press({ key: 'ovpress-allow-3' })
    await w.clock.settle()
    expect(w.verbs.at(-1)).toEqual({ name: 'overrideDecide', body: { input: { request: 3, decision: 'allow' }, user: 'sess-1' } })
    expect((await ovDesk.find({ key: 'ovstate-3' }))?.text).toContain('Fixed')
    expect(await ovDesk.find({ key: 'ovpress-keep-3' })).toBeUndefined()
    await ovDesk.unmount()
    expect((await drawn('terminal', 'msg-11', said)).text).toBe(said)
    /* two asks told in one footer: one line names both, under the second card */
    await $.turn.start({ text: 'work', turnId: 't12' })
    const pair = [] as string[]
    for (const tu of ['tu-12', 'tu-13']) {
      const r = await w.call($, { tool: ASK, tool_use_id: tu, ...choice({ blocking: false }) })
      pair.push(String(r.result))
    }
    const ids = pair.map((r) => /Registered (Q\d+)/.exec(r)![1])
    const both = ['Body.', '', HAND + ' **Needs you:**', '', ...pair.map((r) => r.split('exactly, once:\n\n')[1] + '\n'), 'Then the release.'].join('\n')
    await replyRow($, 'msg-12', both)
    await w.clock.settle()
    for (const px of [238, 438, 900, 1400]) {
      const two = await mountReply($, 'desktop', 'msg_12-t0', both, { columns: Math.floor(px / 7.8), rows: 40 })
      const foot = await footer(two)
      expect([await order(two), ids.map((id) => new RegExp('\\b' + id + '\\b').test(foot)), foot.includes('Then the release'),
        /\b5\d\d[ab]\b/.test(foot), String((await two.find({ key: 'engine-reply' }))?.text)]).toEqual([['engine-reply', 'card', 'card', 'askerdo-reply-foot'], [true, true], true, false, 'Body.'])
      expect(foot.split('\n').filter((l) => ids.some((id) => l.includes(id))).length).toBe(1)
      await two.unmount()
    }
    /* the app restarted the session under a new id between the cut turn and the reply: the card moves all the same */
    await $.turn.start({ text: 'work', turnId: 't14' })
    const cutText = String((await w.call($, { tool: ASK, tool_use_id: 'tu-14', ...choice() })).result)
    await replyRow($, 'msg-14', 'Asked, on the card.')
    await turnEnd($, 't14')
    await $.session.end({ reason: 'other', sessionId: 'sess-1' })
    w.sid = 'sess-2'
    await start($, w)
    await $.turn.start({ text: 'and this', turnId: 't15' })
    const again = HAND + ' **Needs you:**\n\n' + cutText.split('exactly, once:\n\n')[1]
    await replyRow($, 'msg-15', again)
    await w.clock.settle()
    const moved = await mountReply($, 'desktop', 'msg_15-t0', again)
    expect(!!(await moved.find({ key: 'qhead-' + /Registered (Q\d+)/.exec(cutText)![1] }))).toBe(true)
    await moved.unmount()
  })

  /* the card never draws under the status line and then jumps */
  })

describe('the mod section', () => {
  test('with saved options the section rides an engaged session\'s prompt whatever the surfaces read, the session\'s one per-surface section beside it', async ($: any, on: any) => {
    const w = checked(on)
    w.contract.surfaces = { desktop: 'desktop rules', terminal: '- **Meters and trees draw whole.** Trees work here.\nterminal rules' }
    await start($, w)
    const side = (r: any) => r.sections.filter((s: any) => s.id === PLUGIN + ':surface').map((s: any) => s.text.split('\n').pop())
    for (const surface of SURFACES) {
      const r = await compose($, [surface])
      const band = r.sections.find((s: any) => s.id === PLUGIN + ':band')
      expect([band.scope, band.text.endsWith('The mod section: writes no names line.')]).toEqual(['session', true])
      expect(side(r)).toEqual([surface + ' rules'])
    }
    /* a terminal with the desktop attached takes the stricter one; the desktop's session server says desktop */
    expect(side(await compose($, ['terminal', 'desktop']))).toEqual(['terminal rules'])
    expect(side(await compose($, ['terminal', 'desktop'], ['mcp__ccd_session__mark_chapter']))).toEqual(['desktop rules'])
    /* a desktop session another session started reads no surface; engaged, it
       still gets the section, the desktop's by its tools, else the stricter terminal one; the
       phone alone draws no band, so a section of its own keeps the names line there */
    const keeps = (r: any) => r.sections.some((s: any) => s.id === PLUGIN + ':no-band' && /names line/.test(s.text))
    for (const [on, tools, rules, names] of [[[], ['mcp__ccd_session__mark_chapter'], 'desktop rules', false], [[], [], 'terminal rules', false],
      [['mobile'], [], 'terminal rules', true]] as any[]) {
      const r = await compose($, on, tools)
      expect(r.sections.map((s: any) => s.id)).toContain(PLUGIN + ':band')
      expect([side(r), keeps(r)]).toEqual([[rules], names])
    }
  })

  test('a T3 chat, engaged or not, gets the T3 section, and a question it registers is saved', async ($: any, on: any) => {
    const w = checked(on)
    w.contract.surfaces = { desktop: 'desktop rules', terminal: 'terminal rules' }
    w.contract.t3 = { surface: 't3 screen', thread: 'thread tools', worker: 'assigned' }
    w.tracks[0].session = undefined
    w.questions = [{ ...w.questions[0], id: 'Q600', status: 'open', labels: ['placement'], options: OPTIONS }]
    on('prompt.attachment', ($: any, e: any) => ({ text: e.text }))
    on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
    for (const [thread, band] of [['', undefined], ['thread:root', 'thread tools'], ['thread:delegated-task:sample', 'assigned']] as any[]) {
      w.env.T3CODE_THREAD_ID = thread
      await start($, w)
      const r = await compose($, ['terminal'])
      const text = (id: string) => r.sections.find((s: any) => s.id === PLUGIN + ':' + id)?.text.split('\n').pop()
      expect([text('band'), text('surface')]).toEqual([band, thread ? 't3 screen' : 'terminal rules'])
      const style = (await $.prompt.attachment({ type: 'output_style_instructions', text: 'HTML tags never render, they print literally.\n\n' + STYLE, origin: { kind: 'engine' } })).text
      expect(style.includes('print literally')).toBe(!thread)
      const shell = async (c: string) => String((await w.call($, { tool: 'Bash', command: 'node ~/.claude/askerdo/cli.mjs ' + c })).deny)
      const register = await shell('register --json < q.json')
      expect(/registered/.test(register)).toBe(!thread)
      const said = [await shell('answer Q600 --pick b'), await shell('task create --name x --user s1'), await shell('override decide 3 allow --user s1')]
      expect(said.map((x) => /refused/.test(x))).toEqual([true, true, true])
    }
    /* a chat another computer's chat sent here is a worker from its first prompt on */
    w.env.T3CODE_THREAD_ID = 'mcp:launch:sample'
    await start($, w)
    const role = async () => (await compose($, ['terminal'])).sections.find((x: any) => x.id === PLUGIN + ':band')?.text.split('\n').pop()
    const before = await role()
    await $.prompt.submit({ text: 'T-1: worker.\n' + LINKED_HEAD })
    expect([before === 'assigned', await role()]).toEqual([false, 'assigned'])
    /* a project left out: no section, no style, in T3 alone */
    w.leftOut = true
    for (const thread of ['thread:root', '']) {
      w.env.T3CODE_THREAD_ID = thread
      await start($, w)
      const own = (await compose($, ['terminal'])).sections.some((s: any) => s.id.startsWith(PLUGIN + ':'))
      const style = (await $.prompt.attachment({ type: 'output_style_instructions', text: 'Generated by the AskerDo plugin.\n\n' + STYLE, origin: { kind: 'engine' } })).text
      expect([own, !!style]).toEqual([!thread, !thread])
    }
  })

  /* the style is asked once, at a session's first request, before it engages */

  /* every session gets the rules; the mod's section only once it is engaged */
  test('a session not engaged composes the rules block and no mod section; once engaged, both', async ($: any, on: any) => {
    const w = checked(on)
    w.rules = RULES
    w.tracks[0].session = undefined
    on('prompt.attachment', ($: any, e: any) => ({ text: e.text }))
    await start($, w)
    /* with no surface section to carry, the style keeps its two */
    expect((await $.prompt.attachment({ type: 'output_style_instructions', text: STYLE, origin: { kind: 'engine' } })).text).toBe(STYLE)
    const ids = async () => (await compose($, ['desktop'])).sections.map((s: any) => s.id).filter((id: string) => id !== PLUGIN + ':as-of')
    expect(await ids()).toEqual(['intro', PLUGIN + ':rules'])
    await $.prompt.submit({ text: 'what about Q106?' })
    expect(await ids()).toEqual(['intro', PLUGIN + ':band', PLUGIN + ':rules'])
  })

  /* the session's own act, which the card says and a press turns round */
  test('a question the session takes back says so on its card and in the pane, and a press brings it back', async ($: any, on: any) => {
    const w = checked(on)
    engineReply(on)
    w.tracks[0].session = undefined
    await start($, w)
    await $.turn.start({ text: 'work', turnId: 't1' })
    await w.call($, { tool: ASK, tool_use_id: 'tu-1', ...choice() })
    await replyRow($, 'msg-1', 'L1 waits for you.')
    await $.turn.complete({ answer: 'L1 waits for you.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
    const back = { tool: 'mcp__askerdo__take_back', id: 'L1', reason: 'asked twice' }
    expect(/refused/.test(String((await w.call($, { ...back, reason: '' })).deny))).toBe(true)
    expect(String((await w.call($, back)).result)).toContain('L1')
    for (const surface of SURFACES) {
      const ui = await mountReply($, surface, 'msg-1', 'L1 waits for you.')
      expect((await ui.find({ key: 'qdone-L1' }))?.text).toContain('asked twice')
      if (surface === 'desktop') await ui.press({ key: 'qbackpress-L1' })
      await ui.unmount()
    }
    await w.clock.settle()
    const ui = await mountReply($, 'desktop', 'msg-1', 'L1 waits for you.')
    expect([await ui.find({ key: 'qdone-L1' }), await ui.find({ key: 'qbackpress-L1' })]).toEqual([undefined, undefined])
    await ui.unmount()
    expect(w.last('take-back')).toBeUndefined()
  })

  /* a plain session keeps its questions until the user engages it */
  test('a plain session keeps its question as L1, answered from the band or, typed, by the session through the answer tool with no CLI call; /askerdo files both with their answers and the next prompt tells the labels', async ($: any, on: any) => {
    const w = world(on)
    w.tracks[0].session = undefined
    await start($, w)
    await $.turn.start({ text: 'work', turnId: 't1' })
    const r = await w.call($, { tool: ASK, tool_use_id: 'tu-1', ...choice() })
    expect(r.result).toContain('L1b')
    /* a kept question rewords in place, keeping L1 */
    const three = [...CHOICE, { type: 'c', option: 'a table', then: 'queries', catch: 'a server' }]
    const re = await w.call($, { tool: ASK, tool_use_id: 'tu-1r', ...choice({ edits: 'L1', options: three }) })
    expect(re.result).toContain('Reworded L1')
    await $.turn.complete({ answer: 'L1 waits.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
    expect((await w.call($, { tool: 'Bash', command: 'node ~/.claude/askerdo/cli.mjs register --json < q.json' })).deny).toContain('ask tool')
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'AbovePrompt', props: BAND })
    expect(await ui.find({ key: 'answer-L1c' })).toBeDefined()
    /* the chip opens the strip; its Answer now answers the kept label */
    await ui.press({ key: 'answer-L1b' })
    await ui.press({ key: 'qnow-L1' })
    await w.clock.settle()
    /* the press is the user's act: this idle session starts one turn carrying it */
    expect(w.prompts.at(-1)).toContain('L1b')
    expect(await ui.find({ key: 'q-L1' })).toBeUndefined()
    await ui.unmount()
    await w.call($, { tool: ASK, tool_use_id: 'tu-2', ...choice({ name: 'lock', blocking: false, pick: 'a' }) })
    await w.call($, { tool: ASK, tool_use_id: 'tu-3', ...choice({ name: 'later', blocking: false, pick: 'a' }) })
    /* a typed token goes to the session, which records each with the answer tool */
    await $.prompt.submit({ text: 'L2a' })
    expect((await w.call($, { tool: 'mcp__askerdo__answer', id: 'L2', pick: 'a' })).result).toContain('L2a')
    expect(w.cliRuns().filter((x: any) => ['register', 'answer'].includes(x.args[0]))).toEqual([])
    await $.command.run({ command: 'askerdo', args: 'board' })
    await w.clock.settle()
    const regs = w.cliRuns().filter((x: any) => x.args[0] === 'register').map((x: any) => JSON.parse(x.stdin))
    expect(regs.map((p: any) => [p.name, p.session, p.pick, p.options.length])).toEqual([['store shape', 'sess-1', 'b', 3], ['lock', 'sess-1', 'a', 2], ['later', 'sess-1', 'a', 2]])
    expect(w.cliRuns().filter((x: any) => x.args[0] === 'answer').map((x: any) => x.args.join(' '))).toEqual([
      'answer Q512 --pick b --session sess-1 --json', 'answer Q513 --pick a --session sess-1 --json'])
    await $.prompt.submit({ text: 'go on' })
    expect(w.prompts.at(-1)).toContain('L1 is now Q512 on the board')
    /* a typed label after filing answers its board question */
    await w.call($, { tool: 'mcp__askerdo__answer', id: 'L3', pick: 'b' })
    expect(w.last('answer Q514').args).toEqual(expect.arrayContaining(['b', '--session']))
  })

  /* a go question kept before the session engaged is still the user's alone to answer */
  test('a kept go question takes a session\'s answer only from a message of the user and files it with their mark', async ($: any, on: any) => {
    const w = world(on)
    w.tracks[0].session = undefined
    await start($, w)
    await $.turn.start({ text: 'work', turnId: 't1' })
    const options = [{ type: 'a', option: 'move them', then: 'the six moves file', go: true }, { type: 'b', option: 'ask each', then: 'one question per move' }]
    await w.call($, { tool: ASK, tool_use_id: 'tu-1', kind: 'go', name: 'the moves', ask: 'May the six moves go ahead?', blocking: true,
      runs: [{ step: 'File the six moves' }], options, pick: 'a', gates: ['T-42'] })
    expect((await w.call($, { tool: 'mcp__askerdo__answer', id: 'L1', pick: 'a' })).deny).toContain('press its card')
    await $.prompt.submit({ text: 'L1a' })
    expect((await w.call($, { tool: 'mcp__askerdo__answer', id: 'L1', pick: 'a' })).result).toContain('L1a')
    await $.command.run({ command: 'askerdo', args: 'board' })
    await w.clock.settle()
    expect(w.last('answer').args).toEqual(['answer', 'Q512', '--pick', 'a', '--user', 'sess-1', '--json'])
  })

  /* T3 hands the user's message and an agent's over alike, so its record of who wrote it decides */
  test('in T3 the user\'s typed token lets the answer tool save, and an agent\'s message naming it does not', async ($: any, on: any) => {
    const w = world(on)
    w.env.T3CODE_THREAD_ID = 'thread:root'
    w.questions = [{ ...w.questions[0], id: 'Q600', status: 'open', labels: ['placement'], options: OPTIONS }]
    const typed = '600b but keep the old title'
    w.fetchBy['/t3-tool'] = (e: any) => {
      const body = JSON.parse(e.init.body)
      return { status: 200, ok: true, headers: {}, text: JSON.stringify({ ok: true, result: body.op === 'typed' ? { typed: body.text === typed } : { jobs: [] } }) }
    }
    await start($, w)
    const answer = async () => w.call($, { tool: 'mcp__askerdo__answer', id: 'Q600', pick: 'b' })
    for (const text of ['600b', '/askerdo 600b']) await $.prompt.submit({ text, origin: { kind: 'sdk' } })
    await $.prompt.submit({ text: typed, origin: { kind: 'task-notification' } })
    expect([(await answer()).deny.includes('refused'), w.last('answer')]).toEqual([true, undefined])
    await $.prompt.submit({ text: typed, origin: { kind: 'sdk' } })
    expect([(await answer()).deny, w.last('answer').args.includes('--user')]).toEqual([undefined, true])
  })
})
