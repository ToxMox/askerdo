import { randomUUID } from 'node:crypto';

// Fixture-only wire path for the same dispatch the composer uses. Do not add
// write scopes or general command dispatch to the companion or its reader.
export function wire(endpoint, token, tag, payload) {
  if (!/^ws:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/ws\?orchestrationProtocol=2$/.test(endpoint))
    throw new Error('Expected the isolated stock server');
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const socket = new WebSocket(endpoint, { headers: { authorization: 'Bearer ' + token } });
    const timer = setTimeout(fail, 12000);
    let ended = false;
    function finish(value, error) {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      socket.close();
      if (value) resolve(value);
      else reject(error ?? new Error('Isolated ' + tag + ' failed'));
    }
    function fail() { finish(); }
    socket.addEventListener('error', fail, { once: true });
    socket.addEventListener('close', fail, { once: true });
    socket.addEventListener('open', () => {
      if (ended) return;
      socket.send(JSON.stringify({ _tag: 'Request', id, tag, payload, headers: [] }));
    });
    socket.addEventListener('message', ({ data }) => {
      if (typeof data !== 'string' || Buffer.byteLength(data) > 4 * 1024 * 1024) return fail();
      try {
        const frame = JSON.parse(data);
        if (frame._tag !== 'Exit' || frame.requestId !== id) return fail();
        // Only a typed refusal counts. A timeout, transport failure or unrelated
        // error must not make a negative assertion pass. Keep RPC payloads private.
        if (frame.exit?._tag === 'Failure') {
          const detail = JSON.stringify(frame.exit.cause);
          if (!detail?.includes('OrchestrationV2DispatchCommandError')) return fail();
          for (const reason of ['no longer empty', 'worktree changed', 'branch changed', 'is archived']) {
            if (detail.includes(reason)) return finish(null, new Error('Replay destination ' + reason));
          }
          return fail();
        }
        if (frame.exit?._tag !== 'Success') return fail();
        if (tag === 'mcpApps.updateModelContext' && frame.exit.value == null) return finish(true);
        finish(frame.exit.value);
      } catch { fail(); }
    });
  });
}
