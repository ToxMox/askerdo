// A PC with its own AskerDo for a lab: its store, settings and real local server, with nothing of the user's.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const repo = resolve(import.meta.dirname, '../../..');
async function freePort() {
  const socket = createServer();
  await new Promise(done => socket.listen(0, '127.0.0.1', done));
  const { port } = socket.address();
  await new Promise(done => socket.close(done));
  return port;
}

// `code` is the checkout it runs, this one or an older one.
// Chats may connect, with a stand-in for the installed helper that must never run.
export async function askerdoPc({ home, environmentId, base }, { name = 'askerdo', url, token, code: from = repo }) {
  const sandbox = join(home, name), root = join(sandbox, '.claude/askerdo'), files = join(home, name === 'askerdo' ? '.askerdo/t3' : name + '-t3');
  const secret = randomBytes(16).toString('hex'), port = await freePort(), stand = join(sandbox, 'stand-in.json'), started = join(sandbox, 'helper-ran');
  for (const dir of [join(root, 'pc'), join(root, 'board'), join(sandbox, '.t3/userdata'), files]) mkdirSync(dir, { recursive: true });
  symlinkSync(files, join(root, 't3'), 'junction');
  writeFileSync(join(sandbox, '.t3/userdata/environment-id'), environmentId + '\n');
  writeFileSync(join(root, 'pc/config.json'), JSON.stringify({ boardUrl: url, boardToken: token, t3Connect: 'on' }));
  writeFileSync(join(root, 'board/secret'), secret + '\n');
  writeFileSync(join(root, 'board/port'), port + '\n');
  writeFileSync(join(root, 'board/notify.json'), JSON.stringify({ enabled: false, tray: false }));
  writeFileSync(stand, JSON.stringify({ runtime: join(base, 'userdata/server-runtime.json'),
    helper: { command: process.execPath, args: ['-e', "require('node:fs').writeFileSync(" + JSON.stringify(started) + ", '')"], digest: 'a'.repeat(64) } }));
  const env = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, 'local'), TEMP: home, TMP: home,
    ASKERDO_ROOT: root, ASKERDO_SANDBOX_HOME: sandbox, ASKERDO_T3_STAND_IN: stand, ASKERDO_NO_BOARD: '1' };
  const at = path => 'http://127.0.0.1:' + port + '/' + secret + '/' + path;
  const post = (path, body) => fetch(at(path), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let child, code = from;
  return { port, files, started, env,
    // Another checkout here is an update of this PC's AskerDo.
    async start(next = code) {
      code = next;
      child = spawn(process.execPath, [join(code, 'hooks/board-server.mjs'), '--root', root], { cwd: home, env, stdio: 'ignore', windowsHide: true });
      for (const end = Date.now() + 60000; ; await pause(100)) {
        if (await fetch(at('local/state')).then(r => r.ok || !url, () => false)) return;
        if (Date.now() > end || child.exitCode !== null) throw new Error('The local server did not start: ' + readFileSync(join(root, 'log'), { encoding: 'utf8', flag: 'a+' }).slice(-1500));
      }
    },
    async stop() {
      if (!child || child.exitCode !== null) return;
      const over = once(child, 'exit'), own = child;
      await post('stop', {}).catch(() => {});
      const kill = setTimeout(() => own.kill(), 15000);
      await over;
      clearTimeout(kill);
    },
    // The connector's one call, as a chat's own command makes it.
    t3: async body => (await (await post('local/t3', body)).json()).result,
    log: () => readFileSync(join(root, 'log'), { encoding: 'utf8', flag: 'a+' }),
    cli: (argv, own) => new Promise(done => execFile(process.execPath, [join(code, 'bin/askerdo.mjs'), ...argv], { cwd: home, env: { ...env, ...own }, windowsHide: true, timeout: 60000 },
      (error, stdout, stderr) => done({ ok: !error, text: stdout || stderr }))) };
}
