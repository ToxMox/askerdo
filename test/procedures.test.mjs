/* Procedures: the docs/procedures parse contract, staleness by evidence
 * over a throwaway git repo, the watcher's matching, the file openers and the
 * CLI verbs on a board (server-procedures has the board's card verbs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pr from '../lib/procedures.mjs';
import * as pm from '../lib/proc-match.mjs';
import { decisionHits } from '../lib/decision-match.mjs';
import { callSubject, recordHits, turnCommands } from '../lib/record-hits.mjs';
import { childEnv, fixtureCopy, tempDir } from './helpers/sandbox.mjs';
import { cliRoute, runCli as cliRun } from './helpers/cli.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const pluginRoot = join(here, '..');

const slash = (p) => p.replace(/\\/g, '/');

const DEMO = `---
name: demo
title: Build the demo
summary: "Run the build with \`--check\` and read the symbol."
triggers:
  words: [build the demo, demo build]
  commands: ['scripts/build.mjs']
  files:
    - lib/*.mjs
    - glob: 'conf/**/*.json'
      contains: DEMO_KEY
repos: {}
---

# Build the demo

## Trigger

Someone asks for the demo build.

## Preconditions

- The tree is clean. check: \`git status --short\`

## Steps

### 1. Build

Edit \`lib/a.mjs\`: the \`SYMBOL\` constant. Also see \`lib/b.mjs\`.

\`\`\`sh
node scripts/build.mjs --check
\`\`\`

### 2. Look

\`\`\`text
not a command
\`\`\`

## Verify

\`\`\`sh
node scripts/build.mjs
\`\`\`

- expect: exit 0.

## References

- \`lib/a.mjs::SYMBOL\`: the symbol the build reads.
- \`scripts/build.mjs\`: the build.
- \`T-239\`: the procedure system.
`;

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

/* A repo holding one procedure, its referenced files, and the two non-procedures. */
function demoRepo() {
  /* built once per file and copied */
  return slash(fixtureCopy('askerdo-proc-', 'repo', buildDemo));
}

function buildDemo(dir) {
  mkdirSync(join(dir, 'docs', 'procedures'), { recursive: true });
  mkdirSync(join(dir, 'lib'), { recursive: true });
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  writeFileSync(join(dir, 'docs', 'procedures', 'demo.md'), DEMO);
  writeFileSync(join(dir, 'docs', 'procedures', 'README.md'), '# not a procedure\n');
  writeFileSync(join(dir, 'docs', 'procedures', '_template.md'), '---\nname: <name>\n---\n');
  writeFileSync(join(dir, 'lib', 'a.mjs'), 'export const SYMBOL = 1;\n');
  writeFileSync(join(dir, 'lib', 'b.mjs'), 'export const B = 1;\n');
  writeFileSync(join(dir, 'scripts', 'build.mjs'), "if (process.argv.includes('--check')) process.exit(0);\n");
  git(dir, 'init', '-q');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
}

function commitFile(dir, rel, text) {
  writeFileSync(join(dir, rel), text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'edit ' + rel);
}

const parse = (text, name = 'demo.md') => pr.parseProcedure(text, name);
const broken = (from, to) => parse(DEMO.replace(from, to));

/* ---- the file contract ---- */

test('the committed procedures and the demo parse; README and _template are never procedures', () => {
  for (const n of readdirSync(join(pluginRoot, 'docs', 'procedures')).filter((f) => f.endsWith('.md') && f !== 'README.md' && !f.startsWith('_'))) {
    const r = parse(readFileSync(join(pluginRoot, 'docs', 'procedures', n), 'utf8').replace(/\r\n/g, '\n'), n);
    assert.equal(r.ok, true, n + ': ' + r.errors.join('; '));
  }
  const r = parse(DEMO);
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.deepEqual(r.proc.triggers, {
    words: ['build the demo', 'demo build'], commands: ['scripts/build.mjs'],
    files: [{ repo: 'self', glob: 'lib/*.mjs', contains: '' }, { repo: 'self', glob: 'conf/**/*.json', contains: 'DEMO_KEY' }],
  });
  assert.deepEqual(r.proc.commands.map((c) => c.section + ': ' + c.line), [
    'Preconditions: git status --short', 'Steps: node scripts/build.mjs --check', 'Verify: node scripts/build.mjs',
  ]);
  assert.deepEqual(r.proc.refs.map((x) => x.kind + ' ' + x.target), ['path lib/a.mjs::SYMBOL', 'path scripts/build.mjs', 'record T-239']);
});

