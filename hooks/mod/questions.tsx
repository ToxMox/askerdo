/* The Questions pane's tree:
 * the expanded card pinned at the top in one bordered box, then one index row per other
 * question, the held track's first. The same card draws under the reply that asked (the first
 * telling). Drawn from the model alone; index.ts owns the writes. */
import {
  STAR, badgePicture, cardHref, cardMeta, cellWidth, chipGroups, chipOf, clampWords, gridWidths, moonPicture, pinnedSplit, questionsHeader, rowParts, slotLine,
  updatedText,
} from '../../lib/mod-core.mjs'
import { GLYPHS, queuedLabel, token } from '../../lib/mod-core.mjs'
import { glyphPicture, shapePicture, tickPicture } from '../../lib/mod-core.mjs'
import { KIND_EMOJI, KIND_WORDS, pointsOf } from '../../server/ask-shape.mjs'
import { SKY, TILE_GAP, chipHeaderTree, linkLine, pressFace, pressOver, tileLook, tilePress, wordLink } from './status.tsx'
import { OPEN, SHUT, foldGap, foldHead, foldRing } from './fold.tsx'
import { cellPx } from '../../lib/mod-core.mjs'

export type QuestionsActions = {
  /* `version`: the one the card was drawn from, so a press made before a rewording is refused */
  pick: (id: string, letter: string, version?: number) => void
  ask: (id: string, tok: string) => void
  asking: (id: string) => void
  /* `id`: the option's question, whose cards alone the flip redraws */
  toggle: (tok: string, id?: string) => void
  note: (id: string, value: string) => void
  expand: (id: string) => void
  /* the note field's hotkey: moves the pane's focus ring onto the field */
  noteFocus?: (id: string) => void
  /* drop or snooze with the field's words, or the field as the answer */
  end?: (verb: 'drop' | 'snooze' | 'answer', id: string) => void
  /* the changed stub's press: the question pinned in the Questions tab */
  open?: (id: string) => void
  /* a press on an answered or ended card: says what stands, records nothing */
  stands?: (id: string, said: { name?: string; answered?: string; ended?: string }) => void
  /* the user's press on a question its session took back: open again as it was */
  bringBack?: (id: string) => void
  /* opens the strip under an option; no letter closes it (Cancel) */
  strip?: (id: string, letter?: string) => void
  /* queues the answer with the card's note, off the board until Send; unqueue drops it */
  queue?: (id: string, letter: string, version?: number) => void
  unqueue?: (id: string) => void
  /* records and delivers every queued answer together */
  send?: () => void
  /* the band's one-line strip opens or shuts its note field in place of the option's words */
  bandNote?: (id: string) => void
  /* the Asleep group's fold, a row's Wake press, and that press's state ('busy', or a failure's words) */
  fold?: () => void
  wake?: (id: string) => void
  waking?: (id: string) => string | undefined
  /* a look's try or a general's step ticked or unticked, at the question's version */
  tick?: (id: string, item: number, version: number) => void
}

/* the ticked items' indexes per question, at the version they were ticked at */
export type Ticks = Record<string, { v?: number; on: number[] }>

/* expanded: the card pinned at the top; asking: the card whose next chip press asks. */
export type QuestionsView = {
  unfolded: Set<string>; notes: Record<string, string>; focus?: string; expanded?: string; asking?: string
  /* the text each note field is drawn with, set only when the mod moves or clears it;
     a redraw drawing the typed copy re-seeds the field behind the typing and drops keys */
  drawn?: Record<string, string>
  /* the question each press is answering, saving ('pending') or done */
  answering?: Record<string, { letter: string; state: string }>
  /* confirm: an option press opens its strip (else it records at once); strip: the letter
     whose strip is open, per question; queued: each queued answer's letter, per question */
  confirm?: boolean
  strip?: Record<string, string>
  queued?: Record<string, { letter: string }>
  /* the questions whose band strip shows its note field */
  bandNote?: Record<string, boolean>
  ticks?: Ticks
}

/* hotkeys: the pane's pinned card only; two cards on one key would clash.
   surface: a desktop draws each letter as a ring, its hotkey's cap cut under it.
   ended: the dim line of a card dropped or snoozed from its footer.
   back: ended by the session's own take-back, which the footer offers to turn round.
   changed: a telling reworded since, drawn as its one line (changedStub's).
   note: the whole note saved with `answered`, never the field's draft (view.notes). */
export type CardOpts = { columns?: number; answered?: string; note?: string; ended?: string; back?: boolean; hotkeys?: boolean; surface?: string; changed?: string; here?: any }

/* The pane head: when the band last read a change, now, and the board's address; asleep: the Asleep fold open */
export type PaneHead = { at?: number; now?: number; board?: string; asleep?: boolean }

const OUT = '↗', DOT = '●', SEP = ' · '
/* the strip's keys, digits so they never take an option's letter or n */
const STRIP_KEYS = { now: '1', queue: '2', cancel: '3', unqueue: '4', send: '5' }
/* a queued answer's terminal chip carries the mark after its letter */
export const QUEUED_MARK = '‖'
/* the terminal's pick row tint: a theme key, so it follows the person's theme */
const TINT = 'userMessageBackground'
/* a tile press's blank label when the card's width is not known: wider than any card */
const WIDE = 200
/* an answered card is green: its frame, its head and the chosen tile, in the
   app's theme green so it reads on both themes; the terminal's green its success key */
const ANSWERED_GREEN = 'diffAdded'
const green = (desk: boolean) => (desk ? ANSWERED_GREEN : 'success')
/* the pick's star: the sky on a desktop, the accent on the terminal */
const starInk = (desk: boolean) => (desk ? SKY : 'suggestion')

/* a press's lit grey, as status.tsx lights a tile, and the clear rim that gives it the kit's corner */
const LIT = 'rgba(128, 128, 128, 0.16)', CLEAR = 'rgba(128, 128, 128, 0)'

/* what the size guard cut: the list's questions past a count, the open card's long text folded,
   the open Asleep fold's rows past a count */
export type QuestionsTrim = { rows?: number; fold?: boolean; asleep?: number }

export function questionsTree(els: any, m: any, view: QuestionsView, act: QuestionsActions, columns?: number, head: PaneHead = {}, surface?: string, trim: QuestionsTrim = {}): any {
  const { Box, Text } = els
  const title: any[] = [<Box key="questions-heading" flexShrink={1} minWidth={0}><Text weight="semibold" size="heading">{questionsHeader(m)}</Text></Box>]
  const fresh = updatedText(head.at as number, head.now as number)
  /* the time never shrinks: where the two do not fit one line it drops under the heading whole */
  if (fresh) title.push(<Box key="questions-fresh" flexShrink={0}><Text dimColor>{fresh}</Text></Box>)
  const top: any[] = [<Box key="questions-title" flexDirection="row" columnGap={2} rowGap={0.5} flexWrap="wrap" alignItems="flex-end" flexShrink={1} minWidth={0}>{title}</Box>]
  /* in the form the desktop opens, lit grey there */
  const board = cardHref(head.board)
  if (board) top.push(wordLink(els, 'questions-board', board, 'open the board ' + OUT, surface === 'desktop'))
  const rows: any[] = [<Box key="questions-head" flexDirection="row" justifyContent="space-between" columnGap={2}>{top}</Box>]
  const { pinned, rest: all } = pinnedOf(m, view)
  /* the pane's cards wear their track and PC chips, "this PC" and the held track in sky */
  const here = m.here || {}
  if (pinned) rows.push(cardTree(els, trim.fold ? foldedCard(pinned) : pinned, view, act, { columns, hotkeys: true, surface, here }))
  const rest = Number(trim.rows) >= 0 ? all.slice(0, trim.rows) : all
  const left = all.length - rest.length
  if (all.length) {
    const index: any[] = [<Box key="questions-also"><Text dimColor>{'Also waiting (' + all.length + ')'}</Text></Box>]
    const room = Number(columns) > 0 ? Number(columns) - 3 : 0
    for (const g of chipGroups(rest, here)) {
      const first = g.rows[0].id
      index.push(<Box key={'qgroup-' + first} flexDirection="column">
        {chipHeaderTree(els, 'qghead-' + first, g, room, surface)}
        {g.rows.map((c: any) => indexRow(els, c, view, act, columns, surface))}
      </Box>)
    }
    if (left) index.push(<Box key="questions-cut"><Text dimColor wrap="wrap">{left + (rest.length ? ' more' : '') + (left === 1 ? ' question is' : ' questions are')
      + ' not listed here while the Questions tab holds this much; the board link above lists every one.'}</Text></Box>)
    rows.push(<Box key="questions-index" flexDirection="column" rowGap={1}>{index}</Box>)
  }
  if (m.more) rows.push(<Box key="questions-more"><Text dimColor>{'And ' + m.more + ' more: /askerdo'}</Text></Box>)
  if (m.asleep && m.asleep.length) rows.push(asleepFold(els, m.asleep, !!head.asleep, act, columns, surface, trim.asleep))
  if (m.back && m.back.length) rows.push(backRows(els, m.back, act))
  return <Box key="questions" flexDirection="column" rowGap={1}>{rows}</Box>
}

