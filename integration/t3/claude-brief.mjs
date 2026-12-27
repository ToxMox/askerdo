// A T3 delegate can take only its assignment. A dispatching Claude root
// can take only its refused assignment notice, with a separate credential.
// After a dispatch it can also hint that the paired helper's next poll is due.
// With no track of its own it can read the paired track's rules for its exact session, and nothing else.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { claudeBriefKey } from './worker-notices.mjs';
import { workKey } from './owner-work.mjs';

async function post(file, key, route, owner, audience) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 512) return;
  const { token, port, expiresAt } = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
      !Number.isSafeInteger(port) || port < 1 || port > 65535 ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return;
  const res = await fetch('http://127.0.0.1:' + port + route, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3400),
    headers: { Authorization: 'Bearer ' + token, 'X-AskerDo-Work': key, Connection: 'close',
      ...(owner && { 'X-AskerDo-Session':createHash('sha256').update(owner).digest('hex') }),
      ...(audience && { 'X-AskerDo-Audience':audience }) },
  });
  if (!res.ok || res.status === 204) return;
  return res.json();
}
const textOf = reply => typeof reply?.text === 'string' && reply.text.trim() ? reply.text : undefined;

if (import.meta.main) {
  try {
    let data = '';
    for await (const part of process.stdin) {
      data += part;
      if (data.length > 4096) throw new Error('Invalid assignment');
    }
    const { thread, session, cwd, parent, dispatched, rules } = JSON.parse(data);
    // Keep T3's spelling even when the OS resolves a directory alias on launch.
    if (!isAbsolute(cwd) || relative(realpathSync.native(cwd), realpathSync.native(process.cwd())))
      throw new Error('Wrong assignment directory');
    const root = parent === true && typeof session === 'string' && session && !thread.startsWith('thread:delegated-task:');
    const key = root ? workKey(thread, cwd) : claudeBriefKey({ threadId:thread, nativeId:session, cwd });
    if (key) {
      const base = join(homedir(), '.askerdo', 't3', 'desktop', key);
      const file = base + (root ? '.dispatch' : '.brief');
      if (rules === true) {
        // The paired track's rules for this exact session. Unpaired, nothing.
        const work = base + '.work';
        const reply = root && await post(work, key, '/rules', session, 'claude').catch(() => undefined);
        if (root) process.stdout.write(JSON.stringify({ file:work, block:reply?.block }));
      } else {
        // The hint reuses the owner's work credential and carries no task text.
        const [text] = await Promise.all([
          post(file, key, root ? '/dispatch' : '/notice', root && session).then(textOf, () => undefined),
          root && dispatched === true && post(base + '.work', key, '/wake', session).catch(() => undefined),
        ]);
        // Cache just the location for a cheap existence check on later calls.
        process.stdout.write(JSON.stringify({ file, text }));
      }
    }
  } catch { /* No assignment. */ }
}
