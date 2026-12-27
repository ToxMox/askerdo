// One connection's handshake. The tools are added around it.
export function createMcp() {
  let phase = 'new';
  return async function receive(message) {
    const { id, method, params } = message ?? {};
    const ok = result => ({ jsonrpc: '2.0', id, result });
    const fail = (code, text) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: text } });
    if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request');
    if (id === undefined) {
      if (phase === 'starting' && method === 'notifications/initialized') phase = 'ready';
      return null;
    }
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) return fail(-32600, 'Invalid request ID');
    if (method === 'ping') return ok({});
    if (phase === 'new' && method === 'initialize') {
      if (!params?.protocolVersion) return fail(-32602, 'Missing protocol version');
      phase = 'starting';
      return ok({ protocolVersion: '2025-11-25', capabilities: { tools: {} },
        serverInfo: { name: 'askerdo-t3', version: '0.1.0' } });
    }
    if (phase !== 'ready') return fail(-32002, 'Initialize first');
    if (method === 'tools/list') return ok({ tools: [] });
    if (method !== 'tools/call') return fail(-32601, 'Unknown method');
    return fail(-32602, 'Tool unavailable');
  };
}
