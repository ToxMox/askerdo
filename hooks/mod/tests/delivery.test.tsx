/* Answers between sessions under `claude plugin
 * test`: nothing wakes a session. Idle, what waits is counted on the
 * band and rides the submit chip or the next prompt the user types; running, a note
 * the model reads; each once per session, /clear included. */
import { describe, expect, test } from 'claude-code/testing'
import { COLD_START, HEAVY, pressAgain, start, world } from './world.ts'

/* the user's lines in their own voice, the rest under the relay header */
const RELAY = 'AskerDo relays these updates'
const OURS = /^(I (answered|changed my answer|dropped|snoozed) |AskerDo relays )/
const delivered = (w: any) => w.prompts.filter((p: string) => OURS.test(p))
const noted = (w: any) => w.told.filter((m: any) => !m.agentId && OURS.test(String(m.content[0].text))).map((m: any) => m.content[0].text)
/* the transcript row the moment answers reach the model */
const receipts = (w: any) => w.logs.filter((l: string) => /reached the model/.test(l))

async function storeMoves(w: any) {
  w.marker += '+'
  await w.clock.advance(15000)
  await w.clock.settle()
}

const AT = '2026-10-21T09:00:00+00:00'
const edit = (id: string) => ({ key: [AT, 'question-edit', id, '', '', ''].join('|'),
  line: id + ' (card verdict) was edited on the board: name.', raw: { at: AT, kind: 'question-edit', id, name: 'card verdict', detail: 'name' } })
const BAND = { hasSurvey: false, isWorking: false, maxRows: 12, bodyColumns: 100, scroll: { offset: 0, bodyRows: 11 }, view: {} }
const mount = ($: any) => $.ui.mount({ plugin: 'askerdo', surface: 'desktop', component: 'AbovePrompt', props: BAND })

