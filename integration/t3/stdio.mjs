import { pipeline } from 'node:stream/promises';

const MAX_BYTES = 1024 * 1024;
const parseError = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };

// The host supplies one bound handler per connection. Only complete lines may trigger writes.
export async function serveStdio(receive, input, output) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const frame = Buffer.allocUnsafe(MAX_BYTES);
  let size = 0;
  async function dispatch() {
    if (size > MAX_BYTES) return parseError;
    let message;
    try {
      message = JSON.parse(decoder.decode(frame.subarray(0, size)));
    } catch {
      return parseError;
    }
    return receive(message);
  }

  await pipeline(input, async function* (source) {
    for await (const chunk of source) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      let start = 0;
      while (start < bytes.length) {
        const newline = bytes.indexOf(10, start);
        const end = newline === -1 ? bytes.length : newline;
        const count = end - start;
        if (size + count <= MAX_BYTES) bytes.copy(frame, size, start, end);
        size += count;
        if (newline === -1) break;
        const reply = await dispatch();
        size = 0;
        if (reply != null) yield JSON.stringify(reply) + '\n';
        start = end + 1;
      }
    }
    if (size) yield JSON.stringify(parseError) + '\n';
  }, output);
}
