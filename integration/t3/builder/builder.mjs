// The builder: makes AskerDo's window for each new T3 Nightly as it comes out and offers it to the user's PCs
// (docs/t3/builder.md). It runs as root in its container, holds the key and serves the files. Everything that comes from
// the internet runs as another account, which cannot read the key.
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, constants, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream';
import { pipeline as copied } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { newKey, nightly, publicOf, sha256, signed, windowName } from './window.mjs';

const DATA = process.env.BUILDER_DATA ?? '/data', PORT = Number(process.env.BUILDER_PORT ?? 17490), USER = 17490, MINUTE = 60000;
// Four T3 versions for three AskerDo releases and the one that is new.
export const KEEP = 16;
export const RELEASES = 'https://api.github.com/repos/pingdotgg/t3code/releases?per_page=30';
const work = join(DATA, 'work'), out = join(DATA, 'out'), sources = join(DATA, 'askerdo'), keyFile = join(DATA, 'key/private.pem');
const say = text => console.log(new Date().toISOString().slice(0, 19) + 'Z ' + text);
const age = t3 => t3.split('-nightly.').flatMap(part => part.split('.').map(Number));
const newer = (a, b) => { const x = age(a), y = age(b), i = x.findIndex((n, at) => n !== y[at]); return i >= 0 && x[i] > y[i]; };

// The T3 versions behind the newest that have a window of any AskerDo, so PCs may run them with its screens.
export const olderT3 = (t3s, made) => t3s.slice(1).filter(t3 => made.some(name => name.endsWith('-' + t3)));
// The next window to make: the newest T3 for each AskerDo here, the one that came last first, since a PC may still run the
// one before. Then the older T3 versions for the newest AskerDo, so updating to it takes no PC's screens away.
// A failure waits longer each time, and one that only a newer AskerDo can end is not tried again.
export function nextWindow({ commits, t3s, made, failed }, now = Date.now()) {
  const held = ({ commit, t3 }) => failed.some(one => one.commit === commit && one.t3 === t3 && (one.changed || one.again > now));
  const wanted = [...commits.map(commit => ({ commit, t3: t3s[0] })), ...olderT3(t3s, made).map(t3 => ({ commit: commits[0], t3 }))];
  return wanted.find(one => one.commit && one.t3 && !made.includes(windowName(one.commit, one.t3)) && !held(one)) ?? null;
}

// `why` is what the build left behind, if it came that far.
export function notMade(before, { commit, t3 }, why, otherwise, now = Date.now()) {
  const tries = (before?.tries ?? 0) + 1;
  return { commit, t3, tries, changed: !!why?.changed, again: now + Math.min(360, 10 * 2 ** tries) * MINUTE, text: String(why?.failed ?? otherwise).slice(0, 2000) };
}

// The newest T3 and the ones before it, the newest first. T3 has about four a day. A server keeps few windows, so it makes
// fewer of them than GitHub does.
export const recentT3 = (releases, before = 3) => releases.filter(one => !one.draft).map(one => nightly(one.tag_name)).filter(Boolean).sort((a, b) => newer(a, b) ? -1 : 1).slice(0, before + 1);
// The commits of the newest three, the newest first.
function newestSources() {
  const named = readdirSync(sources).map(name => ({ name, commit: /^source-([a-f0-9]{40})\.tgz$/.exec(name)?.[1] })).filter(one => one.commit)
    .map(one => { const { ctimeMs, mode } = statSync(join(sources, one.name)); return { ...one, at: ctimeMs, right: (mode & 0o777) === 0o644 }; })
    // By when it came here. One that changed just now may still be on its way.
    .filter(one => Date.now() - one.at > 5000).sort((a, b) => b.at - a.at);
  for (const { name } of named.slice(3)) rmSync(join(sources, name), { force: true });
  // A copy can arrive open to everyone, and then a build could change what later builds use. The oldest first, so the newest
  // stays the newest. A file another account put here is not this one's to change.
  for (const { name, right } of named.slice(0, 3).reverse()) if (!right) try { chmodSync(join(sources, name), 0o644); } catch { say('Set the rights of ' + name + ' to 644. Everyone must read it, and only its owner may write it.'); }
  return named.slice(0, 3).map(one => one.commit);
}
const windows = () => readdirSync(out).filter(name => /^window-.+\.json$/.test(name)).map(name => name.slice(0, -5));
const withdraw = names => { for (const one of names) for (const end of ['.json', '.tgz']) rmSync(join(out, one + end), { force: true }); };

let state = { looked: 0, making: null, failed: [] };
function tell(more) {
  state = { ...state, ...more };
  const file = join(out, 'builder.json');
  try { writeFileSync(file + '.part', JSON.stringify(state)); renameSync(file + '.part', file); }
  // On a full disk the finished windows are still offered, and no PC waits for one that is not being made.
  catch (error) { say('Could not note what it is at: ' + error.message); rmSync(file, { force: true }); }
}

// A file the builds left, opened here. Their account could have put a link to the key in its place, so none is followed.
const theirs = name => openSync(join(work, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
function resultOf() {
  const file = theirs('result.json');
  try { return JSON.parse(readFileSync(file, 'utf8')); } finally { closeSync(file); }
}

// Runs as the other account, with nothing of this process in its environment.
const run = (command, args, log, minutes = 25) => new Promise((done, stop) => {
  const child = spawn(command, args, { cwd: work, uid: USER, gid: USER, detached: true, stdio: ['ignore', log, log],
    env: { PATH: process.env.PATH, HOME: join(work, 'home'), TMPDIR: join(work, 'tmp'), LANG: 'C.UTF-8' } });
  const end = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* none is left */ } }, late = setTimeout(end, minutes * MINUTE);
  child.on('error', stop);
  child.on('close', code => { clearTimeout(late); end(); if (code === 0) done(); else stop(new Error(command + ' ended with ' + (code ?? 'a stop after ' + minutes + ' minutes'))); });
});