/* what this session took back itself, each with its reason and the press that turns it round */
function backRows(els: any, list: any[], act: QuestionsActions): any {
  const { Box, Button, Text } = els
  return (
    <Box key="questions-back" flexDirection="column" rowGap={1}>
      <Box key="back-head"><Text dimColor>{'Taken back (' + list.length + ')'}</Text></Box>
      {list.map((q: any) => (
        <Box key={'back-' + q.id} flexDirection="row" columnGap={1} alignItems="flex-start">
          <Box key={'back-text-' + q.id} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text wrap="wrap"><Text bold>{q.id}</Text>{' ' + q.name}</Text>
            <Text dimColor wrap="wrap">{q.reason}</Text>
          </Box>
          {act.bringBack ? <Box key={'back-press-' + q.id} flexShrink={0}><Button key={'back-' + q.id + '-press'} label="Bring it back" onPress={() => (act.bringBack as any)(q.id)} /></Box> : null}
        </Box>
      ))}
    </Box>
  )
}

/* the snoozed questions last, under a dim heading shut until pressed; open, each its number and name
   in full, opening its page, what wakes it dim (the waking record linked), and a Wake press that takes no model turn */
function asleepFold(els: any, list: any[], open: boolean, act: QuestionsActions, columns?: number, surface?: string, keep?: number): any {
  const { Box, Button, Svg, Text } = els
  const desk = surface === 'desktop' && !!Svg
  const cols = Number(columns) > 0 ? Number(columns) : 200
  const moon = moonPicture()
  /* the terminal's heading is its Button's words, which take Text alone */
  const words = <Text dimColor>{'Asleep (' + list.length + ')'}</Text>
  const title = !desk ? words : (
    <Box key="asleep-title" flexDirection="row" alignItems="center" columnGap={LEAD_GAP}>
      <Box key="asleep-moon" flexShrink={0}><Svg source={moon.source} alt={moon.alt} width={moon.width} height={moon.height} /></Box>
      {words}
    </Box>
  )
  const head = foldHead(els, { key: 'asleep-head', press: 'asleep-fold', open, toggle: () => { if (act.fold) act.fold() }, desk, cols, title })
  /* no hair over the group as the mock draws: the engine refuses a Box's per-side border props (desktop-capabilities) */
  if (!open) return <Box key="questions-asleep" flexDirection="column">{head}</Box>
  const shown = Number(keep) >= 0 ? list.slice(0, keep) : list
  const left = list.length - shown.length
  const rows = shown.map((q: any) => {
    const st = act.waking ? act.waking(q.id) : undefined
    /* a row's wake words open with a capital; the tooltip's run on after the name in lower case */
    const pieces = (q.pieces || [{ text: q.wake }]).map((p: any, i: number) => (i ? p : { ...p, text: String(p.text || '').charAt(0).toUpperCase() + String(p.text || '').slice(1) }))
    const parts = pieces.map((p: any) => ({ text: p.text, ...(p.url ? { href: p.url, tone: 'sky' } : { tone: 'dim' }) }))
    const wake = linkLine(els, parts, 'asleep-wake-' + q.id, desk, false) || <Text dimColor wrap="wrap">{pieces.map((p: any) => p.text).join('')}</Text>
    const press = st === 'busy' ? <Text dimColor>waking</Text>
      : <Button key={'wake-' + q.id} label="Wake" onPress={() => { if (act.wake) act.wake(q.id) }} />
    const where = q.project ? ', in ' + q.project : ''
    const title = (q.href ? linkLine(els, [{ text: q.id, href: q.href, tone: 'sky' }, { text: ' ' + q.name, href: q.href }, ...(where ? [{ text: where, href: q.href, tone: 'dim' }] : [])], 'asleep-open-' + q.id, desk) : null)
      || <Text wrap="wrap"><Text bold>{q.id}</Text>{' ' + q.name}{where ? <Text dimColor>{where}</Text> : ''}</Text>
    return (
      <Box key={'asleep-' + q.id} flexDirection="row" columnGap={1} alignItems="flex-start">
        <Box key={'asleep-text-' + q.id} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          {title}
          <Box key={'asleep-when-' + q.id} minWidth={0}>{wake}</Box>
          {st && st !== 'busy' ? <Text color="warning" wrap="wrap">{st}</Text> : null}
        </Box>
        <Box key={'asleep-press-' + q.id} flexShrink={0}>{press}</Box>
      </Box>
    )
  })
  if (left) rows.push(<Box key="asleep-cut"><Text dimColor wrap="wrap">{left + (shown.length ? ' more' : '') + (left === 1 ? ' asleep question is' : ' asleep questions are')
    + ' not listed here while the Questions tab holds this much; the board link above lists every one.'}</Text></Box>)
  /* the rows start under the heading's word, past the crescent and its gap */
  const indent = desk ? { paddingLeft: Math.round((moon.width / cellPx() + LEAD_GAP) * 1000) / 1000 } : { paddingLeft: 2 }
  return (
    <Box key="questions-asleep" flexDirection="column" rowGap={1}>
      {head}
      <Box key="asleep-rows" flexDirection="column" rowGap={1} {...indent}>{rows}</Box>
    </Box>
  )
}
/* the Asleep heading's gap between the crescent and its words, in cells */
const LEAD_GAP = 1

/* the open card with its long text folded: the top line, the ask and the tiles kept; a list keeps each item's
   first part (a try's do, a run's step), and the second parts, the duo, the why, the stakes and the ruling go */
const SHORT = (s: any) => (typeof s === 'string' && s ? clampWords(s, 120, 2) : s)
function foldedCard(c: any): any {
  const s = c.shape || {}
  const shape = { ...s, where: SHORT(s.where), because: '', why: [], checked: [], offscreen: [], unchecked: [],
    try: (s.try || []).map((t: any) => ({ do: SHORT(t.do), expect: '' })), runs: (s.runs || []).map((r: any) => ({ ...r, step: SHORT(r.step), note: '' })),
    steps: (s.steps || []).map(SHORT), board: (s.board || []).map(SHORT), stakes: [], decides: '' }
  return { ...c, shape, name: SHORT(c.name), ask: SHORT(c.ask), crux: '', gist: '', stakes: '', ruling: [], folded: true,
    options: c.options.map((o: any) => ({ ...o, option: SHORT(o.option), gets: SHORT(o.gets), catch: SHORT(o.catch), slots: (o.slots || []).map((x: any) => ({ ...x, text: SHORT(x.text) })) })) }
}

/* The card pinned at the top: the one expanded, else the one asked for, else pinnedSplit's;
   the index under it the held track's first. */
