// The other side of the finish check's thread: a loopback model for the real Claude program and the turns of the
// scripted Codex peer. A turn is a list of steps, found by the mark its message carries, so nothing depends on
// how often a program asks. Each step is { tool, input } or { shell }, and the turn ends with words.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { sseFrames, wholeMessage } from './claude-notice-fixture.mjs';
import { privateClaudeRequest } from './claude-isolation.mjs';

const MARK = /\[\[(\w+)\]\]/g;
const usual = { input_tokens: 9000, output_tokens: 20 };
const blocks = message => typeof message?.content === 'string' ? [{ type: 'text', text: message.content }] : Array.isArray(message?.content) ? message.content : [];
const words = content => typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join('\n');
const textOf = message => blocks(message).filter(part => part.type === 'text').map(part => part.text).join('\n');
const lastMark = text => [...text.matchAll(MARK)].at(-1)?.[1];
const value = (from, results) => typeof from === 'function' ? from(results) : from;

export function scriptedModel(home) {
  const turns = new Map(), heard = [], refused = [], sessions = [], summaries = [], strange = [], told = new Map(), saw = new Map();
  const summary = mark => '<summary>The poster is being printed. The open request is [[' + mark + ']].</summary>';
  let count = 0, notes = [], whole = [], held;

  function plan(steps, say, more = {}) {
    const mark = 'm' + ++count;
    turns.set(mark, { steps, say, results: [], over: false, ...more });
    return mark;
  }
  const next = turn => turn.steps.findIndex((_, i) => !turn.results[i]);
  // Every request a message led to, as the model read it.
  const read = (mark, text) => { if (mark) saw.set(mark, [...saw.get(mark) ?? [], text]); };

  function claude(body) {
    const messages = body.messages.filter(m => m.role === 'user' || m.role === 'assistant');
    const tools = (body.tools ?? []).map(tool => tool.name);
    const say = (text, usage = usual) => ({ stop: 'end_turn', usage, block: { type: 'text', text } });
    const user = messages.filter(m => m.role === 'user').map(textOf);
    const marked = user.map(lastMark).filter(Boolean);
    // A delegate's conversation starts with its own task. The owner only names that task in a call.
    const first = lastMark(user[0] ?? ''), worker = turns.get(first)?.worker ? first : undefined;
    const mark = worker ?? marked.at(-1), turn = turns.get(mark);
    if (/<summary>/.test(user.at(-1) ?? '') && /conversation/i.test(user.at(-1) ?? '') && !/The open request is/.test(user.at(-1) ?? '')) {
      summaries.push(mark);
      return say(summary(mark));
    }
    if (tools.length) read(marked.at(-1), [words(body.system), ...body.messages.flatMap(blocks).map(part => part.text ?? words(part.content))].join('\n'));
    if (!tools.length || !turn) return say('ok');
    // What this thread was told outside the conversation, for a step that follows its own instructions.
    told.set(mark, words(body.system) + '\n' + user.join('\n'));
    for (const part of messages.flatMap(blocks)) {
      const [, of, step] = /^toolu_(\w+?)_(\d+)$/.exec(part.type === 'tool_result' ? part.tool_use_id : '') ?? [];
      if (of && turns.has(of)) turns.get(of).results[step] ??= { text: words(part.content), error: part.is_error === true };
    }
    const at = next(turn);
    if (turn.over || at < 0) {
      if (turn.over) return say('Got it.');
      turn.over = true;
      return say(value(turn.say, turn.results), turn.usage);
    }
    const { usage = usual, tool = 'Bash', shell: line, input = { command: value(line, told.get(mark)), description: 'Run the lab step' } } = turn.steps[at];
    const use = (id, name, given) => ({ stop: 'tool_use', usage, block: { type: 'tool_use', id, name, input: given } });
    if (!tools.includes(tool)) {
      const found = messages.flatMap(blocks).some(part => part.type === 'tool_result' && part.tool_use_id === 'toolu_' + mark + '_' + at + '_find');
      if (tools.includes('ToolSearch') && !found) return use('toolu_' + mark + '_' + at + '_find', 'ToolSearch', { query: 'select:' + tool });
      turn.results[at] = { text: 'This thread has no tool named ' + tool, error: true };
      return claude(body);
    }
    return use('toolu_' + mark + '_' + at, tool, value(input, turn.results));
  }

  // The Codex peer asks what to do next and brings what its last step returned.
  async function codex({ text, results, seen }) {
    const mark = lastMark(text), turn = turns.get(mark);
    read(mark, seen);
    if (!turn) return { say: 'Got it.' };
    turn.results = results;
    const at = results.length;
    if (at >= turn.steps.length) { turn.over = true; return { say: await value(turn.say, results) }; }
    const { shell, tool, input, compact } = turn.steps[at];
    return compact ? { compact } : tool ? { tool, input: value(input, results) } : { shell: value(shell, results) };
  }

  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', part => { raw += part; });
    req.on('end', async () => {
      let body = null;
      try { body = JSON.parse(raw); } catch {}
      const json = value => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      if (req.method === 'POST' && req.url === '/codex' && body) {
        if (!body.results.length) heard.push({ by: 'codex', text: body.text });
        return json(await codex(body));
      }
      if (req.headers.authorization || req.headers['x-api-key'] !== 'synthetic-unused' || !privateClaudeRequest(body, home, process.env.USERPROFILE)) {
        refused.push(req.url.split('?')[0]);
        return res.writeHead(403).end();
      }
      if (req.method !== 'POST' || !/^\/v1\/messages(\?|$)/.test(req.url)) return res.writeHead(404).end();
      const session = /session_([\w-]{36})|"session_id":"([\w-]{36})"/.exec(body.metadata?.user_id ?? '')?.slice(1).find(Boolean);
      if (session && body.tools?.length && !sessions.includes(session)) sessions.push(session);
      const last = body.messages.at(-1);
      // What the plugin added to the conversation. Each request carries all of it again.
      if (body.tools?.length) { whole = body.messages.map(textOf); notes = whole.filter((_, i) => body.messages[i].role === 'system'); }
      // Claude Code hands on a message sent while it works under the system role.
      if (body.tools?.length && ['user', 'system'].includes(last?.role)) {
        const text = textOf(last);
        if (text && !heard.some(row => row.text === text)) heard.push({ by: 'claude', text });
      }
      let reply;
      try { reply = claude(body); } catch (error) { strange.push(error.message); reply = { stop: 'end_turn', usage: usual, block: { type: 'text', text: 'ok' } }; }
      if (held && reply.block.text?.startsWith('<summary>')) await held;
      const id = 'msg_' + randomBytes(8).toString('hex');
      if (body.stream) res.writeHead(200, { 'content-type': 'text/event-stream' }).end(sseFrames(body.model, reply, id));
      else json(wholeMessage(body.model, reply, id));
    });
  });
  // Keeps a compaction running until it is let go.
  function holdSummary() {
    let release;
    held = new Promise(done => { release = () => { held = undefined; done(); }; });
    return release;
  }
  return { server, plan, holdSummary, turn: mark => turns.get(mark), notes: () => notes, whole: () => whole, told: mark => told.get(mark) ?? '', saw: mark => saw.get(mark) ?? [], heard, refused, sessions, summaries, strange };
}
