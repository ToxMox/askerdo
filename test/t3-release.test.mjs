import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { execNode, runNode } from './helpers/run-node.mjs';
import { tempDir } from './helpers/sandbox.mjs';
import { publishCheckout, verifyBundle } from '../integration/t3/release/frontend.mjs';
import { distribution, publish, rollback, status, verifiedRelease } from '../integration/t3/release/store.mjs';
import { deploy, goBack, previousBuild, recover, repairBuild, watchedInstall } from '../integration/t3/release/live.mjs';
import { t3Health } from '../integration/t3/release/health.mjs';
import { guideModule } from '../integration/t3/ui/mount.mjs';
import { nightly as currentNightly } from '../integration/t3/ui/hosts.mjs';

function fixture(t) {
  const root = tempDir('askerdo-t3-', t);
  const store = join(root, 'frontend builds');
  const dist = join(root, 'dist');
  const assets = join(dist, 'assets');
  const index = join(dist, 'index.html');
  const chunk = join('assets', 'ChatView-ab12CD.js');
  const manifest = join(store, 'askerdo-frontend.json');
  mkdirSync(assets, { recursive: true });
  writeFileSync(index, '<script type="module" crossorigin src="/assets/index.js"></script>');
  writeFileSync(join(assets, 'index.js'), 'import("./ChatView-ab12CD.js")');
  writeFileSync(join(dist, chunk), 'export default "AskerDo v1"');
  const save = () => publish(dist, store);
  const update = () => writeFileSync(join(dist, chunk), 'export default "AskerDo v2"');
  return { root, store, dist, assets, chunk, index, manifest, save, update };
}

test('a changed build cannot replace the saved-conversation-tested release', t => {
  const { store, dist, update } = fixture(t);
  const checked = distribution(dist);
  const installed = publish(dist, store, checked);
  update();
  assert.throws(() => publish(dist, store, checked), /changed during verification/);
  assert.deepEqual(status(store), installed);
  assert.equal(readdirSync(store).length, 2);
});

test('watched folder switches verified entries, preserves lazy chunks and refuses drift', t => {
  const { root, store, save, index, assets } = fixture(t);
  const first = save();
  const live = deploy(store, root, first.selected);
  assert.equal(deploy(store, root, first.selected).changed, false);
  writeFileSync(join(assets, 'next.js'), 'import("./ChatView-ab12CD.js")');
  writeFileSync(index, '<script type="module" src="/assets/next.js"></script>');
  const next = save();
  assert.throws(() => deploy(store, root, first.selected), /changed/);
  assert.equal(deploy(store, root, next.selected).path, live.path);
  assert.match(readFileSync(join(live.path, 'index.html'), 'utf8'), /next.js/);
  rollback(store);
  deploy(store, root, first.selected);
  assert.match(readFileSync(join(live.path, 'index.html'), 'utf8'), /index.js/);
  assert.ok(existsSync(join(live.path, 'assets', 'next.js')));
  const receipt = JSON.parse(readFileSync(join(live.path, '..', 'installed.json'), 'utf8'));
  assert.equal(receipt.digest, distribution(live.path));
  writeFileSync(join(live.path, 'untrusted.js'), 'changed');
  assert.throws(() => deploy(store, root, first.selected), /Unexpected development/);
});

