// The window for a new T3, taken ready made from the builder named on this PC (docs/t3/builder.md). The caller makes its
// own when this finds none, so everything here either gives a window whose signature, version and bytes fit, or says why not.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { ADDRESS, readSigned, windowName } from '../builder/window.mjs';
import { wordsFor } from '../system-words.mjs';

const its = wordsFor(process.platform);
const LIMIT = 1e9, PATIENCE = 15 * 60000;
const get = (url, seconds) => fetch(url, { signal: AbortSignal.timeout(seconds * 1000), redirect: 'follow' });

async function facts(base, key, want, { say, every, patience }) {
  const until = Date.now() + patience;
  for (;;) {
    const answer = await get(base + '/' + windowName(want.commit, want.t3) + '.json', 15);
    if (answer.ok) return readSigned(await answer.text(), key, want);
    if (answer.status !== 404) throw new Error('The builder answered ' + answer.status + '.');
    // It may be at work on this very window, and then waiting is quicker than making it here.
    const making = await get(base + '/builder.json', 15).then(one => one.ok ? one.json() : null, () => null).then(one => one?.making);
    if (making?.commit !== want.commit || making.t3 !== want.t3 || Date.now() > until) throw new Error('The builder has no window for this AskerDo and T3.');
    say('The builder is making it now');
    await wait(every);
  }
}

// `to` gets the files. `list` is the copy's own list of T3 versions, which learns this one, or stays as it was.
export async function readyWindow(builder, want, { root, to, list, say = () => {}, every = 10000, patience = PATIENCE }) {
  const [, address, key] = ADDRESS.exec(builder) ?? [];
  if (!address) throw new Error('The builder set on this ' + its.pc + ' has no address and key.');
  const base = address.replace(/\/+$/, ''), pack = join(root, 'ready.tgz'), known = readFileSync(list, 'utf8');
  try {
    const { entry, selected, size, sha256 } = await facts(base, key, want, { say, every, patience });
    if (size > LIMIT) throw new Error('The window is larger than any AskerDo makes.');
    const answer = await get(base + '/' + windowName(want.commit, want.t3) + '.tgz', 600);
    if (!answer.ok) throw new Error('The builder answered ' + answer.status + ' for the window.');
    const hash = createHash('sha256'), file = openSync(pack, 'w');
    let had = 0;
    try {
      for await (const bytes of answer.body) {
        if ((had += bytes.length) > size) break;
        hash.update(bytes);
        writeSync(file, bytes);
      }
    } finally { closeSync(file); }
    if (had !== size || hash.digest('hex') !== sha256) throw new Error('The window arrived damaged.');
    mkdirSync(to, { recursive: true });
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32/tar.exe') : 'tar';
    if (spawnSync(tar, ['-xzf', pack, '-C', to], { windowsHide: true, stdio: 'inherit' }).status !== 0) throw new Error('The window could not be unpacked.');
    const versions = JSON.parse(known);
    if (versions.at(-1).release !== entry.release) writeFileSync(list, JSON.stringify([...versions, entry], null, 2) + '\n');
    // The list is read as this is first loaded.
    const { distribution } = await import('../release/store.mjs');
    if (distribution(to, undefined, undefined, null, entry.release) !== selected) throw new Error('The window is not the one that was signed.');
    return { release: entry.release, selected, path: to };
  } catch (error) {
    writeFileSync(list, known);
    rmSync(to, { recursive: true, force: true, maxRetries: 6 });
    throw error;
  } finally { rmSync(pack, { force: true, maxRetries: 6 }); }
}
