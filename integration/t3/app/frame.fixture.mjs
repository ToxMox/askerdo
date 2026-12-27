import { runInNewContext } from 'node:vm';

// Only execute our local static card in tests. A synthetic DOM lets the stock
// postMessage protocol run without opening a desktop or connecting any account.
export function frame(html, receive) {
  const controls = Object.fromEntries(['heading', 'help', 'preview', 'status', 'share', 'clear'].map(id => [id, {}]));
  const parent = { postMessage: message => receive(structuredClone(message)) };
  let listener;
  const window = { parent, addEventListener: (type, fn) => { if (type === 'message') listener = fn; } };
  const document = { body: { offsetHeight: 200 }, getElementById: id => controls[id] };
  const script = /<script>([\s\S]+?)<\/script>/.exec(html)[1];
  runInNewContext(script, { window, document, setTimeout, clearTimeout }, { timeout: 1000 });
  return {
    controls,
    post: (data, source = parent) => listener({ source, data: structuredClone(data) }),
    click: (target, isTrusted = true) => controls[target].onclick({ isTrusted }),
  };
}
