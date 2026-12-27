/* The fact gatherer on one small project and a stubbed board: folder counts and touches, the entry points and what
 * they name, cites and code readers, the board's answered question, and the bounded subject samples. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { survey } from '../skills/onboard/survey.mjs';
import { citesOfText, instructionFiles } from '../skills/onboard/instructions.mjs';
import { loadersOf, scopesOf } from '../skills/onboard/plan.mjs';
import { sharedName } from '../lib/project-id.mjs';
import { tempDir } from './helpers/sandbox.mjs';

function project(t) {
  const base = tempDir('onboard-survey-', t);
  const dir = join(base, 'proj');
  mkdirSync(dir);
  const git = (args, day) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: day + 'T12:00:00Z', GIT_COMMITTER_DATE: day + 'T12:00:00Z' },
  });
  git(['init', '-q', '-b', 'main'], '2026-01-01');
  const put = (files) => { for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); } };
  const commit = (day, files, msg = 'work on ' + day) => { put(files); git(['add', '--', ...Object.keys(files)], day); git(['commit', '-q', '-m', msg], day); };
  /* many commits in one git call: a fast-import stream, then the index read from the new HEAD */
  const history = (commits) => {
    let stream = '';
    const data = (text) => 'data ' + Buffer.byteLength(text) + '\n' + text + '\n';
    for (const [day, files, msg] of commits) {
      put(files);
      const at = Date.parse(day + 'T12:00:00Z') / 1000 + ' +0000';
      stream += 'commit refs/heads/main\nauthor t <t@example.invalid> ' + at + '\ncommitter t <t@example.invalid> ' + at + '\n' + data(msg.trimEnd() + '\n');
      for (const [f, text] of Object.entries(files)) stream += 'M 100644 inline ' + f + '\n' + data(text);
    }
    execFileSync('git', ['fast-import', '--quiet'], { cwd: dir, input: stream });
    git(['reset', '-q'], commits.at(-1)[0]);
  };
  return { base, dir, put, commit, history, work: join(base, 'work') };
}

/* a board with one workstream for the project, an answered question, an earlier import's record and two tasks */
const STUB = `const a = process.argv.slice(2);
const mine = [process.env.STUB_SHARED];
const out = (v) => console.log(JSON.stringify(v));
if (a[0] === 'show') out([{ id: 'Q5', key: 'q5', name: 'Which bus rate?', status: 'answered', answer: '5a: 48 kHz, ' + 'every device on it. '.repeat(30) }]);
else if (a[0] === 'profile') out({ profiles: JSON.parse(process.env.STUB_PROFILES || '[]'), rows: [] });
else if (a[0] === 'track') out({ tracks: JSON.parse(process.env.STUB_TRACKS || '[]') });
else if (a[0] === 'conversion') out(JSON.parse(process.env.STUB_MAP || '{"rows":[],"last":null}'));
else if (a[0] === 'projects') out({ projects: [] });
else if (a[0] === 'decisions') out([]);
else if (a.includes('--project')) out({ questions: [{ id: 'Q5', key: 'q5', name: 'Which bus rate?', status: 'answered', labels: [] }] });
else if (a.includes('--label')) out(a.includes('knowledge') ? [{ id: 'K-2', name: 'Bus rate', refs: ['onboard:fact:handoff/STATE.md#L2'] }] : []);
else if (a.includes('workstream') && !a.includes('--workstream')) out([{ id: 'WS-1', name: 'Proj', status: 'open', projectRepos: mine }]);
else if (a.includes('knowledge')) out([{ id: 'K-2', name: 'Bus rate', type: 'gotcha', status: 'active', projectRepos: mine }]);
else if (a.includes('task')) out([{ id: 'T-1', name: 'Wire the bus', status: 'open' }, { id: 'T-2', name: 'Port the mixer', status: 'done' }]);
else out([]);`;
/* the same stub without a process: the survey's first run starts it as a real CLI, the later ones ask it here */
const stub = (args, env) => {
  let stdout = '';
  new Function('process', 'console', STUB)({ argv: ['node', 'cli', ...args], env }, { log: (line) => { stdout += line; } });
  return { status: 0, stdout };
};

