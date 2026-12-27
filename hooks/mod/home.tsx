/* The AskerDo pane: one pane
 * with five tabs, Home, Questions, Tracks, Settings and Guide, as text buttons, the board link beside
 * them on every tab; Home holds the band's calls and status row, then this project's activity as the
 * tray's console shows it, the filter widening it to every project. Drawn from the model
 * alone; index.ts owns the reads and the writes. */
import { NOW_NARROW_PX, NOW_WIDE_PX, PANE_TABS, ageText, TAB_FACE, cellNarrow, cellPx, tabLabels, crumbWords, paneFontOf, crewFold, crewMark, cellWidth, clampWords, fillGlyph, flightWords, kindPicture, markPicture, nowPicture, pageParts, paneMeasure, paneTitle, roadMarkPicture, roadPicture, stepGridPicture, keyMeterPicture, NOW_KEY_ROW, stepMeterPicture, textMeasure, whereParts, workerMark } from '../../lib/mod-core.mjs'
import { AGENTS_LINE, AGENT_LINE, NOW_AT, NOW_LINE, NOW_TICK, PRESS_LIT, PRESS_RIM, SKY, agentRow, factPart, linkLine, linkOver, liveClient, pressFace, pressInside, pressOver, wordLink } from './status.tsx'
import { FOLD_CELLS, fitWords, foldHead, paneCells } from './fold.tsx'
import { HOLD_WORDS } from '../../server/web/draw.mjs'
import { beadPicture } from '../../lib/pane-header.mjs'

export type PaneTab = 'home' | 'activity' | 'questions' | 'tracks' | 'settings' | 'guide'
export type TabCounts = { questions?: number; tracks?: number; settings?: number }

/* rows: feedRows' (day headings and lines), null before the first read; wide: every project's;
   seed: the text the filter field is drawn with, never the typed filter, which trails the typing */
export type FeedView = { rows: any[] | null; filter: string; seed?: string; wide: boolean; error?: string; more?: number }
/* what a drawing past the mod's ceiling leaves out: the finished rows, and the running rows past a count */
export type FlightCut = { done?: boolean; run?: number }

const OUT = '↗'
/* a tab face's grey, one alpha reading on both themes as the band's chips do */
const TAB_REST = 'rgba(128, 128, 128, 0.22)', TAB_LIT = 'rgba(128, 128, 128, 0.34)'

/* The tab row over the tab's body: every tab a button with its count, the shown one
   filled primary; a press redraws this same pane. Top, the project's line (projectLine), above the tab row.
   the desktop draws its drawn header (head, paneHeader) in place of both; the terminal keeps its text tabs */
export function askerdoPane(els: any, tab: PaneTab, counts: TabCounts, board: string | undefined, onTab: (t: PaneTab) => void, body: any, top?: any, columns?: number, head?: any): any {
  const { Box, Button } = els
  if (head) return <Box key="askerdo-pane" flexDirection="column" rowGap={paneFontOf() === 'system' ? 0.25 : 1}>{head}{body}</Box>
  /* the words drop to icons where the row would take a second line; the board link shares the row,
     its words and the row's two-cell gap off the tabs' room */
  const cols = Number(columns) > 0 ? Number(columns) : 0
  const roomBy = (words: string) => (cols ? cols - (board ? words.length + 2 : 0) : Infinity)
  /* where no form of the tabs fits beside the link's words, the link is its arrow alone */
  let linkWords = 'board ' + OUT
  let fit = tabLabels(tab, counts, roomBy(linkWords), false, 1)
  if (board && fit.width > roomBy(linkWords)) {
    const arrow = tabLabels(tab, counts, roomBy(OUT), false, 1)
    if (arrow.width <= roomBy(OUT)) { fit = arrow; linkWords = OUT }
  }
  /* a tab never shrinks, so a pane narrower than every form wraps the row rather than cutting a word;
     a tab not shown keeps its plain dim words, a bracket each would drop them to icons sooner */
  const tabs = fit.tabs.map(({ id, label }: any) => {
    const on = id === tab
    return <Box key={'tabbox-' + id} flexShrink={0}><Button key={'tab-' + id} label={label} onPress={() => onTab(id)} {...(on ? { variant: 'primary' } : { plain: true, dimColor: true })} /></Box>
  })
  const row: any[] = [<Box key="pane-tab-buttons" flexDirection="row" columnGap={1} rowGap={0.5} flexWrap="wrap" alignItems="center" flexShrink={1} minWidth={0}>{tabs}</Box>]
  if (board) row.push(wordLink(els, 'pane-board', board, linkWords, false))
  return (
    <Box key="askerdo-pane" flexDirection="column" rowGap={1}>
      {top || null}
      <Box key="pane-tabs" flexDirection="row" justifyContent="space-between" alignItems="center" columnGap={2} rowGap={0.5} flexWrap="wrap">{row}</Box>
      {body}
    </Box>
  )
}

/* the desktop pane's drawn header (lib/pane-header.mjs), sized from bodyColumns on every draw, with a press
   laid over each of its zones as the track map's are: press(k) answers a zone's act in the pane, else its link.
   an empty frame of the picture's size holds the Box's height while a fresh source loads, the picture laid over it.
   card: the band part's card a press opened, under the picture */
/* a picture's Box keeps its height in 20 px rows: the app's draw takes the loaded picture out of the old tree
   before it swaps, and a Box gone short above a focused field pulls the window up by that much. The header's picture
   scales with the body by up to a cell, so its Box keeps the tallest that can be, a few px over at most */
const heldRows = (px: number) => px / 20
export function paneHeader(els: any, pic: any, press: (k: string) => { key: string; go?: () => void; href?: string } | null, card?: any): any {
  const { Box, Svg } = els
  const svgW = Math.min(SVG_MAX, pic.width * 2)
  const frame = '<svg xmlns="http://www.w3.org/2000/svg" width="' + pic.width + '" height="' + pic.height + '" viewBox="0 0 ' + pic.width + ' ' + pic.height + '"/>'
  /* the picture fills the body's whole width, scaled by the floor's fraction of a cell, its zones shared out in its proportions;
     laid lowest first, so the empty picture over a zone's top lies under the zones above it */
  const zones = [...pic.zones].sort((a: any, b: any) => b.y - a.y).map((z: any) => {
    const p = press(z.k)
    return p ? zoneOver(els, z, p.go || null, p.href, pic.height, p.key, pic.width) : null
  })
  /* Reserve part of the gap below the System header for a wider face
     (8.203 px per cell in Microsoft YaHei UI). Only the scroll reserve
     uses this estimate. The zones follow the actual frame at any width. */
  const system = paneFontOf() === 'system'
  const room = heldRows(pic.height * (1 + cellPx() / pic.width))
  const picture = (
      <Box key="pane-head-pic" flexShrink={0} width="100%" {...(system ? {} : { minHeight: room })}>
        <Box key="pane-head-frame" width="100%" flexShrink={0}><Svg source={frame} alt="" width={svgW} /></Box>
        <Box key="pane-head-drawn" position="absolute" top={0} left={0} width="100%" height="100%"><Svg source={pic.source} alt={pic.alt} width={svgW} /></Box>
        {zones}
      </Box>
  )
  return (
    <Box key="pane-head" flexDirection="column" rowGap={system && card ? 0.25 : 1} flexShrink={0}>
      {system ? <Box key="pane-head-room" flexShrink={0} alignItems="flex-start" minHeight={room * 8.203 / cellPx()}>{picture}</Box> : picture}
      {card || null}
    </Box>
  )
}

/* Home's top: the warnings, then the band's copy in its border, its questions left to the Questions tab */
function homeTop(els: any, copy: any[], behind?: string, drift?: { text: string; href?: string } | null, surface?: string, font?: string): any[] {
  const { Box, Text } = els
  const band = copy.filter(Boolean)
  return [
    /* a board older than this PC says so first */
    behind ? <Box key="home-behind"><Text color="warning" wrap="wrap">{behind}</Text></Box> : null,
    /* what the project's pointers cite that drifted, read at the session's start */
    drift ? <Box key="home-drift" flexDirection="column"><Text color="warning" wrap="wrap">{drift.text}</Text>
      {drift.href ? wordLink(els, 'home-drift-open', drift.href, "the doctor's runs " + OUT, surface === 'desktop') : null}</Box> : null,
    /* this session's font read failed, the first since one worked */
    font ? <Box key="home-font"><Text dimColor wrap="wrap">{font}</Text></Box> : null,
    /* on the desktop the header carries the status row, so a copy with no call draws nothing */
    band.length || surface !== 'desktop' ? <Box key="home-band" flexDirection="column" rowGap={1} borderStyle="round" borderDimColor paddingX={1}>
      {band.length ? band : <Text dimColor>Nothing waiting.</Text>}
    </Box> : null,
  ]
}

/* Home: the band's copy in a rounded dim border (the pane has no band background), then
   the agents, then where we stand; Activity has a tab of its own */
export function homeTree(els: any, copy: any[], graph?: any, agents?: any, versions?: { pc: string; board: string; behind: string }, guide?: () => void,
  drift?: { text: string; href?: string } | null, surface?: string, font?: string): any {
  const { Box } = els
  const parts: any[] = [
    ...homeTop(els, copy, versions && versions.behind, drift, surface, font),
    /* the agents draw above where we stand */
    agents || null,
    graph || null,
    ...feedTail(els, versions, guide),
  ]
  return <Box key="home" flexDirection="column" rowGap={1}>{parts}</Box>
}

/* the Activity tab: its heading, the filter, the rows newest first under a dim heading per day,
   and a line for the older rows its drawing leaves out. open: a row's press into the pane's own view of its record */
export function activityTree(els: any, feed: FeedView, onFilter: (v: string) => void, surface?: string, columns?: number,
  open?: (e: any) => (() => void) | null): any {
  const { Box, Text, Input } = els
  const more = feed.more || 0
  /* the heading stays whole; its note takes the narrow row's squeeze */
  const title = <Text weight="semibold" size="heading">Activity</Text>
  const note = <Box key="feed-note" flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{feed.wide ? 'every project, newest first' : 'this project, newest first'}</Text></Box>
  const parts: any[] = [<Box key="feed-head" flexDirection="row" columnGap={2} alignItems="center"><Box key="feed-title" flexShrink={0}>{title}</Box>{note}</Box>]
  /* a phone draws no field */
  if (Input) parts.push(<Input key="feed-filter" placeholder="filter by words, kind or id" value={feed.seed ?? feed.filter} onInput={onFilter} onSubmit={onFilter} />)
  const lines: any[] = []
  if (feed.error) lines.push(<Box key="feed-error"><Text dimColor>{feed.error}</Text></Box>)
  else if (!feed.rows) lines.push(<Box key="feed-loading"><Text dimColor>Reading the activity...</Text></Box>)
  else if (!feed.rows.length && !(more > 0)) {
    lines.push(<Box key="feed-empty"><Text dimColor>{feed.wide ? 'Nothing in any project matches that.' : 'Nothing has moved in this project yet; type in the filter to see every project.'}</Text></Box>)
  }
  for (const r of feed.rows || []) lines.push(r.heading ? dayRow(els, r.heading) : feedRow(els, r, surface, columns, open))
  if (more > 0) lines.push(<Box key="feed-more"><Text dimColor wrap="wrap">{more + ' older rows are not drawn here; the filter finds them.'}</Text></Box>)
  parts.push(<Box key="feed" flexDirection="column" rowGap={1}>{lines}</Box>)
  return <Box key="activity" flexDirection="column" rowGap={1}>{parts}</Box>
}

/* the one pointer at the Guide tab, beside the version it describes; at Home's foot, the tab the pane opens on */
function feedTail(els: any, versions?: { pc: string; board: string; behind: string }, guide?: () => void): any[] {
  const { Box, Text, Button } = els
  return [
    guide ? <Box key="home-guide" flexDirection="row"><Button key="home-guide-open" plain dimColor label="How it all works: the Guide tab" onPress={guide} /></Box> : null,
    versions ? <Box key="home-versions"><Text dimColor wrap="wrap">{versions.pc + '; ' + versions.board}</Text></Box> : null,
  ].filter(Boolean)
}

/* the agents in flight, above Activity, drawn only while one runs. Shut, one
   line: the deepest running agent's bar, the counts and its depth; open, the counts and a
   row per running agent, then the finished ones dimmed in their own fold, shut by default.
   the heading is the fold; index.ts keeps which. */
export type CrewMore = { has: (id: string) => boolean; toggle: (id: string) => void }
/* why the rows draw as plain text after the app tore their live pieces down; drawn in the tree, never in a live piece.
   the longest form whose measured width fits the line, each saying why and that the rows go live again; the last
   fits a 238 px pane in every font */
export const PAUSED_FORMS = ['This PC is busy, so the app dropped the rows that update in place: plain text until it calms, then live again.',
  'This PC is busy: plain text until it calms, then live again.', 'PC busy: live once calm']