export function pinnedOf(m: any, view: QuestionsView): { pinned: any; rest: any[] } {
  const ids = m.cards.map((c: any) => c.id)
  const want = [view.expanded, view.focus].find((id) => id && ids.includes(id))
  return pinnedSplit(m.cards, want, m.here || undefined)
}

/* where the pane's focus ring starts so its keys answer at once: the pinned card's
   quiet note press (Enter only reaches the field), its ask press where an option holds n,
   and with no options the answer field itself. */
export function ringKey(m: any, view: QuestionsView): string | undefined {
  const { pinned } = pinnedOf(m, view)
  if (!pinned) return undefined
  if (!pinned.options.length) return 'qnote-' + pinned.id
  return pinned.options.some((o: any) => o.letter === 'n') ? 'ask-' + pinned.id : 'qnotekey-' + pinned.id
}

const glyphOf = (els: any, c: any): any => {
  const { Text } = els
  return c.blocking ? <Text color="warning">{DOT}</Text> : <Text dimColor>{DOT}</Text>
}

/* a question's kind, its sky icon on a desktop (an Svg in its own Box), its emoji on the terminal */
const kindCells = (desk: boolean) => (desk ? 16 / cellPx() + 1 : 3)
function kindMark(els: any, key: string, kind: string, desk: boolean): any {
  const { Box, Svg, Text } = els
  if (!desk) return <Box key={key} flexShrink={0}><Text>{KIND_EMOJI[kind] || KIND_EMOJI.general}</Text></Box>
  const p = shapePicture(kind)
  return <Box key={key} flexShrink={0} height={1}><Svg source={p.source} alt={p.alt} width={p.width} height={p.height} /></Box>
}

/* One question of the index: the glyph, the kind's icon, the id bold, the name (a press pins it; it gives way
   first), the answer chips (a press answers), the age at the right. */
function indexRow(els: any, c: any, view: QuestionsView, act: QuestionsActions, columns?: number, surface?: string): any {
  const { Box, Text, Button } = els
  const desk = surface === 'desktop' && !!els.Svg
  const room = Number(columns) > 0 ? Number(columns) - 3 - kindCells(desk) : 0
  const r = rowParts(c, room, { answers: true, surface: desk ? 'desktop' : surface })
  const name = <Text wrap="truncate-end">{r.name}</Text>
  /* the desktop's name lights as every press does, its press laid over the words */
  const expand = () => act.expand(c.id)
  const left: any[] = [
    <Box key={'qdot-' + c.id} flexShrink={0}>{glyphOf(els, c)}</Box>,
    kindMark(els, 'qrowkind-' + c.id, c.kind, desk),
    <Box key={'qrowid-' + c.id} flexShrink={0}><Text bold>{c.id}</Text></Box>,
    desk ? pressFace(els, 'qrowface-' + c.id, name, pressOver(els, 'qrow-' + c.id, Math.max(1, cellWidth(r.name)), expand), { shrink: true })
      : <Button key={'qrow-' + c.id} plain onPress={expand}>{name}</Button>,
  ]
  const press = view.answering && view.answering[c.id]
  const chips = c.options.map((o: any) => <Box key={'ichip-' + o.token} flexShrink={0}>
    {press ? doneChip(els, o, press.letter === o.letter, press.state === 'pending', desk) : chipButton(els, c, o, view, act, false, surface, false, true)}</Box>)
  const right: any[] = [<Box key={'qchips-' + c.id} flexDirection="row" columnGap={1} flexShrink={0}>{chips}</Box>]
  if (r.age) right.push(<Box key={'qage-' + c.id} flexShrink={0}><Text dimColor>{r.age}</Text></Box>)
  return (
    <Box key={'qline-' + c.id} flexDirection="row" justifyContent="space-between" columnGap={1} flexWrap="wrap">
      <Box key={'qleft-' + c.id} flexDirection="row" columnGap={1} flexShrink={1} minWidth={0}>{left}</Box>
      <Box key={'qright-' + c.id} flexDirection="row" columnGap={1} flexShrink={0}>{right}</Box>
    </Box>
  )
}

/* A letter chip: the terminal's bracketed button, the pick's primary; in ask mode the pinned
   card's press asks about the option instead. A desktop draws the letter in its sky badge
   with the press over it; a hotkey's key cap is cut under it and still answers.
   on confirm the press opens the option's strip instead, an index row's pinning its card first. */
const pressFor = (c: any, o: any, view: QuestionsView, act: QuestionsActions, index = false) => () => {
  if (view.asking === c.id) return act.ask(c.id, o.token)
  if (view.confirm && act.strip) {
    if (index) act.expand(c.id)
    return act.strip(c.id, o.letter)
  }
  act.pick(c.id, o.letter, c.version)
}
const queuedOf = (c: any, view: QuestionsView): string | undefined => (view.queued && view.queued[c.id] ? view.queued[c.id].letter : undefined)
function chipButton(els: any, c: any, o: any, view: QuestionsView, act: QuestionsActions, hotkeys: boolean, surface?: string, quiet = false, index = false): any {
  const { Button } = els
  const press = pressFor(c, o, view, act, index)
  const queued = queuedOf(c, view) === o.letter
  if (surface === 'desktop' && els.Svg) return badgeChip(els, o, queued ? 'queued' : o.pick ? 'pick' : 'open', press, hotkeys, quiet)
  const props: any = { key: 'pick-' + o.token, label: queued ? o.letter + ' ' + QUEUED_MARK : o.letter, onPress: press }
  if (hotkeys) props.hotkey = o.letter
  if (o.pick) props.variant = 'primary'
  return <Button {...props} />
}

/* a pressed question's chip: the answer's badge green with its check (the terminal's
   letter with a check, a saving mark until the store confirms), the rest dim; no press */
function doneChip(els: any, o: any, mine: boolean, saving: boolean, desk: boolean): any {
  const { Text } = els
  if (desk) return badgeChip(els, o, mine ? 'answer' : 'other')
  return mine ? <Text color={green(false)} bold>{o.letter + ' ' + (saving ? GLYPHS.pending : GLYPHS.done)}</Text> : <Text dimColor>{o.letter}</Text>
}

/* an option's badge (badgePicture) and, while the card is open, the blank press over it. */
function badgeChip(els: any, o: any, state: string, press?: () => void, hotkeys = false, quiet = false): any[] {
  const { Svg } = els
  const p = badgePicture(o.letter, state)
  const svg = <Svg source={p.source} alt={p.alt} width={p.width} height={p.height} />
  if (!press) return [svg]
  const over = pressOver(els, 'pick-' + o.token, Math.ceil(p.width / 8), press, hotkeys ? o.letter : undefined)
  return quiet ? [svg, over] : [pressFace(els, 'ring-' + o.token, svg, over)]
}

/* Markdown draws the why and the stakes as a reply's text is drawn: one list item per stored
   line (lineSet), bold leads kept; with no Markdown the same items as plain lines. */
export function prose(els: any, key: string, text: string): any {
  const { Box, Text, Markdown } = els
  return Markdown ? <Markdown key={key} text={text} /> : <Box key={key}><Text>{text}</Text></Box>
}

/* a board line (the go line, the found-this-arc line) is stored as markdown: its bold lead and code spans
   draw as Text, never their asterisks and backticks (a folded card's cut can leave a stray one) */
export const boardSpans = (l: string): { text: string; bold: boolean }[] =>
  String(l).split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean)
    .map((p) => (/^\*\*[^*]+\*\*$/.test(p) ? { text: p.slice(2, -2), bold: true } : /^`[^`]+`$/.test(p) ? { text: p.slice(1, -1), bold: false } : { text: p.replace(/\*\*|`/g, ''), bold: false }))
    .filter((s) => s.text)
