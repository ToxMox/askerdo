/* The Guide tab: an index of the installed plugin's README and
 * docs/guide pages, each a title and its one-line summary, linking to the page on GitHub at the
 * installed version's tag. Drawn from the model alone; index.ts owns the reads. */
import { cellWidth } from '../../lib/mod-core.mjs'
import { linkOver, pressFace } from './status.tsx'
import * as shared from '../../lib/guide-index.mjs'

/* the pure index lives in lib/guide-index.mjs, shared with the T3 overlay's Guide */
export const GUIDE_HOME: 'README.md' = shared.GUIDE_HOME
const OUT = '↗'

/* The sections of the page for a project used in Claude Code and T3, as [words, heading anchor]:
   T3's how-to is found from here without opening the page first. test/guide-t3.test.mjs holds them to its headings. */
export const T3_PAGE = 'docs/guide/t3.md'
export const T3_SECTIONS: [string, string][] = [
  ['Set up', 'set-up'],
  ['Give a thread a track', 'give-a-t3-thread-a-track'],
  ['Questions', 'answer-questions'],
  ['Continue', 'continue-work'],
  ['Hand off and pick up', 'hand-off-and-pick-up'],
  ['Fix a mismatch', 'when-the-two-disagree'],
]

export type GuidePage = { page: string; title: string; summary: string; after?: string }

export const guideHref: (repo: string, page: string, version?: string) => string = shared.guideHref
export const guideIndex: (pages: string[], texts: (string | undefined)[]) => GuidePage[] = shared.guideIndex
export const summaryOf: (text?: string) => string = shared.summaryOf
export const published: (entry: { after?: string }, version?: string) => boolean = shared.published

/* The tab: the version the links point at, a row per page (its title a bold link, its summary
   under it), then the repository. desk: a link's words drawn under a blank Link, as the pane's others. */
export function guideTree(els: any, m: { pages?: GuidePage[]; version?: string; repo?: string; error?: string }, desk: boolean): any {
  const { Box, Text, Link } = els
  const link = (key: string, href: string, words: string, bold: boolean) => {
    const b = bold ? { bold: true } : {}
    if (!href) return <Box key={key} flexShrink={1} minWidth={0}><Text wrap="wrap" {...b}>{words}</Text></Box>
    if (!desk) return <Box key={key} flexShrink={1} minWidth={0}><Link href={href} label={words} /></Box>
    const face = <Text wrap="wrap" color="suggestion" {...b}>{words}</Text>
    return pressFace(els, key, face, linkOver(els, key + '-link', cellWidth(words), href), { shrink: true })
  }
  const head = m.version ? 'Links open the AskerDo ' + m.version + ' guide on GitHub.' : 'Guide links open on GitHub.'
  const parts: any[] = [<Box key="guide-head"><Text dimColor wrap="wrap">{head}</Text></Box>]
  if (m.error) parts.push(<Box key="guide-error"><Text dimColor wrap="wrap">{m.error}</Text></Box>)
  else if (!m.pages) parts.push(<Box key="guide-loading"><Text dimColor>Reading the guide...</Text></Box>)
  else {
    for (const p of m.pages) {
      /* a page not public at this tag is named by its path in the install, its sections as words */
      const href = m.repo && published(p, m.version) ? guideHref(m.repo, p.page, m.version) : ''
      parts.push(
        <Box key={'guide-row-' + p.page} flexDirection="column" alignItems="flex-start">
          {link('guide-link-' + p.page, href, p.title, true)}
          {p.summary ? <Box key={'guide-sum-' + p.page}><Text dimColor wrap="wrap">{p.summary}</Text></Box> : null}
          {m.repo && !href ? <Box key={'guide-local-' + p.page}><Text dimColor wrap="wrap">{'Read ' + p.page + ' in the AskerDo folder. This page is local to your copy.'}</Text></Box> : null}
          {p.page === T3_PAGE && m.repo ? <Box key="guide-t3-sections" flexDirection="row" flexWrap="wrap" columnGap={2}>
            {T3_SECTIONS.map(([words, at]) => link('guide-t3-' + at, href && href + '#' + at, words, false))}
          </Box> : null}
        </Box>)
    }
    if (m.repo) parts.push(<Box key="guide-repo" flexDirection="column" alignItems="flex-start">{link('guide-repo-link', m.repo, 'The AskerDo repository ' + OUT, false)}</Box>)
  }
  return <Box key="guide" flexDirection="column" rowGap={1}>{parts}</Box>
}