export function pausedLine(els: any, cols = 0): any {
  const { Box, Text } = els
  const words = PAUSED_FORMS.find((t) => !(cols > 0) || paneCells(t) <= cols) || PAUSED_FORMS[PAUSED_FORMS.length - 1]
  return <Box key="agents-paused" minWidth={0}><Text dimColor wrap="truncate-end">{words}</Text></Box>
}
export function agentsTree(els: any, am: any, open: boolean, onToggle: () => void, surface?: string, columns?: number, done?: { open: boolean; toggle: () => void }, stop?: StopView, cut?: FlightCut,
  more?: CrewMore, paused?: boolean): any {
  const { Box, Text, Svg } = els
  const desk = surface === 'desktop' && !!Svg
  const cols = Number(columns) > 0 ? Number(columns) : 0
  const p = agentsHeadLive(am, open, desk, columns)
  const b = p.bar
  /* the deepest agent's bar and the line turn over in place together where a Client draws them */
  const live = liveClient(els, AGENTS_LINE, p, '100%')
  const bar = live || !b ? null : b.pic ? <Box key="agents-deep" flexShrink={0}><Svg source={b.pic.source} alt={b.pic.alt} width={b.pic.width} height={b.pic.height} /></Box>
    : <Box key="agents-deep" flexShrink={0}><Text {...b.ink}>{b.glyph}</Text></Box>
  const head = foldHead(els, { key: 'agents-head', press: 'agents-toggle', open, toggle: onToggle, desk, cols: Number(columns) > 0 ? Number(columns) : 200, line: HEAD_LINE, gap: 2,
    title: <Text weight="semibold" size="heading">Agents</Text>,
    rest: [bar, <Box key="agents-sum" flexGrow={1} flexShrink={1} minWidth={0}>{live || <Text dimColor wrap="truncate-end">{p.text}</Text>}</Box>] })
  const row = (r: any) => agentLine(els, r, 'agent-', desk, cols, stop)
  /* a running dispatch's own agents stay under it; a finished one's go into the fold with it.
     under a parent with many, the ones that need you, then the rest behind one line */
  const crews = (list: any[]) => list.flatMap((r: any, i: number) => {
    if (Number(r.under) > 0 && i > 0) return []
    const kids: any[] = []
    for (let j = i + 1; j < list.length && Number(list[j].under) > Number(r.under); j++) kids.push(list[j])
    const f = crewFold(kids, !!(more && more.has(r.id)))
    const line = f.more ? [{ cutLine: crewLine(els, 'agents-more-' + r.id, f.more, () => { if (more) more.toggle(r.id) }, desk, cols, 3) }] : []
    return [r, ...f.first, ...line, ...f.rest]
  })
  const rows = open ? cutRun(els, 'agents', crews(am.rows.filter((r: any) => !r.ended)), cut, 'agents').map((r: any) => (r.cutLine || row(r))) : []
  const ended = am.rows.filter((r: any) => r.ended)
  if (open && ended.length) rows.push(cut && cut.done ? cutDone(els, 'agents', ended.filter((r: any) => !r.under).length, 'finished agents', 'each one\'s report is in the session')
    : doneFold(els, 'agents', ended, row, !!(done && done.open), () => { if (done) done.toggle() }, desk, Number(columns) > 0 ? Number(columns) : 200))
  return <Box key="agents" flexDirection="column" rowGap={1}>{[head, ...(paused ? [pausedLine(els, cols)] : []), ...rows]}</Box>
}

/* an agent's one line wherever it draws (the Agents section, a Right now row's card, under the agent that
   started it): the meter, name and detail turning over in place (live, the Client's key prefix), the stop column at
   its end; a finished one's is fixed. cols: the room it fits in */
export function agentLine(els: any, r: any, prefix: string, desk: boolean, cols: number, stop?: StopView, live: string = AGENT_LINE, tag = ''): any {
  const inner = agentRow(els, stopWords(fitRow(r, cols, desk), stop, desk), prefix, desk, r.done ? undefined : live + r.id + tag)
  return r.done ? inner : stopRow(els, prefix, r, inner, desk, stop)
}
/* the line the rest of a parent's agents fold behind: how many, running and done, and the highest context among them */
function crewLine(els: any, key: string, m: any, toggle: () => void, desk: boolean, cols: number, indent: number): any {
  const { Box, Text } = els
  const room = Math.max(10, (cols || 200) - indent)
  /* the words wrap on a narrow pane; the highest context shows only where the line has room for it */
  const words = paneCells(m.words)
  const high = m.highest && (!desk || words + paneCells(m.highest) + 1 <= room - FOLD_CELLS + 2)
  const head = foldHead(els, { key: key + '-head', press: key + '-fold', open: m.open, toggle, desk, cols: room, title: <Text wrap="wrap">{m.words}</Text>, titleCells: words,
    rest: high ? [<Box key={key + '-fill'} flexGrow={1} />, <Box key={key + '-hi'} flexShrink={0}><Text dimColor>{m.highest}</Text></Box>] : [] })
  return <Box key={key} paddingLeft={indent}>{head}</Box>
}

/* The heading's live piece as plain data: shut, the deepest running agent's bar (the desktop's picture,
   else a dim glyph) beside the line; open, the line alone: what agentsTree draws and its Client is answered */
export function agentsHeadLive(am: any, open: boolean, desk: boolean, columns?: number): any {
  const deep = open ? null : am.deepest
  const m = deep && desk ? deep.meter : null
  const glyph = deep && !m ? fillGlyph(deep.pct) : ''
  const bar = m ? { pic: m, gap: 2 } : glyph ? { glyph, ink: { dimColor: true }, gap: 2 } : null
  return { text: agentsLine(am, open, desk, columns), wrap: 'truncate-end', bar }
}

/* The line beside the Agents heading. Shut: the deepest running agent's bar, then the longest
   running time where the whole line has the room, else the counts and depth; open: the counts */
export function agentsLine(am: any, open: boolean, desk: boolean, columns?: number): string {
  if (open) return am.running + ' running' + (am.done ? ', ' + am.done + ' done' : '')
  const m = desk ? am.deepest.meter : null
  const glyph = m ? '' : fillGlyph(am.deepest.pct)
  const barCells = m ? Math.ceil(m.width / 8) + 2 : glyph ? cellWidth(glyph) + 2 : 0
  /* the heading, its gaps and the fold's ring or arrow; the desktop's by the pane's own widths */
  const room = !(Number(columns) > 0) ? 0 : desk ? Number(columns) - FOLD_CELLS - headCells('Agents') - 2 - (m ? m.width / cellPx() + 2 : 0)
    : Number(columns) - cellWidth('Agents') - FOLD_CELLS - 6 - barCells
  const fit = (s: string) => (desk ? fitWords(s, room) : clampWords(s, room, 1))
  const timed = am.timed || am.summary
  return room > 0 ? (fit(timed) === timed ? timed : fit(am.summary)) : timed
}

/* the running rows past the cut's count fold into one row saying how many and where they show */
function cutRun(els: any, prefix: string, rows: any[], cut: FlightCut | undefined, what: string): any[] {
  if (!cut || !(Number(cut.run) >= 0) || rows.length <= Number(cut.run)) return rows
  const { Box, Text } = els
  const kept = rows.slice(0, Number(cut.run))
  const n = rows.length - kept.length
  const where = what === 'agents' ? 'the session shows each one as it works' : 'the app\'s background tasks list shows each one'
  return [...kept, { cutLine: <Box key={prefix + '-run-more'}><Text dimColor wrap="wrap">{'and ' + n + ' more running; ' + where + '.'}</Text></Box> }]
}
/* the finished rows given way, one line in place of their fold */
function cutDone(els: any, prefix: string, n: number, what: string, where: string): any {
  const { Box, Text } = els
  const one = n === 1 ? what.replace(/s$/, '') + ' is' : what + ' are'
  return <Box key={prefix + '-done-cut'}><Text dimColor wrap="wrap">{n + ' ' + one + ' not listed here while Home holds this much; ' + where + '.'}</Text></Box>
}

/* the finished agents under one fold, its heading the count; shut, their
   jobs follow it cut at the row's end, as a Tracks section's names do. The session's dispatches alone.
   Background's finished tasks too; the prefix keeps each fold's keys and press apart */
const doneCuts = new Map<string, { names: string; cut: string }>()
function doneFold(els: any, prefix: string, ended: any[], row: (r: any) => any, open: boolean, toggle: () => void, desk: boolean, cols: number): any {
  const { Box, Text } = els
  const tops = ended.filter((r: any) => !r.under)
  const title = tops.length + ' done'
  const room = desk ? cols - FOLD_CELLS - paneCells(title, 600) - 1 : cols - cellWidth(title) - 4
  const names = tops.map((r: any) => r.job).join(', ')
  /* the same names in the same room cut the same way: a long list is measured once, not on every draw */
  const k = prefix + '|' + desk + '|' + room
  const was = doneCuts.get(k)
  const fitted = !open && room >= 10 ? (was && was.names === names ? was.cut : desk ? fitWords(names, room) : clampWords(names, room, 1)) : ''
  if (!open && room >= 10) { doneCuts.delete(k); doneCuts.set(k, { names, cut: fitted }); if (doneCuts.size > 8) doneCuts.delete(doneCuts.keys().next().value as string) }
  const rest = !open && room >= 10 ? [<Box key={prefix + '-done-names'} flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{fitted}</Text></Box>] : []
  const head = foldHead(els, { key: prefix + '-done-head', press: prefix + '-done-fold', open, toggle, desk, cols, title: <Text weight="semibold">{title}</Text>, rest })
  return <Box key={prefix + '-done'} flexDirection="column" rowGap={1}>{[head, ...(open ? ended.map(row) : [])]}</Box>
}

/* The stop column: at the right edge of every running row, agents and background alike,
   so each button lines up under the last; a row TaskStop cannot take keeps it empty. On the desktop it is
   as wide as its square button, one 20 px text line each way, so the names get the room */
const stopDesk = () => 20 / cellPx()
const STOP_LINES = 1
const STOP_TERM = 10
export type StopView = { state: (id: string) => string; press: (id: string, job: string) => void }
const stopCells = (desk: boolean) => (desk ? stopDesk() : STOP_TERM)

/* a running row's name cut at a whole word in the room its indent, bar and the stop column leave, so the
   column never moves; the job's bold measured as drawn. On the desktop its detail keeps to two
   lines where it can, the depth's limit going first, then the depth, which the meter shows. The live
   line's props are fitted the same way */
export function fitRow(r: any, cols: number, desk: boolean, stop = true): any {
  if (!(cols > 0)) return r
  /* a background row's lead on the desktop is its kind's icon (status.tsx agentLive) */
  const bar = desk ? (r.meter ? r.meter.width / cellPx() + 1 : r.kind ? kindPicture(r.kind, r.done, r.bare).width / cellPx() + 1 : 0) : r.kind ? 0 : 2
  const indent = 3 * Math.min(2, Number(r.under) || 0)
  /* a finished row has no stop column and its name wraps whole; its detail keeps to two lines as a running one's.
     in the agents card (no stop column) every row's detail keeps to one line, cut as a running one's */
  if (r.done) {
    const detail = desk && !stop ? fitDetail(r, cols - indent - bar, 1, true) : desk && r.depth ? fitDetail(r, cols - indent - bar) : r.detail
    return detail === r.detail ? r : { ...r, detail }
  }
  /* a cell spare, and the stop column and its gap where the row has one (the agents card's has none) */
  const room = cols - indent - bar - (stop ? stopCells(desk) + 2 : 1)
  if (!desk) {
    const job = clampWords(r.job, room, 1)
    return job === r.job ? r : { ...r, job }
  }
  /* the app faults a live line that changes size on renders nothing asked for, so its rows come from
     the width (the detail with its ticking fields at their widest) and the detail is cut to them. The name's
     room keeps a cell spare for its bold; the dim line's wrap takes it. The job and a refused stop's
     words never tick, so the agents card's job takes up to two lines (Home's keeps one) and the refusal three */
  const job = cutLines(r.job, room, stop ? 1 : 2, 600)
  /* only a row with a stop column draws a refusal: the agents card's rows keep the size the card drew, one detail line.
     lines: the detail's alone, its fixed height; the job never ticks and takes the lines it draws in */
  const lines = !stop ? 1 : r.refused ? Math.min(3, wrapLines(String(r.detail), room + 1)) : Math.min(2, Math.max(wrapLines(widest(r) + (r.depth ? ', 999k' : ''), room + 1), r.waits ? wrapLines(widest(r) + ', ' + unbroken('waits on you'), room + 1) : 1))
  return { ...r, job, detail: fitDetail(r, room + 1, lines, true), lines }
}
/* words the renderer never breaks between, and wrapLines measures as one */
export const unbroken = (s: string) => s.split(' ').join(String.fromCharCode(160))
/* a running row's detail with the fields that tick at their widest: the time, the calls (the tool in use takes what is left) */
const widest = (r: any) => [r.stem, '9h 59m', ...(r.kind ? [] : ['999 calls'])].filter(Boolean).join(', ')
const WIDE_TOOL = ', in PowerShell'
const TOOL_LEAST = 2

/* lines a dim line takes wrapped at whole words in `room` cells */
function wrapLines(s: string, room: number, weight = 400): number {
  let n = 1, line = ''
  for (const w of s.split(' ')) {
    const t = line ? line + ' ' + w : w
    if (!line || paneCells(t, weight) <= room) line = t
    else { n++; line = w }
  }
  return n
}
/* s in `n` lines of `room` cells, cut after its last whole word that fits */
function cutLines(s: string, room: number, n: number, weight = 400): string {
  if (wrapLines(s, room, weight) <= n) return s
  const words = s.split(' ')
  for (let k = words.length - 1; k > 0; k--) {
    const cut = words.slice(0, k).join(' ').replace(/[,;:]$/, '') + '…'
    if (wrapLines(cut, room, weight) <= n) return cut
  }
  return words[0] + '…'
}
/* the detail in `n` lines: the depth's limit goes first, then the depth (the meter shows it); a live line's
   (sized) last words then, so it never takes a line its size has not */
function fitDetail(r: any, room: number, n = 2, sized = false): string {
  const whole = String(r.detail || '')
  const tool = !r.done && r.tool && whole.endsWith(', ' + r.tool) ? String(r.tool) : ''
  /* the last call or the wait in the tool's place, whole where it fits, else left out */
  const tail = !r.done && !tool && r.tail && whole.endsWith(', ' + r.tail) ? String(r.tail) : ''
  const end = tool || tail
  const d = end ? whole.slice(0, -end.length - 2) : whole
  const fits = (s: string) => wrapLines(s, room) <= n
  /* a running row's parts are picked against its widest form, so they hold between ticks;
     the tool in use, which comes and goes, takes only the room they leave */
  if (sized && !r.done) {
    /* the limit's words give way to a tool as wide as PowerShell, on every tick alike; the depth stays */
    const wideDepth = r.depth ? String(r.depth).replace(/^\S+/, '999k') : ''
    /* each drop is decided on the widest form, so a row's parts hold as its time and calls grow */
    const k = r.kind ? 0 : fits(widest(r) + (wideDepth ? ', ' + wideDepth : '') + WIDE_TOOL) ? 0
      : !wideDepth || fits(widest(r) + ', ' + wideDepth.replace(/ of \S+$/, '')) ? 1 : 2
    /* a wait on you keeps its words whole, the depth giving way first */
    const held = tail && r.waits ? ', ' + unbroken(tail) : ''
    for (let j = k; j <= 2; j++) { const s = dropParts(d, r.depth, j); if (fits(s + held)) return tool ? withTool(s, tool, fits) : !held && tail && fits(s + ', ' + tail) ? s + ', ' + tail : s + held }
    /* past the depth, the parts before a wait give way from the end, so the wait still shows */
    if (held) { const parts = dropParts(d, r.depth, 2).split(', '); for (let m = parts.length - 1; m >= 1; m--) { const c = parts.slice(0, m).join(', ') + held; if (fits(c)) return c } }
    return cutLines(dropParts(d, r.depth, 2) + held, room, n)
  }
  if (fits(d)) return r.detail
  const forms = r.depth && d.endsWith(r.depth) ? [d.replace(/ of \S+$/, ''), d.slice(0, -r.depth.length).replace(/, $/, '')] : []
  if (!sized) return forms.find(fits) || forms[1] || r.detail
  return forms.find(fits) || cutLines(forms[1] || d, room, n)
}
/* the parts, then the tool in use where it fits, its name cut to the room left where it does not; the floor counts
   the name's letters after "in ", so a name of wide letters is cut where a narrow one is; under two, none */