function boardText(els: any, key: string, l: string): any {
  const { Box, Text } = els
  return <Box key={key}><Text dimColor wrap="wrap">{boardSpans(l).map((s, i) => (s.bold ? <Text key={i} bold>{s.text}</Text> : s.text))}</Text></Box>
}

/* one card, drawn alike pinned in the pane and under the reply that asked: one bordered box of groups a
   blank row apart: the status lines and the top line (the kind and its two facts), the ask, the kind's
   body with the board's lines, the answer tiles (a general's right under the ask), and the foot with the id's
   dim line. answered (a token) draws the chosen tile green and the rest dim, the ticks with no press. */
export function cardTree(els: any, c: any, view: QuestionsView, act: QuestionsActions, given: CardOpts = {}): any {
  const { Box, Text, Button, Input } = els
  if (given.changed) return changedTree(els, c, given.changed, act, given.surface)
  /* a press shows the answered look at once, saving until the store confirms */
  const press = !given.answered && !given.ended && view.answering ? view.answering[c.id] : undefined
  const opts = press ? { ...given, answered: token(c.id, press.letter) } : given
  const saving = !!press && press.state === 'pending'
  const { answered } = opts
  /* the note as saved: absent while a press saves, and an ended card's line has its own words */
  const noted = given.answered && !given.ended ? String(given.note || '').trim() : ''
  /* with no letter the note is the answer, and `answered` its first 80 characters: the head names the question instead */
  const lettered = c.options.some((o: any) => o.token === answered)
  const desk = opts.surface === 'desktop' && !!els.Svg
  /* answered, the head says so in green, so a scroll past tells it from an open card */
  const done = answered && !opts.ended
    ? <Box key={'qdone-' + c.id}><Text color={saving ? undefined : green(desk)} dimColor={saving} weight="semibold">{(saving ? GLYPHS.pending + ' Saving ' : 'Answered ') + (noted && !lettered ? c.id : answered)}</Text></Box>
    : null
  /* a queued answer says so in the head; the strip opens only on a live card in confirm */
  const live = !answered && !opts.ended
  const queuedAt = live ? queuedOf(c, view) : undefined
  const queuedLine = queuedAt ? <Box key={'qqueued-' + c.id}><Text color="warning" weight="semibold">{'Queued ' + token(c.id, queuedAt) + ': on this PC, off the board until Send'}</Text></Box> : null
  const stripAt = live && view.confirm && view.strip && c.options.some((o: any) => o.letter === view.strip![c.id]) ? view.strip[c.id] : undefined
  /* the status lines lead: answered or saving, queued, a reversal's marker and the ruling's quote with
     the costs the user turned down; then the top line */
  const ruling = (c.ruling || []).map((l: string, i: number) => <Box key={'qruling-' + c.id + '-' + i}><Text dimColor wrap="wrap">{l}</Text></Box>)
  const groups: any[] = [
    <Box key={'qhead-' + c.id} flexDirection="column" rowGap={desk ? 0.5 : 0}>
      {done}
      {noted ? labelLine(els, 'qsaid-' + c.id, '', lettered ? 'Your note:' : 'Your answer:', noted) : null}
      {queuedLine}
      {c.reverses ? <Box key={'qrev-' + c.id}><Text color="warning" bold>{c.reverses}</Text></Box> : null}
      {ruling.length ? <Box key={'qruling-' + c.id} flexDirection="column">{ruling}</Box> : null}
      {topLine(els, c, desk, live)}
      {c.ask ? <Box key={'qask-' + c.id}><Text weight="semibold" wrap="wrap">{c.ask}</Text></Box> : null}
    </Box>,
  ]
  const stands = act.stands
  const stand = (answered || opts.ended) && !saving && stands
    ? () => stands(c.id, { name: c.name, answered: opts.ended ? undefined : answered, ended: opts.ended }) : undefined
  const free = !c.options.length
  const tiles = free ? null : answerTiles(els, c, view, act, opts, stand, stripAt, desk)
  const s = c.shape || {}
  const board = (s.board || []).length
    ? <Box key={'qboard-' + c.id} flexDirection="column">{s.board.map((l: string, i: number) => boardText(els, 'qboard-' + c.id + '-' + i, l))}</Box> : null
  const tickable = live && !!act.tick
  if (c.kind === 'look') {
    if (s.where) groups.push(labelLine(els, 'qwhere-' + c.id, desk ? 'pin' : '', 'Where:', s.where))
    if ((s.try || []).length) groups.push(tickList(els, c, 'qtry-' + c.id, 'Try these', s.try.map((t: any) => ({ lead: t.do, rest: t.expect })), view, act, opts, tickable, desk))
    groups.push(duo(els, c, desk, [
      { id: 'checked', label: 'I already checked', glyph: 'check', tone: 'greenEdge', ink: { color: green(desk) }, lines: s.checked || [] },
      { id: 'offscreen', label: 'Not on screen', glyph: 'lock', tone: 'dim', ink: { dimColor: true }, lines: s.offscreen || [], dim: true }]), board, tiles)
  } else if (c.kind === 'todo') {
    if ((s.why || []).length) groups.push(labelLine(els, 'qwhytext-' + c.id, '', 'Why:', s.why.join(' ')))
    if (s.where) groups.push(labelLine(els, 'qwhere-' + c.id, desk ? 'pin' : '', 'Where:', s.where))
    if ((s.steps || []).length) groups.push(tickList(els, c, 'qsteps-' + c.id, 'Steps', s.steps.map((t: string, i: number) => ({ lead: '', rest: (i + 1) + '. ' + t })), view, act, opts, tickable, desk))
    groups.push(board, tiles)
  } else if (c.kind === 'choice') {
    groups.push(board, tiles)
    if (s.because) groups.push(labelLine(els, 'qbecause-' + c.id, '', 'Why my pick:', s.because))
  } else if (c.kind === 'go') {
    if ((s.runs || []).length) groups.push(runList(els, c, s.runs, desk))
    groups.push(duo(els, c, desk, [
      { id: 'checked', label: 'Checked', glyph: 'check', tone: 'greenEdge', ink: { color: green(desk) }, lines: s.checked || [] },
      { id: 'unchecked', label: 'Not checked', glyph: 'warn', tone: 'amber', ink: { color: 'warning' }, lines: s.unchecked || [] }]), board, tiles)
  } else {
    /* a general's answers come first, right under the ask; an older question's crux, why lines and stakes follow */
    groups.push(tiles)
    const why: any[] = []
    if (c.legacy && c.crux) why.push(<Box key={'qcrux-' + c.id}><Text italic wrap="wrap">{'Decides: ' + c.crux}</Text></Box>)
    if (c.legacy && c.gist) why.push(prose(els, 'qgist-' + c.id, c.gist))
    else if (!c.legacy && pointsOf((s.why || []).join(' ')).length) {
      for (const p of pointsOf(s.why.join(' '))) why.push(<Box key={'qpoint-' + p.label + '-' + c.id}><Text wrap="wrap"><Text bold>{p.label + ': '}</Text>{p.text}</Text></Box>)
    } else if (!c.legacy && (s.why || []).length) why.push(<Box key={'qwhytext-' + c.id}><Text wrap="wrap">{s.why.join(' ')}</Text></Box>)
    if (why.length) groups.push(<Box key={'qwhy-' + c.id} flexDirection="column">{why}</Box>)
    if (c.legacy && c.stakes) groups.push(<Box key={'qstakesbox-' + c.id} flexDirection="column"><Text weight="semibold">Stakes</Text>{prose(els, 'qstakes-' + c.id, c.stakes)}</Box>)
    groups.push(board)
    if ((s.steps || []).length) groups.push(tickList(els, c, 'qsteps-' + c.id, 'Steps', s.steps.map((t: string) => ({ lead: '', rest: t })), view, act, opts, tickable, desk))
  }
  if (c.folded) groups.push(<Box key={'qfolded-' + c.id}><Text dimColor wrap="wrap">{'The lists\' second parts, the why and the long words are folded while the Questions tab holds this much; '
    + (c.url ? 'the card\'s ' + OUT + ' link below has them whole.' : 'the session that asked it has them whole.')}</Text></Box>)
  const foot: any[] = []
  if (opts.ended) {
    /* the answered line's key, so a reader finds how the question closed in one place */
    foot.push(<Box key={'qdone-' + c.id}><Text dimColor>{opts.ended}</Text></Box>)
    if (opts.back && act.bringBack) foot.push(<Box key={'qback-' + c.id} flexDirection="row"><Button key={'qbackpress-' + c.id} label="Bring it back" onPress={() => (act.bringBack as any)(c.id)} /></Box>)
  } else if (!answered) {
    const row: any[] = []
    const keyed = !!opts.hotkeys && !!act.noteFocus && !c.options.some((o: any) => o.letter === 'n')
    const end = act.end
    const word = free ? 'answer' : 'note'
    /* a phone draws no field: its pick answers without a note */
    if (Input) {
      if (keyed) row.push(<Button key={'qnotekey-' + c.id} plain dimColor hotkey="n" label={word} onPress={() => (act.noteFocus as any)(c.id)} />)
      /* one field per card, in the open strip while there is one */
      if (!stripAt) row.push(noteField(els, c, view, act, keyed, free ? 'your answer' : 'a note sent with the option you press', free ? () => { if (end) end('answer', c.id) } : undefined))
      if (free && end) row.push(<Button key={'qanswer-' + c.id} variant="primary" label="Answer" onPress={() => end('answer', c.id)} />)
    }
    /* no footer pick; the option rows are the presses and the star marks the recommendation */
    if (!free) {
      const label = view.asking === c.id ? 'press the letter of the option to ask about, or here to cancel' : 'ask about an option'
      row.push(<Button key={'ask-' + c.id} plain dimColor label={label} onPress={() => act.asking(c.id)} />)
    }
    /* quiet and with no hotkey (letters are options, n the field); snooze needs the field */
    if (end) {
      row.push(<Button key={'qdrop-' + c.id} plain dimColor label="drop" onPress={() => end('drop', c.id)} />)
      /* a question kept with the session has no snooze */
      if (Input && !c.local) row.push(<Button key={'qsnooze-' + c.id} plain dimColor label="snooze" onPress={() => end('snooze', c.id)} />)
    }
    foot.push(<Box key={'qfoot-' + c.id} flexDirection="row" columnGap={2} flexWrap="wrap">{row}</Box>)
  }
  foot.push(footLine(els, c, opts, desk))
  groups.push(<Box key={'qfootbox-' + c.id} flexDirection="column" rowGap={desk ? 0.5 : 0}>{foot}</Box>)
  const frame = done && !saving ? { borderColor: green(desk) } : { borderDimColor: true }
  return <Box key={'qcard-' + c.id} flexDirection="column" rowGap={1} borderStyle="round" {...frame} paddingX={1}>{groups.filter(Boolean)}</Box>
}

