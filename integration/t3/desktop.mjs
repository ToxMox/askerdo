import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { createPrivatePublications } from './private-publications.mjs';

const lifetime = 30000;
const rotateAfter = 10000;
const random = () => randomBytes(32).toString('hex');
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// The door the thread's own hooks and shell use, one short-lived key per use. Never include a key
// in model context or diagnostic output.
export async function openDesktop({ bindings, directory, work, publications, verifyBand, now = Date.now }) {
  const root = isAbsolute(directory) && lstatSync(directory);
  if (!root || !root.isDirectory() || (process.platform !== 'win32' && (root.mode & 0o077)))
    throw new Error('Expected a private desktop directory');
  // On Windows every key file is delete on last close, so a terminal that ends
  // the worker's job leaves none behind. A caller may share its own writer.
  const own = publications ? undefined : createPrivatePublications();
  publications ??= own;
  let client;
  const active = new Set();
  const readers = new Map();
  function resetCycle(client) {
    const cycle = work?.cycle?.();
    if (cycle === client.ruleCycle) return false;
    client.ruleCycle = cycle;
    client.ruleRevision = undefined;
    return true;
  }
  let closing;
  const current = (owner, credential) => {
    bindings.requireCurrent(owner.handle);
    if (client !== owner || now() >= credential.expiresAt) throw new Error('Retired client');
  };
  function send(res, code, data) {
    res.writeHead(code, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff' });
    res.end(data === undefined ? undefined : JSON.stringify(data));
  }
  async function request(req, res, retryNotice = true, depth) {
    const target = req.url === '/target' && !!work?.targetKey;
    const dispatch = req.url === '/dispatch' && !!work?.dispatch;
    const waking = req.url === '/wake' && !!work?.wake;
    if (!work || !(dispatch || target || waking || req.url === '/work' || (work.rules && ['/rules', '/notice'].includes(req.url)))) return send(res, 403);
    const notice = req.url === '/notice';
    const item = readers.get(dispatch ? 'dispatch' : target ? 'target' : notice ? 'notice' : 'work');
    const auth = req.headers.authorization;
    if (!item || req.method !== 'POST' || req.headers.host !== '127.0.0.1:' + port ||
        req.headers.origin !== undefined || req.headers['x-askerdo-work'] !== item.key ||
        req.headers['transfer-encoding'] || req.headers['content-length'] !== '0' ||
        !auth?.startsWith('Bearer ') || !hex(auth.slice(7)) ||
        !timingSafeEqual(Buffer.from(auth.slice(7)), Buffer.from(item.token)) ||
        now() >= item.expiresAt) return send(res, 403);
    current(item.client, item);
    const tasks = req.headers['x-askerdo-tasks'];
    if (tasks !== undefined && req.url !== '/rules') return send(res, 400);
    if (dispatch) {
      const take = await work.dispatch.read(item.client.handle, req.headers['x-askerdo-session']);
      current(item.client, item);
      if (res.destroyed || closing) return;
      const text = take?.();
      if (!work.dispatch.pending()) removeReader('dispatch');
      return send(res, 200, { text });
    }
    // Only a hint. The next poll still reads T3 and checks the lease itself.
    if (waking) return send(res, work.wake(item.client.handle, req.headers['x-askerdo-session']) ? 204 : 403);
    if (target) {
      const question = req.headers['x-askerdo-question'];
      if (!/^Q[1-9][0-9]{0,8}$/.test(question)) return send(res, 400);
      const result = await work.target(item.client.handle, question, req.headers['x-askerdo-popup'] === '1');
      current(item.client, item);
      return send(res, result ? 200 : 404, result);
    }
    if (notice) {
      // A provider's hook gets the current session block once per change.
      // A new pairing starts fresh. Parallel tool results share this state.
      const client = item.client;
      // A refresh replaces the reader even when the session stays put.
      // Rejoin its shared read once, before changing any delivery state.
      const refreshed = () => {
        current(client, item);
        return readers.get('notice') !== item;
      };
      const retry = () => retryNotice && !res.destroyed
        ? request(req, res, false, depth) : send(res, 409);
      // Records come from the local server (lib/t3-records.mjs), so a hook that asks here for them hears nothing.
      if (req.headers['x-askerdo-matches'] !== undefined) return send(res, 200, {});
      if (retryNotice && work.checkReset) {
        const checking = item.checking ??= work.checkReset().finally(() => { item.checking = null; });
        depth = await checking;
        if (refreshed()) return retry();
        if (resetCycle(client)) {
          // Discard the cached rule read. Pending requests must rejoin
          // this generation before they can consume a notice.
          const { file, key, token, expiresAt } = item;
          readers.set('notice', { client, file, key, token, expiresAt });
          return retry();
        }
      }
      if (!item.checked) {
        const pending = item.reading ??= work.rules(client.handle, 'session', true);
        let result;
        try { result = await pending; } finally { item.reading = null; }
        if (refreshed()) return retry();
        if (res.destroyed) return;
        if (!item.checked) {
          item.checked = true;
          item.rules = result;
        }
      }
      const take = await work.incoming?.(client.handle, item.rules.checks, client.ruleCycle, depth);
      if (refreshed()) return retry();
      if (res.destroyed) return;
      const apart = req.headers['x-askerdo-rules'] === 'apart';
      if (!apart && item.rules.revision !== client.ruleRevision) {
        await verifyBand(client.handle);
        if (refreshed()) return retry();
        if (res.destroyed) return;
      }
      // Keep both recovery commands at the front if the provider clips the middle.
      const incoming = take?.();
      // The hook has the rules from the local server and says so (lib/t3-rules.mjs).
      const block = !apart && item.rules.revision !== client.ruleRevision ? item.rules.text : undefined;
      if (!apart) client.ruleRevision = item.rules.revision;
      return send(res, 200, { text: [incoming?.heading, block, incoming?.text].filter(Boolean).join('\n') || undefined });
    }
    // A Claude root's own rules, for its exact native session only.
    if (req.url === '/rules' && req.headers['x-askerdo-audience'] === 'claude') {
      if (tasks !== undefined) return send(res, 400);
      if (!work.claudeRules) return send(res, 404);
      const result = await work.claudeRules(item.client.handle, req.headers['x-askerdo-session']);
      if (!result) return send(res, 403);
      current(item.client, item);
      return send(res, 200, result);
    }
    // A plain read. It leaves rules, notices, reminders and the inbox alone.
    if (req.url === '/rules' && req.headers['x-askerdo-audience'] === 'depth') {
      if (tasks !== undefined) return send(res, 400);
      if (!work.readDepth) return send(res, 404);
      const result = await work.readDepth(item.client.handle);
      current(item.client, item);
      return send(res, 200, result);
    }
    const result = req.url === '/rules'
      ? await work.rules(item.client.handle, req.headers['x-askerdo-audience'], false, tasks)
      : await work.read(item.client.handle);
    current(item.client, item);
    if (req.url === '/work' || req.headers['x-askerdo-audience'] === 'session') work.readBack?.();
    return send(res, 200, result);
  }
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    if (closing) return send(res, 503);
    const task = request(req, res).catch(() => { if (!res.headersSent) send(res, 409); else res.destroy(); });
    active.add(task);
    task.finally(() => active.delete(task));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  function checkDirectory() {
    const dir = lstatSync(directory);
    if (!dir.isDirectory() || root.dev !== dir.dev || root.ino !== dir.ino) throw new Error('Desktop directory changed');
  }
  function removeReader(kind) {
    const item = readers.get(kind);
    if (!item) return;
    readers.delete(kind);
    const { file, token } = item;
    if (publications) return publications.retire(file);
    try {
      checkDirectory();
      const stat = lstatSync(file);
      if (stat.isFile() && stat.size <= 512 && JSON.parse(readFileSync(file, 'utf8')).token === token)
        unlinkSync(file);
    } catch { /* An abandoned file gives no access. */ }
  }
  function revoke(handle) {
    if (client?.handle !== handle) return;
    client = undefined;
    for (const kind of [...readers.keys()]) removeReader(kind);
  }
  function publish(handle) {
    if (closing || !server.listening) throw new Error('Desktop is closed');
    bindings.requireCurrent(handle);
    checkDirectory();
    const at = now();
    if (client && (client.handle !== handle || client.expiresAt <= at)) revoke(client.handle);
    client ??= { handle, expiresAt: 0 };
    if (client.expiresAt - at <= lifetime - rotateAfter) client.expiresAt = at + lifetime;
    const { expiresAt } = client;
    resetCycle(client);
    const dispatch = work?.dispatch?.pending() && work.key;
    for (const [kind, key] of [['work', work?.key], ['notice', work?.notice], ['target', work?.targetKey], ['dispatch', dispatch]]) {
      if (!hex(key)) continue;
      const file = join(directory, key + '.' + kind);
      const temp = file + '.' + random() + '.tmp';
      const previous = readers.get(kind);
      const token = previous?.client === client ? previous.token : random();
      try {
        const text = JSON.stringify({ port, token, expiresAt });
        if (publications) {
          // Each replacement briefly hides the name, so rewrite only a change.
          if (previous?.file !== file || previous.token !== token || previous.expiresAt !== expiresAt ||
              !publications.owns(file)) {
            if (previous && previous.file !== file) publications.retire(previous.file);
            publications.replace(file, text);
          }
        } else {
          writeFileSync(temp, text, { flag: 'wx', mode: 0o600 });
          renameSync(temp, file);
        }
        readers.set(kind, { client, file, key, token, expiresAt });
      } catch {
        try { unlinkSync(temp); } catch {}
      }
    }
  }
  return {
    publish, revoke,
    close() {
      if (!closing) {
        const sockets = new Promise(resolve => server.close(resolve));
        // A caller may have gone while its read was running. Drain both before the stores close.
        closing = Promise.allSettled([sockets, ...active]).then(() => {
          if (client) revoke(client.handle);
          own?.close();
        });
      }
      return closing;
    },
  };
}
