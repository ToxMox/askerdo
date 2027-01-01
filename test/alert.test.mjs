/* the alert entry point's pure half, the request shape, the card rule,
 * the gates and the frame the tray popup reads. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ALERT_FILES_MAX, ALERT_KINDS, alertCard, alertFrame, validateAlert } from '../lib/notify.mjs';

const BASE = 'http://127.0.0.1:4321/0123456789abcdef0123456789abcdef/';

test('the request shape: kind and title are required, the rest has defaults', () => {
  const ok = validateAlert({ kind: 'blocker', title: '  Q12 needs you\nnow ' });
  assert.deepEqual(ok.value, {
    kind: 'blocker', title: 'Q12 needs you now', where: '', blocking: true,
    card: '', files: [], sound: '', whereNames: {}, pick: '',
  });
  assert.equal(validateAlert({ kind: 'done', title: 'x' }).value.blocking, false,
    'only a blocker blocks by default');
  assert.equal(validateAlert({ kind: 'done', title: 'x', blocking: true }).value.blocking, true);
  for (const bad of [
    null, [], 'x', {}, { kind: 'nope', title: 'x' }, { kind: 'info' }, { kind: 'info', title: '   ' },
    { kind: 'info', title: 'x', where: 3 }, { kind: 'info', title: 'x', blocking: 'yes' },
    { kind: 'info', title: 'x', card: 12 }, { kind: 'info', title: 'x', files: 'all' },
    { kind: 'info', title: 'x', files: [-1] }, { kind: 'info', title: 'x', files: [1.5] },
    { kind: 'info', title: 'x', sound: 'Beep' },
    { kind: 'info', title: 'x', pick: 2 }, { kind: 'info', title: 'x', whereNames: 'WS-11' },
    { kind: 'info', title: 'x', whereNames: [] }, { kind: 'info', title: 'x', whereNames: { track: 3 } },
  ]) {
    assert.ok(validateAlert(bad).error, JSON.stringify(bad));
  }
  assert.equal(validateAlert({ kind: 'info', title: 'x'.repeat(300) }).value.title.length, 300, 'the whole ask');
  assert.equal(validateAlert({ kind: 'info', title: 'x', where: 'w'.repeat(300) }).value.where.length, 80);
  const files = validateAlert({ kind: 'info', title: 'x', files: [3, 3, 0, 1, 2, 4, 5, 6] }).value.files;
  assert.deepEqual(files, [3, 0, 1, 2, 4], 'deduped and capped at five');
  assert.equal(files.length, ALERT_FILES_MAX);
  assert.equal(validateAlert({ kind: 'info', title: 'x', files: true }).value.files, true);
  assert.deepEqual(validateAlert({ kind: 'info', title: 'x', files: false }).value.files, []);
  assert.equal(ALERT_KINDS.length, 11);
});

test('an alert never says its title a second time below it', () => {
  const frame = (whereNames) => alertFrame(validateAlert({ kind: 'needs-you', title: 'tidewatch', where: 'tidewatch', whereNames }).value, {});
  assert.deepEqual([frame({ project: 'tidewatch' }).place, frame({ project: 'tidewatch' }).where], [undefined, '']);
  assert.match(frame({ project: 'tidewatch', track: 'gauges' }).place, /tidewatch.*gauges/);
});

test('the card is a record id, a path under the board, or a URL on this board, and nothing else', () => {
  assert.deepEqual(alertCard('', BASE), { url: '', id: '' });
  assert.deepEqual(alertCard('Q12', BASE), { url: BASE + 'r/Q12', id: 'Q12' });
  assert.deepEqual(alertCard('T-307', BASE), { url: BASE + 'r/T-307', id: 'T-307' });
  assert.deepEqual(alertCard('WS-11', BASE), { url: BASE + 'r/WS-11', id: 'WS-11' });
  assert.deepEqual(alertCard('w/P-10', BASE), { url: BASE + 'w/P-10', id: 'P-10' });
  assert.deepEqual(alertCard('work', BASE), { url: BASE + 'work', id: '' });
  /* the browser name and localhost come back as the loopback form the exe trusts */
  assert.deepEqual(alertCard('http://askerdo.localhost:4321/0123456789abcdef0123456789abcdef/q/Q3', BASE),
    { url: BASE + 'q/Q3', id: 'Q3' });
  assert.deepEqual(alertCard(BASE + 'w/T-1', BASE), { url: BASE + 'w/T-1', id: 'T-1' });
  for (const bad of [
    'https://example.com/', 'http://example.com:4321/0123456789abcdef0123456789abcdef/q/Q1',
    'http://127.0.0.1:9999/0123456789abcdef0123456789abcdef/q/Q1',
    'http://127.0.0.1:4321/other/q/Q1', '/etc/passwd', '../x', 'C:\\x', 'file:///C:/x',
    'q/Q1 "x"', 'vscode://file/C:/x',
  ]) {
    assert.equal(alertCard(bad, BASE), null, bad);
  }
});
