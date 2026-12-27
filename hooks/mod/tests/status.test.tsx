/* The status line under the prompt under
 * `claude plugin test`: the line's model, the terminal's hint site, and the desktop's band
 * row. */
import { describe, expect, test } from 'claude-code/testing'
import { statusModel } from '../../../lib/mod-core.mjs'
import { start, world } from './world.ts'

const PLUGIN = 'askerdo'
const MAIN = { on: true, window: 30, wrap: 40 }
const BAND = { hasSurvey: false, isWorking: false, maxRows: 12, bodyColumns: 100, scroll: { offset: 0, bodyRows: 11 }, view: {} }
const seg = (m: any, key: string) => m && m.segments.find((s: any) => s.key === key)
const isHex = (c: any) => /^#/.test(String(c))
const segKeys = async (ui: any) => (await ui.findAll({ type: 'Box' })).map((b: any) => String(b.key))
  .filter((k: string) => k.startsWith('status-') && k !== 'status-hint' && k !== 'status-line')
const face = (s: any) => [s.text, s.tone]
/* a desktop segment's picture and label: inside its lit Box when it has a press */
const faceOf = (seg: any) => {
  const rim = seg.children[0]
  return rim.type === 'Box' && /^face-/.test(String(rim.props.key)) ? rim.children[0].children : seg.children
}

