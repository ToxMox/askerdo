// The cross-app guide page names only real commands, the section links in the Claude Guide land,
// and so does every relative link between the docs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USAGE } from '../lib/mod-core.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const page = read('docs/guide/t3.md');

test('the page names only commands and flags that exist', () => {
  const cli = read('docs/guide/cli.md');
  const entries = new Map([...cli.matchAll(/^### (.+)\n([\s\S]*?)(?=^##|(?![\s\S]))/gm)].map((m) => [m[1], m[2]]));
  const said = [...page.matchAll(/`askerdo ([^`]+)`|^node (?:bin\/askerdo|"\$HOME\/\.claude\/askerdo\/cli)\.mjs"? (.+)$/gm)].map((m) => m[1] || m[2]);
  assert.ok(said.length > 10);
  for (const line of said) {
    const words = line.split(' ');
    const verb = [words.slice(0, 2).join(' '), words[0]].find((v) => entries.has(v));
    assert.ok(verb, line);
    for (const flag of line.match(/--[\w-]+/g) || []) assert.ok(entries.get(verb).includes('  ' + flag), line);
  }
  for (const [, verb] of page.matchAll(/`\/askerdo ([a-z]+)/g)) assert.match(USAGE, new RegExp('/askerdo ' + verb + '\\b'), verb);
});

test('every relative link in the README and the docs reaches a file and a heading', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  /* ws-11 is the board's own build log, with sample links to files that never were */
  const pages = ['README.md', 'AGENTS.md', ...readdirSync(join(root, 'docs'), { recursive: true }).map((f) => 'docs/' + f.replaceAll('\\', '/'))]
    .filter((f) => f.endsWith('.md') && !f.startsWith('the private build notes'));
  const bare = (file) => readFileSync(file, 'utf8').replace(/\r/g, '').replace(/^( *)(```+)[^\n]*\n[\s\S]*?^ *\2 *$/gm, '');
  const known = new Map();
  const headings = (file) => {
    if (known.has(file)) return known.get(file);
    const count = {}, ids = new Set();
    for (const [, title] of bare(file).matchAll(/^#{1,6} +(.+?) *$/gm)) {
      const id = title.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, '').trim().replace(/\s/g, '-');
      ids.add(id + (count[id] ? '-' + count[id] : ''));
      count[id] = (count[id] || 0) + 1;
    }
    known.set(file, ids);
    return ids;
  };
  const broken = [];
  let read = 0;
  for (const page of pages) {
    const file = join(root, page);
    for (const [, link] of bare(file).replace(/`[^`\n]*`/g, '').matchAll(/\]\(([^)\s]+)(?: "[^"]*")?\)/g)) {
      /* the display test card draws a picture that is missing on purpose */
      if (/^[a-z][\w+.-]*:/i.test(link) || link === 'docs/nonexistent.png') continue;
      read++;
      const [path, id] = link.split('#');
      const target = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
      if (!existsSync(target)) broken.push(page + ' links to ' + link + ', which is missing');
      else if (id && target.endsWith('.md') && !headings(target).has(id)) broken.push(page + ' links to ' + link + ', which has no such heading');
    }
  }
  assert.ok(read > 500);
  assert.deepEqual(broken, []);
});
