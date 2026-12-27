/* what a T3 chat's project tools need to know about the folder they run in: its project,
   whether the board knows it, whether the user left it out, and the reply settings as they are now. */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { dataDir, loadConfig } from './node-helpers.mjs';
import { checkoutOf, checkoutOfLater, holdsProject, inProjects, normDir, repoOf, sharedName, shortName } from './project-id.mjs';
import { readBody, send } from './local-route.mjs';
import { writeAtomic } from './store-io.mjs';
import { wordsFor } from '../integration/t3/system-words.mjs';

const sys = wordsFor(process.platform);

const WAIT_MS = 2500;
const list = (v) => (Array.isArray(v) ? v : []);

const leftOutFile = (env) => {
  const dir = dataDir(env);
  return dir ? join(dir, 'local', 'left-out.json') : null;
};

/* shared project name to its folder on this PC; a file that does not parse throws, so nobody writes over it */
export function readLeftOut(env = process.env) {
  const file = leftOutFile(env);
  let text;
  try { text = file && readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (!text) return {};
  const map = JSON.parse(text);
  if (!map || typeof map !== 'object' || Array.isArray(map)) throw new Error('Cannot read ' + file);
  return map;
}

/* A Claude chat in T3 in a project left out. Claude anywhere else follows the plugin's own switch. */
export function outOfT3(dir, env = process.env) {
  if (!env.T3CODE_THREAD_ID || !dir) return false;
  try { return holdsProject(readLeftOut(env), dir); } catch { return false; }
}

export function setLeftOut(folder, out, env = process.env) {
  const file = leftOutFile(env);
  if (!file) throw new Error('This ' + sys.pc + ' has no AskerDo data folder.');
  const map = readLeftOut(env);
  const name = sharedName(folder), main = normDir(checkoutOf(folder));
  const had = Object.keys(map).filter((k) => k === name || normDir(map[k]) === main);
  if (out ? had.includes(name) : !had.length) return false;
  for (const k of had) delete map[k];
  if (out) map[name] = checkoutOf(folder);
  mkdirSync(dirname(file), { recursive: true });
  writeAtomic(file, JSON.stringify(map, null, 2) + '\n');
  return true;
}

/* `call(verb, input)` reads the board; null when this PC has none. Nothing here writes. */
export async function projectState({ cwd, call, env = process.env }) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw Object.assign(new Error('cwd must be an absolute path'), { status: 400 });
  const folder = await checkoutOfLater(cwd), repo = repoOf(cwd), dir = normDir(folder);
  const project = repo || dir;
  let left = {};
  try { left = readLeftOut(env); } catch { /* an unreadable list leaves nothing out */ }
  const state = { project, name: shortName(project), folder,
    leftOut: inProjects(left, project, folder) };
  /* never an import of integration code at the local server's start */
  const { portableStyle } = await import('../integration/t3/contract.mjs');
  const own = portableStyle(loadConfig(env) ?? {});
  if (!call) return { ...state, board: 'none', known: null, preferences: own };
  const both = Promise.all([
    call('listWork', { kind: 'workstream', all: true }),
    call('resolveSession', { cwd: folder, ...(repo && { repo }), replyPreferences: true }),
  ]);
  both.catch(() => {});
  let timer;
  try {
    const late = new Promise((_, no) => { timer = setTimeout(no, WAIT_MS, new Error('late')); });
    const [work, eff] = await Promise.race([both, late]);
    const names = new Set([project, dir]);
    return { ...state, board: 'ready',
      known: work.some((w) => [...list(w.projectRepos), ...list(w.projects).map(normDir)].some((n) => names.has(n))),
      preferences: { ...own, ...portableStyle(eff.replyPreferences) } };
  } catch { return { ...state, board: 'offline', known: null, preferences: null }; }
  finally { clearTimeout(timer); }
}

/* POST local/t3-project { cwd }: a read, answered by this PC's local server so the tools hold no token */
export async function handleT3Project(lb, req, res, timing = () => {}) {
  const t0 = performance.now();
  let status = 200;
  try {
    if (req.method !== 'POST') throw Object.assign(new Error('the project route takes POST'), { status: 405 });
    const { cwd } = await readBody(req);
    let stale = false;
    const call = lb && (async (name, input) => {
      const read = await lb.read(name, input);
      if (read.stale) stale = true;
      return read.result;
    });
    const result = await projectState({ cwd, call });
    send(res, 200, { ok: true, result: { ...result, ...(stale && { stale }) } });
  } catch (e) {
    status = Number.isInteger(e?.status) ? e.status : 500;
    if (!res.headersSent) send(res, status, { ok: false, error: String(e?.message ?? e) });
  } finally { timing('t3-project', performance.now() - t0, status); }
}