describe('answer delivery', () => {
  test('idle: nothing starts a turn; the band counts what waits, and its submit chip sends it all in one prompt, once', COLD_START, async ($: any, on: any) => {
    const w = world(on)
    w.inbox['sess-1'] = [w.event('Q106', 'b'), edit('Q107')]
    await start($, w)
    await storeMoves(w)
    expect(delivered(w)).toEqual([])
    expect(noted(w)).toEqual([])
    expect(w.inbox['sess-1'].length).toBe(2)
    const ui = await mount($)
    expect((await ui.find({ key: 'inbox-submit' }))?.props.label).toContain('2')
    /* the mark's card names the answer's option */
    expect(await ui.find({ type: 'Text', text: /106b, many files/ })).toBeDefined()
    /* a submit the engine refuses puts the events back */
    w.submitThrows = 1
    await ui.press({ key: 'inbox-submit' })
    await w.clock.settle()
    expect(delivered(w)).toEqual([])
    expect(w.unacked('sess-1').length).toBe(2)
    expect(receipts(w)).toEqual([])
    await storeMoves(w)
    await pressAgain(ui, 'inbox-submit')
    await w.clock.settle()
    expect(delivered(w).length).toBe(1)
    expect(receipts(w).length).toBe(1)
    expect(receipts(w)[0]).toContain('106b (store shape)')
    /* the user's answer goes as the user's own words; the edit stays the plugin's relay */
    const [mine, relayed] = delivered(w)[0].split(RELAY)
    expect(mine).toContain('I answered Q106 (store shape): 106b, many files.')
    expect(relayed).toContain('Q107 (card verdict) was edited')
    expect(w.origins.at(-1)?.asUser).toBe(true)
    expect(await ui.find({ key: 'inbox' })).toBeUndefined()
    /* a crash leftover read again is neither counted nor told twice */
    w.inbox['sess-1'] = [w.event('Q106', 'b')]
    await storeMoves(w)
    expect(await ui.find({ key: 'inbox' })).toBeUndefined()
    await $.prompt.submit({ text: 'go on' })
    await w.clock.settle()
    expect(delivered(w).length).toBe(1)
    expect(noted(w)).toEqual([])
    await ui.unmount()
  })

  test('a prompt the user types carries what waits at its top, and the turn it starts does not tell it again', async ($: any, on: any) => {
    const w = world(on)
    /* a placement question's press names the task its answer created, in the plugin's words */
    const placed = w.event('Q106', 'b')
    placed.raw.created = { id: 'T-91', track: 'TR-3', before: ['T-50'], after: ['T-49'] }
    w.inbox['sess-1'] = [placed]
    await start($, w)
    await $.prompt.submit({ text: 'carry on' })
    await w.clock.settle()
    expect(noted(w).length).toBe(1)
    expect(noted(w)[0]).toContain('I answered Q106 (store shape): 106b')
    expect(noted(w)[0].split(RELAY)[1]).toMatch(/created T-91 on TR-3, before T-50, after T-49/)
    expect(w.prompts.at(-1)).toBe('carry on')
    /* the turn the prompt starts makes no second inbox call */
    const takes = () => w.runs.filter((r: any) => r.script.endsWith('mod-inbox.mjs') && r.args[0] === 'take').length
    const took = takes()
    await $.turn.start({ text: 'carry on', turnId: 't1' })
    await w.clock.settle()
    expect(takes()).toBe(took)
    expect(noted(w).length).toBe(1)
    expect(delivered(w)).toEqual([])
  })

  /* T3's panel sends a pressed answer as the user's own message, and the board tells this chat the same answer */
  const sent = (id: string, pick: string, said = 'I answered', more = '') => 'Board TR-1 \u00b7 "Which layout?"\n' + said + ' ' + id + ' ("store shape"): ' + id.slice(1) + pick + ', "Many files".' + more
  const line = (w: any, seq: number, id: string, pick: string, raw = {}) => { const e = w.event(id, pick, 'user:t3-thread:root', new Date(w.clock.now()).toISOString()); return { ...e, key: 'seq:' + seq, raw: { ...e.raw, seq, ...raw } } }

  test('an answer the user\'s own message tells is not told beside it, whenever its line lands', HEAVY, async ($: any, on: any) => {
    const w = world(on)
    w.env.T3CODE_THREAD_ID = 'thread:root'
    /* a paired chat reads the box of its T3 session too */
    const run = w.inboxRun
    w.inboxRun = (args: string[], stdin?: string) => run([...args, '--lineage', 't3-box'], stdin)
    w.inbox['t3-thread:root'] = [line(w, 1, 'Q106', 'b', { created: { id: 'T-91', track: 'TR-3' } }), line(w, 2, 'Q109', 'c')]
    w.inbox['t3-box'] = [line(w, 1, 'Q106', 'b', { created: { id: 'T-91', track: 'TR-3' } })]
    await start($, w)
    /* one line before the message, one after it: only the answer no message told is news */
    await $.prompt.submit({ text: sent('Q106', 'b') + '\n\n' + sent('Q107', 'a', 'I answered', ' My note: "two\\nlines"') })
    await w.clock.settle()
    expect(noted(w).length).toBe(1)
    expect(noted(w)[0]).not.toContain('106b')
    expect(noted(w)[0]).toContain('created T-91')
    expect(noted(w)[0]).toContain('109c')
    /* the comment is asked for as steps, and only for the answer that has one */
    expect(noted(w)[0]).toMatch(/commented on Q107\. .*checks\.add/)
    await $.turn.start({ text: 'x', turnId: 't1' })
    for (const box of ['t3-thread:root', 't3-box']) w.inbox[box] = [line(w, 3, 'Q107', 'a', { note: 'two lines' })]
    await storeMoves(w)
    await w.step($)
    await w.clock.settle()
    expect(noted(w).length).toBe(1)
    /* changed twice since, back to the same answer: both are news, each told once */
    for (const box of ['t3-thread:root', 't3-box']) w.inbox[box] = [line(w, 4, 'Q107', 'b', { amended: true }), line(w, 5, 'Q107', 'a', { amended: true, note: 'two lines' })]
    await storeMoves(w)
    await w.step($)
    await w.clock.settle()
    expect(noted(w).length).toBe(2)
    expect(noted(w)[1].match(/107a/g).length).toBe(1)
    expect(noted(w)[1].match(/107b/g).length).toBe(1)
    await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
    await w.clock.advance(1000)
    await w.clock.settle()
    expect(delivered(w)).toEqual([])
  })

  test('an answer pressed in T3 as the turn ends starts one turn; one the turn read, the user typed or T3 brings as a message starts none; an agent\'s end on another PC starts one when idle', HEAVY, async ($: any, on: any) => {
    const w = world(on)
    w.env.T3CODE_THREAD_ID = 'thread:root'
    await start($, w)
    const turn = async (turnId: string, text: string, id: string, reads: boolean, post?: string) => {
      await $.prompt.submit({ text })
      await $.turn.start({ text, turnId })
      w.inbox['t3-thread:root'] = [{ ...line(w, Number(id.slice(1)), id, 'b'), ...(post && { post }) }]
      await storeMoves(w)
      if (reads) await w.step($)
      await w.clock.settle()
      await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId, reason: 'answer' })
      await w.clock.advance(1000)
      await w.clock.settle()
      return delivered(w).length
    }
    expect(await turn('t1', 'work', 'Q106', true)).toBe(0)
    expect(await turn('t2', '107b', 'Q107', false)).toBe(0)
    /* neither is told beside the message that brings it */
    const before = noted(w).length
    expect(await turn('t2a', 'ok, 109b then', 'Q109', true)).toBe(0)
    for (const post of ['held', 'sent']) expect(await turn('t2-' + post, 'work', 'Q110', true, post)).toBe(0)
    expect(noted(w).length).toBe(before)
    expect(await turn('t3', 'work', 'Q108', false)).toBe(1)
    expect(delivered(w)[0]).toContain('108b')
    /* an agent on another PC ended while this chat was idle, and T3 starts no turn for it */
    const text = 'T3 agent "Width check" on another PC finished.'
    w.inbox['t3-thread:root'] = [{ key: 'agent:a1', line: text, raw: { at: AT, kind: 'agent', id: 'a1', note: text, by: 'board:t3' } }]
    await storeMoves(w)
    await w.clock.advance(1000)
    await w.clock.settle()
    expect(delivered(w).length).toBe(2)
    expect(delivered(w)[1]).toContain('Width check')
  })

  test('running: an answer arriving mid-turn is a note the model reads at its next step', HEAVY, async ($: any, on: any) => {
    const w = world(on)
    w.contract = { section: 'The mod section.', checks: {} }
    await start($, w)
    await $.turn.start({ text: 'work', turnId: 't1' })
    const worded = w.event('Q108', 'c')
    worded.raw.note = 'keep the lid'
    w.inbox['sess-1'] = [w.event('Q107', 'a'), worded]
    await storeMoves(w)
    /* it rides the loop's next call */
    expect(noted(w)).toEqual([])
    await w.step($)
    await w.clock.settle()
    expect(w.told.at(-1).via).toBe('call')
    /* each answer arriving raises a toast, and starts nothing */
    expect(w.toasts.filter((t: string) => /Q10[78]/.test(t)).length).toBe(2)
    expect(delivered(w)).toEqual([])
    expect(noted(w).length).toBe(1)
    expect(noted(w)[0]).toContain('I answered Q107 (store shape): 107a.')
    expect(noted(w)[0]).toContain('I answered Q108 (store shape): 108c.')
    expect(noted(w)[0]).toMatch(/commented on Q108\. .*checks\.add/)
    /* the batch is one row naming each answer */
    expect(receipts(w).length).toBe(1)
    expect(receipts(w)[0]).toContain('107a')
    expect(receipts(w)[0]).toContain('108c')
    /* the reply after them that skips one is flagged, once */
    const said = 'Got 107a (store shape).'
    await $.session.append({ message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: said }] },
      door: 'response', origin: { kind: 'model', model: 'm' }, uuid: 'm1' })
    /* the turn ends: the next answer waits for the user */
    await $.turn.complete({ answer: said, durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
    const flagged = () => w.logs.filter((l: string) => /receipt/.test(l))
    expect(flagged().length).toBe(1)
    expect(flagged()[0]).toContain('108c')
    expect(flagged()[0]).not.toContain('107a')
    await $.turn.start({ text: 'more', turnId: 't2' })
    await $.turn.complete({ answer: 'more', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
    expect(flagged().length).toBe(1)
    /* an answer landing after the turn's first text owes its receipt in the text after it */
    const lateTurn = async (id: string, said: string, turnId: string) => {
      await $.turn.start({ text: 'go', turnId })
      await $.session.append({ message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'Reading the slip.\nThen the caller.' }] },
        door: 'response', origin: { kind: 'model', model: 'm' }, uuid: turnId + 'a' })
      w.inbox['sess-1'] = [w.event(id, 'a')]
      await storeMoves(w)
      await w.step($)
      await w.clock.settle()
      await $.session.append({ message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: said }] },
        door: 'response', origin: { kind: 'model', model: 'm' }, uuid: turnId + 'b' })
      await $.turn.complete({ answer: said, durationMs: 5, isAborted: false, turnId, reason: 'answer' })
    }
    await lateTurn('Q111', 'Done.\nGot 111a (store shape).', 't3')
    expect(flagged().slice(1)).toEqual([])
    await lateTurn('Q112', 'Done.\nAll merged.', 't4')
    expect(flagged().slice(1).map((l: string) => l.includes('112a') ? '112a' : l)).toEqual(['112a'])
    const toldSoFar = noted(w).length
    w.inbox['sess-1'] = [w.event('Q109', 'a')]
    await storeMoves(w)
    expect(delivered(w)).toEqual([])
    expect(noted(w).length).toBe(toldSoFar)
  })

  test('/clear: the first prompt re-binds and carries what waits in the old id\'s inbox', async ($: any, on: any) => {
    const w = world(on)
    await start($, w)
    await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { id: 'sess-1' } })
    w.sid = 'sess-2'
    /* a note the new id wrote, told into the old id's box as the task's holder, is its own and rides nothing */
    const own = { key: 'seq:77', line: 'T-14 (wire it) was given a note in another session: own words.', raw: { at: AT, kind: 'task-note', id: 'T-14', name: 'wire it', by: 'session:sess-2', seq: 77, detail: 'own words' } }
    w.inbox['sess-1'] = [w.event('Q110', 'a'), own]
    await $.prompt.submit({ text: 'carry on' })
    await w.clock.settle()
    expect(w.last('resume').args).toEqual(['resume', 'TR-3', '--take-over', '--continues', 'sess-1', '--session', 'sess-2', '--json'])
    expect(noted(w).length).toBe(1)
    expect(noted(w)[0]).toContain('Q110')
    expect(noted(w)[0]).not.toContain('own words')
  })

  })