test('an update stopped at any step leaves the earlier build, and a finished one can go back and forward', async t => {
  const { root, store, save, index, assets } = fixture(t);
  const old = join(assets, 'old-ab12CD34.js'), page0 = readFileSync(index);
  writeFileSync(old, 'export default 1');
  writeFileSync(index, page0 + '<link href="/assets/old-ab12CD34.js">');
  const { path } = deploy(store, root, save().selected);
  assert.equal(previousBuild(root), null);
  rmSync(old);
  writeFileSync(index, page0);
  const first = save();
  deploy(store, root, first.selected);
  const before = watchedInstall(root), kept = join(path, 'assets/old-ab12CD34.js');
  assert.ok(existsSync(kept), 'the build before stays whole');
  writeFileSync(join(assets, 'next.js'), 'import("./ChatView-ab12CD.js")');
  writeFileSync(index, '<script type="module" src="/assets/next.js"></script>');
  const next = save();
  const page = () => readFileSync(join(path, 'index.html'), 'utf8');
  // The process ends before its nth rename, as a closed window or a power cut would.
  const child = join(tempDir('askerdo-t3-', t), 'child.mjs');
  writeFileSync(child, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
    const [live, store, root, id, stop] = process.argv.slice(2); const { renameSync } = fs; let count = 0;
    fs.renameSync = (...args) => { if (++count === Number(stop)) process.exit(9); renameSync(...args); };
    syncBuiltinESMExports(); (await import(live)).deploy(store, root, id);`);
  const live = new URL('../integration/t3/release/live.mjs', import.meta.url).href;
  let undone = 0;
  for (let stop = 1; ; stop++) {
    const { status: code } = await runNode([child, live, store, root, next.selected, String(stop)]);
    if (code === 0) break;
    assert.equal(code, 9);
    assert.match(page(), stop < 4 ? /index.js/ : /next.js/);
    if (recover(root, () => false) === 'finished') { goBack(root); continue; }
    undone++;
    assert.deepEqual(watchedInstall(root), before);
  }
  assert.ok(undone > 2);
  assert.match(page(), /next.js/);
  assert.ok(!existsSync(kept), 'what only an older build used is gone');
  assert.equal(goBack(root).selected, first.selected);
  assert.match(page(), /index.js/);
  assert.equal(goBack(root).selected, next.selected);
  assert.equal(watchedInstall(root).selected, next.selected);
  // Files changed or lost on the PC: only the same build again makes it whole.
  writeFileSync(join(path, 'index.html'), 'changed');
  writeFileSync(join(path, 'assets/stray.js'), '');
  assert.throws(() => deploy(store, root, next.selected));
  assert.equal(repairBuild(status(store), root, next.selected).changed, true);
  assert.equal(watchedInstall(root).selected, next.selected);
  assert.equal(previousBuild(root), null);
});

test('a window for another T3, stopped at any step, leaves the way back to the AskerDo version before', async t => {
  const { root, store, save, index, assets } = fixture(t), page0 = readFileSync(index);
  // Each build has a chunk of its own, which the one after it does not name.
  const build = name => {
    for (const file of readdirSync(assets)) if (file.startsWith('own-')) rmSync(join(assets, file));
    writeFileSync(join(assets, 'own-' + name + '.js'), 'export default 1');
    writeFileSync(index, page0 + '<link href="/assets/own-' + name + '.js">');
    return save().selected;
  };
  const before = build('before00'), { path } = deploy(store, root, before), update = build('update00');
  deploy(store, root, update);
  const window = build('window00'), home = dirname(path), kept = join(root, 'kept'), child = join(tempDir('askerdo-t3-', t), 'child.mjs');
  cpSync(home, kept, { recursive: true });
  writeFileSync(child, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
    const [live, builds, store, root, id, stop] = process.argv.slice(2); const { renameSync } = fs; let count = 0;
    fs.renameSync = (...args) => { if (++count === Number(stop)) process.exit(9); renameSync(...args); };
    syncBuiltinESMExports(); (await import(live)).deployBuild((await import(builds)).status(store), root, id, undefined, true);`);
  const [live, builds] = ['live', 'store'].map(name => new URL('../integration/t3/release/' + name + '.mjs', import.meta.url).href), ends = new Set();
  for (let stop = 1, code = 9; code; stop++) {
    rmSync(home, { recursive: true });
    cpSync(kept, home, { recursive: true });
    ({ status: code } = await runNode([child, live, builds, store, root, window, String(stop)]));
    const end = recover(root, () => false), used = watchedInstall(root).selected;
    ends.add(end);
    assert.equal(used, end === 'undone' || code && end === 'clean' ? update : window);
    assert.equal(goBack(root).selected, before, 'stopped at ' + stop);
    assert.ok(existsSync(join(path, 'assets/own-before00.js')) && readFileSync(join(path, 'index.html'), 'utf8').includes('own-before00'));
    assert.equal(goBack(root).selected, used, 'and forward again');
  }
  assert.deepEqual([...ends].sort(), ['clean', 'finished', 'undone']);
});

test('a digest reused within one run is dropped when its file changes, even with size and mtime restored', t => {
  const { dist, chunk } = fixture(t);
  const path = join(dist, chunk);
  utimesSync(path, 1700000000, 1700000000);
  const seen = new Map();
  const first = distribution(dist, undefined, new Map(), seen);
  // Windows can give two writes in one clock tick the same change time.
  const changed = () => statSync(path, { bigint: true }).ctimeNs, before = changed();
  do {
    writeFileSync(path, 'export default "AskerDo v3"');
    utimesSync(path, 1700000000, 1700000000);
  } while (changed() === before);
  assert.notEqual(distribution(dist, undefined, new Map(), seen), first);
  assert.equal(distribution(dist, undefined, new Map(), seen), distribution(dist));
});

