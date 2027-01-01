// The builder on GitHub (docs/t3/builder.md): the steps of .github/workflows/t3-windows.yml around the build itself.
// The windows are the files of one release, since a PC reads them from any web folder. T3's packages never run beside the
// key or the right to write: `look` and `offer` run only what is in this folder, and the build is a job of its own.
// node github.mjs look | offer <folder with window.tgz and result.json>
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { RELEASES, nextWindow, notMade, olderT3, recentT3 } from './builder.mjs';
import { ADDRESS, WINDOWS, publicOf, sha256, signed, windowName } from './window.mjs';

const { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token, GITHUB_API_URL: api = 'https://api.github.com' } = process.env;
export const TAG = 't3-windows', FIRST = [0, 10, 1], BEFORE = 12, KEPT = 14 * 86400000;
const ABOUT = 'AskerDo\'s window for each new T3 Code Nightly, made and signed by [this repository\'s workflow](https://github.com/' + repo + '/actions/workflows/t3-windows.yml). '
  + 'AskerDo takes the right one by itself after T3 updates, so there is nothing to download here. To install AskerDo, take the [latest release](https://github.com/' + repo + '/releases/latest).';

// GitHub fails for a moment now and then. That passes by itself, so it is no reason to end a run red.
export async function patiently(work, pause = 5000) {
  for (let tries = 1; ; tries++) {
    try { return await work(); } catch (error) {
      if (tries === 4 || error.passing === false) throw error;
      console.log('Again, because ' + error.message);
      await wait(pause * tries);
    }
  }
}
// What makes something new is asked once here, since a second one could follow the first. `put` tries that again itself.
const ask = (path, how = {}) => how.method === 'POST' ? once(path, how) : patiently(() => once(path, how));
async function once(path, { method = 'GET', body, type = 'application/json', accept = 'application/vnd.github+json', missing = false } = {}) {
  const answer = await fetch(path.startsWith('https:') ? path : api + '/repos/' + repo + path, { method, body, signal: AbortSignal.timeout(600000), ...(body && { duplex: 'half' }),
    headers: { accept, authorization: 'Bearer ' + token, 'user-agent': 'window-builder', ...(body && { 'content-type': type }) } });
  if (missing && answer.status === 404) return null;
  if (!answer.ok) throw Object.assign(new Error(method + ' ' + path.split('?')[0] + ': GitHub answered ' + answer.status), { passing: answer.status >= 500 || answer.status === 429 });
  return answer;
}
const json = async (...args) => (await ask(...args))?.json();

// The commits of the newest three AskerDo releases that can take a window, the newest first.
export function releasesOf(tags) {
  const parts = name => /^v(\d+)\.(\d+)\.(\d+)$/.exec(name)?.slice(1).map(Number), order = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  return tags.map(one => ({ ...one, at: parts(one.name) })).filter(one => one.at && order(one.at, FIRST) >= 0).sort((a, b) => order(b.at, a.at)).slice(0, 3).map(one => one.commit);
}
function tagged() {
  const said = spawnSync('git', ['for-each-ref', 'refs/tags/v*', '--format=%(refname:short) %(objectname) %(*objectname)'], { encoding: 'utf8' });
  if (said.status !== 0) throw new Error('The tags could not be read: ' + said.stderr);
  // A tag with a message is an object of its own, and then the commit comes last.
  return said.stdout.trim().split('\n').filter(Boolean).map(line => { const [name, own, commit] = line.trim().split(' '); return { name, commit: commit ?? own }; });
}

// Every file of a release, since GitHub hands out 100 at a time.
export async function filesOf(read, id) {
  for (let files = [], page = 1; ; page++) {
    const more = await read('/releases/' + id + '/assets?per_page=100&page=' + page);
    files = [...files, ...more];
    if (more.length < 100) return files;
  }
}
// The files of windows older than two weeks. Those for the T3 versions of now stay, since the job would only make them again.
export function outdated(files, t3s, now = Date.now()) {
  const old = new Set(files.filter(one => /^window-.+\.json$/.test(one.name) && !t3s.some(t3 => one.name.endsWith('-' + t3 + '.json')) && now - Date.parse(one.created_at) > KEPT).map(one => one.name.slice(0, -5)));
  return files.filter(one => old.has(one.name.replace(/\.(json|tgz)$/, '')));
}