/* the kind's icon and word, then what waits (a clock; warning ink when blocking) and how hard it is to
   undo (an arrow back; a lock and warning ink when a step is one-way), wrapping under the word when narrow */
function topLine(els: any, c: any, desk: boolean, live = true): any {
  const { Box, Text } = els
  const kind = c.kind || 'general'
  const word = (KIND_WORDS as any)[kind] || KIND_WORDS.general
  const f = c.facts || {}
  /* an answered or ended card has nothing left waiting on it */
  const waits = live && f.waits ? { text: f.waits, glyph: 'clock', warn: !!c.blocking } : null
  const undo = f.undo ? { text: f.undo, glyph: f.oneWay ? 'lock' : 'undo', warn: !!f.oneWay } : null
  if (!desk) {
    const fact = (x: any, k: string) => (x ? [<Text key={k + '-sep'} dimColor>{SEP}</Text>, <Text key={k} {...(x.warn ? { color: 'warning' } : { dimColor: true })}>{x.text}</Text>] : [])
    return (
      <Box key={'qtop-' + c.id}>
        <Text wrap="wrap"><Text color="suggestion" bold>{((KIND_EMOJI as any)[kind] || KIND_EMOJI.general) + ' ' + word}</Text>{fact(waits, 'qwaits')}{fact(undo, 'qundo')}</Text>
      </Box>
    )
  }
  const fact = (x: any, k: string) => (!x ? null
    : <Box key={k + '-' + c.id} flexDirection="row" columnGap={0.5} alignItems="flex-start" flexShrink={1} minWidth={0}>
      {glyph(els, k + 'icon-' + c.id, x.glyph, x.warn ? 'amber' : 'dim')}
      <Box key={k + 'text-' + c.id} flexShrink={1} minWidth={0}><Text wrap="wrap" {...(x.warn ? { color: 'warning' } : { dimColor: true })}>{x.text}</Text></Box>
    </Box>)
  return (
    <Box key={'qtop-' + c.id} flexDirection="row" flexWrap="wrap" columnGap={2} rowGap={0.3} alignItems="flex-start">
      <Box key={'qkind-' + c.id} flexDirection="row" columnGap={0.5} alignItems="flex-start" flexShrink={0}>
        {kindMark(els, 'qkindicon-' + c.id, kind, true)}
        <Text color={SKY} weight="semibold">{word}</Text>
      </Box>
      {fact(waits, 'qwaits')}
      {fact(undo, 'qundo')}
    </Box>
  )
}

/* a line glyph in its own Box beside real Text: an Svg inside a Text is dropped (desktop-capabilities) */
function glyph(els: any, key: string, name: string, tone: string): any {
  const { Box, Svg } = els
  const p = glyphPicture(name, tone)
  return <Box key={key} flexShrink={0} height={1}><Svg source={p.source} alt={p.alt} width={p.width} height={p.height} /></Box>
}

/* a bold lead and its words, a glyph before them on a desktop ("Where:", "Why my pick:") */
function labelLine(els: any, key: string, icon: string, label: string, text: string): any {
  const { Box, Text } = els
  const words = <Text wrap="wrap"><Text weight="semibold">{label}</Text>{' ' + text}</Text>
  if (!icon) return <Box key={key}>{words}</Box>
  return (
    <Box key={key} flexDirection="row" columnGap={0.5} alignItems="flex-start">
      {glyph(els, key + '-icon', icon, 'dim')}
      <Box key={key + '-words'} flexShrink={1} minWidth={0}>{words}</Box>
    </Box>
  )
}

/* the ticks a card draws: its question's, at the version they were ticked at (a reword drops them) */
export const versionOf = (c: any): number => Number(c && c.version) || 1
export function ticksOf(view: QuestionsView, c: any): Set<number> {
  const t = view.ticks && view.ticks[c.id]
  return new Set(t && Array.isArray(t.on) && (t.v || 1) === versionOf(c) ? t.on : [])
}

/* a list the user ticks as they go: its label and "2 of 5" (ok ink once all are ticked), one row per item.
   A desktop's row is the box's picture and the words as real Text, one press over the whole row lit on hover;
   the terminal's a plain Button. Done, the rows draw their state with no press. */