function withTool(s: string, tool: string, fits: (s: string) => boolean): string {
  if (fits(s + ', ' + tool)) return s + ', ' + tool
  const least = tool.indexOf(' ') + 1 + TOOL_LEAST
  for (let i = tool.length - 1; i >= least; i--) { const t = s + ', ' + tool.slice(0, i) + '…'; if (fits(t)) return t }
  return s
}

/* the detail with its last k parts left out: 1 the depth's limit, 2 the depth */
function dropParts(s: string, depth: string, k: number): string {
  if (k >= 1 && depth && s.endsWith(depth)) return k >= 2 ? s.slice(0, -depth.length).replace(/, $/, '') : s.replace(/ of \S+$/, '')
  return s
}

/* while a row's stop is armed its detail line says to press again, and while it stops it says so;
   the desktop's column holds the square alone. The terminal keeps its words in the column */
export function stopWords(r: any, stop: StopView | undefined, desk: boolean): any {
  if (!desk || !stop || !r.stop || r.done) return r
  const st = stop.state(r.id)
  return st === 'armed' ? { ...r, detail: 'press again to stop' } : st === 'busy' ? { ...r, detail: 'stopping' } : r
}

/* The Background fold's icons take the meter's width only where it costs no name a word; else each
   keeps its own width (bare), so the fold's names share one start. The live answer reads the rows the same way */
export function bgRows(rows: any[], cols: number, desk: boolean): any[] {
  const costs = desk && rows.some((r: any) => r.kind && fitRow(r, cols, desk).job !== fitRow({ ...r, bare: true }, cols, desk).job)
  return costs ? rows.map((r: any) => (r.kind ? { ...r, bare: true } : r)) : rows
}

/* the desktop's stop button, a square. A Button is as wide as its label and the kit's 12 px
   padding each side (desktop-capabilities, a Button's width), so the square is a Box in the button's
   fill holding the stop square, its press laid over it; armed it takes the primary look, stopping it dims. Its width is an empty
   picture inside the 1 px border, so it stays square whatever the app's font makes a cell */
const STOP_GLYPH = '■'
const STOP_INSIDE = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18"/>'
const STOP_FILL = 'rgba(128, 128, 128, 0.34)', STOP_LIT = 'rgba(128, 128, 128, 0.48)', STOP_EDGE = 'rgba(128, 128, 128, 0)'
function stopSquare(els: any, prefix: string, id: string, st: string, go: () => void): any {
  const { Box, Svg, Text } = els
  const armed = st === 'armed', live = st !== 'busy'
  return (
    <Box key={prefix + 'stopface-' + id} borderStyle="single" borderColor={STOP_EDGE} padding={0} height={STOP_LINES} flexShrink={0}
      flexDirection="row" alignItems="center" backgroundColor={armed ? 'text' : STOP_FILL} {...(live && !armed ? { hover: { backgroundColor: STOP_LIT } } : {})}>
      <Svg source={STOP_INSIDE} alt="" width={18} height={18} />
      <Box key={prefix + 'stopglyph-' + id} position="absolute" top={0} left={0} width="100%" height="100%" justifyContent="center" alignItems="center">
        <Text {...(armed ? { color: 'inverseText' } : live ? {} : { dimColor: true })}>{STOP_GLYPH}</Text>
      </Box>
      {live ? pressOver(els, prefix + 'stop-' + id, 4, go) : null}
    </Box>
  )
}

/* the row and its column; the desktop's square, the terminal's Stop, then Stop? while armed, then stopping */
function stopRow(els: any, prefix: string, r: any, inner: any, desk: boolean, stop?: StopView, extra?: { press: any; hover: any } | null): any {
  const { Box, Button, Text } = els
  const st = stop ? stop.state(r.id) : 'rest'
  const go = () => { if (stop) stop.press(r.id, r.job) }
  const face = !stop || !r.stop ? null
    : desk ? stopSquare(els, prefix, r.id, st, go)
    : st === 'busy' ? <Text key={prefix + 'stopping-' + r.id} dimColor>stopping</Text>
    : st === 'armed' ? <Button key={prefix + 'stop-' + r.id} variant="primary" label="Stop?" onPress={go} />
    : <Button key={prefix + 'stop-' + r.id} label="Stop" onPress={go} />
  return (
    <Box key={prefix + 'run-' + r.id} flexDirection="row" columnGap={1} alignItems="center">
      <Box key={prefix + 'main-' + r.id} flexGrow={1} flexShrink={1} minWidth={0} {...(extra ? { hover: extra.hover } : {})}>{extra ? extra.press : null}{inner}</Box>
      {/* the desktop's square is as wide as the column, so it stands in for it */}
      {desk && face ? face : <Box key={prefix + 'stopcol-' + r.id} width={stopCells(desk)} flexShrink={0} flexDirection="row" justifyContent="flex-end" alignItems="center">{face}</Box>}
    </Box>
  )
}

/* Home's Background fold, right under Agents: the session's background shells and monitors
   (a workflow draws under Agents), a row each with its kind and running time, the stop column at its end; drawn while one
   runs. Shut, its line counts them by kind. On the desktop a row's press unfolds its whole command and
   its status (the app offers a plugin no way to open its own Background tasks pane at one task).
   the finished ones sit in their own done fold below the running, as the agents' do */
export function backgroundTree(els: any, bm: any, open: boolean, onToggle: () => void, surface?: string, columns?: number, stop?: StopView,
  more?: { has: (id: string) => boolean; toggle: (id: string) => void }, done?: { open: boolean; toggle: () => void }, cut?: FlightCut): any {
  const { Box, Text, Svg } = els
  const desk = surface === 'desktop' && !!Svg
  const cols = Number(columns) > 0 ? Number(columns) : 0
  const words = flightWords(null, bm) + ' running' + (bm.done ? ', ' + bm.done + ' done' : '')
  const room = !cols ? 0 : desk ? cols - FOLD_CELLS - headCells('Background') - 2 : cols - cellWidth('Background') - FOLD_CELLS - 6
  const fit = (s: string, n = room) => (!n ? s : desk ? fitWords(s, n) : clampWords(s, n, 1))
  const want = open ? bm.summary : words
  const beside = fit(want) === want ? want : fit(bm.summary)
  /* where not even the first clause stays whole beside the heading, the count goes whole to a line under it */
  const under = !!room && beside !== want && !beside.startsWith(bm.summary.split(',')[0])
  const below = desk ? cols - FOLD_CELLS : cols - 2
  const line = !under ? beside : fit(want, below) === want ? want : fit(bm.summary, below)
  const sum = <Box key="bg-sum" flexGrow={1} flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{line}</Text></Box>
  const head = foldHead(els, { key: 'bg-head', press: 'bg-toggle', open, toggle: onToggle, desk, cols: cols || 200, line: HEAD_LINE, gap: 2,
    title: <Text weight="semibold" size="heading">Background</Text>, ...(under ? { under: sum } : { rest: [sum] }) })
  const row = (r: any) => {
    const inner = agentRow(els, stopWords(fitRow(r, cols, desk), stop, desk), 'bg-', desk, r.done ? undefined : AGENT_LINE + r.id)
    const toggle = desk && more ? () => more.toggle(r.id) : null
    const press = toggle ? { press: pressOver(els, 'bg-more-' + r.id, cols || 200, toggle), hover: PRESS_LIT.hover } : null
    const face = r.done ? (press ? <Box key={'bg-main-' + r.id} hover={press.hover}>{press.press}{inner}</Box> : inner) : stopRow(els, 'bg-', r, inner, desk, stop, press)
    if (!more || !more.has(r.id)) return face
    /* unfolded: the whole command or name, and how it stands */
    const said = [r.status === 'running' ? 'running' : r.status === 'killed' ? 'stopped' : r.status, 'task ' + r.id].join(', ')
    return (
      <Box key={'bg-row-' + r.id} flexDirection="column" rowGap={0.5}>
        {face}
        <Box key={'bg-full-' + r.id} flexDirection="column" paddingRight={desk ? stopDesk() + 1 : 0}>
          {r.command && r.command !== r.job ? <Text key={'bg-cmd-' + r.id} wrap="wrap">{r.command}</Text> : null}
          <Text key={'bg-state-' + r.id} dimColor wrap="wrap">{said}</Text>
        </Box>
      </Box>
    )
  }
  const all = open ? bgRows(bm.rows, cols, desk) : []
  const rows = cutRun(els, 'bg', all.filter((r: any) => !r.done), cut, 'background').map((r: any) => (r.cutLine || row(r)))
  const ended = all.filter((r: any) => r.done)
  if (ended.length) rows.push(cut && cut.done ? cutDone(els, 'bg', ended.length, 'finished background tasks', 'the app\'s background tasks list keeps them')
    : doneFold(els, 'bg', ended, row, !!(done && done.open), () => { if (done) done.toggle() }, desk, cols || 200))
  return <Box key="background" flexDirection="column" rowGap={1}>{[head, ...rows]}</Box>
}

/* the heading's line: Anthropic Sans 16 on 24 px */
const HEAD_LINE = 24
const headCells = (s: string) => textMeasure(s, 16, 600) / cellPx()

/* The shut heading's one line: the held track's counts from the facts its tooltip reads,
   for example "TR-4: 7 open, 1 running, 1 unconfirmed, 2 ready, 90 done"; with no track held, the lines drawn, else why not */
export function standLine(held: any, gm: any): string {
  if (held && held.id) {
    const n: string[] = []
    if (Number.isFinite(held.total) && Number.isFinite(held.done)) n.push(Math.max(0, held.total - held.done) + ' open')
    if (held.running) n.push(held.running + ' running')
    if (held.unconfirmed) n.push(held.unconfirmed + ' unconfirmed')
    if (held.ready) n.push(held.ready + ' ready')
    if (Number.isFinite(held.done)) n.push(held.done + ' done')
    /* the user's hold leads the line */
    return held.id + (held.hold ? ', ' + HOLD_WORDS : '') + (n.length ? ': ' + n.join(', ') : '')
  }
  if (gm.lines.length) return (gm.workstream ? gm.workstream + ': ' : '') + gm.lines.length + (gm.lines.length === 1 ? ' line' : ' lines')
  return gm.why || ''
}

/* mod-core homeGraph's redrawn picture as the approved mock's pane frame draws it:
   the views pair on its own row, the crumbs, the since line, the picture with a press laid over
   each thing it draws, the selection's strip, the legend. The terminal draws a line a track.
   Nothing to draw: one plain line why. The heading is the fold, shut it keeps one line.
   press: what an act does in the pane, else null and its href opens as a link; fold.inbox: the inbox's own fold;
   fold.cut: what a Home past the size ceiling leaves out of the picture */