test('a window of the same T3 version made on another system installs, though its debug maps name other folders', t => {
  const { root, store, save, dist, chunk } = fixture(t), map = join('assets', 'sheet.worker-ab12CD34.js.map');
  writeFileSync(join(dist, map.slice(0, -4)), 'export {}');
  writeFileSync(join(dist, map), '{"sources":["long/folder"]}');
  const { path } = deploy(store, root, save().selected);
  writeFileSync(join(dist, map), '{"sources":["short"]}');
  deploy(store, root, save().selected);
  assert.match(readFileSync(join(path, map), 'utf8'), /short/);
  assert.equal(goBack(root).changed, true);
  assert.match(readFileSync(join(path, map), 'utf8'), /long/);
  writeFileSync(join(dist, map.slice(0, -4)), 'export { changed }');
  assert.throws(() => deploy(store, root, save().selected), /collision/);
});

test('watched folder never adopts arbitrary files or overwrites colliding chunks', t => {
  const { root, store, save, update, dist, assets } = fixture(t);
  const orphan = join(assets, 'missing.js.map');
  writeFileSync(orphan, '{}');
  const first = save();
  const target = deploy(store, root, first.selected).path;
  const nightly = 'v0.1.18-nightly.20261221.6574';
  writeFileSync(orphan, '{"version":3}');
  const withoutScript = publish(dist, store, null, nightly);
  assert.throws(() => deploy(store, root, withoutScript.selected), /collision/);
  writeFileSync(orphan, '{}');
  update();
  assert.throws(() => deploy(store, root, save().selected), /collision/);
  const next = publish(dist, store, null, nightly);
  assert.throws(() => deploy(store, root, next.selected), /collision/);
  assert.equal(readFileSync(join(target, 'assets', 'ChatView-ab12CD.js'), 'utf8'), 'export default "AskerDo v1"');
  const other = join(root, 'other');
  mkdirSync(join(other, 'AskerDo-T3-Development'), { recursive: true });
  writeFileSync(join(other, 'AskerDo-T3-Development', 'index.html'), 'unrelated');
  assert.throws(() => deploy(store, other, next.selected), /unused/);
  // Windows would reach this name only after moving other files into place.
  writeFileSync(join(assets, 'ChatView-ab12CD.js'), 'export default "AskerDo v1"');
  rmSync(join(assets, 'index.js'));
  writeFileSync(join(assets, 'INDEX.js'), 'import("./ChatView-ab12CD.js")');
  writeFileSync(join(assets, 'extra.js'), 'new chunk');
  writeFileSync(join(dist, 'index.html'), '<script type="module" src="/assets/INDEX.js"></script>');
  assert.throws(() => deploy(store, root, save().selected), /Path collision/);
  assert.equal(watchedInstall(root).selected, first.selected);
});

test('publish updates and real rollback select intact folders without changing old builds', async t => {
  const { dist, store, chunk, save, update } = fixture(t);
  const first = save();
  assert.equal(first.previous, null);
  assert.throws(() => rollback(store), /bundled/);
  update();
  const second = save();
  assert.notEqual(first.path, second.path);
  assert.equal(second.previous, first.selected);
  assert.deepEqual(save(), second);
  assert.equal(readFileSync(join(first.path, chunk), 'utf8'), 'export default "AskerDo v1"');
  assert.deepEqual(readFileSync(join(second.path, chunk)), readFileSync(join(dist, chunk)));
  const cli = async name => JSON.parse((await execNode(['integration/t3/release/frontend.mjs', name, store])).stdout);
  assert.deepEqual(await cli('status'), second);
  assert.deepEqual(await cli('rollback'), first);
  assert.deepEqual(status(store), first);
  assert.ok(existsSync(join(second.path, chunk)));
});

test('tampered files and additional assets fail verification, with rollback from a damaged selection', t => {
  const { store, chunk, save, update } = fixture(t);
  const first = save();
  update();
  const second = save();
  writeFileSync(join(second.path, 'extra.js'), 'unexpected');
  assert.throws(() => status(store), /digest mismatch/);
  assert.throws(save, /digest mismatch/);
  assert.deepEqual(rollback(store), first);
  writeFileSync(join(first.path, chunk), 'AskerDo changed');
  assert.throws(() => status(store), /digest mismatch/);
});