function tickList(els: any, c: any, key: string, label: string, items: { lead: string; rest: string }[], view: QuestionsView, act: QuestionsActions,
  opts: CardOpts, live: boolean, desk: boolean): any {
  const { Box, Text, Button, Svg } = els
  const on = ticksOf(view, c)
  const n = items.filter((_, i) => on.has(i)).length
  const all = n === items.length
  const head = (
    <Box key={key + '-head'} flexDirection="row" columnGap={1}>
      <Text weight="semibold">{label}</Text>
      <Text {...(all ? { color: green(desk) } : { dimColor: true })}>{n + ' of ' + items.length}</Text>
    </Box>
  )
  const rows = items.map((it, i) => {
    const ticked = on.has(i)
    const rowKey = 'qtick-' + c.id + '-' + i
    const flip = () => { if (act.tick) act.tick(c.id, i, versionOf(c)) }
    const words = (
      <Text wrap="wrap" dimColor={ticked}>
        {it.lead ? <Text weight="semibold">{it.lead}</Text> : null}
        {it.rest ? (it.lead ? <Text dimColor>{' ' + it.rest}</Text> : it.rest) : null}
      </Text>
    )
    if (!desk) {
      const face = <Text wrap="wrap">{(ticked ? '[x] ' : '[ ] ')}{words}</Text>
      return <Box key={rowKey}>{live ? <Button key={'tick-' + c.id + '-' + i} plain onPress={flip}>{face}</Button> : face}</Box>
    }
    const p = tickPicture(ticked)
    return (
      <Box key={rowKey} flexDirection="row" columnGap={0.6} alignItems="flex-start" borderStyle="round" borderColor={CLEAR} padding={0} paddingX={0.4}
        {...(live ? { hover: { backgroundColor: LIT } } : {})}>
        {live ? tilePress(els, 'tick-' + c.id + '-' + i, opts.columns || WIDE, flip) : null}
        <Box key={rowKey + '-box'} flexShrink={0} height={1}>{Svg ? <Svg source={p.source} alt={p.alt} width={p.width} height={p.height} /> : null}</Box>
        <Box key={rowKey + '-words'} flexShrink={1} minWidth={0}>{words}</Box>
      </Box>
    )
  })
  return <Box key={key} flexDirection="column">{head}{rows}</Box>
}

/* a go's steps in order, numbered, a one-way step carrying a lock and "cannot be taken back" in warning ink */
function runList(els: any, c: any, runs: any[], desk: boolean): any {
  const { Box, Text } = els
  const rows = runs.map((r: any, i: number) => {
    const k = 'qrun-' + c.id + '-' + i
    const step = <Text wrap="wrap">{r.step}{r.note ? <Text dimColor>{' ' + r.note}</Text> : null}{!desk && r.oneWay ? <Text color="warning">{' (cannot be taken back)'}</Text> : null}</Text>
    const oneWay = desk && r.oneWay
      ? <Box key={k + '-oneway'} flexDirection="row" columnGap={0.5} flexShrink={0}>{glyph(els, k + '-lock', 'lock', 'amber')}<Text color="warning">cannot be taken back</Text></Box> : null
    return (
      <Box key={k} flexDirection="row" columnGap={1} alignItems="flex-start">
        <Box key={k + '-n'} flexShrink={0}><Text dimColor>{(i + 1) + '.'}</Text></Box>
        <Box key={k + '-step'} flexDirection="row" flexWrap="wrap" columnGap={1} flexShrink={1} minWidth={0}>{step}{oneWay}</Box>
      </Box>
    )
  })
  return <Box key={'qruns-' + c.id} flexDirection="column"><Text weight="semibold">A go runs, in order</Text>{rows}</Box>
}

/* two labelled groups (what the session checked, then what it did not, or what is not on screen),
   one under another, each as wide as the card; a group with no lines is left out */
type Half = { id: string; label: string; glyph: string; tone: string; ink: any; lines: string[]; dim?: boolean }
function duo(els: any, c: any, desk: boolean, halves: Half[]): any {
  const { Box, Text } = els
  /* not h: JSX compiles to h(), so a local h breaks every tag under it */
  const shown = halves.filter((half) => half.lines.length)
  if (!shown.length) return null
  const parts = shown.map((half) => {
    const k = 'qduo-' + c.id + '-' + half.id
    const lines = half.lines.map((l, i) => <Box key={k + '-' + i}><Text wrap="wrap" dimColor={!!half.dim}>{half.lines.length > 1 ? '- ' + l : l}</Text></Box>)
    return (
      <Box key={k} flexDirection="column" flexShrink={1} minWidth={0}>
        <Box key={k + '-label'} flexDirection="row" columnGap={0.5} alignItems="flex-start">
          {desk ? glyph(els, k + '-icon', half.glyph, half.tone) : null}
          <Text weight="semibold" {...half.ink}>{half.label}</Text>
        </Box>
        {lines}
      </Box>
    )
  })
  return <Box key={'qduo-' + c.id} flexDirection="column" rowGap={1}>{parts}</Box>
}

/* the card's dim foot line: the id, the name, who asked when no track places it, the track, the PC
   ("this PC" here) and the age, then the board link */
function footLine(els: any, c: any, opts: CardOpts, desk: boolean): any {
  const { Box, Text } = els
  const pc = opts.here && c.pc ? chipOf(c, opts.here).pc : null
  const meta = cardMeta({ ...c, pc: pc ? pc.text : c.pc }, opts.columns, false).filter((p: any) => !p.warn)
  const parts = [{ text: c.id + (c.name ? ' ' + c.name : '') }, ...meta]
  const words = parts.map((p: any, i: number) => {
    const sep = i < parts.length - 1 ? SEP.trimEnd() : ''
    return <Box key={'qmetapart-' + c.id + '-' + i} flexShrink={1}><Text dimColor wrap="wrap">{p.text + sep}</Text></Box>
  })
  const row: any[] = [<Box key={'qmetatext-' + c.id} flexShrink={1} flexDirection="row" flexWrap="wrap" columnGap={1}>{words}</Box>]
  if (c.url) row.push(wordLink(els, 'qlink-' + c.id, c.url, OUT, desk))
  return <Box key={'qmeta-' + c.id} flexDirection="row" columnGap={1} alignItems="flex-start">{row}</Box>
}

/* The answers, each as wide as the card, one under another; a desktop's are tiles a few px apart, the terminal's rows */
function answerTiles(els: any, c: any, view: QuestionsView, act: QuestionsActions, opts: CardOpts, stand: (() => void) | undefined, stripAt: string | undefined, desk: boolean): any {
  const { Box } = els
  const form: Form = c.kind === 'choice' ? 'gain' : 'row'
  const w = desk ? null : gridWidths(opts.columns as number, c.options)
  const rows = c.options.map((o: any) => optionRow(els, c, o, w, view, act, opts, form, stand, o.letter === stripAt ? stripTree(els, c, o, view, act, opts, desk) : null))
  const inner = !desk ? rows
    : <Box key={'qtiles-' + c.id} flexDirection="column" {...TILE_GAP}>{rows}</Box>
  return <Box key={'qgrid-' + c.id} flexDirection="column">{inner}</Box>
}

/* The card's one note field; keyed, its label is the n press beside it. */
export function noteField(els: any, c: any, view: QuestionsView, act: QuestionsActions, keyed: boolean, placeholder: string, submit?: () => void): any {
  const { Input } = els
  return <Input key={'qnote-' + c.id} {...(keyed ? {} : { label: c.options.length ? 'note' : 'answer' })} placeholder={placeholder}
    value={(view.drawn || {})[c.id] || ''} onInput={(v: string) => act.note(c.id, v)}
    onSubmit={(v: string) => { act.note(c.id, v); if (submit) submit() }} />
}

/* the strip under the pressed option: the note field, Answer now (records and
   delivers as a press always did), Queue answer (off the board until Send), Unqueue on a queued
   card, Cancel. The pane's pinned card keys them by digit; the band's chips open it too. */
