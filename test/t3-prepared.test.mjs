import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { inputs } from '../integration/t3/release/panel-checks.mjs';
import { contents, nextSource, restore, withoutLinks } from '../integration/t3/release/prepared.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

test('a kept T3 source goes back to the archive\'s bytes before a build, or is made again', t => {
  const slot = tempDir('askerdo-t3-', t), at = name => join(slot, 'source', name), web = 'apps/web/src/';
  for (const name of [web + 'ChatView.tsx', web + 'other.ts', 'apps/web/node_modules/vite/index.js']) write(at(name), 'T3');
  write(join(slot, 'stock', web, 'ChatView.tsx'), 'T3');
  assert.equal(restore(slot), false);
  write(join(slot, 'contents.json'), JSON.stringify(contents(join(slot, 'source'))));

  // What a build leaves behind.
  write(at(web + 'ChatView.tsx'), 'AskerDo');
  write(at(web + 'components/askerdo/Gone.tsx'), 'AskerDo');
  write(at('apps/web/dist/index.html'), 'old');
  write(at('apps/web/node_modules/.vite/cache.json'), 'cache');
  write(at('node_modules/.pnpm-task-run-state-v1/latest.json'), 'state');
  assert.equal(restore(slot), true);
  assert.equal(readFileSync(at(web + 'ChatView.tsx'), 'utf8'), 'T3');
  for (const name of [web + 'components/askerdo/Gone.tsx', 'apps/web/dist/index.html']) assert.ok(!existsSync(at(name)), name);

  write(at(web + 'other.ts'), 'edited by hand');
  assert.equal(restore(slot), false);
  write(at(web + 'other.ts'), 'T3');
  rmSync(at('apps/web/node_modules/vite/index.js'));
  assert.equal(restore(slot), false);
});

test('the source of a new T3 takes over the packages of the last one, and none of its files', t => {
  const work = tempDir('askerdo-t3-', t), at = name => join(work, 'source', name);
  const first = nextSource(work, source => {
    for (const name of ['apps/web/old.ts', 'apps/web/node_modules/vite/index.js', 'packages/gone/node_modules/a/index.js', 'node_modules/.pnpm-workspace-state-v1.json']) write(join(source, name), 'first');
  });
  assert.equal(first.source, join(work, 'source'));
  first.keep();
  nextSource(work, source => write(join(source, 'apps/web/new.ts'), 'second')).keep();
  nextSource(work, source => write(join(source, 'apps/web/new.ts'), 'third'));
  assert.equal(readFileSync(at('apps/web/new.ts'), 'utf8'), 'third');
  assert.ok(existsSync(at('apps/web/node_modules/vite/index.js')));
  for (const name of ['apps/web/old.ts', 'packages/gone', 'node_modules/.pnpm-workspace-state-v1.json']) assert.ok(!existsSync(at(name)), name);
  // This one did not pass, so the next build trusts nothing of it.
  nextSource(work, source => write(join(source, 'apps/web/new.ts'), 'fourth'));
  assert.ok(!existsSync(at('apps/web/node_modules')));
});

test('a panel check reads its own helpers and every panel file behind the view it draws, and no other', t => {
  const root = tempDir('askerdo-t3-', t), source = join(root, 'source'), web = join(source, 'apps/web/src');
  write(join(root, 'ui/now-check.mjs'), "import { board } from './board.mjs'; readFileSync(new URL('now-fixture.jsx', import.meta.url));");
  write(join(root, 'ui/board.mjs'), '');
  write(join(root, 'ui/now-fixture.jsx'), "import { NowView } from './components/askerdo/NowView';");
  write(join(web, 'components/askerdo/NowView.tsx'), "import { Row } from './Row'; import { Composer } from '~/components/Composer';");
  write(join(web, 'components/askerdo/Row.tsx'), '');
  write(join(web, 'components/Composer.tsx'), "import { Band } from './askerdo/Band';");
  write(join(web, 'components/askerdo/Band.tsx'), '');
  write(join(web, 'components/askerdo/TrackMap.tsx'), '');
  assert.deepEqual(inputs(join(root, 'ui/now-check.mjs'), source).map(file => basename(file)).sort(),
    ['Band.tsx', 'NowView.tsx', 'Row.tsx', 'board.mjs', 'now-check.mjs', 'now-fixture.jsx']);
});

test('a link T3 adds anywhere is left out of the source, with either tar', () => {
  const file = '-rw-r--r--  0 root   root       12 Dec 31 05:09 t3code-abc/apps/web/a -> b.ts';
  for (const link of ['lrwxrwxrwx  0 root   root        0 Dec 31 05:09 t3code-abc/apps/new/Job.kt -> ../../Job.kt',
    'lrwxrwxrwx root/root         0 2026-12-31 05:09 t3code-abc/apps/new/Job.kt -> ../../Job.kt'])
    assert.deepEqual(withoutLinks(file + '\n' + link + '\n'), ['--exclude=t3code-abc/apps/new/Job.kt']);
});
