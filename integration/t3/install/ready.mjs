// The window for a new T3, taken ready made from the builder named on this PC (docs/t3/builder.md). The caller makes its
// own when this finds none, so everything here either gives a window whose signature, version and bytes fit, or says why not.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { ADDRESS, readSigned, windowName } from '../builder/window.mjs';
import { wordsFor } from '../system-words.mjs';
import { newerNightly } from '../ui/localVersion.ts';

const its = wordsFor(process.platform);
const LIMIT = 1e9, PATIENCE = 15 * 60000, STILL = 60000;
const get = (url, seconds) => fetch(url, { signal: AbortSignal.timeout(seconds * 1000), redirect: 'follow' });

// No build takes an hour, so one that says so was cut off.
const makes = (said, { commit, t3 }) => said?.making?.commit === commit && said.making.t3 === t3 && !(Date.now() - said.making.since > 4 * PATIENCE);

// A T3 that is no longer the newest gets a window only where the builder names it, and only for the newest AskerDo. A builder
// that does not know this AskerDo yet may make it next.
const behind = ({ newest, older, serves }, { commit, t3 }) => newerNightly(t3, String(newest)) && !(older?.includes?.(t3) && (serves?.[0] === commit || !serves?.includes?.(commit)));

// Whether the builder has it, is making it, or says what has to come first: a newer AskerDo, because T3 'changed' or this
// AskerDo is 'older' than the ones it makes windows for, or a newer T3, because this one is 'behind'. Asked before anything is copied.
export async function offered(builder, want) {
  const [, address] = ADDRESS.exec(builder) ?? [];
  if (!address) return null;
  const base = address.replace(/\/+$/, ''), { commit, t3 } = want;
  try {
    if ((await get(base + '/' + windowName(commit, t3) + '.json', 15)).ok) return 'here';
    const said = await get(base + '/builder.json', 15).then(one => one.ok ? one.json() : null);
    return makes(said, want) ? 'making' : said?.failed?.some?.(one => one.commit === commit && one.t3 === t3 && one.changed) ? 'changed'
      : said && behind(said, want) ? 'behind' : said?.serves?.includes && !said.serves.includes(commit) ? 'older' : null;
  } catch { return null; }
}

async function facts(base, key, want, { say, every, patience }) {
  const until = Date.now() + patience;
  for (;;) {
    const answer = await get(base + '/' + windowName(want.commit, want.t3) + '.json', 15);
    if (answer.ok) return readSigned(await answer.text(), key, want);
    if (answer.status !== 404) throw new Error('The builder answered ' + answer.status + '.');
    // It may be at work on this very window, and then waiting is quicker than making it here.
    const said = await get(base + '/builder.json', 15).then(one => one.ok ? one.json() : null).catch(() => null);
    if (!makes(said, want) || Date.now() > until) throw new Error('The builder has no window for this AskerDo and T3.');
    say('The builder is making it now');
    await wait(every);
  }
}

// `to` gets the files. `list` is the copy's own list of T3 versions, which learns this one, or stays as it was.
export async function readyWindow(builder, want, { root, to, list, say = () => {}, had: told = () => {}, every = 10000, patience = PATIENCE }) {
  const [, address, key] = ADDRESS.exec(builder) ?? [];
  if (!address) throw new Error('The builder set on this ' + its.pc + ' has no address and key.');
  const base = address.replace(/\/+$/, ''), pack = join(root, 'ready.tgz'), known = readFileSync(list, 'utf8');
  let late;
  try {
    const { entry, selected, size, sha256 } = await facts(base, key, want, { say, every, patience });
    if (size > LIMIT) throw new Error('The window is larger than any AskerDo makes.');
    // A slow line may take its time. One that brings nothing for a minute is lost.
    const lost = new AbortController();
    late = setTimeout(() => lost.abort(new Error('The download of the window stopped.')), STILL);
    const answer = await fetch(base + '/' + windowName(want.commit, want.t3) + '.tgz', { signal: lost.signal, redirect: 'follow' });
    if (!answer.ok) throw new Error('The builder answered ' + answer.status + ' for the window.');
    const hash = createHash('sha256'), file = openSync(pack, 'w');
    let had = 0;
    try {
      for await (const bytes of answer.body) {
        late.refresh();
        if ((had += bytes.length) > size) break;
        hash.update(bytes);
        writeSync(file, bytes);
        told(had, size);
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
  } finally { clearTimeout(late); rmSync(pack, { force: true, maxRetries: 6 }); }
}