test('the survey writes facts and judges nothing', (t) => {
  const p = project(t);
  p.history([['2026-01-10', {
    '.gitignore': 'handoff-*.md\nCLAUDE.local.md\n',
    'docs/plans/old-plan/PLAN.md': '# Old plan\n\n- [ ] Port the mixer\n',
    'logs/run-1.md': '# Run 1\n\nRan the tests.\n',
  }, 'plan: the old plan'],
  /* fifteen commits into one folder: its sample keeps the newest ten and the oldest two, each subject clipped */
  ...Array.from({ length: 15 }, (_, k) => k + 1).map((i) => ['2026-02-' + String(i).padStart(2, '0'), { ['notes/n' + i + '.md']: 'note ' + i + '\n' }, 'note ' + i + ' ' + 'x'.repeat(i === 15 ? 300 : 0)]),
  ['2026-03-01', {
    'reviews/wave-1.md': '# Wave 1 review\n',
    /* a data file naming a folder's file reads it */
    /* a ../ value resolves from its own folder: ../notes here is tools/notes, not the root notes */
    'tools/sync/paths.json': '{\n  "runs": "../../logs/run-1.md",\n  "notes": "../notes"\n}\n',
    'tools/notes/a.md': 'a\n',
    /* a value written from the root with a leading slash still counts for the root folder */
    'tools/root.json': '{\n  "index": "/notes/index.md"\n}\n',
    /* a JSON value that only mentions a folder in a sentence does not read it */
    'tools/sync/notes.json': '{\n  "about": "the run notes under logs/ are old"\n}\n',
    'tests/check.mjs': "import { readFileSync } from 'node:fs';\nreadFileSync('reviews/wave-1.md', 'utf8');\n",
    /* a link written from the project's root cites the folder too */
    'docs/guide.md': 'See [the run](' + p.dir.replace(/\\/g, '/') + '/logs/run-1.md).\n',
  }, 'review: wave 1'],
  ['2026-04-20', {
    'CLAUDE.md': '# Project\n\nRead `handoff/STATE.md` first. Plans live in docs/plans/.\n\n- Never force-push a shared branch.\n',
    'handoff/STATE.md': '# State\n\nNow on the meters.\n',
  }, 'handoff: state']]);
  /* untracked: a plan git has no copy of, and an ignored handoff at the root */
  p.put({ 'docs/plans/new-plan/PLAN.md': '# New plan\n', 'handoff-x.md': '# Old handoff\n' });
  const old = new Date('2026-04-25T12:00:00Z');
  utimesSync(join(p.dir, 'docs/plans/new-plan/PLAN.md'), old, old);
  const cli = join(p.base, 'cli.mjs');
  writeFileSync(cli, STUB);

  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(p.base, 'none'), STUB_SHARED: sharedName(p.dir) };
  /* by default a folder is its file counts and last touch, the facts one file, and depth is recorded for the plan */
  const slim = survey(p.dir, { work: p.work, cli, env }).facts;
  const logs = slim.folders.find((x) => x.path === 'logs');
  assert.deepEqual([slim.depth, logs.files, logs.last, 'cites' in logs || 'subjects' in logs, 'entryPoints' in slim], [false, 1, '2026-01-10', false, false]);
  /* the evidence below is the depth run's */
  const d = survey(p.dir, { work: p.work, cli: stub, env, depth: true });
  const f = JSON.parse(readFileSync(d.factsFile, 'utf8'));
  const folder = (path) => f.folders.find((x) => x.path === path);

  /* a folder's counts and touches: git's path, tracked and untracked, first commit, last touch from the untracked file */
  const plans = folder('docs/plans');
  assert.deepEqual([plans.tracked, plans.untracked, plans.first, plans.last], [1, 1, '2026-01-10', '2026-04-25']);
  assert.ok(folder('docs/plans/old-plan') && folder('docs/plans/new-plan'), 'folders to depth three');
  assert.ok(f.project.ignoredHandoffs.includes('handoff-x.md'));

  /* an entry point with its text and the file it names; a cite into a folder from outside it; a code reader */
  const claude = f.entryPoints.find((e) => e.file === 'CLAUDE.md');
  assert.ok(claude.text.includes('force-push') && claude.names.some((n) => n.file === 'handoff/STATE.md'));
  assert.ok(plans.cites.from.some((c) => c.startsWith('CLAUDE.md:')));
  assert.ok(folder('reviews').codeReaders.from.some((c) => c.startsWith('tests/check.mjs:')));
  assert.ok(folder('logs').codeReaders.from.includes('tools/sync/paths.json:2'));
  assert.ok(folder('tools/notes').codeReaders.from.includes('tools/sync/paths.json:3'));
  assert.ok(!(folder('notes').codeReaders || { from: [] }).from.some((c) => c.startsWith('tools/sync/')));
  assert.ok(folder('notes').codeReaders.from.includes('tools/root.json:2'));
  assert.ok(!folder('logs').codeReaders.from.some((c) => c.startsWith('tools/sync/notes.json')));
  assert.ok(folder('logs').cites.from.includes('docs/guide.md:1'), JSON.stringify(folder('logs').cites));
  assert.ok(f.claude.some((c) => /force-push/.test(c.clause)), 'the CLAUDE.md clauses');

  /* the board: the answered question with its answer clipped, open tasks only, the earlier import with its refs */
  const q = f.board.questions.find((x) => x.id === 'Q5');
  assert.ok(q.answer.startsWith('5a') && q.answer.length <= 200);
  assert.deepEqual(f.board.openTasks.map((x) => x.id), ['T-1']);
  assert.deepEqual(f.board.imported[0].refs, ['onboard:fact:handoff/STATE.md#L2']);

  /* bounded subjects, and nothing judged */
  const notes = folder('notes');
  assert.equal(notes.commits, 15);
  assert.equal(notes.subjects.length, 12);
  assert.ok(notes.subjects[0].includes('note 15') && notes.subjects.at(-1).endsWith('note 1') && notes.subjects.every((s) => s.length <= 131));
  assert.ok(f.folders.every((x) => !('role' in x) && !('end' in x)));
  assert.ok(!existsSync(join(p.work, 'proposal.json')), 'the session writes the proposal');
});

