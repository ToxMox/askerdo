/* The FRAME a kind becomes (docs/file-refs-spec.md section 4): the exe is
 * the one opener, so this module answers three shapes and no fourth, and it
 * takes its PLATFORM as an argument so the win32 branch pins anywhere. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { OPEN_KINDS, openFrame, openOnMac } from '../lib/open-in.mjs';

const FILE = 'X:/synthetic/repo/docs/spec.md';
const DIR = 'X:/synthetic/repo/docs';
const SPACED = 'X:/synthetic/my notes/a b.md';
const SCHEME = {
  editor: { file: 'vscode://file/{path}:{line}:{col}', folder: 'vscode://file/{path}/' },
};
const CMD = (file, folder) => ({ editor: { file, folder: folder === undefined ? '' : folder } });

/* THREE SHAPES AND NO FOURTH, which is what the exe parses. Every frame carries
   its kind, for the exe's journal line and for nothing else. */
test('every kind answers exactly one of the three frame shapes', () => {
  const shape = (frame) => {
    const keys = Object.keys(frame).filter((k) => k !== 'kind').sort().join(',');
    return keys;
  };
  assert.equal(shape(openFrame('open', FILE, false, SCHEME, 'win32')), 'path,verb');
  assert.equal(shape(openFrame('openwith', FILE, false, SCHEME, 'win32')), 'path,verb');
  assert.equal(shape(openFrame('reveal', DIR, true, SCHEME, 'win32')), 'path,verb');
  assert.equal(shape(openFrame('editor', FILE, false, SCHEME, 'win32')), 'url');
  assert.equal(shape(openFrame('claude', DIR, true, SCHEME, 'win32')), 'url');
  assert.equal(shape(openFrame('terminal', DIR, true, SCHEME, 'win32')), 'args,exe');
  assert.equal(shape(openFrame('editor', FILE, false, CMD('code {path}'), 'win32')), 'args,exe');
  /* the kind rides on every one of them */
  for (const kind of OPEN_KINDS) {
    const frame = openFrame(kind, kind === 'openwith' ? FILE : DIR,
      kind !== 'openwith', SCHEME, 'win32');
    assert.equal(frame.kind, kind, kind);
    assert.equal(frame.error, undefined, kind);
  }
});

/* The command-line half of the editor target: a command line, tokenized once, then
   filled. */
test('a command template tokenizes once and the path fills whole tokens', () => {
  const built = openFrame('editor', SPACED, false,
    CMD('"X:/synthetic/apps/my editor.exe" --wait {path}'), 'win32');
  assert.equal(built.exe, 'X:/synthetic/apps/my editor.exe');
  /* TWO arguments and not four: the program's spaces survived because quotes
     group, and the PATH's because substitution happens after tokenizing */
  assert.deepEqual(built.args, ['--wait', SPACED]);
  /* the line and the column fill inside a token, tail-dropped the same way */
  assert.deepEqual(
    openFrame('editor', { path: FILE, line: '42', col: '7' }, false,
      CMD('code -g "{path}:{line}:{col}"'), 'win32').args,
    ['-g', FILE + ':42:7'],
  );
  assert.deepEqual(
    openFrame('editor', { path: FILE, line: '', col: '' }, false,
      CMD('code -g "{path}:{line}:{col}"'), 'win32').args,
    ['-g', FILE],
  );
  /* a template naming no {path} still runs: how the app finds the file is the
     author's business */
  assert.deepEqual(openFrame('editor', FILE, false, CMD('app --resume'), 'win32'),
    { kind: 'editor', exe: 'app', args: ['--resume'] });
  /* the program alone */
  assert.deepEqual(openFrame('editor', FILE, false, CMD('"X:/synthetic/apps/e.exe"'), 'win32'),
    { kind: 'editor', exe: 'X:/synthetic/apps/e.exe', args: [] });
  /* a path carrying a replacement pattern is data, never a pattern: split and
     join rather than String.replace is what makes that true */
  assert.deepEqual(
    openFrame('editor', 'X:/synthetic/$&/x.md', false, CMD('app {path}'), 'win32').args,
    ['X:/synthetic/$&/x.md'],
  );
  /* the folder template is the one `project` reads, and a command line is as
     good as a scheme there */
  assert.deepEqual(openFrame('project', DIR, true, CMD('', 'shell {path}'), 'win32'),
    { kind: 'project', exe: 'shell', args: [DIR] });
  /* AN ARGV IS NOT A COMMAND LINE: a path carrying % or & is one argument, with
     no encoding and no quoting, because nothing here ever reaches a shell */
  assert.deepEqual(
    openFrame('editor', 'X:/synthetic/100% & more/a b.md', false, CMD('app {path}'), 'win32'),
    { kind: 'editor', exe: 'app', args: ['X:/synthetic/100% & more/a b.md'] },
  );
});

