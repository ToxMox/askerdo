/* Loose files and the gentler repo check, this PC's half: a track
 * handoff's snapshot and stop rules, dispositions kept in the data dir and
 * printed, the kept line a kickoff prints, and the merged agent worktrees a write removes. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fixtureCopy, tempDir } from './helpers/sandbox.mjs';

process.removeAllListeners('warning');
process.env.ASKERDO_SANDBOX_HOME = tempDir('askerdo-loose-');
const lf = await import('../lib/loose-files.mjs');
const pc = await import('../lib/tracks-session.mjs');

const FIXED = new Date(2026, 9, 19, 10, 0, 0);
const atDay = (days, minutes = 0) => new Date(FIXED.getTime() + days * 86400000 + minutes * 60000);
const dayOf = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

function repo() {
  /* built once per file and copied */
  const dir = fixtureCopy('askerdo-loose-repo-', '', (d) => {
    const g = (...args) => execFileSync('git', ['-C', d, ...args], { encoding: 'utf8' }).trim();
    g('init', '-q', '-b', 'main');
    g('config', 'user.email', 't@example.com');
    g('config', 'user.name', 't');
    g('config', 'commit.gpgsign', 'false');
    g('config', 'core.autocrlf', 'false');
    writeFileSync(join(d, 'a.txt'), 'a\n');
    writeFileSync(join(d, 'b.txt'), 'b\n');
    g('add', 'a.txt', 'b.txt');
    g('commit', '-q', '-m', 'one');
  });
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  return { dir: dir.replace(/\\/g, '/'), git, put: (p, t) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), t); } };
}

/* What a track handoff does on this PC (tracks-session writeTrackHandoff), less the board's handoff record. */
async function handOff(dir, path, files, at, worktrees) {
  const p = pc.validateHandoffPayload({ focus: 'Go on.', state: 'Work.', verifyFirst: [{ path, ...(files ? { files } : {}), ...(worktrees ? { worktrees } : {}) }] });
  const v = await pc.runVerifyFirst(p.verifyFirst, { dir, now: at });
  lf.storeHandoffFiles(dir, v.entries, 'handoff-key', dayOf(at));
  return v;
}

test('the snapshot: a dirty file left as it was passes, new commits on top pass, and each stop rule stops', async () => {
  const rp = repo();
  rp.put('a.txt', 'work in progress\n');
  const snap = await lf.snapshotRepoAsync(rp.dir);
  assert.equal(snap.commit, rp.git('rev-parse', 'HEAD'));
  assert.deepEqual(Object.keys(snap.dirty), ['a.txt'], 'nobody typed expectedDirty: the snapshot took it');
  const problems = async (over = {}) => (await lf.checkSnapshotAsync({ path: rp.dir, branch: 'main', snapshot: snap, ...over })).problems;
  assert.deepEqual(await problems(), []);
  assert.ok((await problems({ worktree: rp.dir + '/no-such-tree' })).some((p) => p.includes('no-such-tree')), 'a missing worktree stops the leg');
  rp.git('add', 'a.txt');
  rp.git('commit', '-q', '-m', 'two');
  assert.deepEqual(await problems(), [], 'the dirty file committed as it was, on top of the snapshot');
  rp.put('a.txt', 'changed again\n');
  assert.match((await problems()).join('; '), /changed.*a\.txt/);
  rp.git('checkout', '-q', '--', 'a.txt');
  rp.put('b.txt', 'b moved\n');
  assert.match((await problems()).join('; '), /changed.*b\.txt/, 'a file clean at the snapshot is compared with the snapshot commit');
  rp.git('checkout', '-q', '--', 'b.txt');
  rp.git('reset', '-q', '--hard', 'HEAD~1');
  rp.git('commit', '-q', '--amend', '-m', 'one, rewritten');
  const gone = await problems();
  assert.ok(gone[0].includes(snap.commit.slice(0, 12)), gone[0]);
  assert.match(gone[1], /a\.txt/, 'the reset also threw the dirty work away');
  /* a build whose branch lives in a worktree is checked there while the main checkout stays on its own branch */
  const tree = join(tempDir('askerdo-loose-'), 'build').replace(/[\\]/g, '/');
  rp.git('worktree', 'add', '-q', tree, '-b', 'build');
  const [e] = (await pc.runVerifyFirst(pc.validateHandoffPayload({ focus: 'f', state: 's', verifyFirst: [{ path: rp.dir, branch: 'build', worktree: tree }] }).verifyFirst, {})).entries;
  assert.equal(e.commit, rp.git('rev-parse', 'build'));
  assert.deepEqual((await lf.checkSnapshotAsync(e)).problems, []);
});