async function folder() {
  const release = await json('/releases/tags/' + TAG, { missing: true })
    ?? await json('/releases', { method: 'POST', body: JSON.stringify({ tag_name: TAG, target_commitish: process.env.GITHUB_SHA, name: 'T3 windows', body: ABOUT, prerelease: true, make_latest: 'false' }) });
  const files = await filesOf(json, release.id);
  const state = files.find(one => one.name === 'builder.json');
  return { files, state: state ? await json(state.url, { accept: 'application/octet-stream' }) : { failed: [] },
    drop: one => ask('/releases/assets/' + one.id, { method: 'DELETE', missing: true }),
    // Under another name first, so the one it replaces is away for a moment only.
    async put(name, body, type) {
      let left = files;
      const made = await patiently(async () => {
        // An upload that broke off can leave its file behind, and then the name is taken.
        for (const one of (left ?? await filesOf(json, release.id)).filter(one => one.name === 'new-' + name)) await this.drop(one);
        left = null;
        return json(release.upload_url.replace(/\{.*$/, '') + '?name=new-' + name, { method: 'POST', body, type });
      });
      for (const one of files.filter(one => one.name === name)) await this.drop(one);
      await ask('/releases/assets/' + made.id, { method: 'PATCH', body: JSON.stringify({ name }) });
    },
    async tell(more) { await this.put('builder.json', JSON.stringify({ ...this.state, looked: Date.now(), ...more }), 'application/json'); } };
}
const windows = files => files.filter(one => /^window-.+\.json$/.test(one.name)).map(one => one.name.slice(0, -5));

async function look() {
  // GitHub stops a schedule 60 days after the last change to the repository. This counts as asking for it again.
  await ask('/actions/workflows/t3-windows.yml/enable', { method: 'PUT' }).catch(error => console.log('::warning::' + error.message));
  const t3s = recentT3(await json(RELEASES), BEFORE), at = await folder(), wanted = process.env.WANTED?.trim(), serves = releasesOf(tagged()), made = windows(at.files);
  const next = nextWindow({ commits: wanted ? [wanted] : serves, t3s, made, failed: wanted ? [] : at.state.failed ?? [] });
  console.log(next ? 'To make: ' + windowName(next.commit, next.t3) : 'Nothing to make for T3 ' + t3s.join(', '));
  if (!next) return;
  // What failed for a T3 that is no longer made says nothing any more.
  await at.tell({ newest: t3s[0], older: olderT3(t3s, made), serves, failed: (at.state.failed ?? []).filter(one => t3s.includes(one.t3)), making: { ...next, since: Date.now() } });
  appendFileSync(process.env.GITHUB_OUTPUT, 'commit=' + next.commit + '\nt3=' + next.t3 + '\n');
}

// Whether a window that was not made ends the job red, which GitHub mails to the owner. T3 changes four times a day and each
// time three releases can fail for one reason, so only the newest release on the newest T3 does, once until that is made again.
export const tells = ({ serves, told, newest }, { commit, t3 }) => (serves?.[0] ?? commit) === commit && (newest ?? t3) === t3 && told !== commit;

async function offer(made) {
  const { COMMIT: commit, T3: t3, WINDOW_KEY: pem } = process.env, name = windowName(commit, t3), at = await folder(), file = join(made, 'window.tgz');
  const result = (() => { try { return JSON.parse(readFileSync(join(made, 'result.json'), 'utf8')); } catch { return {}; } })();
  const before = at.state.failed?.find(one => one.commit === commit && one.t3 === t3), others = (at.state.failed ?? []).filter(one => one !== before), { newest = t3, older = [] } = at.state;
  // PCs refuse what any other key signs, so a run with one must not end well.
  const right = (() => { try { return publicOf(pem) === ADDRESS.exec(WINDOWS)[2]; } catch { return false; } })();
  if (!right || !result.selected || !existsSync(file)) {
    const one = notMade(before, { commit, t3 }, right ? result : {}, right ? 'The build ended early.' : 'The secret T3_WINDOW_KEY does not belong to the key in window.mjs.');
    const red = !right || tells(at.state, one);
    await at.tell({ making: null, failed: [...others, one], ...(red && right && { told: commit }) });
    if (red) throw new Error('Not made: ' + one.text);
    return console.log('::warning::Not made: ' + one.text.replace(/\s+/g, ' '));
  }
  const { selected, entry } = result, facts = { commit, t3, selected, entry, file: name + '.tgz', size: statSync(file).size, sha256: await sha256(file), made: new Date().toISOString() };
  // What a PC reads first comes last.
  await at.put(name + '.tgz', readFileSync(file), 'application/gzip');
  await at.put(name + '.json', signed(facts, pem), 'application/json');
  await at.tell({ making: null, failed: others, key: publicOf(pem), ...(at.state.told === commit && t3 === newest && { told: null }) });
  for (const one of outdated(at.files, [newest, ...older])) await at.drop(one);
  console.log('Offered ' + name + ', ' + Math.round(facts.size / 1e6) + ' MB');
}

if (import.meta.main) await (process.argv[2] === 'offer' ? offer(process.argv[3]) : look());