export function stripTree(els: any, c: any, o: any, view: QuestionsView, act: QuestionsActions, opts: CardOpts, desk: boolean): any {
  const { Box, Text, Button, Input } = els
  const keys = !!opts.hotkeys
  const queued = queuedOf(c, view)
  const presses: any[] = [['now', 'Answer now', () => act.pick(c.id, o.letter, c.version), true]]
  if (act.queue) presses.push(['queue', 'Queue answer', () => (act.queue as any)(c.id, o.letter, c.version), false])
  if (queued && act.unqueue) presses.push(['unqueue', 'Unqueue', () => (act.unqueue as any)(c.id), false])
  presses.push(['cancel', 'Cancel', () => { if (act.strip) act.strip(c.id) }, false])
  const face = ([k, label, press, primary]: any) => {
    const key = 'q' + k + '-' + c.id
    const hotkey = keys ? (STRIP_KEYS as any)[k] : undefined
    if (desk) return pressFace(els, key + '-face', <Text>{label}</Text>, pressOver(els, key, cellWidth(label) + 1, press, hotkey), { chip: { pick: primary } })
    return <Button key={key} label={label} onPress={press} {...(primary ? { variant: 'primary' } : {})} {...(hotkey ? { hotkey } : {})} />
  }
  const keyed = keys && !!act.noteFocus && !c.options.some((x: any) => x.letter === 'n')
  /* every open strip carries the queue's count and Send while any answer is queued */
  const n = view.queued ? Object.keys(view.queued).length : 0
  const send = n && act.send ? (
    <Box key={'qsendrow-' + c.id} flexDirection="row" columnGap={2} rowGap={desk ? 0.6 : 0} flexWrap="wrap" alignItems="center">
      <Box key={'qsendcount-' + c.id} flexShrink={0}><Text color="warning">{queuedLabel(n)}</Text></Box>
      {face(['send', 'Send', () => (act.send as any)(), false])}
    </Box>
  ) : null
  return (
    <Box key={'qstrip-' + c.id} flexDirection="column" rowGap={desk ? 0.6 : 0} paddingTop={desk ? 0.4 : 0} paddingLeft={desk ? 0 : 2}>
      {Input ? noteField(els, c, view, act, keyed, 'a note sent with ' + o.token) : null}
      <Box key={'qstrippress-' + c.id} flexDirection="row" columnGap={2} rowGap={desk ? 0.6 : 0} flexWrap="wrap">{presses.map(face)}</Box>
      {send}
    </Box>
  )
}

/* a desktop card's options draw the fold ring when one of them unfolds; only an older answer has slots */
const ringRoom = (c: any) => c.options.some((o: any) => o.slots && o.slots.length)

/* row: a look's, a go's or a general's tile, its then and catch dim lines under the title; gain: a choice's
   tile, a check before what you get and a warning sign before the catch */
type Form = 'row' | 'gain'

/* One answer: its badge (the press), the title with the pick starred, what happens and the catch, and its token
   dim at the end. A desktop's tile is the press, lit whole on hover, the pick's outlined in sky;
   the terminal's row has the chip and title, then what happens and the catch, the pick's row tinted.
   An older answer's fold ring ends a desktop's row, the terminal's arrow follows the title. */
function optionRow(els: any, c: any, o: any, w: any, view: QuestionsView, act: QuestionsActions, opts: CardOpts, form: Form, stand?: () => void, strip?: any): any {
  const { Box, Text, Button } = els
  /* answered, a desktop's chosen badge is green with a check and the rest dim */
  const desk = opts.surface === 'desktop' && !!els.Svg
  const done = opts.answered || opts.ended
  const mine = !opts.ended && opts.answered === o.token
  /* the tile holding the open strip stays lit and takes no press of its own */
  const lit = !!strip
  const live = desk && !done && !lit
  const queued = !done && queuedOf(c, view) === o.letter
  const face = !done ? chipButton(els, c, o, view, act, !!opts.hotkeys, opts.surface, live)
    : opts.ended ? (desk ? badgeChip(els, o, 'other') : <Text dimColor>{o.letter}</Text>)
      : doneChip(els, o, mine, false, desk)
  /* done, the terminal's letter is a plain press saying what stands; a desktop's tile is */
  const chip = done && stand && !desk ? <Button key={'stand-' + o.token} plain onPress={stand}>{face}</Button> : face
  /* the pick's star stays sky on an answered card, so the user sees whether the answer matched it */
  const star = <Text color={starInk(desk)}>{STAR + ' '}</Text>
  const starred = !!o.pick
  /* the options not chosen on an answered or ended card read dim */
  const dim = !!done && !mine
  const slots = o.slots || []
  const isOpen = view.unfolded.has(o.token)
  const fold = () => act.toggle(o.token, c.id)
  const ring = desk && slots.length ? foldRing(els, isOpen, { key: 'oarrow-' + o.token, pressKey: 'unfold-' + o.token, press: fold }) : null
  const arrow = !slots.length || desk ? null
    : <Box key={'oarrow-' + o.token} flexShrink={0}><Button key={'unfold-' + o.token} plain label={isOpen ? OPEN : SHUT} onPress={fold} /></Box>
  /* a desktop's title flows word by word; a word too long breaks there, never to dots;
     the star is its own item */
  const words = String(o.option || '').split(' ').filter(Boolean)
  const flow = desk && words.length > 0
  const title = flow
    ? <Box key={'otitle-' + o.token} flexShrink={1} minWidth={0} marginRight={-0.5} flexDirection="row" flexWrap="wrap">
      {starred ? <Box key={'ostar-' + o.token} flexShrink={0}>{star}</Box> : null}
      {words.map((wd: string, i: number) => <Text key={'oword-' + o.token + '-' + i} wrap="wrap" dimColor={dim}>{wd + ' '}</Text>)}
    </Box>
    : <Box key={'otitle-' + o.token} flexShrink={1} minWidth={0}><Text dimColor={dim} wrap="wrap">{starred ? star : null}{o.option}</Text></Box>
  const tok = <Box key={'otok-' + o.token} flexShrink={0}><Text dimColor>{o.token}</Text></Box>
  const queuedMark = queued ? <Box key={'oqueued-' + o.token} flexShrink={0}><Text color="warning">queued</Text></Box> : null
  /* the rings stand in one column: a row with none keeps the ring's room when another option has one */
  const end = ring || (desk && ringRoom(c) ? foldGap(els, 'ogap-' + o.token) : null)
  const gain = form !== 'row'
  const line = (key: string, icon: string, tone: string, text: string, label = '') => (!desk || !gain
    ? <Box key={key + o.token}><Text dimColor={!gain || dim} wrap="wrap">{label + text}</Text></Box>
    : <Box key={key + o.token} flexDirection="row" columnGap={0.5} alignItems="flex-start">
      {glyph(els, key + 'icon-' + o.token, icon, dim ? 'dim' : tone)}
      <Box key={key + 'text-' + o.token} flexShrink={1} minWidth={0}><Text dimColor={dim} wrap="wrap">{text}</Text></Box>
    </Box>)
  const gets = o.gets ? line('ogets-', 'check', 'greenEdge', o.gets) : null
  const cost = o.catch ? line('ocatch-', 'warn', 'amber', o.catch, desk && gain ? '' : 'catch: ') : null
  const parts: any[] = []
  /* a desktop's cells start on one first line, never centered on the tallest */
  if (!desk) {
    /* the terminal: the chip and title in the option's column, what happens and the catch beside them */
    const cell = (
      <Box key={'ocell-' + o.token} width={w.option} flexShrink={0} flexDirection="row" columnGap={1}>
        <Box key={'ochip-' + o.token} flexShrink={0}>{chip}</Box>
        {title}
        {queuedMark}
        {arrow}
      </Box>
    )
    const happens = <Box key={'ohappens-' + o.token} flexDirection="column" flexGrow={1} flexShrink={1}>{gets || <Text> </Text>}{cost}</Box>
    parts.push(<Box key={'ocells-' + o.token} flexDirection="row" columnGap={1}>{cell}{happens}{tok}</Box>)
  } else {
    parts.push(
      <Box key={'ocells-' + o.token} flexDirection="row" columnGap={1} alignItems="flex-start">
        <Box key={'ochip-' + o.token} flexShrink={0} marginRight={1} height={1}>{chip}</Box>
        {/* the token ends the title's line only, so what happens and the catch take the tile's full width */}
        <Box key={'obody-' + o.token} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Box key={'ohead-' + o.token} flexDirection="row" columnGap={1} alignItems="flex-start" justifyContent="space-between">
            {title}
            <Box key={'oheadend-' + o.token} flexDirection="row" columnGap={1} flexShrink={0}>{queuedMark}{tok}</Box>
          </Box>
          {gets}{cost}
        </Box>
        {end}
      </Box>)
  }
  /* the slots in their fixed order, under the title; an empty one is never drawn */
  if (isOpen) {
    for (const s of slots) {
      parts.push(<Box key={'slot-' + o.token + '-' + s.id} paddingLeft={2}><Text dimColor={s.id !== 'headline'}>{slotLine(s)}</Text></Box>)
    }
  }
  if (strip) parts.push(strip)
  if (live) parts.unshift(tilePress(els, 'tile-' + o.token, opts.columns || WIDE, pressFor(c, o, view, act)))
  /* the done tile's press lights nothing: the look stays the answered one */
  else if (desk && done && stand) parts.unshift(tilePress(els, 'stand-' + o.token, opts.columns || WIDE, stand))
  /* an open card outlines the pick's tile in sky, an answered one the chosen tile in green;
     lit in sky, queued in amber; the terminal's lit row is framed, the frame in its padding's cells */
  const edge = done ? (mine ? green(desk) : false) : lit ? SKY : queued ? 'warning' : !!o.pick
  const look = desk ? tileLook(edge, live, lit)
    : { ...(o.pick ? { backgroundColor: TINT } : {}), ...(lit ? { borderStyle: 'round', borderColor: 'suggestion', paddingX: 0 } : {}) }
  return <Box key={'opt-' + o.token} flexDirection="column" paddingX={1} {...look}>{parts.filter(Boolean)}</Box>
}

