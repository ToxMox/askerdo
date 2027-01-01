// Takes the next T3 Nightly as the panel's target, on the build PC and in a build a PC makes for itself (follow.mjs).
// Every place AskerDo changes in T3 has to read as before, or nothing is written.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { scratch } from '../release/scratch.mjs';
import { blobId, files } from '../ui/hosts.mjs';
import { replayHashes } from '../ui/replay-source.mjs';

const UPSTREAM = 'https://github.com/pingdotgg/t3code', DOWNLOAD = 'https://codeload.github.com/pingdotgg/t3code/tar.gz/';
const t3 = resolve(import.meta.dirname, '..'), pins = join(t3, 'ui/nightlies.json');
// These launchers name the one Nightly they accept. An installed copy has no lab.
export const pinFiles = ['ui/nightlies.json', 'lab/review-turn.ps1'].map(file => 'integration/t3/' + file).filter(file => existsSync(join(t3, '../..', file)));
// T3 no longer reads the way AskerDo needs, so only a newer AskerDo can follow it.
export class Changed extends Error { changed = true; }
const run = (command, args, options) => spawnSync(command, args, { encoding: 'utf8', windowsHide: true, ...options });

// The archive names the commit it was made from in its first header.
async function commitOf(stream) {
  let head = Buffer.alloc(0);
  const text = createGunzip();
  stream.on('error', error => text.destroy(error));
  for await (const part of stream.pipe(text)) {
    head = Buffer.concat([head, part]);
    if (head.length >= 1024) break;
  }
  stream.destroy();
  return /comment=([a-f0-9]{40})\n/.exec(head.subarray(512, 1024).toString('latin1'))?.[1];
}

export async function sourceArchive(commit, cache) {
  const archive = join(cache, 't3code-' + commit + '.tar.gz');
  if (existsSync(archive)) return archive;
  const response = await fetch(DOWNLOAD + commit);
  if (!response.ok) throw new Error('GitHub answered ' + response.status + ' for the T3 source.');
  writeFileSync(archive + '.part', Buffer.from(await response.arrayBuffer()));
  if (await commitOf(createReadStream(archive + '.part')) !== commit) throw new Error('The downloaded T3 source is not commit ' + commit + '.');
  renameSync(archive + '.part', archive);
  return archive;
}

// The archive of a tag names its commit in its first bytes, so this needs neither git nor GitHub's API.
async function tagCommit(release) {
  const stop = new AbortController();
  try {
    const response = await fetch(DOWNLOAD + 'refs/tags/' + release, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(60000)]) });
    if (!response.ok) throw new Error(response.status === 404 ? 'T3 published no source tagged ' + release + '.' : 'GitHub answered ' + response.status + ' for the T3 source.');
    const commit = await commitOf(Readable.fromWeb(response.body));
    if (!commit) throw new Error('The T3 source tagged ' + release + ' does not name its commit.');
    return commit;
  } finally { stop.abort(); }
}

const later = (a, b) => { const parts = text => text.match(/\d+/g).map(Number), i = parts(a).findIndex((n, at) => n !== parts(b)[at]); return i >= 0 && parts(a)[i] > parts(b)[i]; };

// Returns null when the panel targets this version already, else a function that puts the files back.
// The caller checks the build and calls it when a check fails.
export async function adopt(version, { cache, node, say }) {
  const release = version.startsWith('v') ? version : 'v' + version;
  if (!/^v\d+\.\d+\.\d+-nightly\.\d{8}\.\d+$/.test(release)) throw new Error('Name one Nightly, for example 0.1.18-nightly.20261223.6656.');
  const known = JSON.parse(readFileSync(pins, 'utf8')), target = known.at(-1).release;
  if (release === target) return null;
  // Waiting does not change that, so the builder does not try it again.
  if (!later(release, target)) throw Object.assign(new Error('The panel is already built for ' + target.slice(1) + ', which is newer.'), { changed: true });
  const commit = await tagCommit(release);
  mkdirSync(cache, { recursive: true });
  say('Reading the source of T3 ' + release.slice(1) + ', commit ' + commit.slice(0, 8));
  const archive = await sourceArchive(commit, cache);
  return scratch(tmpdir(), temp => {
    const parts = [...Object.values(files), 'apps/web/src/main.tsx', 'package.json', 'pnpm-lock.yaml', 'apps/server/scripts/dev-replay-agent.ts', 'apps/server/src/bin.ts',
      'apps/desktop/src/window/DesktopWindow.ts', 'packages/client-runtime/src/userMessage.ts'];
    // A relative name: the GNU tar in Git Bash reads a drive letter as a remote host.
    copyFileSync(archive, join(temp, 'source.tar.gz'));
    run('tar', ['-xzf', 'source.tar.gz', '--strip-components=1', ...parts.map(path => 't3code-' + commit + '/' + path)], { cwd: temp });
    const gone = parts.filter(path => !existsSync(join(temp, path)));
    if (gone.length) throw new Changed('T3 moved or removed files AskerDo builds on:\n' + gone.map(path => '    ' + path).join('\n'));
    const wanted = JSON.parse(readFileSync(join(temp, 'package.json'), 'utf8'));
    if (wanted.packageManager?.split('+')[0] !== 'pnpm@' + node.pnpm || parseInt(wanted.engines?.node?.match(/\d+/)?.[0], 10) !== parseInt(node.version, 10))
      throw new Changed('T3 now builds with Node ' + wanted.engines?.node + ' and ' + wanted.packageManager + '. Update both in install/pack.mjs and release/frontend.mjs first.');
    const blobs = Object.fromEntries(Object.values(files).map(path => [path, blobId(readFileSync(join(temp, path), 'utf8').replaceAll('\r\n', '\n'))]));
    const entry = { release, commit, archive: createHash('sha256').update(readFileSync(archive)).digest('hex'), blobs, replay: replayHashes(temp) };
    const before = pinFiles.map(file => [join(t3, '../..', file), readFileSync(join(t3, '../..', file), 'utf8')]);
    const [[, list], ...launchers] = before;
    writeFileSync(before[0][0], JSON.stringify([...JSON.parse(list), entry], null, 2) + '\n');
    const back = () => before.forEach(row => writeFileSync(...row));
    for (const [path, text] of launchers) {
      if (!text.includes(target.slice(1))) { back(); throw new Error(path + ' does not name ' + target.slice(1) + '.'); }
      writeFileSync(path, text.replaceAll(target.slice(1), release.slice(1)));
    }
    // A new process reads the new list.
    const mounted = run(process.execPath, [join(t3, 'ui/mount.mjs'), temp]);
    if (mounted.status === 0) { say('Every place AskerDo changes in T3 still reads the way it needs'); return back; }
    back();
    const place = /^(?:\w*Error: )([^]*?)\r?\n    at /m.exec(mounted.stderr)?.[1] ?? mounted.stderr;
    throw Object.assign(new Changed('T3 ' + release.slice(1) + ' changed code the panel is attached to. Nothing here was changed.\n' + place +
      '\nRead that code at ' + UPSTREAM + '/tree/' + commit + ', then adapt integration/t3/ui/mount.mjs or the file beside it that names this change.'), { place });
  });
}