test('incomplete builds and concurrent publication preserve the prior selection', t => {
  const { store, index, assets, save, update } = fixture(t);
  const first = save();
  update();
  writeFileSync(join(assets, 'index.js'), '');
  assert.throws(save, /Missing T3 entry/);
  writeFileSync(index, '<script src="/assets/gone.js"></script>');
  assert.throws(save, /Missing T3 entry/);
  assert.deepEqual(status(store), first);
  assert.equal(readdirSync(store).length, 2);
  mkdirSync(join(store, '.publishing'));
  assert.throws(save, { code: 'EEXIST' });
  assert.deepEqual(status(store), first);
});

test('manifest paths, release changes and a missing rollback target fail closed', t => {
  const { root, store, manifest, save, update } = fixture(t);
  const first = save();
  update();
  const second = save();
  const bytes = readFileSync(manifest);
  const state = JSON.parse(bytes);
  for (const patch of [{ selected: '../dist' }, { previous: root }, { release: 'v0.1.17' }, { format: 2 }]) {
    writeFileSync(manifest, JSON.stringify({ ...state, ...patch }));
    assert.throws(() => status(store), /Invalid release/);
    assert.throws(() => rollback(store), /Invalid release/);
  }
  writeFileSync(manifest, bytes);
  renameSync(first.path, join(root, 'removed'));
  assert.throws(() => rollback(store), /directory/);
  assert.deepEqual(status(store), second);
});

test('rejects overlapping, unrelated or linked release trees', t => {
  const { root, dist, store, assets, save } = fixture(t);
  assert.throws(() => publish(dist, join(dist, 'store')), /disjoint/);
  assert.throws(() => publish(dist, root), /disjoint/);
  const other = join(root, 'unrelated');
  mkdirSync(other);
  writeFileSync(join(other, 'keep.txt'), 'preserve');
  assert.throws(() => publish(dist, other), /manifest/);
  assert.deepEqual(readdirSync(other), ['keep.txt']);
  symlinkSync(other, join(assets, 'linked'), 'junction');
  assert.throws(save, /Unsupported release entry/);
  assert.deepEqual(readdirSync(store), []);
  assert.deepEqual(readdirSync(other), ['keep.txt']);
});

test('a different source archive is rejected before extracting or publishing', t => {
  const { root, store } = fixture(t);
  const archive = join(root, 'wrong.tar.gz');
  writeFileSync(archive, 'wrong release');
  assert.throws(() => publishCheckout(root, store, archive), /Unrecognized source archive/);
  assert.equal(existsSync(store), false);
});