describe('the status line', () => {
  test('the meters: the fill follows the percent, the color the state, shortest horizon first', async () => {
    const context = (percent: number, main: any = MAIN) => statusModel({ reading: { percent, window: 1000000 }, main }).segments[0]
    expect(face(context(10))).toEqual(['○ C 10%', 'dim'])
    expect(face(context(31))).toEqual(['◔ C 31%', 'bright'])
    expect(face(context(41))).toEqual(['◑ C 41%', 'warning'])
    /* the hard limit: the depth guard's 450k of the window */
    expect(context(46).tone).toBe('error')
    expect(context(41, { on: false, window: 30, wrap: 40 }).tone).toBe('dim')
    const m = statusModel({ reading: { percent: 11 }, main: MAIN,
      rates: [{ kind: 'seven_day', percentUsed: 86 }, { kind: 'five_hour', percentUsed: 12 }] })
    expect(m.segments.map(face)).toEqual([['○ C 11%', 'dim'], ['○ H 12%', 'dim'], ['◕ W 86%', 'warning']])
    expect(seg(statusModel({ rates: [{ kind: 'five_hour', percentUsed: 100 }] }), 'hour').tone).toBe('error')
    /* the words live in the cards, led by a plain title, never the picture's name */
    expect(m.segments.every((s: any) => s.card.title.length > 1 && s.tip.startsWith(s.card.title + ': '))).toBe(true)
  })

  /* on the desktop a ring's tip color tells urgency; context sky below the
     handoff mark, amber to the wrap mark, red from it; a rate window amber from 85, red spent */

  /* on a desktop with a band the segments are
     the band's last row, read from the band alone, their cards in the theme's colors */
  test('on the desktop the line is the band\'s last row, its reads asked from the band, its cards in theme colors', async ($: any, on: any) => {
    const w = world(on)
    /* Q107 on this session's track draws on the band; Q106, another's, only in the mark */
    w.questions = [{ id: 'Q106', name: 'store shape', blocking: true, subscribers: ['other'], pick: 'b',
      options: [{ type: 'a', option: 'one file' }, { type: 'b', option: 'many files' }] },
    { id: 'Q107', name: 'port', blocking: false, track: 'TR-3', options: [{ type: 'a', option: 'keep' }] }]
    await start($, w)
    const first = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'AbovePrompt', props: BAND })
    await first.unmount()
    await w.clock.settle()
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'AbovePrompt', props: BAND })
    /* the half line between the band and the status row */
    const col = (await ui.find({ key: 'band-and-box' }))!
    expect([col.props.rowGap, col.children.map((r: any) => r.props.key)]).toEqual([1, ['needs-you', 'askerdo-status']])
    /* the desktop draws the empty shelf as a gray 0, the terminal none; the mark opens the row;
       before the engine's first figures the W ring draws blank in its place */
    expect(await segKeys(ui)).toEqual(['status-mark', 'status-context', 'status-week', 'status-project', 'status-guard', 'status-thread', 'status-shelf'])
    const percentOf = async (k: string) => faceOf((await ui.find({ key: k }))!).find((c: any) => c && c.type === 'Text')?.children.join('')
    expect(await percentOf('status-week')).toBeUndefined()
    /* the shelf's count is Text after its picture, as the rings'
       percents are, so the row's words share one font and baseline */
    const [pic, label] = faceOf((await ui.find({ key: 'status-shelf' }))!)
    expect([/<text/.test(pic.props.source), label.type, label.props.color, /^\d+$/.test(label.children.join(''))]).toEqual([false, 'Text', 'inactive', true])
    /* two groups pushed apart, the mark and the meters left, the rest at the row's end */
    const row = (await ui.find({ key: 'askerdo-status' }))!
    expect([row.props.justifyContent, row.children.map((g: any) => g.children.map((b: any) => b.props.key))]).toEqual(['space-between',
      [['status-mark', 'status-context', 'status-week', 'status-project'], ['status-guard', 'status-thread', 'status-shelf']]])
    /* each segment is a picture; the shield's, the mark's and the shelf's presses are blank
       plain Buttons laid over them; each wider than its picture, cut to the picture's box */
    /* the project's name is plain dim words */
    for (const k of await segKeys(ui)) expect(faceOf((await ui.find({ key: k }))!)[0].type).toBe(k === 'status-project' ? 'Text' : 'Svg')
    const pressOver = async (k: string) => {
      const f = faceOf((await ui.find({ key: k }))!)
      const p = f.find((c: any) => c && c.props.position === 'absolute')
      const b = p.children[0].children[0]
      const cells = Math.ceil(f[0].props.width / 8)
      return [b.props.key, p.props.overflow, /^ +$/.test(b.props.label) && b.props.label.length > cells]
    }
    expect([await pressOver('status-guard'), await pressOver('status-mark'), await pressOver('status-shelf')]).toEqual([
      ['status-guard-toggle', 'hidden', true], ['askerdo-open', 'hidden', true], ['status-shelf-open', 'hidden', true]])
    /* the track and the rate rings open their pages by a Link over the picture, the track's
       from the local server; the context ring has no press */
    const href = async (k: string) => (JSON.stringify(await ui.find({ key: k })).match(/"href":"([^"]+)"/) || [])[1]
    expect([await href('status-thread'), await href('status-week'), await href('status-context')])
      .toEqual([expect.stringMatching(/^http:\/\/localhost:\d+\/r\//), 'https://claude.ai/settings/usage', undefined])
    /* every press lights one grey highlight, the track's, a ring's, the shield's and the
       mark's alike: the face drawn on its own Box lit on hover, inside a clipping Box whose margins give the room
       back; a link press's blank label is a truncating Text, which the hover underline does not reach */
    const rims = await Promise.all(['status-thread', 'status-week', 'status-guard', 'status-mark'].map(async (k) => (await ui.find({ key: k }))!.children[0]))
    const lit = (b: any) => !!(b.hover || b.props.hover || {}).backgroundColor
    const look = (r: any) => JSON.stringify({ ...r.props, key: '' })
    expect(rims.every((r: any) => r.props.marginX < 0 && r.props.marginY < 0 && r.props.overflow === 'hidden' && lit(r.children[0])
      && r.children[0].children[0].type === 'Svg' && look(r) === look(rims[0]))).toBe(true)
    const blank = faceOf(await ui.find({ key: 'status-thread' })).find((c: any) => c && c.props.position === 'absolute').children[0].children[0].children[0]
    expect([blank.type, /^truncate/.test(blank.props.wrap)]).toEqual(['Text', true])
    /* the track's tooltip draws its facts in groups, a lead picture beside each, on its first line */
    const trackTip = (await ui.find({ key: 'status-thread' }))!.children.find((c: any) => c.props && c.props.display === 'none')
    const groups = trackTip.children.filter((c: any) => c && /^card-thread-group-/.test(String(c.props.key)))
    expect([groups.length, groups.every((g: any) => g.children.length > 0 && g.children.every((r: any) => r.children[0].children[0].type === 'Svg' && r.props.alignItems === 'flex-start'))]).toEqual([3, true])
    /* Q106 blocks: the mark wears the amber face; the AskerDo word leaves the desktop row */
    expect(faceOf((await ui.find({ key: 'status-mark' }))!)[0].props.alt).toContain('1 blocking')
    expect(await ui.find({ key: 'askerdo-opener' })).toBeUndefined()
    /* every card on the band, the row's and the question's, takes theme keys, never a hard color */
    const cards = (await ui.findAll({ type: 'Box' })).filter((b: any) => b.props.position === 'absolute' && b.props.display === 'none')
    expect(cards.length).toBeGreaterThan(5)
    expect(cards.some((c: any) => isHex(c.props.backgroundColor) || isHex(c.children[0].props.color))).toBe(false)
    /* no card is cut at one line: the desktop's popover is unclipped, so they wrap;
       a status card is its picture and a bold title over the line */
    expect(cards.every((c: any) => c.children.filter((t: any) => t.type === 'Text').every((t: any) => t.props.wrap === 'wrap'))).toBe(true)
    /* the mark's card heads with the mark and lists Q106, waiting outside this session, as a row with no answer chips */
    const markCard = (await ui.find({ key: 'status-mark' }))!.children.find((c: any) => c.props.display === 'none')
    const qrow = await ui.find({ key: 'card-mark-q-Q106' })
    /* the session's project leads the card, over the mark's head */
    expect([markCard.children[0].props.key, markCard.children[1].children[0].type, !!qrow, JSON.stringify(qrow).includes('"Button"')]).toEqual(['card-mark-project', 'Svg', true, false])
    /* the first model reply's figures replace the blank week ring with its own; no five-hour rate, no 5 ring */
    await $.session.measure({ context: { window: 1000000 }, rateLimits: [{ kind: 'seven_day', percentUsed: 29 }], changed: ['rateLimits'] })
    /* a figure draws at the gate's next release */
    await w.clock.advance(1000)
    await w.clock.settle()
    expect([await ui.find({ key: 'status-hour' }), await percentOf('status-week')]).toEqual([undefined, '29%'])
    await ui.unmount()
  })

  /* narrowing, the gaps tighten; the task's long name is cut first, its id
     and count kept, then the track's, then the task's name goes; then the track, the task and the percents
     drop to their icons; the mark and the context ring's percent stay */
  /* a timed bypass counts down on the band at every width; the quiet master switch and the setting draw nothing */

  })
