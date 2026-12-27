/* The user guide's index, pure: no imports, no fs. The Claude pane's Guide tab draws it live and
 * the T3 overlay bakes it in at mount time, so both hosts list the same pages the same way. */

export const GUIDE_HOME = 'README.md'
const GUIDE_DIR = 'docs/guide/'

/* the page on GitHub at the release tag (each public release is tagged vX.Y.Z), else the default branch */
export function guideHref(repo, page, version) {
  return repo.replace(/\/+$/, '') + '/blob/' + (version ? 'v' + version : 'main') + '/' + page
}

/* The pages in reading order: the README, then the guide pages in the order the README links
   them, then the rest by name; each titled by its first heading and summed up by its first paragraph. */
export function guideIndex(pages, texts) {
  const readme = texts[pages.indexOf(GUIDE_HOME)]
  const order = []
  for (const m of String(readme || '').matchAll(/docs\/guide\/([\w.-]+\.md)/g)) if (!order.includes(GUIDE_DIR + m[1])) order.push(GUIDE_DIR + m[1])
  const at = (p) => (p === GUIDE_HOME ? -1 : order.includes(p) ? order.indexOf(p) : order.length)
  return pages.map((page, i) => ({ page, title: titleOf(page, texts[i]), summary: summaryOf(texts[i]), ...after(texts[i]) }))
    .sort((a, b) => at(a.page) - at(b.page) || a.page.localeCompare(b.page))
}

/* A page new since a release carries `<!-- guide: public after X.Y.Z -->`: no public copy at that
   tag or before it, so no link there; the next version bump links it with no further edit. */
const after = (text) => { const m = String(text || '').match(/<!-- guide: public after (\d+\.\d+\.\d+) -->/); return m ? { after: m[1] } : {} }
const parts = (v) => v.split('.').map(Number)
export function published(entry, version) {
  if (!entry.after) return true
  if (!/^\d+\.\d+\.\d+$/.test(String(version || ''))) return false
  const [a, b] = [parts(version), parts(entry.after)]
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

/* inline Markdown as words: links and code by their text, pictures and emphasis marks gone */
const plain = (s) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\*\*|__|`/g, '').replace(/(^|\W)\*(\S[^*]*)\*/g, '$1$2').replace(/\s+/g, ' ').trim()

function titleOf(page, text) {
  const m = String(text || '').replace(/<!--[\s\S]*?-->/g, '').match(/^#\s+(.+)$/m)
  if (m) return plain(m[1])
  const name = page.split('/').pop().replace(/\.md$/i, '').replace(/-/g, ' ')
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/* the first plain paragraph (a bold lead line counts), past headings, pictures, tables, lists,
   HTML and code, cut to its first sentence */
export function summaryOf(text) {
  const para = []
  let fence = ''
  for (const line of String(text || '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (fence) { if (f && f[1][0] === fence[0]) fence = ''; continue }
    if (f) { if (para.length) break; fence = f[1]; continue }
    const t = line.trim()
    if (!t || /^(#|\||<|!\[|[-*+]\s|\d+[.)]\s|>)/.test(t)) { if (para.length) break; continue }
    para.push(t)
  }
  const words = plain(para.join(' '))
  const one = words.match(/^.*?[.!?](?=\s+[A-Z("'])/)
  return one ? one[0] : words
}
