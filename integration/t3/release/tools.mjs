// Versioned MCP distribution for this PC's agents. The distributed tool has no access to the home.
// Keep this allowlist explicit. A new dependency must be reviewed before shipping.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratch } from './scratch.mjs';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const entry = 'integration/t3/style-server.mjs';
const files = [
  entry, 'integration/t3/board-tools.mjs', 'integration/t3/connect-tool.mjs', 'integration/t3/project-tool.mjs', 'integration/t3/answer-comments.mjs', 'integration/t3/typed-answers.mjs', 'integration/t3/ui/checkpointNote.ts', 'integration/t3/app/context.html',
  ...['app/style', 'app/continuity', 'app/index', 'contract', 'mcp', 'chat-checkpoint', 'stdio', 'system-words']
    .map(name => 'integration/t3/' + name + '.mjs'),
  'lib/builder.js',
  ...['board-tools', 'note-scope', 'node-helpers', 'store-io', 'mod-core', 'leave-out', 'handoff-payload', 'left-undone', 'proc-match',
    'sender-words'].map(name => 'lib/' + name + '.mjs'),
  ...['handoff-text', 'placement-work', 'web/draw', 'web/graph', 'web/picture-model', 'web/picture-draw', 'web/feed',
    'ask-text', 'ask-shape', 'session-name', 'rules-block'].map(name => 'server/' + name + '.mjs'),
].sort();

function digest(folder, copy) {
  const hash = createHash('sha256');
  for (const name of files) {
    const path = join(folder, name);
    if (!lstatSync(path).isFile()) throw new Error('Expected a regular file');
    const bytes = readFileSync(path);
    hash.update(JSON.stringify([name, bytes.length])).update(bytes);
    if (copy) {
      const target = join(copy, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
    }
  }
  return hash.digest('hex');
}

function verify(folder, id) {
  if (!lstatSync(folder).isDirectory()) throw new Error('Expected a tool directory');
  let count = 0;
  function check(dir) {
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if (file.isDirectory()) check(join(dir, file.name));
      else if (file.isFile()) count++;
      else throw new Error('Unexpected link in tool distribution');
    }
  }
  check(folder);
  if (count !== files.length || digest(folder) !== id) throw new Error('Modified tool distribution');
}

function probe(server, folder) {
  const continuity = server.args.includes('--continuity');
  const checkpoints = server.args.includes('--checkpoints');
  const board = server.args.includes('--board');
  const connect = server.args.includes('--connect');
  const project = server.args.includes('--project');
  const messages = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'resources/read', params: { uri: 'ui://askerdo/style.html' } },
    { id: 4, method: 'tools/call', params: { name: 'askerdo_answer', arguments: {} } },
    { id: 5, method: 'resources/read', params: { uri: 'ui://askerdo/continuity.html' } },
    { id: 6, method: 'tools/call', params: { name: 'askerdo_checkpoint', arguments: {
      version: 1, intent: 'Review a sample', decisions: [], verification: [], next: 'Check the example', open: [],
    } } },
    { id: 30, method: 'tools/call', params: { name: 'note', arguments: { id: 'T-1', body: 'Sample note' } } },
    // No chat id reaches the probe, so this call contacts nothing.
    { id: 34, method: 'tools/call', params: { name: 'askerdo_connect', arguments: { track: 'TR-1' } } },
  ].map(msg => JSON.stringify({ jsonrpc: '2.0', ...msg })).join('\n');
  // The probe never depends on this PC's local server. An unreadable address stands for one that is down.
  const args = server.args.map((arg, i) => ['--project', '--board'].includes(server.args[i - 1]) ? join(folder, 'no-server') : arg);
  const run = spawnSync(server.command, args, {
    input: messages + '\n', encoding: 'utf8', timeout: 60000, windowsHide: true, cwd: folder,
    env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {},
  });
  if (run.status !== 0) throw new Error('Packaged server did not start: ' + run.stderr.slice(0, 280));
  const replies = run.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  const reply = id => replies.find(message => message.id === id);
  const names = reply(2).result.tools.map(tool => tool.name), own = names.filter(name => name.startsWith('askerdo_'));
  const expected = ['askerdo_style', ...(continuity ? ['askerdo_continuity'] : []), ...(checkpoints ? ['askerdo_checkpoint'] : []),
    ...(connect ? ['askerdo_connect'] : []), ...(project ? ['askerdo_project'] : [])];
  // Offline the board tools are this copy's own, and a call saves nothing and says so.
  if (own.join(',') !== expected.join(',') || ['ask', 'note', 'handoff_write'].some(name => names.includes(name) !== board) ||
      (board ? !reply(30)?.result?.isError : !reply(30)?.error) || !reply(4)?.error ||
      (project ? !reply(3).error : !reply(3).result.contents[0].text.includes('AskerDo reply preferences')) ||
      (continuity ? !reply(5).result?.contents[0]?.text.includes('AskerDo continuity reminder') : !reply(5).error) ||
      (checkpoints ? !reply(6).result?.content[0]?.text.startsWith('Valid thread checkpoint proposal.') : !reply(6).error))
    throw new Error('Unexpected packaged capability');
  if (connect ? !reply(34)?.result?.isError : !reply(34)?.error) throw new Error('Unexpected packaged connect response');
}

// `project`, `connect` and `board` are the file with this PC's local server address. With
// project the tools ask about their folder and the reply settings on every use.
// With connect a chat can connect itself. With board it has the AskerDo board tools.
function registration(folder, { board, continuity = false, checkpoints = false, project, connect, node = process.execPath } = {}) {
  const routes = [...new Set([project, connect, board].filter(Boolean).map(path => resolve(path)))];
  return { command: node, args: [
    '--permission', '--allow-fs-read=' + folder, ...routes.map(path => '--allow-fs-read=' + path), ...(routes.length ? ['--allow-net'] : []), join(folder, entry),
    ...(board ? ['--board', resolve(board)] : []), ...(continuity ? ['--continuity'] : []),
    ...(checkpoints === true ? ['--checkpoints'] : []), ...(connect ? ['--connect', resolve(connect)] : []),
    ...(project ? ['--project', resolve(project)] : []),
  ] };
}

// What packageTools would register, with nothing written.
export const plannedTools = (store, options) => registration(join(resolve(store), digest(repository)), options);

export function packageTools(store, options) {
  const root = resolve(store);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const id = scratch(root, staging => {
    const id = digest(repository, staging);
    const target = join(root, id);
    if (!lstatSync(target, { throwIfNoEntry: false })) renameSync(staging, target);
    return id;
  });
  const folder = join(root, id);
  verify(folder, id);
  const server = registration(folder, options);
  probe(server, folder);
  return server;
}