/* which instruction files Claude reads by the Project instructions setting, and the rule files
   around them with what loads each and the cites that are gone */
test('the survey says which instruction files Claude reads and lists each rule file with its loaders and gone cites', (t) => {
  const p = project(t);
  p.commit('2026-01-10', { 'tools/old.ps1': 'Write-Host old\n', 'Assets/Scripts/Player.cs': 'class Player {}\n', 'ProjectSettings/ProjectVersion.txt': '6000.0\n', 'out/build.log': 'built\n' }, 'tools: the old script');
  p.commit('2026-02-10', {
    'AGENTS.md': '# Agents\n\n- Run the tests before a push.\n- The project is described in README.md.\n- Rule bodies live in rule-bodies/.\n',
    'README.md': '# Proj\n',
    '.claude/rules/unity.md': '---\npaths:\n  - "Assets/**/*.cs"\n  - "README.md"\n---\n\nRun tools/old.ps1 after an edit.\nThe gotchas: rule-bodies/unity.md\nBodies live in rule-bodies/.\n'
      + 'The player: Assets/Scripts/Player.cs; the build writes out/build.log.\n',
    'rule-bodies/unity.md': 'Never bake lights in play mode.\n',
    '.claude/settings.json': JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR"/.claude/hooks/load.mjs' }] }] } }),
    '.claude/hooks/load.mjs': "console.log(readFileSync('rule-bodies/unity.md', 'utf8'));\nconsole.log('Project notes: README.md');\n",
    '.claude/hooks/inject.mjs': "import { readFileSync } from 'node:fs';\nconst FILES = ['rule-bodies/session.md'];\nfor (const f of FILES) process.stdout.write(readFileSync(f, 'utf8'));\n",
    'rule-bodies/session.md': 'Ask before a schema migration.\n',
    /* a body named on two lines of one menu, each with its own globs */
    '.claude/rules/code.md': '---\npaths:\n  - "src/api/**"\n  - "**/*.sql"\n---\n- `src/api/**`: read rule-bodies/api.md\n- `.sql` files: read rule-bodies/sql.md and rule-bodies/api.md\n',
    'rule-bodies/api.md': 'Validate every request body.\n', 'rule-bodies/sql.md': 'Name every index.\n',
    '.mcp.json': JSON.stringify({ mcpServers: { rules: { command: 'node', args: ['tools/serve.mjs'] } } }),
    'tools/serve.mjs': "serve(readFileSync('.claude/rules/unity.md'));\n",
    '.agents/skills/rules/SKILL.md': '# Rules\n\nRead .claude/rules/unity.md before an edit.\n',
    /* a routine, in use while history shows commits on it or its scripts */
    '.claude/commands/ship.md': 'Run `tools/ship.mjs` to ship.\n', 'tools/ship.mjs': 'ship();\n',
    /* a workstream's handoff protocol, its standing rules read only through its resume section */
    'docs/plans/ui/handoff/README.md': '# Handoff\n\n## Resume (read in this order)\n\n1. [now.md](now.md): where things stand.\n2. [rules.md](rules.md): standing rules.\n\n## Writing a handoff\n\nUpdate now.md.\n',
    'docs/plans/ui/handoff/now.md': '# Now\n\n- The grid is half done.\n',
    'docs/plans/ui/handoff/rules.md': '# Standing rules\n\n## Model routing (the user, 2026-09-20)\n\n- Opus authors the views.\n',
  }, 'the rules');
  /* the Unity project moves into game/, and the build log leaves git for the disk */
  const g = (...a) => execFileSync('git', a, { cwd: p.dir });
  g('rm', '-q', 'tools/old.ps1');
  mkdirSync(join(p.dir, 'game'));
  g('mv', 'Assets', 'game/Assets');
  g('mv', 'ProjectSettings', 'game/ProjectSettings');
  g('rm', '-q', '--cached', 'out/build.log');
  p.put({ 'tools/ship.mjs': 'ship(2);\n' });
  g('add', 'tools/ship.mjs');
  p.put({ '.gitignore': 'out/\n' });
  g('add', '.gitignore');
  g('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'tools: drop the old script');
  const home = join(p.base, 'home');
  mkdirSync(home);
  const run = () => survey(p.dir, { work: p.work, board: false, managed: join(p.base, 'managed'), env: { ...process.env, CLAUDE_CONFIG_DIR: home } }).facts;
  const f = run();
  /* the default setting reads AGENTS.md only where no CLAUDE.md sits at the root or above it (a folder with no
     ancestors on disk, so this machine's own files take no part); the user's CLAUDE.md is memory, never an ancestor's */
  const agentsRead = (have) => instructionFiles('Z:/none/proj', [''], new Set(have), { mode: 'claude-md-or-agents-md' }).files.find((x) => x.file === 'AGENTS.md').read;
  assert.deepEqual([agentsRead(['AGENTS.md']), agentsRead(['AGENTS.md', 'CLAUDE.md'])], ['start', false]);
  const memory = join(p.base, '.claude', 'CLAUDE.md');
  mkdirSync(dirname(memory));
  writeFileSync(memory, '# my own rules');
  const above = (mem) => (instructionFiles(p.dir, [''], new Set(), { mode: 'claude-md-or-agents-md' }, { memory: mem }).above || []).filter((x) => x.includes(basename(p.base) + '/.claude/'));
  assert.deepEqual([above([]).length, above([memory]).length], [1, 0]);
  assert.equal(f.instructions.setting.mode, 'claude-md-or-agents-md');
  assert.ok(f.claude.some((c) => c.file === 'AGENTS.md' && /tests before a push/.test(c.clause)), 'AGENTS.md has its own ledger');
  const rule = f.ruleFiles.find((x) => x.file === '.claude/rules/unity.md');
  /* a cite under the nested Unity project, or on disk though git ignores it, is no gone cite */
  assert.deepEqual([rule.loads[0].by, rule.loads[0].paths, rule.cites.gone.map((x) => x.path)], ['rules', ['Assets/**/*.cs', 'README.md'], ['tools/old.ps1']]);
  /* the handover's repoint of a cite whose folder left names history, never a gone path */
  assert.deepEqual(citesOfText('The last run is in runs/a/run-1.md (in git at abc1234); see docs/b.md.').map((c) => c.raw), ['docs/b.md']);
  /* the note sits past a code span's backticks or a link's parenthesis */
  assert.deepEqual(citesOfText('See `runs/a/run-1.md` (in git at abc1234) and [the rules](docs/old.md) (in git at abc1234).').map((c) => c.raw), []);
  assert.ok(f.ruleFiles.find((x) => x.file === '.claude/hooks/load.mjs').loads.some((l) => l.by === 'hook' && l.event === 'SessionStart'));
  /* a server .mcp.json runs from the repo is a loader named in its loads, and the plan sees what it reads; so is a Codex skill under .agents/ */
  assert.deepEqual(f.ruleFiles.find((x) => x.file === 'tools/serve.mjs').loads.map((l) => [l.by, l.server]), [['server', 'rules']]);
  assert.deepEqual(loadersOf(f.ruleFiles)['.claude/rules/unity.md'].sort(), ['.agents/skills/rules/SKILL.md', 'tools/serve.mjs']);
  /* a rules menu loads the body it names on its own globs, wherever the body sits; the hook loads the body it reads and
     only names the README, which stays loaded by AGENTS.md alone, as the menu's `paths:` never loads it; a folder that
     AGENTS.md or the menu names loads none of its files, and AGENTS.md's entry notes it */
  assert.deepEqual([loadersOf(f.ruleFiles)['rule-bodies/unity.md'], scopesOf(f.ruleFiles)['rule-bodies/unity.md']], [['.claude/hooks/load.mjs', '.claude/rules/unity.md'], ['Assets/**/*.cs', 'README.md']]);
  assert.deepEqual(['api', 'sql'].map((b) => scopesOf(f.ruleFiles, p.dir)['rule-bodies/' + b + '.md'].sort()), [['**/*.sql', 'src/api/**'], ['**/*.sql']], 'each line naming a body gives it its globs');
  assert.deepEqual(f.ruleFiles.find((x) => x.file === 'README.md').loads.map((l) => l.by), ['pointer']);
  assert.deepEqual(f.ruleFiles.find((x) => x.file === 'rule-bodies/unity.md').loads.map((l) => l.by), ['hook', 'menu']);
  /* a script reading paths it keeps in a constant loads each, and the body joins the rule files */
  assert.deepEqual(loadersOf(f.ruleFiles)['rule-bodies/session.md'], ['.claude/hooks/inject.mjs']);
  assert.deepEqual(f.instructions.files.find((x) => x.file === 'AGENTS.md').folders, ['rule-bodies/:5']);
  const handoff = (n) => f.ruleFiles.find((x) => x.file === 'docs/plans/ui/handoff/' + n) || {};
  assert.deepEqual(['README.md', 'now.md', 'rules.md'].map((n) => handoff(n).role), ['entry', 'resume', 'rules']);
  assert.deepEqual(handoff('rules.md').loads, [{ by: 'handoff', from: 'docs/plans/ui/handoff/README.md:6' }], 'the resume section loads the standing rules');
  assert.deepEqual(f.routines.map((r) => [r.file, r.kind, r.scripts, r.commits, r.recent]), [['.agents/skills/rules/SKILL.md', 'skill', undefined, 1, 0], ['.claude/commands/ship.md', 'command', ['tools/ship.mjs'], 2, 1]]);
  /* the user's setting reads CLAUDE.md only: AGENTS.md is not read */
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md' } } } }));
  assert.equal(run().instructions.files.find((x) => x.file === 'AGENTS.md').read, false);
});
