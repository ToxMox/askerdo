import assert from 'node:assert/strict';
import test from 'node:test';

// The helper's last line after an outage line must match how the pairing ended.
test('a pairing that ends after an outage line says why, or that checking stopped', async () => {
  const { hold } = await import('../integration/t3/serve.mjs');
  const ended = async (events, cause) => {
    const logs = [];
    const result = await hold({ target:{ track:'k' }, selection:{}, read:async () => {}, directory:'/unused',
      signal:new AbortController().signal, log:line => logs.push(line),
      async open({ onActivity, onRetire }) {
        setImmediate(() => { for (const event of events) onActivity(event); onRetire(cause); });
        return { async close() {} };
      } });
    assert.equal(result.reason, 'retired');
    return logs.slice(1 + events.length);
  };
  const lease = 'This thread no longer holds the track on the board, so the pairing ended. Check the current holder before reconnecting.';
  const stopped = 'Pairing ended. AskerDo stopped checking this thread and track.';
  assert.deepEqual(await ended(['board-offline'], 'lease'), [lease]);
  assert.deepEqual(await ended([], 'lease'), [lease]);
  assert.deepEqual(await ended(['board-offline'], undefined), [stopped]);
  assert.deepEqual(await ended(['t3-offline'], undefined), [stopped]);
  // A return, or advice that already names the cause, leaves nothing stale to correct.
  assert.deepEqual(await ended(['board-offline', 'board-restored'], undefined), []);
  assert.deepEqual(await ended(['board-offline', 'board-access'], undefined), []);
  assert.deepEqual(await ended([], undefined), []);
});

test('the connector takes only a short grant to read, never one that can act or has run out', async () => {
  const { readTestSession } = await import('../integration/t3/serve.mjs');
  const grant = (patch, ms = 60000) => JSON.stringify({ method:'bearer-access-token', scopes:['orchestration:read'], token:'synthetic',
    expiresAt:new Date(Date.now() + ms).toISOString(), ...patch });
  assert.equal(readTestSession(grant()).token, 'synthetic');
  for (const raw of [grant({ scopes:['orchestration:operate'] }), grant({ scopes:['orchestration:read','orchestration:operate'] }),
    grant({}, -1000), grant({}, 16 * 60000)]) assert.throws(() => readTestSession(raw), /Invalid test session/);
});
