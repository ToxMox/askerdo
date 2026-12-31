/* AskerDo in T3 says when a newer AskerDo is out, and installs it on a press of Update (docs/t3/install.md, "A new
   AskerDo version"). This part looks, keeps what it found, and starts the installed setup, which does the work
   (integration/t3/install/newest.mjs). Nothing here installs anything, and nothing starts without the press. */
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { boardHealth, boardUrl } from './board-call.mjs';
import { hostedHere } from './board-host.mjs';
import { chipHere } from './mac-chips.mjs';
import { versionBehind } from './mod-core.mjs';
import { pluginRoot } from './node-helpers.mjs';
import { packageHome, packageNode } from './places.mjs';
import { pluginHere } from './plugin-updates.mjs';
import { writeAtomic } from './store-io.mjs';
import { pcConfig, reached } from './t3-update.mjs';
import { wordsFor } from '../integration/t3/system-words.mjs';

const sys = wordsFor(process.platform);
const MINUTE = 60000, HOUR = 60 * MINUTE, SELDOM = 12 * HOUR, NOTES = 4, NOTE_MAX = 200;
const REPO = 'ToxMox/askerdo', PAGES = 'https://github.com/' + REPO + '/releases/';
/* A test's own server answers in GitHub's place, inside a scratch home alone. */
const places = (env) => {
  const own = env.ASKERDO_SANDBOX_HOME && env.ASKERDO_RELEASES;
  return own ? { latest: own + '/latest', needs: (tag) => own + '/' + tag + '/board-code.json', files: own + '/' }
    : { latest: 'https://api.github.com/repos/' + REPO + '/releases/latest', needs: (tag) => 'https://raw.githubusercontent.com/' + REPO + '/' + tag + '/board-code.json', files: PAGES + 'download/' };
};

const read = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
export const releaseFile = (local) => join(packageHome(local), 'release.json');
export const updateFile = (local) => join(packageHome(local), 'update.json');
export const releaseFolder = (local) => join(packageHome(local), 'release');