/* a card reworded since it was told is one line and one press, no chips; the press
   pins the question in the Questions tab, as the index row's name press does there. */
function changedTree(els: any, c: any, line: string, act: QuestionsActions, surface?: string): any {
  const { Box, Text, Button } = els
  const words = c.id + SEP + line
  const face = <Text dimColor>{words}</Text>
  const open = () => { if (act.open) act.open(c.id) }
  const press = surface === 'desktop' && els.Svg ? pressFace(els, 'qchangedface-' + c.id, face, pressOver(els, 'qopen-' + c.id, cellWidth(words), open))
    : <Button key={'qopen-' + c.id} plain onPress={open}>{face}</Button>
  return <Box key={'qchanged-' + c.id} flexDirection="row">{press}</Box>
}

/* The first telling: the card drawn under the reply that asked. */
export function firstTellingTree(els: any, c: any, view: QuestionsView, act: QuestionsActions, opts: CardOpts = {}): any {
  const { Box } = els
  return <Box key={'telling-' + c.id} flexDirection="column" marginTop={1}>{cardTree(els, c, view, act, { ...opts, hotkeys: false })}</Box>
}

/* a one-field fix's words now and what they become, each quoted and clamped to two
   lines in the card's room (its border and padding, the label); a desktop's prose runs 1.2 a cell */
const CHANGE_LABELS = [['now', 'Now:'], ['becomes', 'Becomes:']]
function changeRows(els: any, n: number, change: any, columns?: number, desk = false): any {
  const { Box, Text } = els
  const room = Number(columns) > 0 ? Number(columns) - 4 - cellWidth('Becomes: ') - 2 : 0
  const width = room > 0 ? Math.floor(room * (desk ? 1.2 : 1)) : 60
  const rows = CHANGE_LABELS.map(([k, label]) => {
    const words = String(change[k] || '')
    return (
      <Box key={'ov' + k + '-' + n} flexDirection="row" columnGap={1} alignItems="flex-start">
        <Box key={'ov' + k + 'label-' + n} flexShrink={0}><Text dimColor>{label}</Text></Box>
        <Box key={'ov' + k + 'words-' + n} flexShrink={1}>{words ? <Text>{'"' + clampWords(words, width, 2) + '"'}</Text> : <Text dimColor>(empty)</Text>}</Box>
      </Box>
    )
  })
  return <Box key={'ovchange-' + n} flexDirection="column">{rows}</Box>
}

/* an override request under the reply that made it, slim: a reversal's lead loud on top,
   the session's summary, what the board measured, its page, and its act and Keep (overrideCard). */
export function overrideTellingTree(els: any, m: any, press: (decision: string) => void, surface?: string, columns?: number): any {
  const { Box, Text, Button } = els
  const desk = surface === 'desktop' && !!els.Svg
  const n = m.request
  const head: any[] = []
  if (m.lead) head.push(<Box key={'ovlead-' + n}><Text color="warning" bold>{m.lead}</Text></Box>)
  head.push(<Box key={'ovtitle-' + n} flexDirection="row" columnGap={1}>
    <Box key={'ovid-' + n} flexShrink={0}><Text bold>{m.title}</Text></Box>
    <Box key={'ovwhat-' + n} flexShrink={1}><Text dimColor>{m.what}</Text></Box>
  </Box>)
  if (m.records) head.push(<Box key={'ovrecs-' + n}><Text dimColor>{m.records}</Text></Box>)
  const meta: any[] = [<Box key={'ovmeasured-' + n} flexShrink={1}><Text dimColor>{m.measured}</Text></Box>]
  if (m.url) meta.push(wordLink(els, 'ovlink-' + n, m.url, 'before and after ' + OUT, desk))
  const groups: any[] = [
    <Box key={'ovhead-' + n} flexDirection="column">{head}</Box>,
    <Box key={'ovsummary-' + n}><Text>{m.summary}</Text></Box>,
  ]
  if (m.change) groups.push(changeRows(els, n, m.change, columns, desk))
  groups.push(<Box key={'ovmeta-' + n} flexDirection="row" columnGap={2} flexWrap="wrap">{meta}</Box>)
  const foot: any[] = m.presses.map((p: any) => {
    const key = 'ovpress-' + p.decision + '-' + n
    const act = () => press(p.decision)
    return desk ? pressFace(els, key + '-face', <Text>{p.label}</Text>, pressOver(els, key, cellWidth(p.label) + 1, act), { chip: {} })
      : <Button key={key} label={p.label} onPress={act} />
  })
  if (m.line) {
    const look = m.state === 'allow' ? { color: green(desk) } : m.state === 'changed' || m.state === 'expired' ? { color: 'warning' } : { dimColor: true }
    foot.unshift(<Box key={'ovstate-' + n} flexShrink={1}><Text {...look}>{m.line}</Text></Box>)
  }
  if (foot.length) groups.push(<Box key={'ovfoot-' + n} flexDirection="row" columnGap={2} flexWrap="wrap">{foot}</Box>)
  const frame = m.state === 'allow' ? { borderColor: green(desk) } : { borderDimColor: true }
  return (
    <Box key={'ovtelling-' + n} flexDirection="column" marginTop={1}>
      <Box key={'ovcard-' + n} flexDirection="column" rowGap={1} borderStyle="round" {...frame} paddingX={1}>{groups}</Box>
    </Box>
  )
}

/* The reply as the engine draws it, the cards of the asks its turn made under it, and under the
   last card the reply's footer, drawn as the reply's own text is. */
export function underReply(els: any, reply: any, cards: any[], footer = ''): any {
  const { Box, Text, Markdown } = els
  const foot = !footer ? null : (
    <Box key="askerdo-reply-foot" flexDirection="column" marginTop={1}>
      {Markdown ? <Markdown key="askerdo-reply-foot-text" text={footer} /> : <Text key="askerdo-reply-foot-text">{footer}</Text>}
    </Box>
  )
  return <Box key="askerdo-reply" flexDirection="column">{reply}{cards}{foot}</Box>
}

export function questionsLoading(els: any): any {
  const { Box, Text } = els
  return <Box key="questions"><Text dimColor>Reading the questions...</Text></Box>
}