export type PicCut = { win?: any; look?: boolean; lean?: boolean; step: (to: any) => void; tracks: () => void }
export function graphTree(els: any, gm: any, press: (a: any) => (() => void) | null, surface?: string,
  fold?: { open: boolean; toggle: () => void; line: string; columns?: number; inbox?: { open: boolean; toggle: () => void }; cut?: PicCut; now?: NowAct }): any {
  const { Box, Text, Button, Svg } = els
  const desk = surface === 'desktop' && !!Svg
  const open = !fold || fold.open
  const cols = fold && Number(fold.columns) > 0 ? Number(fold.columns) : 200
  const title = <Text key="graph-title" weight="semibold" size="heading">Where we stand</Text>
  const rest: any[] = []
  const sumRoom = cols - FOLD_CELLS - headCells('Where we stand') - 2
  if (!open && fold && fold.line) rest.push(<Box key="graph-sum" flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{desk ? fitWords(fold.line, sumRoom) : fold.line}</Text></Box>)
  const head = fold
    ? foldHead(els, { key: 'graph-head', press: 'fold-graph', open, toggle: fold.toggle, desk, cols, title, rest, wrap: open, line: HEAD_LINE, gap: 2 })
    : <Box key="graph-head" flexDirection="row" columnGap={2} alignItems="center" flexWrap="wrap">{[title, ...rest]}</Box>
  const parts: any[] = [head]
  if (!open) return <Box key="graph" flexDirection="column" rowGap={1}>{parts}</Box>
  const pic = desk && gm.picture
  /* the mock's row of its own under the heading: the held track's lines, the whole workstream; with
     no picture too, and a view the pane cannot draw is its board page's link */
  if (desk && (gm.views || []).length) {
    /* both are buttons, the one shown primary: from the Overview neither is, and dim words read as text. Two cells beside a link, whose press rim reaches past its words.
       the others the tab row's bordered face, since a plain Button's fill is near clear on the light theme */
    const look = TAB_FACE.words
    parts.push(<Box key="graph-views" flexDirection="row" columnGap={gm.views.some((v: any) => v.act.kind === 'open') ? 2 : look.gap} rowGap={0.5} flexWrap="wrap" alignItems="center">
      {gm.views.map((v: any) => {
        const go = press(v.act)
        if (!go) return v.act.href ? wordLink(els, 'graph-' + v.key, v.act.href, v.label + ' ' + OUT, true) : null
        if (v.on) return <Button key={'graph-' + v.key} label={v.label} onPress={go} variant="primary" />
        return <Box key={'graph-' + v.key + '-face'} borderStyle="single" borderColor="promptBorder" backgroundColor={TAB_REST} hover={{ backgroundColor: TAB_LIT }}
          paddingX={look.padX} paddingY={look.padY} flexShrink={0}><Text>{v.label}</Text>{pressOver(els, 'graph-' + v.key, cellWidth(v.label), go)}</Box>
      })}
    </Box>)
  }
  /* one crumb line under the views on every view, the terminal's in words */
  const crumbs = (gm.crumbs || []).length ? (desk ? crumbRow(els, gm.crumbs, press, cols, gm.hold)
    : <Box key="graph-crumbs"><Text dimColor wrap="wrap">{crumbWords(gm.crumbs) + (gm.hold ? ', ' + gm.hold : '')}</Text></Box>) : null
  /* Right now draws in the picture's place, its strip and legend with it */
  if (desk && gm.now && fold && fold.now) return <Box key="graph" flexDirection="column" rowGap={1}>{[...parts, crumbs, ...rightNowTree(els, gm.now, fold.now, true, cols)].filter(Boolean)}</Box>
  if (crumbs) parts.push(crumbs)
  /* the workstreams the line names open their pages */
  const why = gm.why && Array.isArray(gm.whyParts) ? linkLine(els, gm.whyParts.map((p: any) => ({ ...p, tone: 'dim' })), 'graph-why', desk, false) : null
  if (gm.why) parts.push(why || <Box key="graph-why"><Text dimColor wrap="wrap">{gm.why}</Text></Box>)
  /* past the mod's ceiling the picture gives way by its height, its tasks' presses, then its side parts */
  const cut = fold && fold.cut
  const sides = cut && cut.lean ? [gm.inbox ? 'loose tasks' : '', gm.strip ? 'selection' : '', (gm.legend || []).length ? 'legend' : ''].filter(Boolean) : []
  if (cut && cut.lean) gm = { ...gm, inbox: null, strip: null, legend: [] }
  if (gm.since) parts.push(<Box key="graph-since"><Text dimColor wrap="wrap">{'Since your last look, ' + gm.since.when + ': ' + gm.since.words}</Text></Box>)
  if (cut) parts.push(<Box key="graph-cut"><Text dimColor wrap="wrap">{cutWords(cut, sides)}</Text></Box>)
  if (pic) {
    const p = (cut && cut.win) || gm.picture
    const ground = cut && cut.look ? cut.tracks : p.clear && press(p.clear)
    if (cut && p.earlier) parts.push(picStep(els, 'graph-earlier', 'Earlier', p.above, () => cut.step(p.earlier)))
    const cells = p.width / cellPx(), svgW = Math.min(SVG_MAX, p.width * 2), pieces = p.pieces || [], units = p.frame || []
    const tall = units.reduce((n: number, u: any) => n + u.height * u.count, 0)
    /* the Box is the picture's cells at the app's font; an Svg, past it and given no height, fills it at its own aspect.
       the frame's empty Svgs give the Box its height from sources the page has loaded, so a redraw never leaves
       it short while a fresh source loads. The scroll reserve belongs outside the picture so it can never stretch the
       coordinate system shared by the pieces and their presses, even if the app draws a narrower font. */
    const frame = <Box key="graph-pic-frame" flexDirection="column" width={cells} flexShrink={0}>
      {units.flatMap((u: any) => u.count
        ? Array.from({ length: u.count }, () => <Svg source={u.source} alt="" width={svgW} />)
        : [<Box key={'graph-pic-held-' + u.height} height={0} overflow="hidden"><Svg source={u.source} alt="" width={svgW} /></Box>])}
    </Box>
    /* each piece laid over the frame at its share of its height, as a zone is, reaching a few px over the one above,
       so the app's scaling leaves no hairline between them; zero wide, so its column takes no press */
    const laid = pieces.map((q: any, i: number) => {
      const below = Math.max(0, tall - q.top - q.height)
      return <Box key={'graph-pic-at-' + i} position="absolute" top={0} left={0} width={0} height="100%" flexDirection="column">
        {q.top > 0 ? <Box key={'graph-pic-above-' + i} height={0} flexGrow={q.top} /> : null}
        <Box key={'graph-pic-' + i} width={cells} height={0} flexGrow={q.height}><Svg source={q.source} alt={q.alt} width={svgW} /></Box>
        {below > 0 ? <Box key={'graph-pic-below-' + i} height={0} flexGrow={below} /> : null}
      </Box>
    })
    /* one layer of presses over every piece, the ground's first, then each zone in the order drawn, at its place
       in the whole picture, so no piece lies over another's presses */
    const zones = [ground ? zoneOver(els, { k: 'ground', x: 0, y: 0, w: p.width, h: tall }, ground, '', tall) : null,
      ...(cut && cut.look ? [] : p.zones || []).map((z: any) => zoneOver(els, z, press(z.act), z.act && z.act.href, tall))]
    parts.push(<Box key="graph-pic-room" flexShrink={0} alignItems="flex-start" minHeight={heldRows(tall * cellNarrow() / cellPx())}>
      <Box key="graph-pic" flexShrink={0} width={cells}>{[frame, ...laid, ...zones]}</Box>
    </Box>)
    if (cut && p.later) parts.push(picStep(els, 'graph-later', 'Later', p.below, () => cut.step(p.later)))
    if (gm.inbox) parts.push(inboxTree(els, gm.inbox, fold && fold.inbox, desk, cols))
    if (gm.strip) parts.push(stripTree(els, gm.strip, press))
    if ((gm.legend || []).length) parts.push(legendTree(els, cols, gm.legend))
  } else {
    /* each line's track name opens its page */
    for (const l of gm.lines) {
      const rest = ': ' + [l.words, l.counts].filter(Boolean).join(', ')
      parts.push(l.url ? linkLine(els, [{ text: l.id + ' ' + l.name, href: l.url }, { text: rest }], 'gline-' + l.id, desk)
        : <Box key={'gline-' + l.id}><Text>{l.id + ' ' + l.name + rest}</Text></Box>)
    }
    if (gm.inbox) parts.push(inboxTree(els, gm.inbox, fold && fold.inbox, desk, cols))
    /* the terminal has no views pair: the work in hand follows the lines as text */
    if (gm.now && fold && fold.now) parts.push(...rightNowTree(els, gm.now, fold.now, false, cols))
  }
  return <Box key="graph" flexDirection="column" rowGap={1}>{parts}</Box>
}

/* what the picture leaves out and where it is whole, one line however much gave way */
const andList = (l: string[]) => (l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1] : l[0] || '')
function cutWords(cut: PicCut, sides: string[]): string {
  const said = [cut.win ? 'only part of the picture is drawn' : '', cut.look ? 'its tasks take no press' : '', sides.length ? 'its ' + andList(sides) + (sides.length === 1 && !/s$/.test(sides[0]) ? ' is' : ' are') + ' left out' : ''].filter(Boolean)
  return 'Home holds a lot now, so ' + andList(said) + '. ' + (cut.look ? 'A press on it opens the Tracks tab; the' : 'The') + ' board draws it whole.'
}
/* a press to the window's slice before or after, with how many things lie that way */
function picStep(els: any, key: string, word: string, n: number, go: () => void): any {
  const { Box, Button } = els
  return <Box key={key + '-row'} flexDirection="row"><Button key={key} label={word + (n ? ' (' + n + ')' : '')} onPress={go} /></Box>
}

/* the workstream's loose tasks in the board's words, amber once stalled: a fold listing each
   task, its id opening its page as the feed's does; from a board that sends no list, the line opens
   the board's inbox panel. Under each task its wake, amber once due, and the count of the due */
function inboxTree(els: any, ib: any, fold: { open: boolean; toggle: () => void } | undefined, desk: boolean, cols: number): any {
  const { Box, Text } = els
  const ink = ib.warn ? { color: 'warning' } : null
  const due = ib.due || ''
  if (!ib.tasks || !fold) {
    const line = ib.href ? linkLine(els, [{ text: ib.count, href: ib.href, tone: 'sky' }, { text: due, tone: 'amber' }, { text: ib.rest, tone: ib.warn ? 'amber' : 'dim' }], 'graph-inbox', desk) : null
    return line || <Box key="graph-inbox"><Text wrap="wrap"><Text {...(ink || {})}>{ib.count}</Text>{due ? <Text color="warning">{due}</Text> : null}<Text {...(ink || { dimColor: true })}>{ib.rest}</Text></Text></Box>
  }
  const words = ib.count + due + ib.rest
  const title = <Text wrap="wrap"><Text weight="semibold" {...(ink || {})}>{ib.count}</Text>{due ? <Text weight="semibold" color="warning">{due}</Text> : null}<Text {...(ink || { dimColor: true })}>{ib.rest}</Text></Text>
  /* semibold runs wider than the measure, so the title wraps before it would push the ring out */
  const head = foldHead(els, { key: 'graph-inbox-head', press: 'fold-inbox', open: fold.open, toggle: fold.toggle, desk, cols, title, titleCells: paneCells(words, 600) + 1 })
  const rows = fold.open ? ib.tasks.map((t: any) => {
    const line = t.href ? linkLine(els, [{ text: t.id, href: t.href, tone: 'sky' }, { text: ' ' + t.name }], 'graph-inbox-' + t.id, desk)
      : <Box key={'graph-inbox-' + t.id}><Text wrap="wrap"><Text dimColor>{t.id}</Text>{' ' + t.name}</Text></Box>
    if (!t.wake) return line
    const wake = <Box key={'graph-inbox-wake-' + t.id}><Text wrap="wrap" {...(t.due ? { color: 'warning' } : { dimColor: true })}>{t.wake}</Text></Box>
    return <Box key={'graph-inbox-row-' + t.id} flexDirection="column">{[line, wake]}</Box>
  }) : []
  return <Box key="graph-inbox" flexDirection="column" rowGap={0.5}>{[head, ...rows]}</Box>
}

/* the crumbs as presses in the link's blue, the current one and the marks between them secondary.
   one line, its names cut at a word before any id, which is never cut; a spanning workstream's
   projects in brackets, this session's bright, as many as fit; the row breaks between crumbs only past its ids */