/* Every refusal is a sentence the route hands back as a 409. */
test('every refusal names what is missing or what is not allowed', () => {
  /* an absent or empty template refuses its kind, which is what omits the
     project-folder entry from the overflow */
  assert.match(openFrame('project', DIR, true, CMD('x', ''), 'win32').error,
    /no editor folder template is set/);
  assert.match(openFrame('editor', FILE, false, CMD('', 'x'), 'win32').error,
    /no editor file template is set/);
  assert.match(openFrame('editor', FILE, false, {}, 'win32').error, /no editor file template/);
  assert.match(openFrame('editor', FILE, false, { editor: ['x'] }, 'win32').error,
    /no editor file template/);
  assert.match(openFrame('editor', FILE, false, CMD('  \t '), 'win32').error,
    /no editor file template/);
  /* a template that cannot be read at all: guessing where the quote closes
     would be inventing an argument */
  assert.match(openFrame('editor', FILE, false, CMD('"X:/apps/e.exe --wait'), 'win32').error,
    /unclosed quote/);
  assert.match(openFrame('editor', FILE, false, CMD('"" {path}'), 'win32').error,
    /names no program/);
  /* {path} in the FIRST token would let a ref decide which binary runs, and a
     ref is model-authored while the program is the user's own text */
  for (const tpl of ['{path}', '{path} --wait', '"{path}" --wait', 'X:/apps/{path}.exe x']) {
    const built = openFrame('editor', FILE, false, CMD(tpl), 'win32');
    assert.equal(built.exe, undefined, tpl);
    assert.match(built.error, /names \{path\} as the program to run/, tpl);
  }
  /* and the rule is the first token's alone */
  assert.deepEqual(openFrame('editor', FILE, false, CMD('app {path} --also={path}'), 'win32').args,
    [FILE, '--also=' + FILE]);
  /* THE BAD_SCHEME GATE, on the server: an anchor in the board origin carries
     the identity secret, so a template expanding to script is refused */
  for (const tpl of ['javascript://x/{path}', 'JavaScript://x/{path}', 'data://x/{path}',
    'vbscript://x/{path}']) {
    assert.match(openFrame('editor', FILE, false, CMD(tpl), 'win32').error,
      /a scheme this board never opens/, tpl);
  }
  /* a kind this module does not build, the belt behind the route's whitelist */
  assert.match(openFrame('vscode', FILE, false, SCHEME, 'win32').error, /unknown open kind: vscode/);
  assert.match(openFrame('', FILE, false, SCHEME, 'win32').error, /unknown open kind/);
  assert.match(openFrame('constructor', FILE, false, SCHEME, 'win32').error, /unknown open kind/);
  /* no path is no open, on every kind */
  assert.match(openFrame('open', '', false, SCHEME, 'win32').error, /no path to open/);
  assert.match(openFrame('editor', undefined, false, SCHEME, 'win32').error, /no path to open/);
  /* Linux has no opener here */
  for (const os of ['linux', '']) {
    assert.match(openFrame('open', FILE, false, SCHEME, os).error, /native opener/, os);
  }
});

test('a Mac opens through macOS\'s own open, and a press it could not do says why', async () => {
  const file = '/Users/jo/my notes/a & b.md';
  const frame = (kind, at = file) => openFrame(kind, at, at !== file, SCHEME, 'darwin');
  const ran = [];
  const spawn = (code) => (exe, args, options) => {
    const on = {};
    const child = { on: (n, f) => { on[n] = f; }, unref() {}, stderr: { on: (n, f) => { on.data = f; } } };
    ran.push([exe, args, options.detached === true]);
    queueMicrotask(() => { if (on.spawn) return on.spawn(); if (code) on.data('No application knows how to open it.\n'); on.close(code); });
    return child;
  };
  for (const [kind, at] of [['open'], ['reveal'], ['terminal', '/Users/jo'], ['claude', '/Users/jo']]) {
    assert.equal(await openOnMac(frame(kind, at), spawn(0)), true, kind);
  }
  assert.deepEqual(ran.splice(0), [
    ['/usr/bin/open', [file], false], ['/usr/bin/open', ['-R', file], false], ['/usr/bin/open', ['-a', 'Terminal', '/Users/jo'], false],
    ['/usr/bin/open', ['claude://code/new?folder=%2FUsers%2Fjo'], false],
  ]);
  /* an editor's own command outlives the server that started it */
  assert.equal(await openOnMac(openFrame('editor', file, false, CMD('code {path}'), 'darwin'), spawn(0)), true);
  assert.deepEqual(ran[0], ['code', [file], true]);
  assert.match((await openOnMac(frame('open'), spawn(1))).reason, /No application knows/);
  assert.match(frame('openwith').error, /Finder/);
});