test('packaging verifies that the compiled pane matches the mounted source', t => {
  const { root, dist, chunk, assets } = fixture(t);
  const components = join(root, 'apps/web/src/components');
  mkdirSync(join(components, 'askerdo'), { recursive: true });
  writeFileSync(join(components, 'ChatView.tsx'), 'mounted');
  mkdirSync(join(components, 'chat'));
  writeFileSync(join(components, 'chat/ChatComposer.tsx'), 'composer');
  const queued = join(components, 'chat/useQueuedRunEdit.ts');
  writeFileSync(queued, 'editor');
  const assistant = join(components, 'chat/TimelineAssistantRows.tsx');
  const user = join(components, 'chat/TimelineUserMessageRow.tsx');
  writeFileSync(assistant, 'assistant');
  writeFileSync(user, 'user');
  const renderer = join(components, 'composerContextPresentation.tsx');
  writeFileSync(renderer, 'renderer');
  const separate = join(assets, 'shared-UI.js');
  const sharedMap = { sources: ['../../src/components/composerContextPresentation.tsx'], sourcesContent: ['renderer'] };
  writeFileSync(separate, 'export default 1');
  writeFileSync(separate + '.map', JSON.stringify(sharedMap));
  const pane = join(components, 'askerdo/Pane.tsx');
  writeFileSync(pane, 'initial');
  const declaration = join(components, 'askerdo/ask-text.d.mts');
  const signature = readFileSync(new URL('../server/ask-text.d.mts', import.meta.url));
  const wording = join(components, 'askerdo/ask-text.mjs');
  writeFileSync(declaration, signature);
  writeFileSync(wording, 'answer');
  const guide = guideModule();
  const guideTypes = join(components, 'askerdo/guidePages.d.mts');
  const guidePages = join(components, 'askerdo/guidePages.mjs');
  writeFileSync(guideTypes, guide.types);
  writeFileSync(guidePages, guide.js);
  const map = {
    sources: ['../../src/components/ChatView.tsx', '../../src/components/chat/ChatComposer.tsx',
      '../../src/components/chat/useQueuedRunEdit.ts', '../../src/components/askerdo/Pane.tsx',
      '../../src/components/chat/TimelineAssistantRows.tsx', '../../src/components/chat/TimelineUserMessageRow.tsx',
      '../../src/components/askerdo/ask-text.mjs', '../../src/components/askerdo/guidePages.mjs'],
    sourcesContent: ['mounted', 'composer', 'editor', 'initial', 'assistant', 'user', 'answer', guide.js],
  };
  const chatMap = join(dist, chunk + '.map');
  writeFileSync(chatMap, JSON.stringify(map));
  verifyBundle(root, dist);
  for (const [file, original] of [[assistant, 'assistant'], [user, 'user'], [wording, 'answer'], [declaration, signature],
    [guideTypes, guide.types], [guidePages, guide.js]]) {
    writeFileSync(file, 'stale');
    assert.throws(() => verifyBundle(root, dist), /Stale or missing bundled source/);
    writeFileSync(file, original);
  }
  // A guide module the bundle and its map agree on still fails when the generator says otherwise.
  writeFileSync(guidePages, 'export const guide = {};\n');
  writeFileSync(chatMap, JSON.stringify({ ...map, sourcesContent: [...map.sourcesContent.slice(0, -1), 'export const guide = {};\n'] }));
  assert.throws(() => verifyBundle(root, dist), /Stale or missing bundled source: askerdo\/guidePages\.mjs/);
  writeFileSync(guidePages, guide.js);
  // Either half of a generated or shared pair alone is a missing counterpart, and the JS must be in a map.
  for (const [file, original, missing] of [[guidePages, guide.js, /guidePages\.mjs/], [guideTypes, guide.types, /guidePages\.d\.mts/],
    [wording, 'answer', /ask-text\.mjs/], [declaration, signature, /ask-text\.d\.mts/]]) {
    renameSync(file, file + '.gone');
    assert.throws(() => verifyBundle(root, dist), missing);
    renameSync(file + '.gone', file);
  }
  writeFileSync(chatMap, JSON.stringify({ sources: map.sources.slice(0, -1), sourcesContent: map.sourcesContent.slice(0, -1) }));
  assert.throws(() => verifyBundle(root, dist), /Stale or missing bundled source: askerdo\/guidePages\.mjs/);
  writeFileSync(chatMap, JSON.stringify(map));
  verifyBundle(root, dist);
  writeFileSync(renderer, 'older renderer');
  assert.throws(() => verifyBundle(root, dist), /Stale or missing bundled source/);
  writeFileSync(renderer, 'renderer');
  const duplicate = {sources: [...sharedMap.sources, map.sources[0]], sourcesContent: ['renderer','mounted']};
  writeFileSync(separate + '.map', JSON.stringify(duplicate));
  assert.throws(() => verifyBundle(root, dist), /Stale or missing bundled source/);
  writeFileSync(separate + '.map', JSON.stringify(sharedMap));
  writeFileSync(queued, 'stale editor');
  assert.throws(() => verifyBundle(root, dist), /Stale or missing bundled source/);
  writeFileSync(queued, 'editor');
  writeFileSync(pane, 'edited');
  assert.throws(() => verifyBundle(root, dist), /Stale or missing bundled source/);
});

