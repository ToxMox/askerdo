// Shared by the replays that open one chat in several windows: a scripted ACP peer that answers each
// message by its words, and what a person sees and presses in a T3 with the panel.
import { steps } from './installed-desktop.mjs';

// Runs in the peer's own process. script.json holds { when, say, slow, tool } rows, the first whose words are in the message wins.
function peer() {
  const { appendFileSync, readFileSync } = require('node:fs');
  const { randomUUID } = require('node:crypto');
  const { join } = require('node:path');
  const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const models = { currentModelId: 'todo-list', availableModels: [{ modelId: 'todo-list', name: 'Plan and reads' }] };
  const stopped = new Set();
  async function prompt({ sessionId, prompt: parts }) {
    stopped.delete(sessionId);
    const all = parts.map(part => part.text ?? '').join('\n');
    const text = (all.split('<user_request>').at(-1).split('</user_request>')[0]).trim();
    appendFileSync(join(__dirname, 'prompts.ndjson'), JSON.stringify({ text }) + '\n');
    let rows = [];
    try { rows = JSON.parse(readFileSync(join(__dirname, 'script.json'), 'utf8')); } catch {}
    const row = rows.find(r => text.includes(r.when)) ?? {};
    const update = data => send({ method: 'session/update', params: { sessionId, update: data } });
    const say = words => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } });
    if (row.tool) {
      const toolCallId = randomUUID();
      update({ sessionUpdate: 'tool_call', title: row.tool.name, toolCallId, kind: 'other', status: 'pending',
        rawInput: row.tool.input, _meta: { serverId: 'askerdo', toolName: row.tool.name } });
      await wait(60);
      update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: { valid: true } });
    }
    for (let i = 1; i <= (row.slow ?? 0) && !stopped.has(sessionId); i++) { say('Step ' + i + '. '); await wait(1000); }
    if (stopped.has(sessionId)) return { stopReason: 'cancelled' };
    await wait(60);
    say(row.say ?? 'Got it: ' + text.replace(/\s+/g, ' ').slice(0, 60));
    await wait(60);
    return { stopReason: 'end_turn' };
  }
  const answers = {
    initialize: () => ({ protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: false, audio: false, embeddedContext: true } },
      authMethods: [], agentInfo: { name: 'several-devices', version: '1' } }),
    'session/new': () => ({ sessionId: randomUUID(), models }), 'session/load': () => ({ models }), 'session/resume': () => ({ models }),
    'session/prompt': prompt,
  };
  require('node:readline').createInterface({ input: process.stdin }).on('line', async line => {
    const { id, method, params } = JSON.parse(line);
    if (method === 'session/cancel') stopped.add(params.sessionId);
    if (method === undefined || id === undefined || id === null) return;
    try { send({ id, result: await (answers[method]?.(params) ?? {}) }); }
    catch (error) { send({ id, error: { code: -32603, message: error.message } }); }
  });
}
export const scenario = () => ({ peer: '(' + peer + ')();\n' });

export const options = [{ type: 'a', option: 'Matte sheets', then: 'Print on matte stock' }, { type: 'b', option: 'Glossy sheets', then: 'Print on glossy stock' }];
export const box = '[data-chat-composer-main-surface] [contenteditable="true"]';

// A's window: what the user sees of the band, the messages' own receipts and the panel.
export const own = {
  ...steps,
  strip: async (_, h) => { await h.until('band', () => h.query('[data-askerdo-strip]'), 60000); },
  line: async ({ has, gone }, h) => {
    const text = () => h.query('[data-askerdo-line]')?.innerText ?? '';
    await h.until((gone ? 'line without ' : 'line with ') + has, () => text().includes(has) !== !!gone, 40000)
      .catch(() => { throw new Error('Line has ' + JSON.stringify(text())); });
  },
  // The band asks again before it sends.
  press: async ({ pick }, h) => {
    (await h.until('answer', () => h.query('[data-askerdo-line-answer="' + pick + '"]'), 20000)).click();
    (await h.until('Send', () => h.query('[data-askerdo-line-send]'), 5000)).click();
  },
  // Everything the band said while watched, and where it stands at the end.
  watch: async ({ ms = 0 }, h) => {
    const notices = new Set();
    const end = Date.now() + ms;
    do {
      const said = h.query('[data-askerdo-line-notice]')?.innerText;
      if (said) notices.add(said.replace(/\s+/g, ' '));
      await new Promise(r => setTimeout(r, 50));
    } while (Date.now() < end);
    return { notices: [...notices], line: (h.query('[data-askerdo-line]')?.innerText ?? '').replace(/\s+/g, ' '),
      strip: (h.query('[data-askerdo-strip]')?.innerText ?? '').replace(/\s+/g, ' '),
      receipts: [...document.querySelectorAll('[data-askerdo-typed] li')].map(n => n.innerText.replace(/\s+/g, ' ')) };
  },
  receipt: async ({ has, nth = 0 }, h) => {
    const rows = () => [...document.querySelectorAll('[data-askerdo-typed] li')].map(n => n.innerText.replace(/\s+/g, ' '));
    return await h.until('receipt ' + has, () => rows().filter(row => row.includes(has))[nth], 30000);
  },
  says: async ({ text }, h) => { await h.until('chat text ' + text, () => document.body.innerText.includes(text), 30000); },
  chat: async () => [...document.querySelectorAll('[data-timeline-row-kind="message"]')].map(n => n.innerText.replace(/\s+/g, ' ').slice(0, 90)),
};
export const shell = `({ window, config }) => ({ view: () => window.webContents, async tell({ broker, width, height }) {
  if (broker) return void config.brokers.push('http://127.0.0.1:' + broker);
  window.webContents.setBackgroundThrottling(false);
  window.setContentSize(width, height);
  await window.webContents.capturePage(undefined, { stayHidden: true });
  await new Promise(done => setTimeout(done, 900));
  return (await window.webContents.capturePage(undefined, { stayHidden: true })).toPNG().toString('base64');
} })`;