test('the worktrees and merged branches are grouped and named at the write; the write removes only merged, clean agent ones', async () => {
  const dir = tempDir('askerdo-loose-');
  const rp = repo();
  const wt = (name) => rp.dir + '/.claude/worktrees/' + name;
  const inWt = (name, ...args) => execFileSync('git', ['-C', wt(name), ...args], { encoding: 'utf8' });
  for (const name of ['done', 'ahead', 'notes', 'running']) rp.git('worktree', 'add', '-q', wt(name), '-b', (name === 'done' ? 'worktree-agent-' : 'w-') + name);
  writeFileSync(join(wt('done'), 'c.txt'), 'c\n');
  inWt('done', 'add', 'c.txt');
  inWt('done', 'commit', '-q', '-m', 'done work');
  rp.git('merge', '-q', '--ff-only', 'worktree-agent-done');
  writeFileSync(join(wt('ahead'), 'd.txt'), 'd\n');
  inWt('ahead', 'add', 'd.txt');
  inWt('ahead', 'commit', '-q', '-m', 'unmerged work');
  writeFileSync(join(wt('notes'), 'notes.md'), 'n\n');
  rp.git('worktree', 'lock', wt('running'), '--reason', 'an agent runs here');
  rp.git('branch', 'old-lane');
  rp.put('stray.log', 'stray');
  const w = await handOff(dir, rp.dir, [{ path: 'stray.log', disposition: 'delete' }], new Date());
  const e = w.entries[0];
  const s = e.snapshot.worktrees;
  assert.deepEqual(s.merged.map((m) => m.path), ['.claude/worktrees/done']);
  assert.deepEqual(s.holding.map((h) => [h.path, h.ahead || 0, h.untracked]), [['.claude/worktrees/ahead', 1, 0], ['.claude/worktrees/notes', 0, 1]]);
  assert.deepEqual(s.branches, ['old-lane'], 'the checkout\'s branch and those checked out in a worktree are not in it');
  assert.equal(s.left.locked, 1, 'a locked worktree is never proposed');
  assert.deepEqual(e.files.map((f) => f.path), ['stray.log'], 'a worktree inside the checkout is no loose file');
  assert.deepEqual(e.worktrees.map((d) => [d.group || d.path, d.disposition]), [
    ['merged', 'remove'], ['.claude/worktrees/ahead', 'undecided'], ['.claude/worktrees/notes', 'undecided'], ['branches', 'remove'],
  ]);
  const day = dayOf(new Date());
  const lines = w.worktreeLines.join('\n');
  for (const p of ['done', 'ahead', 'notes']) assert.ok(lines.includes('.claude/worktrees/' + p), p);
  assert.ok(lines.includes('old-lane') && !lines.includes('running'));
  assert.match(lines, /ahead \([^)]*due\)[\s\S]*notes \([^)]*due\)/, 'each worktree holding work is named at the write, for its reply to ask');
  assert.deepEqual(lf.keptKickoff(w.entries, day), [], 'nothing kept, so the resume says nothing');
  /* the merged, clean agent worktree goes with its branch, and a merged agent branch; unmerged, dirty and locked ones stay */
  rp.git('branch', 'worktree-agent-old');
  const plan = await lf.agentRemovals(rp.dir);
  assert.deepEqual([plan.trees.map((t) => t.path), plan.branches], [['.claude/worktrees/done'], ['worktree-agent-old']]);
  /* the snapshot leaves out what the write removes after the board write */
  const skipped = (await lf.snapshotRepoAsync(rp.dir, { skip: plan })).worktrees;
  assert.deepEqual([skipped.merged, skipped.branches], [[], ['old-lane']]);
  /* past its start time nothing is removed and each is left for the next write; then the removal runs */
  const late = await lf.removeAgentPlans([plan], { startBy: Date.now() - 1 });
  assert.deepEqual(late.map((x) => [x.path || x.branch, x.left || 'removed']), [['.claude/worktrees/done', 'next'], ['worktree-agent-old', 'removed']]);
  assert.match((await import('../lib/mod-core.mjs')).removedLine(late), /Left for the next handoff write to remove[^:]*: \.claude\/worktrees\/done/);
  /* a merged, clean worktree no agent made (a session's merge worktree) is not the write's to remove */
  rp.git('worktree', 'add', '-q', wt('merge'), '-b', 'keep-merge');
  const rm = await lf.removeAgentPlans([await lf.agentRemovals(rp.dir)]);
  assert.deepEqual(rm.map(({ repo, ...x }) => x), [{ path: '.claude/worktrees/done', branch: 'worktree-agent-done' }]);
  assert.deepEqual(['done', 'ahead', 'notes', 'running', 'merge'].map((n) => existsSync(wt(n))), [false, true, true, true, true]);
  assert.ok(rp.git('branch', '--list', 'old-lane'), 'a branch no agent made stays for the ask');
});

