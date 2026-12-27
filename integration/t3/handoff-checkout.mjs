import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pickupEdits, readKept } from '../../lib/kept-handoff.mjs';
import { checkPlace, checkSnapshotAsync } from '../../lib/loose-files.mjs';
import { sameHandoffPath } from './identity.mjs';
import { promisify } from 'node:util';
import { normDir, repoOf } from '../../lib/project-id.mjs';

const run = promisify(execFile);
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));

const nameOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const some = rows => rows.slice(0, 5).join(', ') + (rows.length > 5 ? ' and ' + (rows.length - 5) + ' more' : '');

// Each entry's project: the remote saved with it, else the one the sending PC's own map gives that exact folder.
function projectsOf(h, verify, board) {
  const map = (Array.isArray(board?.maps) && board.maps.find(row => nameOf(row?.pc) === nameOf(h.pc))?.map) || {};
  return verify.map(entry => {
    const known = entry.remote ? [entry.remote] : Object.keys(map).filter(key => normDir(map[key]) === normDir(entry.path));
    return known.length === 1 ? known[0] : undefined;
  });
}

// Meets a handoff in this chat's folder: which of its folders this one stands for, and in one line what differs
// and where it is. Only a folder known to hold another project stops a pickup.
export async function pickupHere(h, { repo, path = repo?.path }, { directory, pcMap }) {
  const verify = (Array.isArray(h.verify) ? h.verify : []).filter(entry => typeof entry?.path === 'string');
  if (!verify.length) return { differs:'' };
  const kept = readKept(directory, h.id, h.key);
  let board;
  const boardMap = async () => (board ??= await pcMap().catch(() => ({})));
  // The same path on another PC can hold another project.
  const mine = verify.filter(entry => kept || !entry.remote || !repo?.remote || entry.remote === repo.remote);
  let entry = mine.find(e => sameHandoffPath(path, checkPlace(e))) ?? mine.find(e => sameHandoffPath(path, e.path));
  let known = !!entry;
  if (!entry) {
    const projects = projectsOf(h, verify, verify.every(e => e.remote) ? undefined : await boardMap());
    const same = verify.filter((_, i) => repo?.remote && projects[i] === repo.remote);
    if (!same.length && repo?.remote && projects.every(Boolean)) return { stop:{ message:'Checkout changed',
      advice:'Pickup stopped. This folder holds a different project from the handoff. Open a thread in the handoff project.' } };
    known = same.length > 0;
    const rows = known ? same : verify;
    entry = rows.find(e => e.branch === repo?.branch) ?? rows[0];
  }
  const where = e => checkPlace(e) + (h.pc ? ' on ' + h.pc : '');
  const rows = entry.ok === false && entry.problems?.length ? ['when it was written, ' + entry.problems.join(', ')] : [];
  // An older record under the same label says nothing about this handoff's edits.
  const saved = kept?.repos.find(row => sameHandoffPath(row.path, entry.path) && row.editSnapshot === entry.editSnapshot);
  if (!repo) rows.push('Git could not read a branch and commit in this folder, so nothing was compared');
  else if (saved?.snapshot) {
    // The shell's resume makes the same comparison.
    const { problems, newFiles } = await checkSnapshotAsync({ ...saved, path, worktree:undefined });
    const gone = pickupEdits(saved).loose.filter(name => !existsSync(join(path, name)));
    rows.push(...problems, ...newFiles.length ? ['new files here: ' + some(newFiles.map(file => file.path))] : [],
      ...gone.length ? ['new files the handoff counted that are not here: ' + some(gone)] : []);
  } else {
    if (entry.branch && repo.branch !== entry.branch) rows.push('this folder is on branch ' + repo.branch + ', the handoff on ' + entry.branch);
    if (entry.commit && repo.commit !== entry.commit) rows.push('this folder is at commit ' + repo.commit.slice(0, 12) + ', the handoff at ' + entry.commit.slice(0, 12) +
      (await hasCommit(path, entry.commit) ? '' : ', which is not in this folder yet: push it from there, then fetch it here'));
    if (entry.editSnapshot) rows.push('its uncommitted changes are only in ' + where(entry));
    if (!repo.ok) rows.push('changes here that are not in the handoff: ' + some(await changedFiles(path)));
  }
  const left = verify.filter(e => e !== entry && e.editSnapshot);
  if (left.length) rows.push('more uncommitted changes are in ' + left.map(where).join(', '));
  // Another PC keeps a project where it likes, so there the folder alone says nothing.
  if (!sameHandoffPath(path, checkPlace(entry)) && (!known || rows.length || kept || nameOf((await boardMap()).pc) === nameOf(h.pc)))
    rows.unshift('the work was in ' + where(entry) + ', and this thread is in ' + path +
      (known ? '' : ', which AskerDo could not confirm holds the same project'));
  return { differs:rows.length ? 'What differs from the handoff: ' + rows.join('; ') + '.' : '', checkedEdits:entry.editSnapshot ?? left[0]?.editSnapshot };
}

// Advice only, so a partial clone never fetches the object to give it.
const hasCommit = (cwd, sha) => run('git', ['--no-optional-locks', 'cat-file', '-e', sha + '^{commit}'],
  { cwd, env:{ ...cleanEnv(), GIT_NO_LAZY_FETCH:'1' }, signal:AbortSignal.timeout(10000), windowsHide:true }).then(() => true, () => false);

// Read the branch and object id together with the worktree state. A caller's
// Git environment must not redirect the read to a different worktree or index.
// The names git lists as changed.
export async function changedFiles(cwd) {
  const { stdout } = await run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=normal'],
    { cwd, env: cleanEnv(), signal: AbortSignal.timeout(10000), windowsHide: true, maxBuffer: 1024 * 1024 }).catch(() => ({ stdout: '' }));
  return stdout.split('\0').filter(Boolean).map(row => row.slice(3));
}

export async function inspectCheckout({ cwd }, git = 'git') {
  const unknown = { path: cwd, fresh: false, verified: false, clean: false };
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) return unknown;
  const env = cleanEnv();
  try {
    const signal = AbortSignal.timeout(10000);
    const read = async args => {
      const { stdout, stderr } = await run(git, ['--no-optional-locks', '-c', 'core.fsmonitor=false',
        '-c', 'core.untrackedCache=false', ...args],
      { cwd, env, signal, windowsHide: true, maxBuffer: 1024 * 1024 });
      if (stderr) throw new Error('Git read failed');
      return stdout;
    };
    const stdout = await read(['status', '--branch', '--porcelain=v2', '-z',
      '--no-ahead-behind', '--untracked-files=normal', '--ignore-submodules=none']);
    if (!stdout.endsWith('\0')) return unknown;
    const records = stdout.slice(0, -1).split('\0');
    const commit = /^# branch\.oid ([a-f0-9]{40}|[a-f0-9]{64})$/.exec(records[0])?.[1];
    const branch = /^# branch\.head (.+)$/.exec(records[1])?.[1];
    if (!commit || !branch || branch === '(detached)' || branch.includes('\ufffd')) return unknown;
    const changes = records.slice(2).filter(line => !line.startsWith('# branch.'));
    const clean = changes.length === 0;
    // The project's name on every PC, so a handoff written here can be matched in another folder.
    const remote = repoOf(cwd);
    const repo = { path: cwd, ...(remote && { remote }), branch, commit, ok: clean };
    return { path: cwd, fresh: true, verified: clean, clean, repo };
  } catch {
    // Git diagnostics may name private files. An incomplete read cannot
    // establish that the recipient would get the same clean tree.
    return unknown;
  }
}
