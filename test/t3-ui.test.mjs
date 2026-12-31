import test from 'node:test';
import assert from 'node:assert/strict';
import { providerSwitchPending } from '../integration/t3/ui/view.ts';
import { localVersion, versionState } from '../integration/t3/ui/localVersion.ts';
import { edits } from '../integration/t3/ui/mount.mjs';
import { blobId, change, files, hostOfSet } from '../integration/t3/ui/hosts.mjs';
import { firstMessage, readCommand } from '../integration/t3/ui/commands.ts';
import { readFileSync, readdirSync } from 'node:fs';
import { marks, artwork } from '../integration/t3/artwork.mjs';
import { statusPicture } from '../lib/mod-core.mjs';

test('T3 packages the exact five original desktop mark pictures without network assets', () => {
  const faces = ['quiet', 'waiting', 'blocking', 'asleep', 'waiting-asleep'];
  assert.deepEqual(Object.keys(marks), faces);
  for (const face of faces) {
    const value = marks[face];
    assert.ok(artwork.includes(value));
    assert.match(value, /^data:image\/svg\+xml;base64,[a-zA-Z0-9+/=]+$/);
    assert.equal(Buffer.from(value.split(',')[1], 'base64').toString(), statusPicture({kind:'mark',face}).source);
  }
});

test('a provider switch is visible whether the saved shell or the provider thread updates first', () => {
  const thread = { activeProviderThreadId: 'current', providerInstanceId: 'next' };
  const leg = { id: 'current', providerInstanceId: 'first' };
  assert.equal(providerSwitchPending('first', thread, leg), true);
  assert.equal(providerSwitchPending('next', thread, leg), true);
  leg.providerInstanceId = 'next';
  assert.equal(providerSwitchPending('first', thread, leg), true);
  assert.equal(providerSwitchPending('next', thread, leg), false);
  assert.equal(providerSwitchPending('next', thread), false);
});

test('only this computer\'s own T3 can report a version difference', () => {
  const seen = (os, serverVersion, origin = 't3code://app', platform = 'Win32') => {
    const version = localVersion('0.1.18-nightly.1.2', origin, platform, os ? { environment: { platform: { os }, serverVersion } } : null);
    return version && versionState(version);
  };
  assert.equal(seen('windows', '0.1.18-nightly.1.2'), 'matches');
  assert.equal(seen('windows', '0.1.18-nightly.1.3'), 'different');
  const expected = '0.1.18-nightly.20261221.6574';
  assert.equal(versionState({ expected: '0.1.18-nightly.20261219.6478', observed: expected }), 'different');
  const state = observed => versionState({expected, observed});
  assert.equal(state('0.1.18-nightly.20261221.10001'), 'newer');
  assert.equal(state('0.1.19-nightly.20261222.1'), 'newer');
  for (const v of ['0.1.18-nightly.20261221.99', '0.1.18-nightly.20261219.6478', '0.1.17-nightly.20261222.7000',
    '0.1.18-nightly.20261222.012', '0.1.18', expected + 'x'])
    assert.equal(state(v), 'different');
  assert.equal(seen('linux', '0.1.18-nightly.1.3'), 'unconfirmed');
  assert.equal(seen(), 'unconfirmed');
  assert.equal(seen('windows', '0.1.18-nightly.1.3', 'https://t3.example'), undefined);
  // On a Mac its own T3 counts, and one that runs on Windows does not.
  assert.equal(seen('darwin', '0.1.18-nightly.1.3', 't3code://app', 'MacIntel'), 'different');
  assert.equal(seen('windows', '0.1.18-nightly.1.3', 't3code://app', 'MacIntel'), 'unconfirmed');
});

test('a changed place in a T3 file is named by its line', () => {
  // Edits elsewhere are fine. Gone or repeated code is refused by its line in T3's own file.
  const edit = text => change(text, 'View.tsx', 'adds its button', ['<Head\n  title={name}', '<Head\n  title={label}'], '<Mark />\n$&');
  assert.equal(edit('// new\n<Head\n  title={label}\n/>'), '// new\n<Mark />\n<Head\n  title={label}\n/>');
  for (const [text, line] of [['a\nb\n<Top\n  title={name}\n/>', 4], ['a\n<Head\n  title={name}\n<Head\n  title={name}', 2]])
    assert.throws(() => edit(text), error => error.tell(text).startsWith('View.tsx:' + line + ' '));
});

