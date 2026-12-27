import assert from 'node:assert/strict';
import test from 'node:test';
import { effectiveTiming, parseMark, parseTiming, timing, validMeter, validTimingPlan } from '../integration/t3/ui/timing.ts';

const estimate = { mode: 'estimate' };
const percent = { mode: 'percent', window: 75, wrap: 85 };
const tokens = { mode: 'tokens', window: 250000, wrap: 320000 };

test('shared marks follow only the current profile unless a conversation has its own timing choice', () => {
  const meter = { on: true, window: 75, wrap: 85, strategy: 'checkpoint' };
  assert.deepEqual(effectiveTiming(null, meter), { plan: percent, source: 'shared' });
  assert.deepEqual(effectiveTiming(null, { ...meter, on: false }), { plan: null, source: 'shared' });
  for (const plan of [tokens, percent, estimate]) {
    assert.deepEqual(effectiveTiming(JSON.stringify(plan), { ...meter, on: false }), { plan, source: 'local' });
  }
  for (const value of ['{"mode":"off"}', '', '{']) assert.equal(effectiveTiming(value, meter).plan, null);
  assert.equal(effectiveTiming(undefined, meter).source, 'unavailable');
  assert.equal(effectiveTiming('{', meter).source, 'invalid');
  for (const value of [undefined, { ...meter, wrap: 70 }, { ...meter, on: 1 }, { ...meter, strategy: 'unknown' },
    { ...meter, window: 0 }, { ...meter, wrap: 100 }, { ...meter, extra: 'unexpected' }]) {
    assert.equal(validMeter(value), false);
    assert.deepEqual(effectiveTiming(null, value), { plan: null, source: 'none' });
  }
  // A followed track that drops out waits with no marks, and a chat override stays its own.
  assert.deepEqual(effectiveTiming(null, undefined, true), { plan: null, source: 'waiting' });
  assert.deepEqual(effectiveTiming(JSON.stringify(tokens), undefined, true), { plan: tokens, source: 'local' });
});

test('estimate follows the reported prepare and save marks, including jumps and resets', () => {
  const read = (usedTokens, compacting = false) => timing(estimate,
    { usedTokens, autoCompactThreshold: 367001, maxTokens: 400000 }, compacting);
  assert.deepEqual(read(275250), {
    phase: 'before', window: 275251, wrap: 321126, target: 367001, capacity: 400000,
    used: 275250, conflict: null,
  });
  assert.equal(read(360000).phase, 'wrap');
  assert.equal(read(360000, true).phase, 'compacting');
  assert.equal(read(0).phase, 'before');
  assert.equal(read(275251).phase, 'window');
  assert.equal(read(321125).phase, 'window');
  assert.equal(read(321126).phase, 'wrap');
  assert.equal(timing(estimate, { usedTokens: 321125, autoCompactThreshold: 367000 }).phase, 'wrap');
});

test('percent uses capacity, independent of the estimate or rounded meter', () => {
  const read = usedTokens => timing(percent, { usedTokens, maxTokens: 1001, autoCompactThreshold: 900 });
  assert.equal(Math.round(750 / 1001 * 100), 75);
  assert.deepEqual(read(750), {
    phase: 'before', window: 751, wrap: 851, target: 900, capacity: 1001, used: 750, conflict: null,
  });
  assert.equal(read(751).phase, 'window');
  assert.equal(read(850).phase, 'window');
  assert.equal(read(851).phase, 'wrap');
  const capacity = Number.MAX_SAFE_INTEGER;
  const mark = p => Number((BigInt(capacity) * BigInt(p) + 99n) / 100n);
  for (let p = 1; p < 99; p++) {
    const plan = { mode: 'percent', window: p, wrap: p + 1 };
    const result = timing(plan, { usedTokens: mark(p) - 1, maxTokens: capacity });
    assert.equal(result.window, mark(p));
    assert.equal(result.wrap, mark(p + 1));
    assert.equal(result.phase, 'before');
  }
});

test('fixed marks work without a provider limit and conflicts use the earliest reported boundary', () => {
  const read = (maxTokens, autoCompactThreshold) =>
    timing(tokens, { usedTokens: 250000, maxTokens, autoCompactThreshold });
  assert.deepEqual(read(), {
    phase: 'window', window: 250000, wrap: 320000, target: null, capacity: null, used: 250000, conflict: null,
  });
  assert.equal(timing(tokens, { usedTokens: 370000 }).phase, 'wrap');
  assert.equal(read(400000, 320001).conflict, null);
  assert.equal(read(400000, 320000).conflict, 'wrap');
  assert.equal(read(320000, 400000).conflict, 'wrap');
  assert.equal(read(250000).conflict, 'window');
  assert.equal(read(null, 240000).conflict, 'window');
  assert.equal(read(260000, 240000).conflict, 'window');
  const late = timing(estimate, { usedTokens: 125000, maxTokens: 290000, autoCompactThreshold: 400000 });
  assert.equal(late.window, 300000);
  assert.equal(late.wrap, 350000);
  assert.equal(late.conflict, 'window');
  assert.equal(timing(percent, { usedTokens: 0, maxTokens: 1000, autoCompactThreshold: 850 }).conflict, 'wrap');
});