async function make({ commit, t3 }, pem) {
  const name = windowName(commit, t3), log = openSync(join(DATA, 'build.log'), 'w'), file = name + '.tgz', part = join(out, file + '.part');
  const maker = join(work, 'askerdo/integration/t3/builder/make.mjs'), started = Date.now();
  const before = state.failed.find(one => one.commit === commit && one.t3 === t3), others = state.failed.filter(one => one !== before);
  say('Making ' + name);
  tell({ making: { commit, t3, since: started } });
  try {
    await run('sh', ['-c', 'rm -rf askerdo window window.tgz result.json tmp && mkdir -p askerdo home tmp && tar -xzf "$1" -C askerdo', 'sh', join(sources, 'source-' + commit + '.tgz')], log);
    for (const part of ['source', 'window']) await run(process.execPath, [maker, part, work, t3], log);
    await run('tar', ['-czf', 'window.tgz', '-C', 'window', '.'], log);
    const { selected, entry } = resultOf();
    // Copied first and read here, so nothing left at work in there can change it after it was signed.
    await copied(createReadStream('', { fd: theirs('window.tgz') }), createWriteStream(part));
    const facts = { commit, t3, selected, entry, file, size: statSync(part).size, sha256: await sha256(part), made: new Date().toISOString() };
    renameSync(part, join(out, file));
    writeFileSync(join(out, name + '.json.part'), signed(facts, pem));
    renameSync(join(out, name + '.json.part'), join(out, name + '.json'));
    tell({ making: null, failed: others });
    say('Made ' + name + ' in ' + Math.round((Date.now() - started) / 1000) + ' s, ' + Math.round(facts.size / 1e6) + ' MB');
  } catch (error) {
    rmSync(part, { force: true });
    const why = (() => { try { return resultOf(); } catch { return {}; } })();
    const one = notMade(before, { commit, t3 }, why, error.message);
    tell({ making: null, failed: [...others, one] });
    say('Not made: ' + one.text);
  } finally { closeSync(log); }
  withdraw(windows().map(one => ({ one, at: statSync(join(out, one + '.json')).mtimeMs })).sort((a, b) => b.at - a.at).slice(KEEP).map(({ one }) => one));
}

// Only these files, and only to read them.
export const served = path => /^\/(?:builder\.json|window-[a-f0-9]{12}-[\w.-]+\.(?:json|tgz))$/.test(path) && !path.includes('..') ? path.slice(1) : null;
const web = () => createServer((asked, answer) => {
  const name = served(asked.url), file = name && join(out, name);
  if (!['GET', 'HEAD'].includes(asked.method) || !file || !existsSync(file)) return answer.writeHead(404).end();
  answer.writeHead(200, { 'content-type': name.endsWith('.json') ? 'application/json' : 'application/gzip', 'content-length': statSync(file).size, 'cache-control': 'no-store' });
  if (asked.method === 'HEAD') return answer.end();
  // Closes the file too when the PC stops halfway.
  pipeline(createReadStream(file), answer, () => {});
});

if (import.meta.main) {
  process.umask(0o022);
  for (const folder of [out, sources]) mkdirSync(folder, { recursive: true });
  if (!existsSync(keyFile)) {
    mkdirSync(join(DATA, 'key'), { recursive: true, mode: 0o700 });
    writeFileSync(keyFile, newKey(), { mode: 0o600, flag: 'wx' });
    // No PC takes what the key before it signed, so those are made again.
    withdraw(windows());
  }
  const pem = readFileSync(keyFile, 'utf8');
  try { state.failed = [JSON.parse(readFileSync(join(out, 'builder.json'), 'utf8')).failed ?? []].flat(); } catch { /* the first start */ }
  // Told so a PC's check can name a wrong key. It proves nothing.
  tell({ making: null, key: publicOf(pem) });
  web().listen(PORT, () => say('The setting for each PC: t3Builder http://<this server>:' + PORT + '#' + publicOf(pem)));
  for (const end of ['SIGTERM', 'SIGINT']) process.on(end, () => process.exit(0));
  let t3s = [], asked = 0;
  for (;;) {
    if (Date.now() - asked >= 5 * MINUTE) {
      asked = Date.now();
      try {
        const answer = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'window-builder' }, signal: AbortSignal.timeout(30000) });
        if (!answer.ok) throw new Error('GitHub answered ' + answer.status);
        const found = recentT3(await answer.json());
        if (found.length) t3s = found;
        // What failed for a T3 that is no longer made says nothing any more.
        tell({ looked: Date.now(), newest: t3s[0] ?? null, failed: state.failed.filter(one => t3s.includes(one.t3)) });
      } catch (error) { say('Could not look for a new T3: ' + error.message); }
    }
    const serves = newestSources(), older = olderT3(t3s, windows());
    // A PC with another AskerDo, or with a T3 that gets none, learns that waiting brings it nothing.
    if (serves.join() !== state.serves?.join() || older.join() !== state.older?.join()) tell({ serves, older });
    const next = nextWindow({ commits: serves, t3s, made: windows(), failed: state.failed });
    if (next) await make(next, pem);
    await wait(15000);
  }
}