test('each MUST of the contract is an error that keeps the file off the board', () => {
  const cases = [
    [broken('repos: {}', 'repos: {}\nowner: me'), /unknown frontmatter key: owner/],
    [parse(DEMO, 'other.md'), /name must equal the file name/],
    [parse(DEMO, 'Bad_Name.md'), /not a procedure name/],
    [broken('summary: "Run', 'summary: "' + 'x'.repeat(200) + ' Run'), /summary is over 200 characters/],
    [broken("  words: [build the demo, demo build]\n  commands: ['scripts/build.mjs']\n  files:\n    - lib/*.mjs\n    - glob: 'conf/**/*.json'\n      contains: DEMO_KEY\n", '  words: []\n'), /at least one non-empty list/],
    [broken('    - lib/*.mjs', '    - site:lib/*.mjs'), /names repo site, which repos does not list/],
    [broken('repos: {}', 'repos:\n  site: ../../shop/../site'), /repos: site needs its place/],
    [broken('# Build the demo\n', '# Build a demo\n'), /the H1 must equal the title/],
    [broken('## Verify', '## Check'), /the H2 headings must be/],
    [broken('### 2. Look', '### 3. Look'), /no gaps \(found 3 after 1\)/],
    [broken('- expect: exit 0.', 'It exits 0.'), /"- expect: " bullet/],
    [broken('- `scripts/build.mjs`: the build.', '- scripts/build.mjs: the build.'), /one backticked target/],
    [broken('- `scripts/build.mjs`: the build.', '- `C:/x/build.mjs`: the build.'), /absolute/],
    [broken('## Preconditions\n\n- The tree', '## Preconditions\n\nThe tree'), /Preconditions holds only bullets/],
    [broken('## Steps\n\n', '## Steps\n\nIntro text.\n\n'), /## Steps holds only H3 steps/],
    [broken('---\nname: demo', 'name: demo'), /no frontmatter/],
  ];
  for (const [r, want] of cases) {
    assert.equal(r.ok, false, String(want));
    assert.ok(r.errors.some((e) => want.test(e)), want + ' not in: ' + r.errors.join('; '));
  }
});

/* ---- staleness by evidence ---- */

test('staleness: a referenced file changed, a symbol gone, a flag gone, a script gone', () => {
  const dir = demoRepo();
  const proc = parse(DEMO).proc;
  assert.deepEqual(pr.judge(dir, proc, {}), [], 'fresh against the commit that wrote the file');
  assert.deepEqual(pr.lint(dir, proc), ['lib/b.mjs (in Steps) is not in References']);
  /* a build output git ignores need not be a reference */
  mkdirSync(join(dir, 'out'));
  writeFileSync(join(dir, 'out', 'app.exe'), 'x');
  writeFileSync(join(dir, '.git', 'info', 'exclude'), 'out/\n');
  const head = git(dir, 'rev-parse', 'HEAD');
  commitFile(dir, 'lib/a.mjs', 'export const SYMBOL = 2;\n');
  assert.deepEqual(pr.judge(dir, proc, { self: head }), ['changed since ' + head.slice(0, 7) + ': lib/a.mjs (1 commit)']);
  const now = git(dir, 'rev-parse', 'HEAD');
  commitFile(dir, 'lib/a.mjs', 'export const OTHER = 2;\n');
  commitFile(dir, 'scripts/build.mjs', 'process.exit(0);\n');
  assert.deepEqual(pr.judge(dir, proc, { self: now }), [
    'changed since ' + now.slice(0, 7) + ': lib/a.mjs (1 commit)',
    'symbol gone: lib/a.mjs::SYMBOL',
    'changed since ' + now.slice(0, 7) + ': scripts/build.mjs (1 commit)',
    'flag gone: --check in scripts/build.mjs',
  ]);
  rmSync(join(dir, 'scripts', 'build.mjs'));
  const gone = pr.judge(dir, proc, { self: git(dir, 'rev-parse', 'HEAD') });
  assert.ok(gone.includes('gone: scripts/build.mjs'), gone.join('; '));
  assert.ok(gone.includes('command gone: scripts/build.mjs'), gone.join('; '));
  /* a command runs where its `cd` went: a repo the card names, a folder of its own, or one nobody can judge */
  const site = join(dirname(dir), 'site');
  mkdirSync(join(site, 'tools'), { recursive: true });
  writeFileSync(join(site, 'tools', 'up.sh'), 'case $1 in --now) ;; esac\n');
  const after = (...blocks) => pr.judge(dir, { ...proc, refs: [], repos: { site: slash(site) }, commands: blocks.flatMap((lines, block) => [].concat(lines).map((line) => ({ section: 'Steps', line, block }))) }, {});
  assert.deepEqual(after('cd ../site && bash tools/up.sh --now', 'cd "' + slash(site) + '/tools" && bash ./up.sh --later', 'cd ../site && bash tools/off.sh', 'cd ../other && node x/y.mjs', ['cd -- ../site', 'bash tools/up.sh --now', 'cd - && node a/b.mjs'], 'cd lib && node ../lib/none.mjs'),
    ['flag gone: --later in site:tools/up.sh', 'command gone: site:tools/off.sh', 'command gone: lib/none.mjs']);
  /* PowerShell names its script past its options, and a card may copy one. What an earlier step builds is not judged. */
  assert.deepEqual(after('pwsh -NoProfile -File tools/gone.ps1 -Fast', 'Copy-Item -Path tools\\lost.ps1 D:/out', 'pwsh -File scripts/none.ps1; Copy-Item out/new.zip D:/out', 'pwsh -Command "x" -File y/z.ps1', 'pwsh.exe -File scripts/no.ps1; Copy-Item -Force -Destination D:/out tools/past.ps1', 'Copy-Item dist/app.js D:/out'),
    ['command gone: tools/gone.ps1', 'command gone: tools/lost.ps1', 'command gone: scripts/none.ps1', 'command gone: scripts/no.ps1', 'command gone: tools/past.ps1']);
  assert.ok(pr.judge(dir, proc, { self: 'f'.repeat(40) }).includes('the verified commit fffffff is not in the repo'));
});

/* ---- the watcher's matching ---- */

const CARD = {
  id: 'PR-2', name: 'Cut a release', slug: 'release', status: 'active', project: 'C:/src/proj', doc: 'docs/procedures/release.md',
  repos: { site: 'C:/src/site' }, words: ['release', 'version bump'], commands: ['bump-version.ps1'],
  files: ['**/*.csproj | PackageReference', 'site:public/*.html', '.claude-plugin/plugin.json'], stale: [],
};

test('a command matches inside a covered repo only; an edit matches its glob and contains', async () => {
  const m = (tool, input, cwd = 'C:/src/proj') => pm.matchCall([CARD], { tool, input, cwd }).map((h) => h.why);
  assert.deepEqual(m('PowerShell', { command: '.\\Bump-Version.ps1 -Version 2' }), ['the command runs bump-version.ps1']);
  assert.deepEqual(m('Bash', { command: 'pwsh bump-version.ps1' }, 'c:\\src\\site\\sub'), ['the command runs bump-version.ps1']);
  assert.deepEqual(m('Bash', { command: 'pwsh bump-version.ps1' }, 'C:/src/other'), []);
  assert.deepEqual(m('Bash', { command: 'ls' }), []);
  assert.deepEqual(m('Edit', { file_path: 'C:\\src\\proj\\src\\deep\\App.csproj', new_string: '<PackageReference Include="x" />' }),
    ['the edit of src/deep/App.csproj matches **/*.csproj | PackageReference']);
  assert.deepEqual(m('Edit', { file_path: 'C:/src/proj/App.csproj', new_string: '<Compile />' }), []);
  assert.deepEqual(m('Write', { file_path: 'C:/src/site/public/index.html', content: 'x' }), ['the edit of public/index.html matches site:public/*.html']);
  assert.deepEqual(m('Write', { file_path: 'C:/src/site/public/deep/index.html', content: 'x' }), []);
  assert.deepEqual(m('MultiEdit', { file_path: '.claude-plugin/plugin.json', edits: [{ new_string: '"version"' }] }),
    ['the edit of .claude-plugin/plugin.json matches .claude-plugin/plugin.json']);
  assert.deepEqual(pm.matchCall([{ ...CARD, status: 'retired' }], { tool: 'PowerShell', input: { command: 'bump-version.ps1' }, cwd: 'C:/src/proj' }), []);
  assert.deepEqual(m('Bash', { command: 'ls # bump-version.ps1 next' }), [], 'a comment never matches');
  assert.ok(pm.globRe('**/*.md').test('a.md') && pm.globRe('**/*.md').test('x/y/a.md') && !pm.globRe('*.md').test('x/a.md'));
  /* a trigger of several words is the program and its arguments, never a mention */
  const run = (command) => pm.matchCall([{ ...CARD, commands: ['node --test', 'commit -m "release:'] }], { tool: 'Bash', input: { command }, cwd: 'C:/src/proj' }).length;
  for (const used of ['env -u ASKERDO_ROOT HOME=$T node --test test/a.test.mjs', 'cd x && "C:/Program Files/nodejs/node.exe" --test 2>&1 | tail -5',
    'git add -- a && git commit -m "release: 1.2.3" -- a']) assert.equal(run(used), 1, used);
  for (const said of ['grep -rn "node --test" docs', 'git commit -m "run node --test first"', 'ls # then node --test',
    'echo "git commit -m \\"release: 1.2.3\\""']) assert.equal(run(said), 0, said);
  /* a bare word is a program the command runs, a dotted one a file it runs (never a git add or cp of it) */
  const BOX = { ...CARD, commands: ['ssh', 'docker', 'install.sh', 'run-tests.mjs', 'check.py'] };
  const box = (command) => pm.matchCall([BOX], { tool: 'Bash', input: { command }, cwd: 'C:/src/proj' }).map((h) => h.why);
  for (const used of ['docker exec askerdo-board node cli.mjs status', 'ssh box "ls /mnt"', 'sudo DOCKER_HOST=x docker ps',
    'node scripts/run-tests.mjs test/a.test.mjs', 'bash server/unraid/install.sh', 'pytest tests/check.py', 'uv run tests/check.py'])
    assert.equal(box(used).length, 1, used);
  assert.deepEqual(box('docker ps'), ['the command runs docker']);
  /* a decision's fragment inside a run path (the CLI under ~/.claude/askerdo) draws no pointer; the governed run still does */
  const ruled = [{ id: 'K-9', project: 'C:/src/proj', commands: ['/askerdo', 'scripts/build.mjs'] }];
  const ptr = (command) => decisionHits(ruled, { tool: 'Bash', input: { command }, cwd: 'C:/src/proj' }).length;
  assert.equal(ptr('node ~/.claude/askerdo/cli.mjs show T-1 --json'), 0);
  /* a slash command never matches a path argument ending in its name, only a prompt that runs it */
  assert.equal(ptr('node C:/Users/u/.claude/askerdo/cli.mjs list --project C:/src/askerdo'), 0);
  assert.equal(ptr('claude -p "/askerdo questions"'), 1);
  assert.equal(ptr('node C:/src/proj/scripts/build.mjs --check'), 1);
  /* a ruling naming no links takes the commands that ran something and no edited file, each pointing again */
  const turn = turnCommands([{ tool: 'Edit', input: { file_path: 'C:\\src\\proj\\lib\\a.mjs' } }, { tool: 'Write', input: { file_path: 'C:/elsewhere/b.md' } },
    { tool: 'Bash', input: { command: 'cd C:/src/proj && git status && git add -- lib/a.mjs && git commit -m x -- lib/a.mjs && git push origin dev && npm publish' } },
    { tool: 'Bash', input: { command: 'git push --force origin dev' } }, { tool: 'Bash', input: { command: 'git push -f origin main && git push origin --delete old' } },
    { tool: 'Bash', input: { command: 'node ~/.claude/askerdo/cli.mjs show T-1' } },
    { tool: 'Read', input: { file_path: 'C:/src/proj/README.md' } }]);
  /* the session's own git bookkeeping is no ruling's subject; a forced push may be */
  assert.deepEqual(turn, ['npm publish', 'git push --force origin', 'git push -f origin', 'git push origin --delete']);
  /* no leftover of the shell around a command is kept, and a pointer names the program that ran */
  const shell = (command) => turnCommands([{ tool: 'Bash', input: { command } }]);
  for (const junk of ['node --test test/a.test.mjs 2>&1 | tail -5', 'N=$(git rev-parse HEAD)', 'X=1; export Y=2', 'env -u ASKERDO_ROOT node scripts/run-tests.mjs 2>&1', "node -e 'x()'", '$n = 1']) assert.deepEqual(shell(junk), [], junk);
  assert.deepEqual(shell('N=$(cat v) && env -u X -u Y A=1 npm publish --tag "$N" 2>&1 | tail -3'), ['npm publish --tag']);
  assert.match(callSubject('Bash', { command: 'N=$(git rev-parse HEAD); env -u X git push origin dev 2>&1' }, 'C:/src/proj'), /^git push/);
  assert.equal(decisionHits([{ id: 'K-7', project: 'C:/src/proj', commands: turn }], { tool: 'Bash', input: { command: 'npm publish' }, cwd: 'C:/src/proj' }).length, 1);
  /* a read or a search points only at a glob marked for it; a search matches by its scope and pattern */
  const marked = [{ id: 'K-8', project: 'C:/src/proj', files: ['src/**', '(read) docs/index.md', '(search) lib/** | TODO'] }];
  const on = (tool, input, cwd = 'C:/src/proj') => decisionHits(marked, { tool, input, cwd }).map((h) => h.why);
  assert.deepEqual(on('Read', { file_path: 'C:\\src\\proj\\docs\\index.md' }), ['the read of docs/index.md matches (read) docs/index.md']);
  for (const [tool, input] of [['Read', { file_path: 'C:/src/proj/src/a.ts' }], ['Read', { file_path: 'C:/src/proj/docs/other.md' }],
    ['Edit', { file_path: 'C:/src/proj/docs/index.md', new_string: 'x' }], ['Grep', { pattern: 'todo', path: 'src' }],
    ['Grep', { pattern: 'fixme', path: 'lib' }], ['Glob', { pattern: 'docs/**/*.md' }]]) assert.deepEqual(on(tool, input), [], tool + ' ' + JSON.stringify(input));
  for (const [tool, input, cwd] of [['Grep', { pattern: 'TODO' }], ['Grep', { pattern: 'todo', path: 'C:/src/proj/lib/x' }],
    ['Grep', { pattern: 'TODO', glob: 'lib/**/*.mjs' }], ['Glob', { pattern: '**/*TODO*' }, 'C:/src/proj/lib']]) assert.equal(on(tool, input, cwd).length, 1, tool + ' ' + JSON.stringify(input));
  /* a shell read or search points as the tools do; a written file, an unknown flag, a variable path or a piped search stays silent */
  const sh = (command, shellCwd) => decisionHits(marked, { tool: 'Bash', input: { command }, cwd: 'C:/src/proj', shellCwd }).length;
  for (const [used, at] of [['rg -n TODO lib'], ['grep -rn todo'], ['cat docs/index.md 2>/dev/null | head -5'], ['Get-Content -Path docs/index.md -TotalCount 40'],
    ['Select-String -Path lib/*.mjs -Pattern TODO'], ['cat index.md', 'C:/src/proj/docs'], ['cd docs && sed -n 1,20p index.md'], ['rg TODO /c/src/proj/lib']])
    assert.equal(sh(used, at), 1, used);
  for (const said of ['rg -n FIXME lib', 'rg TODO src', 'echo x > docs/index.md', "cat > docs/index.md <<'EOF'\nx\nEOF", 'cat $D/index.md',
    'rg --no-such-flag TODO lib', 'git log | rg TODO', 'cd $X && cat docs/index.md', 'grep TODO']) assert.equal(sh(said), 0, said);
  /* an edit's contains word matches in any case, and an edit that does not write it stays silent */
  const worded = [{ id: 'K-6', project: 'C:/src/proj', files: ['lib/a.mjs | Opus'] }];
  const wrote = (new_string) => decisionHits(worded, { tool: 'Edit', input: { file_path: 'C:/src/proj/lib/a.mjs', new_string }, cwd: 'C:/src/proj' }).length;
  assert.equal(wrote('runBy: agent:opus'), 1);
  assert.equal(wrote('runBy: agent'), 0);
  /* a file a shell command writes is an edit, and one in another checkout of the repo is the project's own; a name the text does not settle is silent */
  const ui = [{ id: 'K-5', project: 'C:/src/proj', files: ['ui/**'] }];
  const top = (p) => (p.startsWith('D:/two/') ? 'D:/two' : '');
  const touched = async (tool, input) => (await recordHits(ui, { tool, input, cwd: 'C:/src/proj' }, top)).length;
  assert.equal(await touched('Edit', { file_path: 'D:\\two\\ui\\a.css', new_string: 'x' }), 1);
  assert.equal(await touched('Edit', { file_path: 'D:/three/ui/a.css', new_string: 'x' }), 0);
  for (const wrote of ["sed -i 's/a/b/' ui/a.css", 'cd /d/two && echo x >> ui/a.css', "cat > ui/a.css <<'EOF'\nx\nEOF", "python - <<'EOF'\np = 'ui/a.css'\nopen(p, 'w').write('x')\nEOF",
    'Set-Content -Path ui/a.css -Value x', 'git show HEAD:a | tee ui/a.css', 'cp a.css ui/']) assert.equal(await touched('Bash', { command: wrote }), 1, wrote);
  for (const said of ["sed -n 1p ui/a.css", 'echo x > "$D/ui/a.css"', 'npm test 2> ui/a.css', 'cat ui/a.css > /dev/null', "echo 'x > ui/a.css'", "python - <<'EOF'\nopen('ui/a.css').read()\nEOF", 'sed -i --odd s/a/b/ ui/a.css'])
    assert.equal(await touched('Bash', { command: said }), 0, said);
  /* a flag or an environment setting matches the run carrying it, never a read or a git command naming it */
  const TONE = { ...CARD, commands: ['--counter-tone', 'APP_DRY_RUN', 'APP_TEST_TONES=true'] };
  const tone = (command) => pm.matchCall([TONE], { tool: 'PowerShell', input: { command }, cwd: 'C:/src/proj' }).map((h) => h.why);
  assert.deepEqual(tone('& "C:/node/node.exe" tools/app-smoke.mjs app.exe out/x --asio-signal 512 --counter-tone --tone-peak 0.5'), ['the command runs with --counter-tone']);
  for (const used of ["$env:APP_DRY_RUN = '1'\nnode tools/noise-stream.js", 'APP_DRY_RUN=1 node tools/noise-stream.js',
    'flutter.bat build apk --dart-define=APP_TEST_TONES=true',
    /* Start-Process runs its -FilePath with its -ArgumentList */
    "(Start-Process app.exe -ArgumentList '--asio-signal','512','--counter-tone' -PassThru -Wait).ExitCode"]) assert.equal(tone(used).length, 1, used);
  for (const said of ['rg -- --counter-tone tools', 'grep -rn APP_DRY_RUN tools', "$env:APP_DRY_RUN = '1'", 'echo $env:APP_DRY_RUN',
    'git commit -m "APP_TEST_TONES=true" -- a', 'git log -S APP_DRY_RUN', 'node tools/noise-stream.js --counter-tones'])
    assert.equal(tone(said).length, 0, said);
  /* a launcher's command is matched as what it runs; read-only inner commands stay unmatched */
  for (const used of ['ls | xargs -I {} docker image rm {}', 'find . -name x -exec docker rm {} \\;', 'wsl -d ubuntu -- docker ps',
    'pwsh -NoProfile -Command "docker ps"', 'bash -lc "cd x && node scripts/run-tests.mjs"', "node -e \"require('child_process').execSync('docker ps')\""])
    assert.equal(box(used).length, 1, used);
  for (const said of ['ls | xargs grep docker', 'find . -exec grep -l docker {} +', 'bash -c "echo docker"', "node -e \"console.log('docker ps')\""])
    assert.equal(box(said).length, 0, said);
  for (const said of ['grep -rn "without docker" docs/guide', 'node -e "// start docker first\nrun()"', 'git commit -m "fix install.sh"',
    'rg docker lib', 'git log -- server/unraid/install.sh', "cat > SKILL.md <<'EOF'\ndocker exec x\nEOF", 'node build.mjs # needs docker',
    'git add -- server/unraid/install.sh && git commit -m "x" -- server/unraid/install.sh', 'git checkout -- scripts/run-tests.mjs',
    'cp server/unraid/install.sh /tmp/i.sh']) assert.equal(box(said).length, 0, said);
  /* a live-install card skips a command that sets the sandbox seam */
  const JOIN = { ...CARD, everywhere: true, live: true, commands: ['askerdo.mjs join'] };
  const join = (command) => pm.matchCall([JOIN], { tool: 'Bash', input: { command }, cwd: 'C:/x' }).length;
  assert.equal(join('node bin/askerdo.mjs join http://box:7700 code'), 1);
  assert.equal(join('ASKERDO_ROOT=/s/askerdo ASKERDO_SANDBOX_HOME=/s/h node bin/askerdo.mjs join http://box:7700 code'), 0);
  assert.equal(join('env -u ASKERDO_ROOT node bin/askerdo.mjs join http://box:7700 code'), 1);
});

/* ---- the CLI ---- */

/* A second checkout of the demo repo, on its own branch. */
function laneOf(dir) {
  const lane = slash(join(tempDir('askerdo-proc-'), 'lane'));
  git(dir, 'worktree', 'add', '-q', '-b', 'lane', lane);
  return lane;
}

/* the cards live on the board (server-procedures has the verbs); this PC parses,
   judges and finds the repo's main checkout, through the local route */
test('the proc verbs on a board: scan from a second checkout, find, ran, triggers, and show PR-n', async () => {
  const dir = demoRepo();
  /* a repo named by its place beside this one is found beside the main checkout, from a worktree too */
  const site = slash(join(dirname(dir), 'site'));
  mkdirSync(site);
  writeFileSync(join(site, 'page.html'), 'x');
  commitFile(dir, 'docs/procedures/demo.md', DEMO.replace('repos: {}', 'repos:\n  site: ../site').replace('- `scripts/build.mjs`: the build.', '- `scripts/build.mjs`: the build.\n- `site:page.html`: the page.'));
  const lane = laneOf(dir);
  const root = join(tempDir('askerdo-proc-'), 'askerdo');
  const env = childEnv({ ASKERDO_ROOT: root, ASKERDO_BOARD_URL: 'memory:procedures-cli' });
  const route = await cliRoute(root, env);
  try {
    /* --check reads the branch's own files and writes nothing, so the scan below still creates the card */
    writeFileSync(join(lane, 'docs', 'procedures', 'bad.md'), DEMO.replace('name: demo', 'name: bad').replace('`scripts/build.mjs`: the build.', '`scripts/gone.mjs`: the build.'));
    const check = await cliRun(['proc', 'scan', '--check', '--json'], { env, cwd: lane });
    assert.equal(check.code, 1, 'a file with errors fails the check');
    const files = JSON.parse(check.out).files;
    assert.deepEqual(files.map((x) => [x.name, x.errors.length > 0]), [['bad.md', true], ['demo.md', false]]);
    assert.ok(files[0].errors.includes('gone: scripts/gone.mjs'), files[0].errors.join('; '));
    const scan = await cliRun(['proc', 'scan', '--json'], { env, cwd: lane });
    assert.equal(scan.code, 0, scan.err);
    const made = JSON.parse(scan.out);
    assert.equal(made.created.length, 1);
    assert.equal(slash(made.project).toLowerCase(), dir.toLowerCase(), 'a second checkout scans for the main one');
    assert.equal(slash(made.here).toLowerCase(), lane.toLowerCase(), 'and says which checkout it was asked for');
    const id = made.created[0];
    const find = await cliRun(['proc', 'find', 'demo', 'build', '--json'], { env, cwd: dir });
    assert.deepEqual(JSON.parse(find.out).map((c) => c.id), [id]);
    /* a fix names a commit of this checkout that changed the card's file, which the PC reads in git */
    assert.equal((await cliRun(['proc', 'ran', 'demo', 'deviated', '--note', 'skipped step 2', '--fixed', 'f'.repeat(40)], { env, cwd: lane })).code, 1);
    const ran = await cliRun(['proc', 'ran', 'demo', 'deviated', '--note', 'skipped step 2', '--fixed', 'HEAD', '--json'], { env, cwd: lane });
    assert.equal(ran.code, 0, ran.err);
    assert.deepEqual([JSON.parse(ran.out).outcome.kind, JSON.parse(ran.out).outcome.ref], ['fixed', git(lane, 'rev-parse', 'HEAD')]);
    /* once a clean run verified HEAD, that commit no longer fixes a later deviation */
    assert.equal((await cliRun(['proc', 'ran', 'demo', 'clean'], { env, cwd: lane })).code, 0);
    assert.equal((await cliRun(['proc', 'ran', 'demo', 'deviated', '--note', 'skipped step 2', '--fixed', 'HEAD'], { env, cwd: lane })).code, 1);
    const trig = JSON.parse((await cliRun(['proc', 'triggers', '--project', lane, '--no-scan', '--json'], { env, cwd: lane })).out);
    assert.notEqual(trig.find((c) => c.id === id).badge, 'flagged', 'a fixed card carries no flag');
    assert.equal(trig.find((c) => c.id === id).repos.site.toLowerCase(), site.toLowerCase());
    assert.equal(slash(trig[0].path).toLowerCase(), (lane + '/docs/procedures/demo.md').toLowerCase(), 'the watcher sees it at its own checkout');
    assert.equal(JSON.parse((await cliRun(['show', id, '--json'], { env, cwd: dir })).out).kind, 'procedure');
  } finally { await route.close(); }
});
