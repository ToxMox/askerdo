import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { guideCatalog, guideModule } from '../integration/t3/ui/mount.mjs';
import { guideIndex, published } from '../lib/guide-index.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const root = new URL('../', import.meta.url);

test('the T3 Guide lists every plugin guide page in the Claude pane order, linked at the release tag', () => {
  const { version, repo, pages } = guideCatalog();
  const manifest = JSON.parse(readFileSync(new URL('.claude-plugin/plugin.json', root), 'utf8'));
  assert.equal(version, manifest.version);
  assert.equal(repo, manifest.repository);
  const guide = readdirSync(new URL('docs/guide/', root)).filter(name => name.endsWith('.md')).map(name => 'docs/guide/' + name);
  assert.deepEqual(pages.map(p => p.page).sort(), ['README.md', ...guide].sort());
  assert.equal(pages[0].page, 'README.md');
  const readme = readFileSync(new URL('README.md', root), 'utf8');
  const linked = [...new Set([...readme.matchAll(/docs\/guide\/[\w.-]+\.md/g)].map(m => m[0]))].filter(p => guide.includes(p));
  assert.deepEqual(pages.map(p => p.page).filter(p => linked.includes(p)), linked);
  for (const p of pages) {
    const text = readFileSync(new URL(p.page, root), 'utf8');
    assert.equal(p.href, published(guideIndex([p.page], [text])[0], version) ? repo + '/blob/v' + version + '/' + p.page : '', p.page);
    assert.ok(p.title && p.summary, p.page + ' has a title and a summary');
    // Only PowerShell 7 expands ~ in a program's arguments; the PowerShell in Windows hands it over as typed.
    assert.doesNotMatch(text, /\bnode ~\//, p.page);
  }
  // The cross-app page is not in the 0.9.4 public snapshot, so that release must not link it.
  if (version === '0.9.4') assert.equal(pages.find(p => p.page === 'docs/guide/t3.md').href, '');
});

test('a page public only after a release is linked from the next version on', () => {
  const [entry] = guideIndex(['docs/guide/x.md'], ['<!-- guide: public after 0.9.4 -->\n# X\n\nA page.\n']);
  assert.deepEqual(entry, { page: 'docs/guide/x.md', title: 'X', summary: 'A page.', after: '0.9.4' });
  assert.deepEqual(['0.9.3', '0.9.4', '0.9.5', '0.10.0', '1.0.0', undefined, 'main'].map(v => published(entry, v)),
    [false, false, true, true, true, false, false]);
  assert.equal(published(guideIndex(['README.md'], ['# R\n\nA.\n'])[0], undefined), true);
});

test('the baked Guide module loads back whole and carries nothing private', async t => {
  const catalog = guideCatalog();
  const { js } = guideModule(catalog);
  assert.doesNotMatch(js, /[<>&\u007f-￿]/);
  const { guide } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
  assert.deepEqual(guide, catalog);
  assert.doesNotMatch(js, /(?<![A-Za-z])[A-Za-z]:[\\/]|\/Users\/|\/home\//, 'no local path');

  // A manifest pointing anywhere but a GitHub repo stops the mount rather than baking unsafe links.
  const fake = tempDir('askerdo-t3-', t);
  mkdirSync(join(fake, '.claude-plugin'));
  mkdirSync(join(fake, 'docs', 'guide'), { recursive: true });
  writeFileSync(join(fake, 'README.md'), '# Fake\n\nA page.\n');
  writeFileSync(join(fake, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '1.2.3', repository: 'javascript:alert(1)' }));
  assert.throws(() => guideCatalog(pathToFileURL(fake + '/')), /GitHub repository/);
});
