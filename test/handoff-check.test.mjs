/* Tests for the shared handoff template and the marker check. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { budgetsOf, checkHandoffDir, checkHandoffFiles } from '../lib/handoff-check.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const tpl = join(here, '..', 'templates', 'handoff');
const read = (n) => readFileSync(join(tpl, n), 'utf8');
const files = () => Object.fromEntries(['README.md', 'now.md', 'rules.md', 'map.md'].map((n) => [n, read(n)]));

test('the template passes its own check, within its budgets', () => {
  const r = checkHandoffDir(tpl);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.warnings, []);
  assert.ok(r.ok);
  assert.deepEqual(budgetsOf(read('README.md')), { 'now.md': 10240, 'rules.md': 11264, 'map.md': 16384, 'README.md': 5120 });
});

test('the check names each missing marker step', () => {
  const f = files();
  f['README.md'] = f['README.md'].replace(/Before anything else[\s\S]*?shallow session\.\n/, '');
  let r = checkHandoffFiles(f);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['README.md Resume has no depth-guard marker step']);
  f['now.md'] = f['now.md'].replace(/- Depth-guard marker[^\n]*\n/, '');
  f['README.md'] = f['README.md'].replace(/5\. Keep the depth-guard[^\n]*\n/, '5. Commit.\n');
  r = checkHandoffFiles(f);
  assert.deepEqual(r.missing, [
    'README.md Resume has no depth-guard marker step',
    'README.md "Writing a handoff" does not say to keep the marker step',
    'now.md Verify first has no depth-guard marker step',
  ]);
  assert.deepEqual(checkHandoffFiles({}).missing, ['README.md is missing', 'now.md is missing']);
  /* a folder whose handoffs live on a thread is asked for neither */
  assert.ok(checkHandoffFiles({ 'rules.md': read('rules.md') }, { onThread: true }).ok);
});
