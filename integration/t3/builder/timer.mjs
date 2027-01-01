// Starts this repository's window job on GitHub when there is a window to make (docs/t3/builder.md), since GitHub
// starts the job's own schedule hours late or not at all. It builds nothing and holds one key, which may only start jobs.
// node timer.mjs, with REPO and the key's file in KEY_FILE.
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { RELEASES, nextWindow, recentT3 } from './builder.mjs';
import { BEFORE, TAG, filesOf, releasesOf } from './github.mjs';
import { windowName } from './window.mjs';

const MINUTE = 60000, EVERY = 2 * MINUTE, JOB = '/actions/workflows/t3-windows.yml';
const say = text => console.log(new Date().toISOString().slice(0, 19) + 'Z ' + text);

async function ask(repo, key, path, body) {
  const answer = await fetch(path.startsWith('https:') ? path : 'https://api.github.com/repos/' + repo + path, { signal: AbortSignal.timeout(30000), ...(body && { method: 'POST', body: JSON.stringify(body) }),
    headers: { accept: 'application/vnd.github+json', authorization: 'Bearer ' + key, 'user-agent': 'window-timer' } });
  if (!answer.ok) throw new Error(path.replace(/^https:\/\/[^/]+/, '').split('?')[0] + ': GitHub answered ' + answer.status);
  return answer.status === 204 ? null : answer.json().catch(() => null);
}

// The window the job would make now, by the job's own rule, or null. While the job is at work there is none to start.
export async function missing(repo, key) {
  const [releases, tags, { id }, { workflow_runs: [last] }] = await Promise.all([RELEASES, '/tags?per_page=100', '/releases/tags/' + TAG, JOB + '/runs?per_page=1'].map(path => ask(repo, key, path)));
  if (last && last.status !== 'completed') return null;
  const assets = await filesOf(path => ask(repo, key, path), id);
  const state = assets.find(one => one.name === 'builder.json'), said = state && await fetch(state.browser_download_url, { signal: AbortSignal.timeout(30000) }).then(one => one.ok ? one.json() : null);
  return nextWindow({ commits: releasesOf(tags.map(one => ({ name: one.name, commit: one.commit.sha }))), t3s: recentT3(releases, BEFORE), failed: said?.failed ?? [],
    made: assets.filter(one => /^window-.+\.json$/.test(one.name)).map(one => one.name.slice(0, -5)) });
}

if (import.meta.main) {
  const repo = process.env.REPO;
  for (const end of ['SIGTERM', 'SIGINT']) process.on(end, () => process.exit(0));
  say('Watching T3 for ' + repo);
  // A job that ends without its window is started again, later each time.
  let was = '', tries = 0, again = 0, trouble = '';
  for (;;) {
    try {
      const key = readFileSync(process.env.KEY_FILE, 'utf8').trim(), next = await missing(repo, key), name = next && windowName(next.commit, next.t3);
      if (name && (name !== was || Date.now() >= again)) {
        await ask(repo, key, JOB + '/dispatches', { ref: 'main' });
        tries = name === was ? tries + 1 : 0;
        was = name;
        again = Date.now() + Math.min(240, 10 * 2 ** tries) * MINUTE;
        say('Started the job for ' + name);
      }
      if (trouble) say('It works again');
      trouble = '';
    } catch (error) {
      if (error.message !== trouble) say(trouble = error.message);
    }
    await wait(EVERY);
  }
}