test('a stable watched install moves to the exact nightly and back, keeping older assets', t => {
  const { root, store, dist, index, assets, save } = fixture(t);
  const nightly = currentNightly;
  writeFileSync(join(dist, 'sw.js'), 'stable shell');
  const map = join('assets', 'sheet.worker.js.map');
  writeFileSync(join(assets, 'sheet.worker.js'), 'postMessage(1)');
  writeFileSync(join(dist, map), JSON.stringify({ version: 3, mappings: 'AAAA' }));
  const stable = save();
  assert.equal(stable.release, 'v0.1.16');
  const live = deploy(store, root, stable.selected);
  // A receipt written before the folder field still locates the watched folder.
  const stamp = join(live.path, '..', 'installed.json');
  const { folder, ...older } = JSON.parse(readFileSync(stamp, 'utf8'));
  assert.equal(folder, 'v0.1.16');
  writeFileSync(stamp, JSON.stringify(older));
  writeFileSync(join(assets, 'night.js'), 'import("./ChatView-ab12CD.js")');
  writeFileSync(index, '<script type="module" src="/assets/night.js"></script>');
  writeFileSync(join(dist, 'sw.js'), 'nightly shell');
  writeFileSync(join(dist, map), JSON.stringify({ version: 3, mappings: 'AACA' }));
  for (const name of ['v0.1.17', nightly.slice(1), 'v0.1.18-nightly.20261221.6575'])
    assert.throws(() => publish(dist, store, null, name), /unverified/);
  // A rollback to an earlier nightly must still work after the target moves on.
  for (const earlier of ['v0.1.18-nightly.20261219.6478', 'v0.1.18-nightly.20261221.6574', 'v0.1.18-nightly.20261221.6587'])
    assert.ok(verifiedRelease(earlier));
  assert.throws(() => publish(dist, store, distribution(dist), nightly), /changed during verification/);
  const night = publish(dist, store, distribution(dist, undefined, undefined, null, nightly), nightly);
  assert.equal(night.previousRelease, 'v0.1.16');
  assert.throws(() => status(store, 'v0.1.16'), /for T3 v[\d.]+-nightly/);
  const moved = deploy(store, root, night.selected);
  assert.equal(JSON.parse(readFileSync(join(live.path, map))).mappings, 'AACA');
  assert.equal(moved.path, live.path);
  assert.equal(moved.release, nightly);
  const copy = join(root, 'private-replay');
  mkdirSync(copy);
  assert.throws(() => watchedInstall(root, { expectedRelease: stable.release, copy }));
  assert.deepEqual(readdirSync(copy), []);
  const watched = watchedInstall(root, { expectedRelease: nightly, copy });
  assert.equal(distribution(copy, undefined, undefined, null, nightly), watched.digest);
  for (const file of ['index.js', 'night.js']) assert.ok(existsSync(join(live.path, 'assets', file)));
  mkdirSync(join(root, '.t3', 'userdata'), { recursive: true });
  const runtime = version => writeFileSync(join(root, '.t3', 'userdata', 'server-runtime.json'),
    JSON.stringify({ serverVersion: version }));
  const t3 = () => t3Health({ USERPROFILE: root, LOCALAPPDATA: root }, root).checks.find(row => row.key === 'T3');
  runtime(nightly.slice(1));
  assert.equal(t3().ok, true);
  runtime(nightly.slice(1).replace(/\d+$/, build => String(Number(build) + 1)));
  assert.equal(t3().note, true);
  assert.equal(t3().ok, true);
  // A package for a T3 this copy does not list yet installed itself: the copy still reads its panel.
  const current = readFileSync(stamp, 'utf8'), later = 'v0.1.19-nightly.20270101.1';
  writeFileSync(stamp, JSON.stringify({ ...JSON.parse(current), release: later, digest: distribution(live.path, undefined, undefined, null, later) }));
  runtime(later.slice(1));
  assert.equal(watchedInstall(root).release, later);
  assert.equal(t3().ok, true);
  writeFileSync(stamp, current);
  runtime('0.1.18-nightly.20261219.6478');
  assert.equal(t3().ok, false);
  runtime(nightly.slice(1));
  assert.deepEqual(rollback(store), { ...stable, path: stable.path });
  assert.equal(deploy(store, root, stable.selected).changed, true);
  assert.equal(JSON.parse(readFileSync(join(live.path, map))).mappings, 'AAAA');
  assert.match(readFileSync(join(live.path, 'index.html'), 'utf8'), /index.js/);
  assert.ok(existsSync(join(live.path, 'assets', 'night.js')));
  assert.match(t3().says, /nightly .*stable v0\.1\.16/);
  runtime('0.1.19-nightly.20270101.1');
  assert.equal(t3().ok, false);
  runtime('0.1.18-beta');
  assert.match(t3().says, /Cannot read/);
  const again = publish(dist, store, null, nightly);
  assert.equal(again.selected, night.selected);
  assert.equal(deploy(store, root, again.selected).changed, true);
  assert.equal(deploy(store, root, again.selected).changed, false);
});
