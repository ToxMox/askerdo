// What the finish check's scripted Codex and Antigravity share: the next step from the check's model server, a shell with
// the thread's environment, AskerDo's tool server started and spoken to over stdio, the installed hooks and the saved
// conversation, as the real programs have them.
import { execFile, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

const { ASKERDO_FINISH_MODEL: ask, ASKERDO_FINISH_TOOLS: server } = process.env;

// `seen` is all the model would read with this request.
export const next = async (text, results, seen) => (await fetch(ask + '/codex', { method: 'POST', body: JSON.stringify({ text, results, seen }) })).json();

// One hook command as the provider runs it: the event on stdin, the answer on stdout. The lab's own Node options stay out,
// since a hook may read only its own folders.
const { NODE_OPTIONS: _, ...plain } = process.env;
export const hook = (command, event, cwd) => new Promise(done => {
  const child = spawn(command, { shell: true, cwd, windowsHide: true, timeout: 15000, env: plain, stdio: ['pipe', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', part => { out += part; });
  child.on('error', () => done({}));
  child.on('close', () => { try { done(JSON.parse(out)); } catch { done({}); } });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(event));
});
export const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } };

// The conversation as the provider keeps it on disk. `last` tells the row that ends what the model still reads.
export function transcript(file, last) {
  const rows = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  const old = rows.length > 0;
  mkdirSync(dirname(file), { recursive: true });
  return { file, old, add(row) { rows.push(row); appendFileSync(file, JSON.stringify(row) + '\n'); }, rows, live: () => rows.slice(rows.findLastIndex(last) + 1) };
}

export const shell = (command, { cwd, env }) => new Promise(done => execFile(process.execPath, command, { cwd, windowsHide: true, timeout: 90000,
  env: { ...process.env, ...env } }, (error, stdout, stderr) => done({ text: (stdout + stderr).trim(), error: !!error })));

export async function tool(name, args, { cwd, env }) {
  const local = join(homedir(), '.claude/askerdo/board/local.json');
  const child = spawn(process.execPath, [server, '--board', local, '--connect', local],
    { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ...env } });
  try {
    const write = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    write({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'finish-check', version: '1' } } });
    for await (const line of createInterface({ input: child.stdout })) {
      const { id, result, error } = JSON.parse(line);
      if (id === 0) { write({ method: 'notifications/initialized' }); write({ id: 1, method: 'tools/call', params: { name, arguments: args } }); }
      if (id === 1) return { text: result?.content?.[0]?.text ?? error?.message ?? '', error: !!(error || result?.isError) };
    }
    return { text: 'The tool server stopped without an answer', error: true };
  } finally { child.kill(); }
}