test('a checkout mounts only as one complete supported build, never a mix', () => {
  const paths = Object.values(files);
  const source = tag => Object.fromEntries(paths.map(path => [path, tag + ' ' + path + '\n']));
  const table = Object.fromEntries(['old', 'new'].map(tag => [tag, { blobs: Object.fromEntries(
    paths.map(path => [path, blobId(source(tag)[path])])) }]));
  assert.equal(hostOfSet(source('new'), table), 'new');
  assert.equal(hostOfSet(source('old'), table), 'old');
  assert.throws(() => hostOfSet({ ...source('new'), [files.chatView]: source('old')[files.chatView] }, table), /one complete/);
  assert.throws(() => hostOfSet({ ...source('new'), [files.userRow]: 'edited\n' }, table), /unmodified T3 TimelineUserMessageRow/);
  const { [files.composer]: _, ...partial } = source('new');
  assert.throws(() => hostOfSet(partial, table), /Missing T3 host file/);
  // A file one build left unchanged counts for both; the rest of the set decides.
  table.new.blobs[files.composer] = table.old.blobs[files.composer];
  const same = { ...source('new'), [files.composer]: source('old')[files.composer] };
  assert.equal(hostOfSet(same, table), 'new');
  // T3 6859 left all five as 6846 had them. The newest is meant, or no window could be made for it.
  assert.equal(hostOfSet(same, { ...table, newest: table.new }), 'newest');
});

test('a typed command is read as the user meant it', () => {
  const picks = text => { const read = readCommand('/askerdo ' + text); return read.do === 'answer' ? read.answers.map(a => [a.id, a.pick, a.note]) : read.do; };
  assert.deepEqual(picks('106b'), [['Q106', 'b', '']]);
  assert.deepEqual(picks('Q106b too small, 107a and 108c "see 109d"'), [['Q106', 'b', 'too small'], ['Q107', 'a', ''], ['Q108', 'c', 'see 109d']]);
  assert.deepEqual(picks('106b up to 3 a week'), [['Q106', 'b', 'up to 3 a week']]);
  // A question the user only mentions is never answered.
  for (const text of ['106b same as 107a', '106b, 106a', '106', 'questons', 'guard on', 'handoff 106b']) assert.equal(picks(text), 'refuse', text);
  for (const text of ['106b', 'see /askerdo help', '/askerdo:configure']) assert.equal(readCommand(text), undefined);
  // A handoff's resume line is typed in a new thread, where it goes out as the first message.
  const first = text => firstMessage(readCommand('/askerdo ' + text));
  assert.match(first('resume TR-22 start with the form'), /TR-22[^]*start with the form/);
  for (const text of ['106b', 'track finish', 'handoff', 'board']) assert.equal(first(text), undefined, text);
});

test('only the adapter imports from T3, and the docs name everything taken and changed there', () => {
  const ui = new URL('../integration/t3/ui/', import.meta.url), docs = readFileSync(new URL('../docs/t3/frontend.md', import.meta.url), 'utf8');
  const adapter = readdirSync(ui).filter(name => /^t3[A-Z]\w*\.ts$/.test(name));
  for (const name of readdirSync(ui).filter(name => /\.tsx?$/.test(name))) {
    const taken = [...readFileSync(new URL(name, ui), 'utf8').matchAll(/(?:from|import)\s*\(?["']((?:~\/|@t3tools\/|\.\.\/(?!\.\.\/\.\.\/server\/|system-words\.mjs))[^"']+)["']/g)].map(m => m[1]);
    if (!adapter.includes(name)) assert.deepEqual(taken, [], name + ' takes T3 code through the adapter');
    for (const module of taken) assert.ok(docs.includes('`' + module + '`'), 'docs/t3/frontend.md names ' + module);
  }
  for (const { file, changes } of edits) assert.ok(docs.includes('| `' + file.split('/').pop() + '` | ' + changes.length + ' |'), 'docs/t3/frontend.md counts the changes in ' + file);
});