test('a disabled plan stays off and late or missing telemetry never borrows a different reference', () => {
  const data = { usedTokens: 321125, maxTokens: 400000, autoCompactThreshold: 367000 };
  assert.deepEqual(timing(null, data, true), {
    phase: 'off', window: null, wrap: null, used: 321125, target: 367000, capacity: 400000, conflict: null,
  });
  for (const plan of [estimate, tokens, percent]) {
    assert.equal(timing(plan).phase, 'unknown');
    assert.equal(timing(plan, null, true).phase, 'compacting');
  }
  assert.equal(timing(tokens).window, tokens.window);
  assert.equal(timing(estimate, data).phase, 'wrap');
  for (const missing of [undefined, null, 0, -1, 1.5, '400000', Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const noEstimate = timing(estimate, { ...data, autoCompactThreshold: missing });
    assert.equal(noEstimate.phase, 'unknown');
    assert.equal(noEstimate.target, null);
    assert.equal(noEstimate.window, null);
    const noCapacity = timing(percent, { ...data, maxTokens: missing });
    assert.equal(noCapacity.phase, 'unknown');
    assert.equal(noCapacity.capacity, null);
    assert.equal(noCapacity.wrap, null);
    if (missing !== 0) {
      const noUsage = timing(estimate, { ...data, usedTokens: missing });
      assert.equal(noUsage.used, null);
      assert.equal(noUsage.phase, 'unknown');
      assert.equal(noUsage.wrap, 321125);
    }
  }
  assert.equal(timing(estimate, { ...data, autoCompactThreshold: 400000 }).phase, 'window');
  assert.equal(timing(percent, data).phase, 'window');
});

test('saved plans accept exactly one known shape and strictly increasing safe integer marks', () => {
  for (const plan of [estimate, tokens, percent, { mode: 'percent', window: 1, wrap: 99 }]) {
    assert.ok(validTimingPlan(plan));
    assert.deepEqual(parseTiming(JSON.stringify(plan)), plan);
  }
  for (const value of [null, false, 10, [], [estimate], {}, 'estimate', { mode: 'other' },
    { ...estimate, window: 1 }, { ...tokens, note: 'private' }, { ...tokens, wrap: '300000' },
    { ...tokens, window: 0 }, { ...tokens, wrap: Number.MAX_SAFE_INTEGER + 1 }, { ...percent, wrap: 100 },
    { ...percent, window: 1.5 }, { ...percent, window: 85 }, { ...tokens, wrap: 2 }, { mode: 'tokens', window: 1 }]) {
    assert.equal(validTimingPlan(value), false);
    assert.equal(parseTiming(JSON.stringify(value)), null);
    assert.equal(timing(value, { usedTokens: 500 }).phase, 'off');
  }
  assert.equal(validTimingPlan(Object.create(estimate)), false);
  for (const text of [null, '', 'bad', '{"mode":"estimate"} extra', '{"mode":"tokens","mode":"estimate"}',
    '{"mode":"percent","window":1e1,"wrap":80}', '{"mode":"estimate","__proto__":{}}'])
    assert.equal(parseTiming(text), null);
});

test('mark inputs allow whole values and a thousands suffix only for token mode', () => {
  assert.equal(parseMark('  99 ', 'percent'), 99);
  assert.equal(parseMark('1', 'percent'), 1);
  assert.equal(parseMark('1', 'tokens'), 1);
  assert.equal(parseMark('320k', 'tokens'), 320000);
  assert.equal(parseMark(' 320K ', 'tokens'), 320000);
  assert.equal(parseMark(String(Number.MAX_SAFE_INTEGER), 'tokens'), Number.MAX_SAFE_INTEGER);
  for (const text of ['100', '99k', '1K']) assert.equal(parseMark(text, 'percent'), null);
  for (const text of [null, 10, '', ' ', '0', '0k', '-1', '+2', '1e3', '0x20', '75%', '2.5k', '1,000',
    '4 k', '10kk', 'NaN', 'Infinity', '25abc', '9007199254740992', '9007199254741k']) {
    assert.equal(parseMark(text, 'percent'), null);
    assert.equal(parseMark(text, 'tokens'), null);
  }
});