function crumbRow(els: any, crumbs: any[], press: (a: any) => (() => void) | null, cols: number, hold?: string): any {
  const { Box, Text } = els
  const row: any[] = []
  const ids = (c: any) => String(c.id || c.words)
  /* each crumb's id, a mark between two and a cell's gap between every two parts */
  let left = cols - 1 - crumbs.reduce((n: number, c: any, i: number) => n + paneCells(ids(c)) + (i ? paneCells('›') + 2 : 0), 0)
  /* the names fit from the last crumb back, so the held track's name has the room before its workstream's */
  const named: string[] = crumbs.map(() => '')
  for (let i = crumbs.length - 1; i >= 0; i--) {
    named[i] = crumbs[i].name ? fitWords(crumbs[i].name, left - 1) : ''
    if (named[i]) left -= 1 + paneCells(named[i])
  }
  const shown = (c: any) => {
    const all = c.projects || []
    for (let k = all.length; k > 0; k--) {
      const list = all.slice(0, k)
      const words = '(' + list.map((p: any) => p.name).join(', ') + (k < all.length ? ', …' : '') + ')'
      if (1 + paneCells(words) <= left) { left -= 1 + paneCells(words); return { list, more: k < all.length } }
    }
    /* a first name too long for the room is cut rather than dropping the brackets: at a word, else (a repo's
       one hyphenated word) at a letter, keeping three at least */
    const tail = all.length > 1 ? ', …)' : ')'
    const room = left - 1 - paneCells('(' + tail)
    const whole = all.length ? String(all[0].name) : ''
    let name = whole ? fitWords(whole, room) : ''
    for (let n = whole.length - 1; !name && n >= 3; n--) if (paneCells(whole.slice(0, n) + '…') <= room) name = whole.slice(0, n) + '…'
    if (!name) return null
    left -= 1 + paneCells('(' + name + tail)
    return { list: [{ ...all[0], name }], more: all.length > 1 }
  }
  crumbs.forEach((c: any, i: number) => {
    if (i) row.push(<Box key={'crumb-sep-' + i} flexShrink={0}><Text dimColor>›</Text></Box>)
    const go = c.act ? press(c.act) : null
    const words = ids(c) + (named[i] ? ' ' + named[i] : '')
    row.push(go ? pressFace(els, 'crumb-' + i, <Text color="suggestion">{words}</Text>, pressOver(els, 'crumbp-' + i, paneCells(words), go))
      : <Box key={'crumb-' + i} flexShrink={0}><Text dimColor>{words}</Text></Box>)
    const b = (c.projects || []).length > 1 ? shown(c) : null
    if (b) {
      const inner: any[] = [<Text key="p-open" dimColor>(</Text>]
      b.list.forEach((p: any, j: number) => {
        if (j) inner.push(<Text key={'p-sep-' + j} dimColor>, </Text>)
        inner.push(p.here ? <Text key={'p-' + j}>{p.name}</Text> : <Text key={'p-' + j} dimColor>{p.name}</Text>)
      })
      inner.push(<Text key="p-close" dimColor>{(b.more ? ', …' : '') + ')'}</Text>)
      row.push(<Box key={'crumb-projects-' + i} flexShrink={0}><Text>{inner}</Text></Box>)
    }
  })
  /* the track's hold beside its crumb, whole: past the line's room it wraps under it */
  if (hold) row.push(<Box key="crumb-hold" flexShrink={0}><Text color="warning">{hold}</Text></Box>)
  return <Box key="graph-crumbs" flexDirection="row" columnGap={1} rowGap={0.5} flexWrap="wrap" alignItems="center">{row}</Box>
}

/* the mock's pdet: the selection's name, its chips, its facts, then its acts, the first primary */
function stripTree(els: any, s: any, press: (a: any) => (() => void) | null): any {
  const { Box, Text, Button } = els
  const k = String(s.key)
  /* the ↗ after the name opens it on the board, the strip's one press that leaves the pane */
  const board = s.board && s.board.href ? wordLink(els, 'strip-board', s.board.href, OUT, true) : null
  const rows: any[] = [<Box key="strip-title" flexDirection="row" columnGap={1} alignItems="flex-start">
    <Box key="strip-title-words" flexShrink={1} minWidth={0}><Text weight="semibold" wrap="wrap">{s.title}</Text></Box>{board}</Box>]
  if (s.chips.length) {
    const chips: any[] = []
    s.chips.forEach((c: any, i: number) => {
      if (i) chips.push(<Text key={'chip-sep-' + i} dimColor>{' · '}</Text>)
      chips.push(c.warn ? <Text key={'chip-' + i} color="warning">{c.words}</Text> : <Text key={'chip-' + i} dimColor>{c.words}</Text>)
    })
    rows.push(<Box key="strip-chips"><Text wrap="wrap">{chips}</Text></Box>)
  }
  s.facts.forEach((f: any, i: number) => {
    const [first, ...more] = f.lines.length ? f.lines : ['']
    rows.push(<Box key={'strip-fact-' + i} flexDirection="column">
      <Text wrap="wrap"><Text dimColor>{f.label + ': '}</Text>{String(first)}</Text>
      {more.map((l: any, j: number) => <Text key={'strip-fact-' + i + '-' + j} wrap="wrap">{String(l)}</Text>)}
    </Box>)
  })
  const acts = s.acts.map((a: any, i: number) => {
    const key = 'strip-act-' + i
    const primary = a.primary ? { variant: 'primary' } : {}
    const go = press(a.act)
    if (go) return <Button key={key} label={a.label} onPress={go} {...primary} />
    const href = a.act && a.act.href
    /* what opens the board reads as a link with its ↗, never a button */
    return href ? wordLink(els, key, href, a.label + ' ' + OUT, true) : null
  }).filter(Boolean)
  if (acts.length) rows.push(<Box key="strip-acts" flexDirection="row" columnGap={1} rowGap={0.5} flexWrap="wrap" marginTop={0.5}>{acts}</Box>)
  return <Box key={'graph-strip-' + k} flexDirection="column" rowGap={0.5} borderStyle="round" borderDimColor paddingX={1}>{rows}</Box>
}

/* the legend leads each meaning with the picture's own mark, packed into rows by the
   pane's width so an entry wraps whole; its words come in lines that fit the pane, the
   mark on the first, and an entry may still shrink and wrap should the measure run short */
function legendTree(els: any, cols: number, legend: any[]): any {
  const { Box, Text, Svg } = els
  const rows: any[][] = [[]]
  let used = 0
  for (const m of legend) {
    const lines: string[] = Array.isArray(m.lines) && m.lines.length ? m.lines : [m.words]
    const cells = Number(m.cells) || m.width / cellPx() + 1 + paneMeasure(m.words, 14, 400) / cellPx()
    if (rows[rows.length - 1].length && used + 2 + cells > cols) { rows.push([]); used = 0 }
    used += (rows[rows.length - 1].length ? 2 : 0) + cells
    const tall = lines.length > 1
    rows[rows.length - 1].push(
      <Box key={'legend-' + m.key} flexDirection="row" columnGap={1} alignItems={tall ? 'flex-start' : 'center'} flexShrink={1} minWidth={0}>
        <Box key={'legend-mark-' + m.key} flexShrink={0} {...(tall ? { marginTop: Math.max(0, PX_LINE - m.height) / 2 / PX_ROW } : {})}>
          <Svg source={m.source} alt={m.alt} width={m.width} height={m.height} />
        </Box>
        <Box key={'legend-words-' + m.key} flexDirection="column" flexShrink={1} minWidth={0}>
          {lines.map((l, i) => <Text key={'legend-line-' + m.key + '-' + i} dimColor wrap="wrap">{l}</Text>)}
        </Box>
      </Box>)
  }
  return (
    <Box key="graph-legend" flexDirection="column">
      {rows.map((r, i) => <Box key={'legend-row-' + i} flexDirection="row" columnGap={2} alignItems="center" flexWrap="wrap">{r}</Box>)}
    </Box>
  )
}

/* a press laid over the picture where a thing is drawn (an Svg takes no press): its act
   in the pane, else a link to its page. A thing's zone lights grey on hover as every press does;
   the ground's clear does not. The app's font sets the px of a cell and the picture scales with
   it, so down the picture a zone is a share of its height. The engine takes only whole percents, so a
   zero-width column as tall as the picture shares its height out by flexGrow: above, the zone, below */
const PX_LINE = 20, PX_ROW = PX_LINE / 2, SVG_MAX = 4096
function zoneOver(els: any, z: any, go: (() => void) | null, href: string | undefined, height: number, key?: string, across?: number): any {
  const { Box, Svg } = els
  if (!go && !href) return null
  const cells = z.w / cellPx()
  const id = z.k + '-' + z.x + '-' + z.y
  /* the header's zones apart from the track map's */
  const g = key ? 'h' : 'g'
  const below = Math.max(0, height - z.y - z.h)
  /* the zone cuts its press itself, so the press needs no cut of its own; key: a press's own (the pane header's), a link's on its zone */
  const face = pressInside(els, key || (go ? 'gzp-' : 'gzl-') + id, cells, go, href, 'zone')
  const lit = z.k === 'ground' ? {} : { hover: PRESS_LIT.hover }
  const zkey = key && !go ? key : g + 'z-' + id
  if (!across) {
    return (
      <Box key={g + 'zc-' + id} position="absolute" top={0} left={0} width={0} height="100%" flexDirection="column">
        {z.y > 0 ? <Box key={g + 'za-' + id} height={0} flexGrow={z.y} /> : null}
        <Box key={zkey} marginLeft={z.x / cellPx()} width={cells} height={0} flexGrow={z.h} overflow="hidden" justifyContent="center" {...lit}>{face}</Box>
        {below > 0 ? <Box key={g + 'zb-' + id} height={0} flexGrow={below} /> : null}
      </Box>
    )
  }
  /* Across: the width of a picture scaled to its Box. The zone's share of it by flexGrow in a row of no height, its top and
     height from empty pictures of its own width at the picture's aspect; the row and its ends hold no area, so no press is covered */
  const lead = Math.max(0, z.x), trail = Math.max(0, across - z.x - z.w), sw = Math.min(SVG_MAX, Math.ceil(z.w * 2))
  const blank = (h: number) => '<svg xmlns="http://www.w3.org/2000/svg" width="' + z.w + '" height="' + h + '" viewBox="0 0 ' + z.w + ' ' + h + '"/>'
  return (
    <Box key={g + 'zr-' + id} position="absolute" top={0} left={0} width="100%" height={0} flexDirection="row" alignItems="flex-start">
      {lead > 0 ? <Box key={g + 'zl-' + id} width={0} height={0} flexGrow={lead} /> : null}
      <Box key={g + 'zc-' + id} width={0} flexGrow={z.w} flexDirection="column">
        {z.y > 0 ? <Svg source={blank(z.y)} alt="" width={sw} /> : null}
        <Box key={zkey} width="100%" overflow="hidden" {...lit}>
          <Svg source={blank(z.h)} alt="" width={sw} />
          <Box key={g + 'zf-' + id} position="absolute" top={0} left={0} width="100%" height="100%" justifyContent="center">{face}</Box>
        </Box>
      </Box>
      {trail > 0 ? <Box key={g + 'zt-' + id} width={0} height={0} flexGrow={trail} /> : null}
    </Box>
  )
}

function dayRow(els: any, label: string): any {
  const { Box, Text } = els
  return <Box key={'day-' + label}><Text dimColor weight="semibold">{label}</Text></Box>
}

/* the cells a row spends beside its name: the picture and its gap, and two gaps */
const ICON_CELLS = 3
/* semibold runs wider than the measured cell */
const BOLD_SLACK = 2

/* the name opens what the id opens; the desktop's press laid over the clamped words */
function nameFace(els: any, k: string, name: string, act: (() => void) | null, href: string, desk: boolean, Button: any, Link: any): any {
  const { Text } = els
  const face = <Text weight="semibold" wrap="truncate-end">{name}</Text>
  if (!name || (!act && !href)) return face
  if (desk) return pressFace(els, 'fnamef-' + k, face, pressInside(els, (act ? 'fnamep-' : 'fnamel-') + k, cellWidth(name), act, href))
  return act ? <Button key={'fnamep-' + k} plain onPress={act}>{face}</Button> : <Link key={'fnamel-' + k} href={href}>{face}</Link>
}

/* One line in the console's two rows: the kind's picture (desktop), the id and the name as the
   record's press (the pane's own view, else its board page), the time; under them what happened and where. */
function feedRow(els: any, e: any, surface?: string, columns?: number, open?: (e: any) => (() => void) | null): any {
  const { Box, Text, Svg, Button, Link } = els
  const desk = surface === 'desktop'
  const k = e.at
  let icon: any = null
  /* Activity's rows are most of Home's page nodes, so each row keeps only the Boxes its look needs */
  if (surface === 'desktop' && Svg) {
    const p = markPicture(e.kind, 'dim')
    icon = <Svg key={'fkind-' + k} source={p.source} alt={p.alt} width={p.width} height={p.height} />
  }
  const act = open ? open(e) : null
  /* a linked id lights as every press does */
  const id = act
    ? (desk ? pressFace(els, 'fid-' + k, <Text color="suggestion">{e.id}</Text>, pressInside(els, 'fidp-' + k, cellWidth(e.id), act))
      : <Box key={'fid-' + k} flexShrink={0}><Button key={'fidp-' + k} plain label={e.id} onPress={act} /></Box>)
    : e.href ? (desk ? pressFace(els, 'fid-' + k, <Text color="suggestion">{e.id}</Text>, pressInside(els, 'fid-' + k + '-link', cellWidth(e.id), null, e.href))
      : wordLink(els, 'fid-' + k, e.href, e.id, desk)) : <Box key={'fid-' + k} flexShrink={0}><Text dimColor>{e.id}</Text></Box>
  /* a name past the pane's edge ends at a word with an ellipsis */
  /* the desktop's text is proportional, so it measures the words' own width, never one cell a character */
  const room = Number(columns) > 0 ? Number(columns) - (icon ? ICON_CELLS : 0) - (desk ? paneCells(e.id) : cellWidth(e.id)) - cellWidth(e.time || '') - 2 - (desk ? 0 : BOLD_SLACK) : 0
  const name = room > 0 ? (desk ? fitWords(e.name, room, 600) : clampWords(e.name, room, 1)) : e.name
  /* the line below clamps too, or a long workstream name widens the row past the pane and cuts the time */
  const whatRoom = Number(columns) > 0 ? Number(columns) - (icon ? ICON_CELLS : 0) - 2 : 0
  const what = whatRoom > 0 ? (desk ? fitWords(e.what, whatRoom) : clampWords(e.what, whatRoom, 1)) : e.what
  return (
    <Box key={'feed-' + k} flexDirection="row" columnGap={1}>
      {icon}
      <Box key={'fbody-' + k} flexDirection="column" flexGrow={1} flexShrink={1}>
        <Box key={'fhead-' + k} flexDirection="row" columnGap={1}>
          {id}
          {nameFace(els, k, name, act, e.href, desk, Button, Link)}
          {/* the time takes the room the name leaves, so it ends at the row's right edge */}
          <Box key={'ftime-' + k} flexGrow={1} flexShrink={0} justifyContent="flex-end"><Text dimColor tabular>{e.time}</Text></Box>
        </Box>
        <Text key={'fwhat-' + k} dimColor wrap="truncate-end">{what}</Text>
      </Box>
    </Box>
  )
}

/* the session's folder (its root), whether it is a linked worktree, and its branch
   (a detached head's short hash; null outside git) */
export type Where = { root: string; worktree?: boolean; branch?: string | null; main?: string }

const WORKTREE = ' worktree'

/* the pane's title fits in mod-core, which the rig's head check calls too */
export { paneTitle, whereParts }

/* the branch as a group of the AskerDo button's tooltip, whole (the card wraps); the folder
   leads the card as its project (projectHead), so it is no fact here */
export function whereFacts(w: Where | null | undefined): any[] | null {
  if (!w || !w.root || !w.branch) return null
  return [{ lead: { kind: 'icon', icon: 'ldBranch', tone: 'dim', lead: true }, lines: [[{ text: w.branch }]] }]
}

/* the project's line atop the pane, above the tab row on every tab: the folder icon and the name, one line
   cut at the pane's width, never wrapped */
export function projectLine(els: any, p: { name: string; worktree?: boolean } | null): any {
  if (!p || !p.name) return null
  const { Box, Text } = els
  return (
    <Box key="pane-project" flexDirection="row" alignItems="center" flexShrink={0}>
      <Box key="pane-project-name" flexShrink={1} minWidth={0}><Text weight="semibold" wrap="truncate-end">{p.name}</Text></Box>
      {p.worktree ? <Box key="pane-project-tree" flexShrink={0}><Text dimColor>{WORKTREE}</Text></Box> : null}
    </Box>
  )
}

/* In hand keeps one row per task and one live update key per worker. An
   expanded task shows the shared checklist once, then its contributors. */
export type NowAct = { toggle: (row: string, agent?: string) => () => void; press: (a: any) => (() => void) | null; stop?: StopView }
/* a Right now card's inset from the pane's body (the row's 1 px border and one-cell padding each side, measured at
   438 px), the room its agent lines fit in */
export const NOW_INSET = 2.5
/* the board's fills, one rgba each for both themes: a row's grey, the waiting amber, the finished green */
const NOW_TILE = 'rgba(128, 128, 128, 0.11)', NOW_AMBER = 'rgba(219, 147, 0, 0.14)', NOW_GREEN = 'rgba(85, 191, 80, 0.12)', NOW_CLEAR = 'rgba(128, 128, 128, 0)'
const NOW_INK: Record<string, any> = { dim: { dimColor: true }, amber: { color: 'warning' }, green: { color: 'success' }, sky: { color: SKY }, '': {} }
const STATE_TONE: Record<string, string> = { run: 'sky', gate: 'amber', quiet: 'amber' }
function nowPic(els: any, key: string, p: any): any {
  const { Box, Svg } = els
  return <Box key={key} flexShrink={0}><Svg source={p.source} alt={p.alt} width={p.width} height={p.height} /></Box>
}
function taskRows(rows: any[], ticking: boolean): any[] {
  const tasks = new Map<string, Map<string, any>>()
  for (const row of rows) {
    const team = tasks.get(row.task) || new Map()
    team.set(row.key, ticking ? nowSized(row) : row)
    tasks.set(row.task, team)
  }
  return [...tasks.values()].map(team => {
    const members = [...team.values()]
    const first = members[0]
    const self = members.some(w => !w.agent)
    const agents = new Set<string>()
    for (const w of members) {
      if (w.agent) agents.add(w.agent)
      for (const a of w.agents) agents.add(a.id)
    }
    const count = agents.size
    const by = [self && 'Session', count > 0 && (count === 1 ? '1 agent' : count + ' agents')].filter(Boolean).join(' + ')
    const tones = members.map(w => w.chip?.tone || w.agents[0]?.tone)
    const tone = tones.includes('red') ? 'red' : members.some(w => w.agents.some((a: any) => a.waits)) ? 'amber' : 'sky'
    // A single worker's age and context do not describe a whole team.
    const group = members.length > 1 ? { ring: null, ran: '', age: '', just: null,
      state: first.gate ? 'gate' : members.every(w => w.state === 'quiet') ? 'quiet' : 'run' } : {}
    return { ...first, ...group, members, by, name: first.title, kind: self ? 'self' : 'agent',
      chip: count > 1 || (self && count) ? { n: count, tone } : null, open: members.some(w => w.open) }
  })
}

export function rightNowTree(els: any, rm: any, act: NowAct, desk: boolean, cols: number): any[] {
  const { Box, Text, Svg } = els
  if (!desk) {
    if (!rm.lines.length) return []
    return [<Box key="rn-lines" flexDirection="column">{rm.lines.map((l: any) => {
      const text = l.text + (l.gate ? ' (waits on ' + l.gate + ')' : '')
      return nowLinked(els, 'rn-l-' + l.key, text, rm.links, false, { look: l.sub ? { tone: 'dim' } : {} }) || <Text key={'rn-l-' + l.key} dimColor={!!l.sub} wrap="wrap">{text}</Text>
    })}</Box>]
  }
  const parts: any[] = []
  const inner = Math.max(10, cols - 3)
  const px = inner * cellPx()
  if (rm.road.length) {
    /* the road's row is the body's whole width, as bodyColumns gives it (the floor's fraction never reaches the mod) */
    const room = Math.max(10, cols) * cellPx()
    /* the key line drawn under the grid in its picture, its press a zone over it as the header's tabs */
    const facts = rm.facts || []
    const r = roadPicture(rm.road, room, facts.length ? { facts, open: rm.key ? !!rm.key.open : null } : null)
    /* a grid that wraps, or carries its key line, fills the row to the body's edge, scaled by what the floor and its last pitch
       leave; one row alone keeps its size. Its Svg has no height then, so its Box keeps the tallest the scaled picture can be */
    const wraps = r.height > 5
    const zones = (r.zones || []).map((z: any) => zoneOver(els, z, act.toggle(NOW_KEY_ROW), undefined, r.height, 'rn-key-p', r.width))
    /* the crumb line above names the track */
    parts.push(<Box key="rn-road" flexDirection="row" columnGap={1} rowGap={0.3} alignItems="center" flexWrap="wrap">
      <Box key="rn-road-pic" flexShrink={0} {...(wraps ? { width: '100%', minHeight: heldRows(r.height * (room + cellPx()) / r.width) } : {})}>
        <Svg source={r.source} alt={r.alt} {...(wraps ? { width: Math.min(SVG_MAX, r.width * 2) } : { width: r.width, height: r.height })} />{zones}</Box>
    </Box>)
    if (rm.key && rm.key.open) parts.push(nowKey(els, rm.key))
  }
  if (rm.error) parts.push(<Box key="rn-error"><Text dimColor wrap="wrap">{'Could not read tasks in hand: ' + rm.error}</Text></Box>)
  else if (rm.loading) parts.push(<Box key="rn-loading"><Text dimColor>Reading the work in hand...</Text></Box>)
  else if (!rm.board.length) parts.push(...nowIdle(els, rm))
  if (rm.board.length) {
    /* where Clients draw, the rows' ticking figures turn over in live pieces and the board is laid out from their
       widest forms, so a tick never changes the drawing */
    const board = taskRows(rm.board, !!els.Client)
    /* the names and the meters line up down the board, each the widest row's; the other cells take their content */
    const metered = board.filter((r: any) => r.meter.segs.length)
    /* the name keeps the room and the chip gets its own beside it, the two at most a quarter of the row so the step keeps words */
    const cut = { name: Math.min(Math.round(inner / 4), 1 + Math.max(...board.map(r =>
      Math.min(28, paneCells(r.name, 600)) + (r.chip ? chipCells(r.chip) + 1 : 0)))),
      meter: 0, room: 0, ring: Math.max(0, ...board.map((r: any) => ringCells(r, true, true))), front: Math.max(...board.map(headFront)) }
    /* no row with a ring or a time running: no ring column */
    if (cut.ring) cut.ring += 1.5
    /* the meter column takes the room the tightest row leaves; the board is one line a row only where every row
       keeps its least with the grid, else each row takes two lines */
    cut.room = Math.min(inner, ...metered.map((r: any) => inner - 2 - wideRest(r, cut)))
    cut.meter = Math.max(0, ...metered.map((r: any) => meterCells(r, wideForm(r, cut.room)))) + 0.5
    /* one set of columns down a wide board, every row holding each column's room whether it fills it or not; the
       age's room is its widest kind on any row, and the step's and the call's words share what is left at a fixed split */
    const fills = [cut.name + cut.front + 1, metered.length ? cut.meter : 0, cut.ring > 0.5 ? cut.ring : 0]
    const ageCol = Math.max(...board.map((r: any) => ageWidest({ ...r, state: 'run', age: ageWide() }))) + 0.5
    const shared = inner - 2 - fills.reduce((a, c) => a + c, 0) - ageCol - 2 * (fills.filter((c) => c > 0).length + 2)
    // A long title and a waiting question can both need space. Give the
    // question its minimum before splitting the remaining flexible columns.
    const question = Math.max(8, ...board.map(r => r.gate ? gateLeast(r) - 2 - ageCol : 0))
    const task = Math.max(...board.map(stepLeast), Math.min(shared * NOW_STEP_SHARE, shared - question))
    const call = shared - task
    Object.assign(cut, { task, call, age: ageCol })
    const wide = px >= NOW_WIDE_PX && board.every((r: any) => stepLeast(r) <= task && (r.gate ? gateLeast(r) <= call + 2 + ageCol : call >= 8))
    parts.push(<Box key="rn-board" flexDirection="column" rowGap={0.4}>{board.map((r: any) => nowRow(els, r, act, inner, px, cut, wide, rm.links || {}))}</Box>)
  }
  if ((rm.finished || []).length) parts.push(nowDone(els, rm.finished, px))
  return parts
}

/* the key: each group's marks a row each, its plain words beside them wrapping; the grid's cells share one lead column and
   the header's beads and meters another, so the small cells leave their words the room the wide pictures take */
function nowKey(els: any, key: any): any {
  const { Box, Text } = els
  const pics = (r: any) => (r.pic ? [r.pic.kind === 'bead' ? beadPicture(r.pic.bead, r.pic.n) : keyMeterPicture(r.pic.meter)] : r.marks.map(roadMarkPicture))
  const span = (ps: any[]) => ps.reduce((a: number, p: any) => a + p.width, 0) + Math.max(0, ps.length - 1) * 0.25 * cellPx()
  const wide = (g: any) => g.rows.some((r: any) => r.pic)
  const col = (gs: any[]) => Math.round((Math.max(0, ...gs.flatMap((g: any) => g.rows.map((r: any) => span(pics(r))))) / cellPx() + 0.25) * 4) / 4
  const cols = [col(key.groups.filter((g: any) => !wide(g))), col(key.groups.filter(wide))]
  const lead = (g: any) => cols[wide(g) ? 1 : 0]
  return <Box key="rn-key" flexDirection="column" rowGap={0.6} borderStyle="round" borderColor={NOW_CLEAR} backgroundColor={NOW_TILE} paddingX={1} paddingY={0.4}>
    {key.groups.map((g: any, gi: number) => <Box key={'rn-key-' + gi} flexDirection="column" rowGap={0.15}>
      <Text dimColor weight="semibold">{g.title}</Text>
      {g.rows.map((r: any, ri: number) => {
        const k = 'rn-key-' + gi + '-' + ri
        return <Box key={k} flexDirection="row" columnGap={1} alignItems="flex-start">
          <Box key={k + '-lead'} width={lead(g)} minHeight={1} flexShrink={0} flexDirection="row" columnGap={0.25} alignItems="center">{pics(r).map((p: any, i: number) => nowPic(els, k + '-' + i, p))}</Box>
          <Box key={k + '-w'} flexShrink={1} minWidth={0}><Text wrap="wrap">{r.text}</Text></Box></Box>
      })}</Box>)}
  </Box>
}

/* a ticking figure at the widest of its kind (a time running, a percent, an age), so a row laid out from it
   holds while the figure turns over in its live piece; the kind changes rarely, and a change draws the pane again */
const ranWide = (s: string) => !s ? '' : /^\d+s$/.test(s) ? '59s' : /^\d+m$/.test(s) ? '59m' : /^\d\d+h/.test(s) ? '99h 59m' : '9h 59m'
const AGE_KINDS = ['59s', '59m', '47h', '99d']
const ageWide = () => AGE_KINDS.reduce((a, c) => (paneCells(c) > paneCells(a) ? c : a))
/* a board row as the layout and the redraw check read it where its ticks are live: real keeps the row as read; the age
   takes its room at the worker's first call, one drawing a worker */
export function nowSized(r: any): any {
  return { ...r, ran: ranWide(r.ran), ring: r.ring ? { ...r.ring, pct: '9'.repeat(String(r.ring.pct).length), meter: { width: r.ring.meter && r.ring.meter.width } } : null,
    age: r.age ? ageWide() : '', live: null, real: r }
}
/* a Right now row's ticking part as its live piece shows it, from the row as read now: the context ring (ring, with its
   percent; ringx, without), the age (agew; agen on a narrow pane), the call words (callw on a wide row; callm in the unfold) */
const toneOf = (t: string): any => (t === 'dim' ? { dim: true } : NOW_INK[t] && NOW_INK[t].color ? { color: NOW_INK[t].color } : {})
export function nowTickLive(kind: string, r: any): any {
  if (kind === 'ring' || kind === 'ringx') {
    const pct = kind === 'ring' && r.ring
    return { parts: pct ? [{ text: r.ring.pct + '%' }] : [], after: r.ran ? [{ text: r.ran }] : [], lead: r.ring ? r.ring.meter : null, leadGap: pct ? 0.5 : 1, afterGap: 1, wrap: 'truncate-end' }
  }
  if (kind === 'agew' || kind === 'agen' || kind === 'agenf') {
    const narrow = kind !== 'agew'
    const just = !narrow && !!r.just && r.state !== 'gate'
    const look = just ? { color: NOW_INK.green.color, weight: 'semibold' } : r.state === 'gate' || r.state === 'quiet' ? { color: NOW_INK.amber.color } : { dim: true }
    /* end: the age sits at the line's end as it did before its room was reserved at the widest kind */
    /* agenf: a quiet worker's whole words on a narrow pane's ring line */
    const words = kind === 'agenf' ? (r.state === 'quiet' ? 'quiet ' + r.age : '') : nowAgeWords(r, narrow)
    return { parts: [{ text: words, ...look }], lead: just ? nowPicture('check', 'greenEdge') : null, leadGap: 0.5, wrap: 'truncate-end', end: true }
  }
  if (kind === 'callw') {
    const [call, ...count] = r.live.said
    return { parts: [{ text: call.text, ...toneOf(call.tone || '') }], after: count.map((p: any) => ({ text: p.text, ...toneOf(p.tone || '') })), wrap: 'truncate-end' }
  }
  /* the unfold's line wraps on two lines held, so a longer call never moves the checklist under it */
  return { parts: r.live.parts.map((p: any) => ({ text: p.text, ...toneOf(p.tone || '') })), wrap: 'wrap', rows: 2 }
}
/* a finished task's commit and how long ago it finished, which turns over each minute in its live piece */
export const nowFinLive = (f: any, now: number): any => ({ parts: [{ text: [f.sha, ageText(now - Number(f.since)) + ' ago'].filter(Boolean).join(', '), dim: true }], wrap: 'truncate-end' })
/* the piece's Client inside a Box of the room the layout gave it */
function nowTick(els: any, key: string, kind: string, r: any, width: number, o: any = {}): any {
  const { Box } = els
  return <Box key={key} width={width} flexShrink={0} minWidth={0} {...o}>{liveClient(els, NOW_TICK + kind + ':' + r.key, nowTickLive(kind, r.real), '100%')}</Box>
}
/* what a row's drawing reads where its ticks are live, for the redraw check: the row as laid out, less its live parts and
   the agents' ticking figures (their lines are live pieces too) */
export function nowSigRow(r: any): any {
  const z = nowSized(r)
  const crew = (r.agents || []).map((a: any) => (a.done ? a : { id: a.id, under: a.under, ended: a.ended, stop: a.stop, job: a.job, done: a.done }))
  return { ...z, real: undefined, just: !r.age && !!r.just, took: undefined, ring: z.ring ? { pct: z.ring.pct, w: z.ring.meter.width } : null, agents: crew,
    more: r.more && !r.open ? { ...r.more, highest: '' } : r.more, commit: r.open ? r.commit : r.commit ? 1 : 0 }
}

/* a press laid over a face, its cells the face's width */
const nowPress = (els: any, key: string, face: any, cells: number, go: () => void, shrink = false) =>
  pressFace(els, key, face, pressInside(els, key + '-p', cells, go), { shrink })
/* a press over a stretch of the row that takes the room it is given, so the whole stretch lights and presses */
function nowStretch(els: any, key: string, face: any, cells: number, go: () => void, o: any = {}): any {
  const { Box } = els
  return <Box key={key} {...PRESS_RIM} flexShrink={1} minWidth={0} {...o}>
    <Box key={key + '-lit'} {...PRESS_LIT} flexGrow={1} flexShrink={1} minWidth={0}>{face}{pressInside(els, key + '-p', cells, go)}</Box>
  </Box>
}

/* on a wide board a row's meter takes full squares where the column's room holds them, then thinner ones,
   then the grid; the column is the widest row's */
const GRID: MeterForm = { shape: 'grid', count: true }
const wideForm = (r: any, room: number): MeterForm => ([{ shape: 'full', count: true }, { shape: 'thin', count: true }] as MeterForm[])
  .find((f) => meterCells(r, f) <= room) || GRID
/* what a wide row keeps beside its meter: the step's lead and a few words after the task's id, a question's id and
   some of its words beside Answer (the session's picks of the counts) */
const STEP_WORDS = 8, GATE_WORDS = 12
/* the step's words' share of the room they split with the call's words on a wide row */
const NOW_STEP_SHARE = 0.6
/* a row with every step done keeps its whole lead, which has no words after it */
const stepLeast = (r: any) => paneCells(r.task) + 1 + (r.step ? paneCells('Step ' + r.step.n, 600) + 1 + STEP_WORDS
  : r.allDone ? paneCells('Every step done') : STEP_WORDS)
const gateLeast = (r: any) => 2 + paneCells(r.gate.id, 600) + GATE_WORDS + paneCells('Answer', 600) + 8
/* the age words at the wider of their two forms, so a step ticked done (its words shown two minutes) never flips the board's layout */
const ageWidest = (r: any) => r.state === 'gate' ? paneCells(nowAgeWords(r, false))
  : Math.max(paneCells('step ' + Math.max(1, r.meter.total || 0) + ' done') + 2.5, paneCells((r.state === 'quiet' ? 'quiet ' : 'last call ') + (r.age || '0s')))
function wideRest(r: any, cut: any): number {
  const said = nowAgeWords(r, false)
  const parts = [cut.name + cut.front + 1, stepLeast(r), ...(r.meter.segs.length ? [0] : []), ...(cut.ring > 0.5 ? [cut.ring] : []),
    r.gate ? gateLeast(r) : 8, ...(said ? [ageWidest(r)] : [])]
  return parts.reduce((a, c) => a + c, 0) + 2 * (parts.length - 1)
}
/* a row's step meter: full squares, thinner ones (a narrow pane's) or the grid; count: its done/total beside it */
type MeterForm = { shape: 'full' | 'thin' | 'grid' | 'none', count: boolean }
const nowMeter = (r: any, shape: string) => {
  const n = Math.max(1, r.meter.segs.length)
  return shape === 'grid' ? stepGridPicture(r.meter.segs) : stepMeterPicture(r.meter.segs, n * (shape === 'thin' ? 5 : 9) + (n - 1) * 2)
}
const meterCells = (r: any, f: MeterForm) => !r.meter.segs.length || f.shape === 'none' ? 0
  : nowMeter(r, f.shape).width / cellPx() + (f.count ? 1 + paneCells(r.meter.done + '/' + r.meter.total) : 0)
/* the age's place: the wait in amber, a step done a moment ago in green, a quiet worker's silence, else the call's age;
   on a narrow pane the name has the room first, so only a quiet worker's silence stays (the meter flashes a new tick) */
const nowAgeWords = (r: any, narrow: boolean) => narrow ? (r.state === 'quiet' ? r.age : '') : r.state === 'gate' ? ('waits ' + r.age).trim()
  : r.just ? 'step ' + r.just + ' done' : r.state === 'quiet' ? 'quiet ' + r.age : r.age ? 'last call ' + r.age : ''

/* the count chip after a row's name, the agents icon and how many agents the row stands for, in the color of
   the one that most needs you */
const CHIP_FILL: Record<string, string> = { sky: 'rgba(38, 195, 255, 0.14)', amber: 'rgba(219, 147, 0, 0.16)', red: 'rgba(227, 73, 72, 0.16)' }
const chipCells = (c: any) => crewMark(c.tone).width / cellPx() + 0.5 + paneCells(String(c.n), 600) + 1
function nowChip(els: any, key: string, c: any): any {
  const { Box, Text } = els
  return <Box key={key} flexDirection="row" columnGap={0.5} alignItems="center" flexShrink={0} borderStyle="round" borderColor={NOW_CLEAR} backgroundColor={CHIP_FILL[c.tone] || CHIP_FILL.sky} padding={0} paddingX={0.5} height={1}>
    {nowPic(els, key + '-pic', crewMark(c.tone))}<Text weight="semibold" {...NOW_INK[c.tone]}>{String(c.n)}</Text></Box>
}
/* the head's cells before the name: the state glyph and the worker mark, each with its gap */
const headFront = (r: any) => nowPicture(r.state, STATE_TONE[r.state]).width / cellPx() + 1 + workerMark(r.kind).width / cellPx() + 1
/* the least room a row's name keeps on its head line beside the meters */
const NAME_LEAST = 10
/* the worker's context meter, its percent and its time running; pct and ran say which words stay */
const ringCells = (r: any, pct: boolean, ran: boolean) => (r.ring ? r.ring.meter.width / cellPx() + (pct ? 0.5 + paneCells(r.ring.pct + '%') : 0) : 0)
  + (ran && r.ran ? (r.ring ? 1 : 0) + paneCells(r.ran) : 0)
function nowRing(els: any, key: string, r: any, pct: boolean, ran: boolean): any {
  const { Box, Text } = els
  if (!r.ring && !(ran && r.ran)) return null
  return <Box key={key} flexDirection="row" columnGap={1} alignItems="center" flexShrink={0}>
    {r.ring ? <Box key={key + '-m'} flexDirection="row" columnGap={0.5} alignItems="center">{nowPic(els, key + '-pic', r.ring.meter)}{pct ? <Text>{r.ring.pct + '%'}</Text> : null}</Box> : null}
    {ran && r.ran ? <Text>{r.ran}</Text> : null}</Box>
}

function nowRow(els: any, r: any, act: NowAct, inner: number, px: number, cut: any, wide: boolean, links: any): any {
  const { Box, Text, Button } = els
  const key = 'rn-' + r.task + '-' + (r.agent || 'self')
  const narrow = px < NOW_NARROW_PX
  const cells = inner - 2
  const toggle = act.toggle(r.task)
  const state = nowPic(els, key + '-st', nowPicture(r.state, STATE_TONE[r.state]))
  const mark = workerMark(r.kind)
  const chip = r.chip ? nowChip(els, key + '-chip', r.chip) : null
  const steps = r.meter.segs.length > 0
  /* when room runs short the squares thin, then fold into the grid with the count, then the name is cut down
     to NAME_LEAST; the percent and the time running stay; past that the meters take a line of their own under the name */
  const forms: MeterForm[] = !steps ? [{ shape: 'none', count: false }] : wide ? [wideForm(r, cut.room)]
    : narrow ? [{ shape: 'thin', count: false }, { shape: 'grid', count: true }] : [{ shape: 'full', count: true }, { shape: 'thin', count: true }, { shape: 'grid', count: true }]
  const front = headFront(r) + (chip ? 1 + chipCells(r.chip) : 0)
  /* on a narrow pane a quiet worker's age goes on the ring's line, "quiet 6m" where the line keeps its shape, else
     the time alone, so the step's words keep the task line */
  const quietAt = narrow && !wide && r.state === 'quiet' && !!r.age
  const ageCells = (full: boolean) => !quietAt ? 0 : paneCells((full ? 'quiet ' : '') + r.age) + 0.5
  /* with the font read the widths are exact, so the head line counts the card's whole inside (its paddings and 1 px
     border off the body), a quarter cell kept for kerning; unread, the cell held back as before */
  const room = paneFontOf() ? inner + 3 - 2 - 2 / cellPx() - 0.25 : inner
  const named = paneCells(r.name, 600)
  const plan = (extra: number) => {
    const tail = (f: MeterForm, pct: boolean) => { const parts = [meterCells(r, f), ringCells(r, pct, true), extra].filter((c) => c > 0); return parts.reduce((a, c) => a + c, 0) + (parts.length ? parts.length + 1 : 0) }
    const nameRoom = (f: MeterForm) => room - front - tail(f, true)
    const least = forms.reduce((a, f) => (tail(f, true) < tail(a, true) ? f : a), forms[0])
    const fit = forms.find((f) => named <= nameRoom(f)) || (nameRoom(least) >= Math.min(named, NAME_LEAST) ? least : null)
    const under = !wide && !fit && (steps || !!r.ring || !!r.ran || extra > 0)
    /* on its own line the meters take the first form that fits whole; the percent gives way only where none does */
    const lineFit = (f: MeterForm, pct: boolean) => tail(f, pct) - 2 <= room
    const form = fit || forms.find((f) => lineFit(f, true)) || least
    return { under, form, keepPct: wide || !!fit || lineFit(form, true), titleRoom: under ? room - front : nameRoom(form) }
  }
  const bare = plan(0), whole = plan(ageCells(true))
  const fullAge = quietAt && whole.under === bare.under && whole.keepPct
  const { under, form, keepPct, titleRoom } = quietAt ? (fullAge ? whole : plan(ageCells(false))) : bare
  const titleWidth = wide ? cut.name - (chip ? chipCells(r.chip) + 1 : 0) : titleRoom
  const who = <Box key={key + '-who'} flexDirection="row" columnGap={1} alignItems="center" flexShrink={1} minWidth={0}>
    {nowPic(els, key + '-mark', mark)}<Box key={key + '-name'} flexShrink={1} minWidth={0}>
      <Text weight="semibold" wrap="wrap">{cutLines(r.title, Math.max(8, titleWidth), 2, 600)}</Text></Box>{chip}</Box>
  const m = steps ? nowMeter(r, form.shape) : null
  const meter = m ? <Box key={key + '-meter'} flexDirection="row" columnGap={1} alignItems="center" flexShrink={0}>
    {nowPic(els, key + '-meterpic', m)}{form.count ? <Text dimColor>{r.meter.done + '/' + r.meter.total}</Text> : null}</Box> : null
  const ring = r.real ? (r.ring || r.ran ? nowTick(els, key + '-ring', keepPct ? 'ring' : 'ringx', r, ringCells(r, keepPct, true) + 0.5) : null)
    : nowRing(els, key + '-ring', r, keepPct, true)
  const said = r.members.length > 1 ? '' : nowAgeWords(r, narrow)
  const justWords = !narrow && !!r.just && r.state !== 'gate'
  const age = quietAt ? (r.real ? nowTick(els, key + '-age', fullAge ? 'agenf' : 'agen', r, ageCells(fullAge))
    : <Box key={key + '-age'} flexShrink={0}><Text {...NOW_INK.amber}>{(fullAge ? 'quiet ' : '') + r.age}</Text></Box>)
    : said && r.real ? nowTick(els, key + '-age', narrow ? 'agen' : 'agew', r, narrow ? paneCells(said) + 0.5 : ageWidest(r) + 0.5)
    : said ? <Box key={key + '-age'} flexDirection="row" columnGap={0.5} alignItems="center" flexShrink={0}>
    {justWords ? nowPic(els, key + '-tick', nowPicture('check', 'greenEdge')) : null}
    <Text {...(justWords ? { ...NOW_INK.green, weight: 'semibold' } : r.state === 'gate' || r.state === 'quiet' ? NOW_INK.amber : NOW_INK.dim)}>{said}</Text></Box> : null
  /* the task's id opens its page; its current step, cut to the room, presses the unfold */
  const id = r.href ? pressFace(els, key + '-id', <Text color="suggestion">{r.task}</Text>, pressInside(els, key + '-id-link', paneCells(r.task), null, r.href))
    : <Box key={key + '-id'} flexShrink={0}><Text dimColor>{r.task}</Text></Box>
  const stepText = r.step ? r.step.text : r.allDone ? '' : r.summary && r.summary !== r.title ? r.summary : r.by
  const lead = r.step ? <Text weight="semibold">{'Step ' + r.step.n + (narrow ? ' ' : '')}</Text> : r.allDone ? <Text color="success">Every step done</Text> : null
  /* cut to one line the step's words stand apart from the lead, since a cut Text holding Texts breaks its line */
  const stepFace = narrow ? <Text key={key + '-stept'} wrap="wrap">{lead}{cutLines(stepText, Math.max(8, cells - paneCells(r.task) - 7), 2)}</Text>
    : <Box key={key + '-stepf'} flexDirection="row" columnGap={1} flexGrow={1} minWidth={0}>{lead ? <Box key={key + '-stepl'} flexShrink={0}>{lead}</Box> : null}
      {stepText ? <Box key={key + '-stepw'} flexShrink={1} minWidth={0}><Text wrap="truncate-end">{stepText}</Text></Box> : null}</Box>
  const step = nowStretch(els, key + '-step', stepFace, cells, toggle, { flexGrow: 1 })
  /* a waiting row names its question, which the Answer press opens */
  const go = r.gate ? act.press({ kind: 'open', id: r.gate.id, href: r.gate.href }) : null
  const answer = r.gate ? (go ? <Box key={key + '-answer'} flexShrink={0}><Button label="Answer" variant="primary" onPress={go} /></Box>
    : r.gate.href ? wordLink(els, key + '-answer', r.gate.href, 'Answer ' + OUT, true) : null) : null
  /* the question's id opens its board page, as the task's does */
  const gateId = !r.gate ? null : r.gate.href ? wordLink(els, key + '-gateid', r.gate.href, r.gate.id, true)
    : <Box key={key + '-gateid'} flexShrink={0}><Text color="warning" weight="semibold">{r.gate.id}</Text></Box>
  const gateWords = !r.gate ? null : <Box key={key + '-gatet'} flexDirection="row" columnGap={1} alignItems="flex-start" minWidth={0}>{gateId}
    <Box key={key + '-gaten'} flexShrink={1} minWidth={0}><Text wrap="wrap">{r.gate.name}</Text></Box></Box>
  /* the call's words cut alone and its test count whole after them: a cut Text holding Texts breaks its line */
  const [call, ...count] = r.real ? [{ text: '' }] : r.live.said
  const live = r.members.length > 1 ? <Text dimColor wrap="wrap">{r.by}</Text> : r.real ? liveClient(els, NOW_TICK + 'callw:' + r.key, nowTickLive('callw', r.real), '100%') : <Box key={key + '-livet'} flexDirection="row" minWidth={0} flexShrink={1}><Box key={key + '-livec'} flexShrink={1} minWidth={0}><Text wrap="truncate-end" {...NOW_INK[call.tone || '']}>{call.text}</Text></Box>
    {count.length ? <Box key={key + '-liven'} flexShrink={0}><Text>{count.map((p: any, i: number) => <Text key={key + '-lp-' + i} {...NOW_INK[p.tone || '']}>{p.text}</Text>)}</Text></Box> : null}</Box>
  const rows: any[] = []
  if (wide) {
    const head = nowStretch(els, key + '-head', <Box key={key + '-headf'} flexDirection="row" columnGap={1} alignItems="center" width={cut.name + cut.front}>{state}{who}</Box>, cut.name + cut.front + 1, toggle, { flexShrink: 0 })
    /* every row holds the board's columns (cut); a question and its Answer take the call's and the age's room,
       its wait at their end where it fits */
    /* the call's press rim draws into its gaps (negative margins), so the span takes the room the call's column holds in the line */
    const span = cut.call + 2 * Number(PRESS_RIM.marginX || 0) + 2 + cut.age
    const waits = r.gate && age && gateLeast(r) + 2 + ageWidest(r) + 0.5 <= span ? age : null
    const right = r.gate
      ? <Box key={key + '-gate'} flexDirection="row" columnGap={1} alignItems="center" width={span} flexShrink={0}>{nowPic(els, key + '-bubble', nowPicture('gate', 'amber'))}<Box key={key + '-gatew'} flexShrink={1} flexGrow={1} minWidth={0}>{gateWords}</Box>{answer}{waits}</Box>
      : nowStretch(els, key + '-live', live, Math.ceil(cut.call), toggle, { width: cut.call, flexShrink: 0 })
    rows.push(<Box key={key + '-line'} flexDirection="row" columnGap={2} alignItems="center">
      {head}<Box key={key + '-task'} flexDirection="row" columnGap={1} alignItems="center" width={cut.task} flexShrink={0} flexGrow={1} minWidth={0}>{id}{step}</Box>
      {cut.meter > 0.5 ? <Box key={key + '-mcol'} width={cut.meter} flexShrink={0}>{meter}</Box> : null}
      {cut.ring > 0.5 ? <Box key={key + '-rcol'} width={cut.ring} flexShrink={0}>{ring}</Box> : null}{right}
      {r.gate ? null : <Box key={key + '-acol'} width={cut.age} flexShrink={0} flexDirection="row" justifyContent="flex-end">{age}</Box>}</Box>)
  } else {
    const headFace = under
      ? <Box key={key + '-headf'} flexDirection="column" rowGap={0.2} flexGrow={1} minWidth={0}>
        <Box key={key + '-headn'} flexDirection="row" columnGap={1} alignItems="center" minWidth={0}>{state}{who}</Box>
        <Box key={key + '-headm'} flexDirection="row" columnGap={1} alignItems="center" justifyContent="flex-end">{meter}{ring}{quietAt ? age : null}</Box></Box>
      : <Box key={key + '-headf'} flexDirection="row" columnGap={1} alignItems="center" flexGrow={1} minWidth={0}>{state}{who}<Box key={key + '-fill'} flexGrow={1} />{meter}{ring}{quietAt ? age : null}</Box>
    rows.push(nowStretch(els, key + '-head', headFace, cells, toggle, { flexGrow: 1 }))
    /* the age (the last call, the wait, a quiet worker's silence, a step just done) ends the task's line */
    rows.push(<Box key={key + '-taskline'} flexDirection="row" columnGap={1} alignItems="flex-start">{id}{step}{r.members.length > 1 && stepText !== r.by ? <Text dimColor>{r.by}</Text> : quietAt ? null : age}</Box>)
    /* the question's icon stays on the line with its id; on a narrow pane Answer takes the line under it */
    if (r.gate) {
      rows.push(<Box key={key + '-gate'} flexDirection="row" columnGap={1} alignItems={narrow ? 'flex-start' : 'center'}>
        {nowPic(els, key + '-bubble', nowPicture('gate', 'amber'))}<Box key={key + '-gatew'} flexShrink={1} flexGrow={1} minWidth={0}>{gateWords}</Box>{narrow ? null : answer}</Box>)
      if (narrow && answer) rows.push(<Box key={key + '-answerrow'} flexDirection="row" paddingLeft={16 / cellPx() + 1}>{answer}</Box>)
    }
  }
  if (r.open) rows.push(nowMore(els, r, key, wide, links, act, inner + 3 - NOW_INSET))
  const edge = r.state === 'gate' ? { borderColor: 'warning', backgroundColor: NOW_AMBER } : { borderColor: NOW_CLEAR, backgroundColor: NOW_TILE }
  return <Box key={key} flexDirection="column" rowGap={0.3} borderStyle="round" {...edge} paddingX={1} paddingY={0.2}>{rows}</Box>
}

/* the unfold: the title, the live line where the row has no column for it, an agent's last sentences, the
   whole checklist, what the task is for and its newest commit */
function nowMore(els: any, r: any, key: string, wide: boolean, links: any, act: NowAct, room: number): any {
  const { Box, Text } = els
  const out: any[] = [<Box key={key + '-title'}><Text weight="semibold" wrap="wrap">{r.title}</Text></Box>]
  const lead = (k: string, pic: any, line: any) => <Box key={k} flexDirection="row" columnGap={1} alignItems="flex-start">{pic}<Box key={k + '-w'} flexShrink={1} minWidth={0}>{line}</Box></Box>
  const word: Record<string, string> = { claimed: ' (claimed)', struck: ' (struck)' }
  out.push(<Box key={key + '-steps'} flexDirection="column">{r.meter.segs.map((x: any) => {
    const ticked = x.state === 'done' || x.state === 'claimed'
    const slot = ticked ? nowPic(els, key + '-tk-' + x.n, nowPicture('check', x.state === 'done' ? 'greenEdge' : 'dim')) : <Box key={key + '-tk-' + x.n} width={16 / cellPx()} flexShrink={0} />
    const said = x.n + '. ' + x.text + (word[x.state] || '')
    const look = x.state === 'current' ? { weight: 'semibold' } : x.state === 'open' ? {} : { tone: 'dim' }
    const line = nowLinked(els, key + '-st-' + x.n + 't', said, links, true, { look })
      || <Text wrap="wrap" {...(x.state === 'current' ? { weight: 'semibold' } : x.state === 'open' ? {} : { dimColor: true })}>{said}</Text>
    return lead(key + '-st-' + x.n, slot, line)
  })}</Box>)
  const drawn = new Set<string>()
  for (const w of r.members) {
    const k = key + '-by-' + (w.agent || 'self')
    const team = r.members.length > 1
    if (team || w.agent) out.push(<Box key={k} flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
      <Text weight="semibold" wrap="wrap">{w.name}</Text>
      {team && (w.ring || w.ran) ? w.real ? nowTick(els, k + '-ring', 'ring', w, ringCells(w, true, true) + 0.5)
        : nowRing(els, k + '-ring', w, true, true) : null}</Box>)
    if (team || !wide || r.gate) out.push(lead(k + '-mlive', nowPic(els, k + '-pulse', nowPicture('pulse', 'dim')),
      w.real ? <Box key={k + '-mlivec'} width="100%">{liveClient(els, NOW_TICK + 'callm:' + w.key, nowTickLive('callm', w.real), '100%')}</Box>
        : <Text wrap="wrap">{w.live.parts.map((p: any, i: number) => <Text key={k + '-mp-' + i} {...NOW_INK[p.tone || '']}>{p.text}</Text>)}</Text>))
    if (w.agent) out.push(<Box key={k + '-words'}>{nowLinked(els, k + '-wordsl', w.words || '', links, true, { look: { tone: 'dim' } })
      || <Text dimColor wrap="wrap">{w.words || 'Reading what it said last...'}</Text>}</Box>)
    if (!w.agents.length) continue
    const f = w.more
    const line = (a: any) => {
      if (drawn.has(a.id)) return null
      drawn.add(a.id)
      return agentLine(els, a, k + '-ag-', true, room, act.stop, NOW_LINE, NOW_AT + r.task)
    }
    out.push(<Box key={k + '-agents'} flexDirection="column" rowGap={0.3}>
      {[w.agents[0], ...f.first].map(line)}
      {f.more ? crewLine(els, k + '-more', f.more, act.toggle(w.key + ' more'), true, room, 3) : null}
      {f.rest.map(line)}</Box>)
  }
  if (r.summary) out.push(<Box key={key + '-sum'}>{nowLinked(els, key + '-suml', r.summary, links, true, { look: { tone: 'dim' } }) || <Text dimColor wrap="wrap">{r.summary}</Text>}</Box>)
  if (r.commit) {
    const said = r.commit.sha + (r.commit.subject ? ' ' + r.commit.subject : '') + ', ' + r.commit.age + ' ago'
    out.push(lead(key + '-commit', nowPic(els, key + '-branch', nowPicture('branch', 'dim')), nowLinked(els, key + '-commitl', said, links, true, { look: { tone: 'dim' } }) || <Text dimColor wrap="wrap">{said}</Text>))
  }
  return <Box key={key + '-more'} flexDirection="column" rowGap={0.3} marginTop={0.3}>{out}</Box>
}

/* nothing in work: one line saying so, the track's next ready task on a sky-edged tile */
function nowIdle(els: any, rm: any): any[] {
  const { Box, Text } = els
  const out: any[] = [<Box key="rn-none" flexDirection="row" columnGap={1} alignItems="flex-start">{nowPic(els, 'rn-none-pic', nowPicture('quiet', 'dim'))}
    <Box key="rn-none-w" flexShrink={1} minWidth={0}><Text wrap="wrap"><Text weight="semibold">Nothing in hand. </Text><Text dimColor>This session and its agents hold no open task.</Text></Text></Box></Box>]
  if (rm.next) {
    const n = rm.next
    out.push(<Box key="rn-next" flexDirection="row" columnGap={1} alignItems="flex-start" borderStyle="round" borderColor={SKY} backgroundColor={NOW_TILE} paddingX={1} paddingY={0.2}>
      {nowPic(els, 'rn-next-pic', nowPicture('flag', 'sky'))}
      <Box key="rn-next-w" flexDirection="column" flexShrink={1} minWidth={0}>
        <Text color={SKY} weight="semibold">Next ready on the track</Text>
        <Box key="rn-next-t" flexDirection="row" columnGap={1} alignItems="flex-start">{n.href ? wordLink(els, 'rn-next-id', n.href, n.id, true) : <Text dimColor>{n.id}</Text>}
          <Box key="rn-next-n" flexShrink={1} minWidth={0}><Text weight="semibold" wrap="wrap">{n.name}</Text></Box></Box>
      </Box></Box>)
  } else if (rm.road.length) out.push(<Box key="rn-next"><Text dimColor>Nothing on the track is ready.</Text></Box>)
  return out
}

/* the tasks that left the view done since you looked: a green tile, a line each with its commit and age */
function nowDone(els: any, list: any[], px: number): any {
  const { Box, Text } = els
  const narrow = px < NOW_NARROW_PX
  return <Box key="rn-finished" flexDirection="column" rowGap={0.2} borderStyle="round" borderColor={NOW_CLEAR} backgroundColor={NOW_GREEN} paddingX={1} paddingY={0.2}>
    <Box key="rn-fin-head" flexDirection="row" columnGap={1} alignItems="center">{nowPic(els, 'rn-fin-pic', nowPicture('done', 'greenEdge'))}<Text weight="semibold">Finished since you looked</Text></Box>
    {list.map((f: any) => <Box key={'rn-fin-' + f.id} flexDirection="row" columnGap={1} alignItems="flex-start" flexWrap={narrow ? 'wrap' : 'nowrap'} paddingLeft={16 / cellPx() + 1}>
      {f.href ? wordLink(els, 'rn-fin-' + f.id + '-id', f.href, f.id, true) : <Text dimColor>{f.id}</Text>}
      <Box key={'rn-fin-' + f.id + '-n'} flexShrink={1} flexGrow={1} minWidth={0}><Text wrap={narrow ? 'wrap' : 'truncate-end'}>{f.name}</Text></Box>
      {els.Client ? <Box key={'rn-fin-' + f.id + '-a'} flexShrink={0} width={paneCells([f.sha, AGE_KINDS.slice(1).reduce((a, c) => (paneCells(c) > paneCells(a) ? c : a)) + ' ago'].filter(Boolean).join(', ')) + 0.5}>
        {liveClient(els, NOW_TICK + 'fin:' + f.id, nowFinLive(f, Date.now()), '100%')}</Box>
        : <Box key={'rn-fin-' + f.id + '-a'} flexShrink={0}><Text dimColor>{[f.sha, f.age + ' ago'].filter(Boolean).join(', ')}</Text></Box>}
    </Box>)}
  </Box>
}

/* words with each board id in them a link to its page, as the feed's ids are; null when none links.
   On the desktop the words stay one sentence: one id links the whole line; several, or a line with its own press, link none.
   src: the words, or toned parts; go: the line's own press; cut: one line, cut at the end */
function nowLinked(els: any, key: string, src: string | any[], links: any, desk: boolean, o: { look?: any; go?: () => void; cut?: boolean } = {}): any {
  const { Box, Text } = els
  const lookup = (id: string) => (links && links[id]) || ''
  const chunks = typeof src === 'string' ? [{ ...(o.look || {}), text: src }] : src
  const parts = chunks.flatMap(({ text, ...look }: any) => pageParts(text, lookup, look, 'sky'))
  if (!parts.some((p: any) => p.href)) return null
  if (!desk) return linkLine(els, parts, key, false, false)
  const hrefs = [...new Set(parts.filter((p: any) => p.href).map((p: any) => p.href))]
  const one = hrefs.length === 1 && !o.go
  const shown = one ? parts : chunks.flatMap(({ text, ...look }: any) => pageParts(text, () => '', look))
  const all = shown.map((p: any) => p.text).join('')
  const face = <Text key={key + '-t'} wrap={o.cut ? 'truncate-end' : 'wrap'}>{shown.map((p: any) => factPart(els, p))}</Text>
  if (one) return <Box key={key} flexDirection="row" flexShrink={1} minWidth={0}>{pressFace(els, key + '-go', face, linkOver(els, key + '-go-link', cellWidth(all), hrefs[0] as string), { shrink: true })}</Box>
  if (o.go) return nowPress(els, key, face, cellWidth(all), o.go, true)
  return <Box key={key} flexShrink={1} minWidth={0}>{face}</Box>
}
