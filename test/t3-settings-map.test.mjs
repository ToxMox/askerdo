import test from 'node:test';
import assert from 'node:assert/strict';
import { pageHref, pagePath, settingsBoard, settingsPath } from '../integration/t3/ui/settingsMap.ts';

const real = { kind: 'real', origin: 'https://board.example:8787' };

test('a page opens signed in when the helper could make a link, plain when it could not, and never from an unverified address', () => {
  const page = '/login/' + 'n'.repeat(43);
  assert.equal(pageHref(real, { id: 'WS-7' }), real.origin + '/ws/WS-7');
  assert.equal(pageHref({ kind: 'configured', origin: 'http://board.example' }, { id: 'T-8' }), 'http://board.example/r/T-8');
  assert.equal(pageHref({ ...real, page }, { path: settingsPath('TR-1') }), real.origin + page);
  const pc = '4777.' + 'a'.repeat(32), told = settingsBoard({ origin: real.origin, page, pc });
  assert.equal(pageHref(told, { path: '/notifications' }), real.origin + page + '#pc=' + pc);
  assert.equal(settingsBoard({ origin: real.origin, pc: '4777.x' }), undefined);
  for (const id of ['T-1?x=1', 'T-0', '../settings']) assert.equal(pageHref({ ...real, page }, { id }), undefined);
  for (const path of ['//elsewhere.example', 'https://elsewhere.example', '/a b']) assert.equal(pagePath({ path }), undefined);
  assert.equal(new URL(settingsPath('TR-1'), real.origin).searchParams.get('record'), 'TR-1');
  assert.equal(settingsPath('TR-1&x=1'), settingsPath());
  for (const board of [undefined, { origin: real.origin }, { kind: 'real', origin: 'https://user:pw@board.example' }, { kind: 'real', origin: 'javascript:alert(1)' },
    { kind: 'real', origin: real.origin + '/settings?x=1' }, { kind: 'real', origin: 'http://board.example:8787' }])
    assert.equal(pageHref(board, { id: 'T-1' }), undefined, JSON.stringify(board));
  for (const receipt of [{ origin: real.origin, page: '//elsewhere.example' }, { origin: real.origin, page: '/login/short' }, { origin: real.origin, token: 'x' }])
    assert.equal(settingsBoard(receipt), undefined, JSON.stringify(receipt));
});