test('dispositions: the payload\'s are kept here, a file left out is undecided with what was seen, and the kickoff names only what is kept, asking nothing', async () => {
  const dir = tempDir('askerdo-loose-');
  const rp = repo();
  rp.put('notes.md', 'first line\nsecond line\n');
  rp.put('run.log', 'x\n');
  rp.put('scratch/a.txt', 'a\n');
  rp.put('new.mjs', 'export {};\n');
  rp.put('mystery.bin', 'abc');
  const w = await handOff(dir, rp.dir, [
    { path: 'notes.md', disposition: 'keep', reason: 'the user reads it Monday' },
    { path: 'scratch', disposition: 'delete' },
    { path: 'new.mjs', disposition: 'commit' },
    { path: 'gone.txt', disposition: 'ignore' },
  ], atDay(0));
  const files = w.entries[0].files;
  assert.deepEqual(files.map((f) => [f.path, f.disposition]), [
    ['mystery.bin', 'undecided'], ['new.mjs', 'commit'], ['notes.md', 'keep'], ['run.log', 'undecided'], ['scratch/', 'delete'],
  ]);
  assert.equal(files.find((f) => f.path === 'notes.md').review, '2026-10-26', 'a kept file is reviewed in 7 days by default');
  const log = files.find((f) => f.path === 'run.log');
  assert.equal(log.suggest, 'delete');
  assert.match(log.note, /^run\.log: 2 bytes, .*"x"$/);
  assert.deepEqual(w.undecided.map((u) => u.path), ['mystery.bin', 'run.log'], 'the write names what it left undecided');
  assert.deepEqual(w.unmatched, [rp.dir + ': gone.txt']);
  assert.equal(w.due.find((f) => f.path === 'scratch/').count, '1', 'a proposed delete carries the count it removes');
  /* a resume asks nothing; its one line names what is kept and why */
  const lines = lf.keptKickoff(w.entries, '2026-10-19');
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes('notes.md (the user reads it Monday)') && !/mystery|new\.mjs|ask tool/.test(lines[0]));
  const kept = lf.readKept(dir, rp.dir);
  assert.deepEqual(kept.map((k) => [k.path, k.disposition, k.review]), [
    ['mystery.bin', 'undecided', '2026-10-26'], ['new.mjs', 'commit', '2026-10-19'], ['notes.md', 'keep', '2026-10-26'],
    ['run.log', 'undecided', '2026-10-26'], ['scratch/', 'delete', '2026-10-19'],
  ]);
  assert.equal(kept[2].reason, 'the user reads it Monday');
  assert.equal(kept[4].suggest, 'delete');
});
