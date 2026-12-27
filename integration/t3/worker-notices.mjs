// A monitored delegate can use the same localhost notice protocol as the
// installed user hooks. Only the monitor can create an assignment.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { noticeKey, workKey } from './owner-work.mjs';

// The plugin knows both ids. Keep the Claude address disjoint from the
// Codex and Antigravity user hooks and never bind a Claude guard here.
export function claudeBriefKey({ threadId, nativeId, cwd }) {
  if (typeof threadId !== 'string' || !/^thread:delegated-task:[a-zA-Z0-9_.:%-]+$/.test(threadId) ||
      typeof nativeId !== 'string' || !nativeId || !isAbsolute(cwd)) return;
  const id = createHash('sha256').update(JSON.stringify([threadId, nativeId])).digest('hex');
  return workKey('claudeAgent:' + id, cwd);
}

export async function workerNotices(directory, deadline, current, { brief = false } = {}) {
  if (!isAbsolute(directory) || !Number.isSafeInteger(deadline) || deadline <= Date.now())
    throw new Error('Invalid worker notice location or deadline');
  const folder = join(directory,'desktop');
  mkdirSync(folder,{recursive:true,mode:0o700});
  const info = lstatSync(folder);
  if (!info.isDirectory() || relative(folder,realpathSync.native(folder)) ||
      (process.platform !== 'win32' && (info.mode & 0o077))) throw new Error('Invalid worker notice folder');
  const readers = new Map();
  let port;
  const server = createServer(async (req,res) => {
    const reader = readers.get(req.headers['x-askerdo-work']);
    if (!reader || req.method !== 'POST' || req.url !== '/notice' || req.headers.origin ||
        req.headers.host !== '127.0.0.1:' + port || req.headers.authorization !== 'Bearer ' + reader.token ||
        !current() || Date.now() >= deadline) return res.writeHead(403).end();
    // Antigravity first reports a file or shell operation. It can accept the
    // reminder only on the following PreInvocation. Never consume on prepare.
    // A take may recheck its worker before it answers.
    try {
      const answer = req.headers['x-askerdo-matches'] === undefined ? await reader.take(req.headers['x-askerdo-rules'] === 'apart') : undefined;
      if (brief && answer) {
        if (res.destroyed || !current() || Date.now() >= deadline) {
          answer.finish(false);
          return res.writeHead(403).end();
        }
        res.once('close', () => answer.finish(res.writableFinished));
      }
      const text = brief ? answer?.text : answer;
      if (!current() || Date.now() >= deadline) return res.writeHead(403).end();
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({text}));
    } catch { res.writeHead(503).end(); }
  });
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  port = server.address().port;
  function bind(owner,take) {
    if (typeof take !== 'function') throw new Error('Invalid worker registration');
    const key = brief && owner.provider === 'claudeAgent' ? claudeBriefKey(owner) : noticeKey(owner);
    if (!key || readers.has(key) || !server.listening || !current()) throw new Error('Invalid worker registration');
    const file = join(folder,key + (brief ? '.brief' : '.notice'));
    const token = randomBytes(32).toString('hex');
    const windows = process.platform === 'win32';
    // Never replace another helper. Windows deletes our own file on last close.
    const fd = openSync(file,constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (windows ? 0x0040 : 0),0o600);
    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      readers.delete(key);
      try {
        if (!windows && lstatSync(file,{throwIfNoEntry:false})?.ino === fstatSync(fd).ino) unlinkSync(file);
      } finally { closeSync(fd); }
    }
    try {
      writeFileSync(fd,JSON.stringify({port,token,expiresAt:deadline}));
      readers.set(key,{token,take,close});
      return close;
    } catch (error) { close(); throw error; }
  }
  return {bind,close() {
    server.close();
    server.closeAllConnections();
    for (const reader of readers.values()) reader.close();
  }};
}