/* One bullet of the release page as plain words. */
const plain = (text) => {
  const line = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]*>|[*`]/g, '').replace(/[\s\x00-\x1f\x7f]+/g, ' ').trim();
  return line.length > NOTE_MAX ? line.slice(0, NOTE_MAX - 3).replace(/\s+\S*$/, '') + '...' : line;
};
/* What changed: the first points under "What is new", or else the page's own title. */
export function notesOf(body) {
  const text = String(body ?? '').replace(/\r/g, ''), part = /^##\s+what(?:'s| is) new\s*\n([^]*?)(?=^##\s|(?![^]))/im.exec(text)?.[1];
  const points = (part?.match(/^[-*] .+(?:\n {2,}\S.*)*/gm) ?? []).map((one) => plain(one.slice(2))).filter(Boolean).slice(0, NOTES);
  const title = plain(/^#\s+AskerDo [\d.]+:\s*(.+)$/m.exec(text)?.[1] ?? '');
  return points.length ? points : title ? [title[0].toUpperCase() + title.slice(1)] : [];
}

/* GitHub's answer as AskerDo keeps it, or null when it is no AskerDo version. */
export function releaseOf(answer, { from = PAGES + 'download/', platform = process.platform, chip = chipHere() } = {}) {
  const version = /^v(\d{1,4}\.\d{1,4}\.\d{1,4})$/.exec(answer?.tag_name ?? '')?.[1];
  if (!version || answer.draft || answer.prerelease) return null;
  const end = platform === 'darwin' ? '-mac-' + chip + '.zip' : '.exe';
  const file = (Array.isArray(answer.assets) ? answer.assets : []).filter((a) => /^[\w.-]+$/.test(a?.name) && a.name.startsWith('AskerDo-for-T3-' + version + '-') && a.name.endsWith(end))
    .map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size, sha256: /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? '')?.[1] }))
    .find((a) => a.sha256 && Number.isSafeInteger(a.size) && a.size > 0 && String(a.url).startsWith(from));
  return { version, notes: notesOf(answer.body), page: PAGES + 'tag/v' + version, ...(file && { file }) };
}

/* Asks GitHub and keeps the answer. One that does not come changes nothing and is asked for again in an hour. */
export async function lookForRelease(local, env = process.env, now = Date.now()) {
  const from = places(env), file = releaseFile(local);
  const get = (url) => fetch(url, { headers: { 'User-Agent': 'AskerDo', Accept: 'application/json' }, signal: AbortSignal.timeout(20000), cache: 'no-store' });
  try {
    const said = await get(from.latest);
    if (!said.ok) throw new Error('GitHub answered ' + said.status);
    const found = releaseOf(await said.json(), { from: from.files });
    if (!found) throw new Error('no AskerDo version');
    const code = await get(from.needs('v' + found.version));
    if (!code.ok && code.status !== 404) throw new Error('GitHub answered ' + code.status);
    const needs = code.ok ? (await code.json()).board : undefined;
    writeAtomic(file, JSON.stringify({ at: now, again: now + SELDOM, ...found, needs: typeof needs === 'string' ? needs : found.version }));
    return true;
  } catch {
    try { writeAtomic(file, JSON.stringify({ ...read(file), again: now + HOUR })); } catch { /* the next look */ }
    return false;
  }
}
const due = (was, now) => !(was?.again > now && was.again <= now + SELDOM);

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/* The update at work, or how the last one failed. It says it is at work every few seconds, so one that fell silent was cut off. */
export function updateOf(local, now = Date.now()) {
  const was = read(updateFile(local));
  if (was?.state !== 'working') return was;
  const cut = !alive(was.pid) || now - was.at > (was.step === 'start' ? MINUTE / 2 : 5 * MINUTE);
  return cut ? { ...was, state: 'failed', says: 'The update stopped before it was done. The version you had still works.' } : was;
}

/* The version of AskerDo installed in T3, and one the user went back from, which is not offered again. */
export function installedHere(local) {
  const { current, previous, hold } = read(join(packageHome(local), 'state.json')) ?? {};
  return current?.version ? { id: current.id, version: current.version, ...(hold && previous?.version && { left: previous.version }) } : null;
}
export function newerRelease(local) {
  const now = installedHere(local), found = read(releaseFile(local));
  return now && found?.file && versionBehind(now.version, found.version) && !(now.left && !versionBehind(now.left, found.version)) ? found : null;
}

/* A development checkout is its owner's to update. `dir` is the copy that runs the local server. */
export const ownedHere = (env = process.env, dir = pluginRoot) => existsSync(join(dir, '.git')) || !!pluginHere(env)?.checkout;

/* A board elsewhere that needs an update before this PC: { at, runs, needs }, null for none, undefined when it does not answer. */
export async function boardFirst(root, needs, env = process.env, health = boardHealth) {
  const url = boardUrl(env);
  if (!/^https?:/i.test(url || '') || hostedHere(root, url)) return null;
  const said = await health(url, 5000), at = new URL(url).host;
  return !said ? undefined : versionBehind(said.version, needs) ? { at, runs: said.version, needs } : null;
}

const setup = (local, id) => join(packageHome(local), 'versions', id, 'integration', 't3', 'install', 'setup.mjs');
const can = (local, id) => existsSync(join(setup(local, id), '..', 'newest.mjs'));

/* For the local server: `here()` is what T3's window on this PC says, `press(version)` starts the update once. */
export function newReleases(root, env = process.env, { health = boardHealth, owned = () => ownedHere(env) } = {}) {
  const local = reached(root, env), on = () => pcConfig(env).t3NewVersion === 'on';
  let board = null, own = false, asked = 0;
  const now = () => (local ? installedHere(local) : null);
  async function look() {
    const at = now(), was = at && updateOf(local);
    /* the user put that version in by hand after a failure */
    if (was?.state === 'failed' && !versionBehind(at.version, was.version)) updateDone(local);
    if (!at || !on() || !can(local, at.id)) return;
    if (due(read(releaseFile(local)), Date.now())) await lookForRelease(local, env);
    const found = newerRelease(local);
    if (!found) return;
    own = owned();
    board = await boardFirst(root, found.needs, env, health).catch(() => undefined);
    asked = Date.now();
  }
  function here() {
    const at = now();
    if (!at) return undefined;
    const was = updateOf(local), found = newerRelease(local);
    if (was?.state === 'working') return { version: was.version, state: 'working', step: was.step, ...(was.total && { had: was.had, total: was.total }) };
    /* until the first look since this server started, who updates it and what the board runs are not known */
    if (!found || !on() || !asked) return undefined;
    const { version, notes, page } = found, say = { version, notes, page };
    if (own) return { ...say, state: 'owner' };
    if (board) return { ...say, state: 'board', board };
    return was?.state === 'failed' && was.version === version ? { ...say, state: 'failed', says: was.says, at: was.at } : { ...say, state: 'available' };
  }
  function press(version) {
    const at = here();
    if (!['available', 'failed'].includes(at?.state) || at.version !== version) return;
    const file = updateFile(local), claim = { version, state: 'working', step: 'start', pid: process.pid, at: Date.now(), again: at.state === 'failed' };
    /* one that ended after another press speaks for its own press alone */
    const mine = () => { const is = read(file); return is?.step === 'start' && is.at === claim.at; };
    const fail = (why) => { if (mine()) writeAtomic(file, JSON.stringify({ ...claim, state: 'failed', says: 'The update could not start on this ' + sys.pc + '. ' + why })); };
    writeAtomic(file, JSON.stringify(claim));
    let log;
    try {
      const base = packageHome(local);
      mkdirSync(base, { recursive: true });
      log = openSync(join(base, 'update.log'), 'w');
      /* detached: this server may be stopped and replaced on the way */
      const child = spawn(packageNode(local), [setup(local, now().id), 'newest'], { cwd: local, env, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
      child.on('error', (e) => fail(e.message)).on('exit', () => fail('')).unref();
    } catch (e) { fail(e.message); } finally { if (log !== undefined) closeSync(log); }
  }
  if (!local) return { here, press, look, stop() {} };
  let looking = false;
  const step = () => { if (looking) return; looking = true; void look().catch(() => {}).finally(() => { looking = false; }); };
  const first = setTimeout(step, 5000), timer = setInterval(step, MINUTE);
  first.unref();
  timer.unref();
  return { here, press, look, stop() { clearTimeout(first); clearInterval(timer); } };
}

/* An update that is in leaves nothing behind. */
export function updateDone(local) {
  rmSync(updateFile(local), { force: true });
  rmSync(releaseFolder(local), { recursive: true, force: true, maxRetries: 6, retryDelay: 300 });
}
