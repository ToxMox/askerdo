const mimeType = 'text/html;profile=mcp-app';

export function withReadOnlyApp(receive, { current, tool, render, read, unavailable, live = false }) {
  let document;
  const { name, title, _meta: { ui: { resourceUri: uri } } } = tool;
  return async message => {
    const { method, params } = message ?? {};
    const call = method === 'tools/call' && params?.name === name;
    const resource = ['resources/list', 'resources/read', 'resources/templates/list'].includes(method);
    const response = await receive(call || resource ? { ...message, method: 'tools/list' } : message);
    if (!response?.result) return response;
    const { id, jsonrpc } = response;
    const ok = result => ({ jsonrpc, id, result });
    const fail = (code, message) => ({ jsonrpc, id, error: { code, message } });
    if (method === 'initialize') {
      const { result } = response;
      return ok({ ...result, capabilities: { ...result.capabilities, resources: {} } });
    }
    if (method === 'tools/list') {
      // T3 treats unmarked tools as callable from a frame.
      const tools = response.result.tools.map(tool => ({
        ...tool, _meta: { ...tool._meta, ui: { ...tool._meta?.ui, visibility: ['model'] } },
      }));
      return ok({ tools: current() ? [...tools, structuredClone(tool)] : [] });
    }
    if (method === 'resources/templates/list') return ok({ resourceTemplates: [] });
    if (method === 'resources/list')
      return ok({ resources: current() ? [{ uri, name: title, mimeType }] : [] });
    if (method === 'resources/read') {
      if (!current() || params?.uri !== uri) return fail(-32002, 'Unknown resource');
      // An omitted optional asset must not prevent startup or a plain-text read.
      try { if (live || !document) document = await render(); }
      catch { return fail(-32603, 'Card unavailable'); }
      return ok({ contents: [{ uri, mimeType, text: document, _meta: { ui: { prefersBorder: true } } }] });
    }
    if (!call) return response;
    const args = params.arguments === undefined ? {} : params.arguments;
    if (!current() || !args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length)
      return fail(-32602, 'Expected an available card and no arguments');
    try {
      const text = await read();
      if (current()) return ok({ content: [{ type: 'text', text }] });
    } catch { /* Backend errors can contain queue details. */ }
    return ok({ isError: true, content: [{ type: 'text', text: unavailable }] });
  };
}
