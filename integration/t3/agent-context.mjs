import { createHash } from 'node:crypto';
import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { agentTokens } from '../../lib/mod-core.mjs';

const TAIL = 256 * 1024, MOST = 4 * 1024 * 1024, FILES = 40, FIRST = 8, EVERY = 3000, LOOK = 30000;
// The same folder lib/sweep.mjs reads, which the installed helper does not carry.
function transcriptsDir() {
  const own = process.env.CLAUDE_CONFIG_DIR?.trim();
  return join(own && isAbsolute(own) ? own : join(homedir(), '.claude'), 'projects');
}
const safe = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const count = value => Number.isSafeInteger(value) && value > 0;

// The newest figure in a run of transcript lines. Only counts, a model id and times are kept.
function scan(text, seen) {
  for (const line of text.split('\n')) {
    if (!line.includes('"usage":{') && !line.includes('"compact_boundary"')) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const at = Date.parse(row?.timestamp);
    if (row?.type === 'system' && row.subtype === 'compact_boundary') {
      const { trigger, preTokens, postTokens } = row.compactMetadata ?? {};
      if (trigger === 'auto' && count(preTokens)) seen.compactedAt = preTokens;
      if (count(postTokens)) { seen.used = postTokens; if (at > 0) seen.at = at; }
      continue;
    }
    const { model, usage } = row?.type === 'assistant' && row.message || {};
    if (!usage || typeof model !== 'string' || !/^[\w.:/@[\]-]{1,100}$/.test(model)) continue;
    // One reply can hold several requests. The last one is what the context holds now.
    const used = agentTokens(Array.isArray(usage.iterations) && usage.iterations.findLast(step => step?.type === 'message') || usage);
    if (count(used)) Object.assign(seen, { used, model }, at > 0 && { at });
  }
}

async function follow(path, size, seen) {
  const file = await open(path, 'r');
  try {
    const read = async from => {
      const bytes = Buffer.alloc(size - from);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, from);
      return bytes.subarray(0, bytesRead);
    };
    // A file that shrank, or grew past one read, starts again from its tail.
    const on = seen.end !== undefined && size >= seen.end && size - seen.end <= MOST;
    for (let tail = TAIL; ; tail *= 4) {
      const from = on ? seen.end : Math.max(0, size - tail);
      const bytes = await read(from);
      // Only whole lines count. The rest is read again once its line has ended.
      const last = bytes.lastIndexOf(10), first = on || !from ? 0 : bytes.indexOf(10) + 1;
      if (last >= first) scan(bytes.subarray(first, last).toString('utf8'), seen);
      if (on || seen.used || !from || tail >= MOST) { seen.end = last < 0 ? on ? from : size : from + last + 1; return; }
    }
  } finally { await file.close(); }
}

// How full the context of each of Claude's own agents is. T3 records no figure for them, so this
// reads the end of the transcripts Claude keeps on this PC, then only what was added. Nothing is written.
export function agentContext({ session, root = transcriptsDir(), now = () => Date.now(), wait = 400 }) {
  const files = new Map();
  let folder, looked = -Infinity, read = -Infinity, pass, latest;
  async function find() {
    if (folder || now() - looked < LOOK) return folder;
    looked = now();
    for (const name of await readdir(root)) {
      const path = join(root, name, session);
      if (await stat(path + '.jsonl').then(s => s.isFile(), () => false)) return folder = path;
    }
  }
  async function one(path) {
    const { size, mtimeMs } = await stat(path);
    const seen = files.get(path) ?? {};
    return { path, size, mtimeMs, seen, fresh: size !== seen.size };
  }
  async function update() {
    const at = await find();
    if (!at) return;
    const dir = join(at, 'subagents');
    const names = (await readdir(dir).catch(() => [])).filter(name => /^agent-[\w-]+\.jsonl$/.test(name));
    const found = (await Promise.all(names.map(name => one(join(dir, name)).catch(() => undefined)))).filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, FILES);
    if (found.length) found.unshift(await one(at + '.jsonl'));
    let room = FIRST;
    for (const { path, size, seen, fresh } of found) {
      if (!fresh || (seen.end === undefined && room-- <= 0)) continue;
      // One file that cannot be read now never hides the others.
      try { await follow(path, size, seen); seen.size = size; files.set(path, seen); } catch { /* The next pass tries again. */ }
    }
    for (const path of files.keys()) if (!found.some(row => row.path === path)) files.delete(path);
    const chat = files.get(at + '.jsonl')?.model;
    latest = { ...(chat && { chat }), rows: found.slice(1).flatMap(({ path }) => {
      const { used, model, at: when, compactedAt } = files.get(path) ?? {};
      const id = path.slice(dir.length + 7, -6);
      return used && model ? [{ agent: createHash('sha256').update(JSON.stringify(['native', id])).digest('hex'), used, model,
        ...(when && { at: when }), ...(compactedAt && { compactedAt }) }] : [];
    }) };
  }
  return async () => {
    if (!safe(session)) return;
    if (!pass && now() - read >= EVERY) {
      pass = update().catch(() => {}).finally(() => { read = now(); pass = undefined; });
    }
    // A slow disk never holds up the panel. The figures come with a later read.
    let timer;
    if (pass) await Promise.race([pass, new Promise(done => { timer = setTimeout(done, wait); })]);
    clearTimeout(timer);
    return latest;
  };
}

// The tool one call of a thread's Claude session is for, from the end of its transcript. T3 keeps no name for a command.
export async function toolCalled({ session, call, root = transcriptsDir() }) {
  if (!safe(session) || !safe(call)) return;
  for (const name of await readdir(root)) {
    const path = join(root, name, session + '.jsonl'), size = await stat(path).then(s => s.size, () => -1);
    if (size < 0) continue;
    const file = await open(path, 'r');
    try {
      const bytes = Buffer.alloc(Math.min(size, MOST));
      await file.read(bytes, 0, bytes.length, size - bytes.length);
      for (const line of bytes.toString('utf8').split('\n')) {
        if (!line.includes(call) || !line.includes('"tool_use"')) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        const found = Array.isArray(row?.message?.content) && row.message.content.find(part => part?.type === 'tool_use' && part.id === call)?.name;
        if (typeof found === 'string' && /^[\w.-]{1,128}$/.test(found)) return found;
      }
    } finally { await file.close(); }
    return;
  }
}
