/* board/recent.json, the server's own touch stamp: the files a
 * record's opener actually opened. It is not a record, so the CLI never reads it
 * and no store lock is taken; every reader re-resolves before it renders. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RECENT_MAX, loadRecent, noteOpen, recentPath } from '../lib/recent-opens.mjs';
import { tempDir } from './helpers/sandbox.mjs';

function root() {
  const dir = tempDir('nd-recent-');
  mkdirSync(join(dir, 'board'), { recursive: true });
  return dir;
}

function entry(n, over) {
  return {
    id: 'T-86', index: n, path: 'C:/x/a' + n + '.md', kind: 'open', at: '2026-09-13 09:00 +02:00', ...over,
  };
}

function stored(dir) {
  return JSON.parse(readFileSync(recentPath(dir), 'utf8')).opens;
}

test('an absent, malformed or wrongly shaped file reads as empty and never throws', () => {
  const dir = root();
  assert.equal(existsSync(recentPath(dir)), false);
  assert.deepEqual(loadRecent(dir), [], 'the empty list IS its contents until it exists');
  for (const text of ['{ not json\n', '[]\n', 'null\n', '"opens"\n',
    JSON.stringify({ opens: 'a.md' }) + '\n', JSON.stringify({}) + '\n']) {
    writeFileSync(recentPath(dir), text);
    assert.deepEqual(loadRecent(dir), [], text.trim());
  }
  /* a row that could never become a URL is dropped and the rows beside it still
     read: the id, the index and the path are what the click and the sweep use */
  writeFileSync(recentPath(dir), JSON.stringify({
    opens: [
      { id: '', index: 0, path: 'C:/x/a.md' },
      { id: 'T-86', path: 'C:/x/a.md' },
      { id: 'T-86', index: -1, path: 'C:/x/a.md' },
      { id: 'T-86', index: 1.5, path: 'C:/x/a.md' },
      { id: 'T-86', index: 10000, path: 'C:/x/a.md' },
      { id: 'T-86', index: '2', path: 'C:/x/a.md' },
      { id: 'T-86', index: 2, path: '' },
      'not an entry',
      { id: 'T-86', index: 2, path: 'C:/x/a.md' },
    ],
  }) + '\n');
  assert.deepEqual(loadRecent(dir), [
    { id: 'T-86', index: 2, path: 'C:/x/a.md', kind: '', at: '' },
  ]);
});

test('twenty are stored, newest first, and a repeat moves to the top', () => {
  const dir = root();
  for (let n = 0; n < 25; n++) noteOpen(dir, entry(n));
  const on = stored(dir);
  assert.equal(on.length, RECENT_MAX);
  /* newest first, so the last open is row one and the five oldest are gone */
  assert.deepEqual(on.map((e) => e.index), [24, 23, 22, 21, 20, 19, 18, 17, 16, 15,
    14, 13, 12, 11, 10, 9, 8, 7, 6, 5]);
  /* THE ONE IDENTITY IS THE ID PLUS THE INDEX: a second open of a file already
     in the list moves it rather than adding a row */
  noteOpen(dir, entry(10, { kind: 'editor' }));
  const after = stored(dir);
  assert.equal(after.length, RECENT_MAX);
  assert.equal(after[0].index, 10);
  assert.equal(after[0].kind, 'editor');
  assert.equal(after.filter((e) => e.index === 10).length, 1);
  /* the same index under another record is another file and takes its own row */
  noteOpen(dir, entry(10, { id: 'Q113', path: 'C:/x/q.md' }));
  assert.equal(stored(dir).filter((e) => e.index === 10).length, 2);
});
