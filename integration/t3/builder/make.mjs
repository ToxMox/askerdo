// One part of a window's build, in a process of its own, because the list of T3 versions is read as a process starts.
// It runs from a copy of AskerDo in `root`, which it changes, and never sees the builder's key.
// node make.mjs source|window <root> <T3 version>
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { adopt, sourceArchive } from '../install/nightly.mjs';
import { NODE, PNPM, pnpmTool, typeTools } from '../install/package.mjs';
import { fit } from '../release/frontend.mjs';
import { timed } from '../release/panel-checks.mjs';

const [part, root, t3] = process.argv.slice(2), cache = join(root, 'cache'), store = join(root, 'packages'), result = join(root, 'result.json');
const list = resolve(import.meta.dirname, '../ui/nightlies.json'), say = text => console.log(text);
mkdirSync(cache, { recursive: true });
try {
  if (part === 'source') {
    // All end before this does, so none is left at work.
    const ends = await Promise.allSettled([timed('Downloading and reading T3\'s source', () => adopt(t3, { cache, node: { version: NODE, pnpm: PNPM }, say })),
      timed('The build tools', async () => typeTools(process.execPath, await pnpmTool(cache), cache, store))]);
    for (const { reason } of ends) if (reason) throw reason;
  } else {
    const entry = JSON.parse(readFileSync(list, 'utf8')).at(-1), pnpm = await pnpmTool(cache), to = join(root, 'window');
    rmSync(to, { recursive: true, force: true });
    const { release, selected } = await fit(await sourceArchive(entry.commit, cache), { root, pnpm, deps: await typeTools(process.execPath, pnpm, cache, store), to, at: () => {} });
    writeFileSync(result, JSON.stringify({ release, selected, entry }));
    // What the next one does not need.
    for (const name of readdirSync(cache)) if (name.endsWith('.tar.gz')) rmSync(join(cache, name), { force: true });
    spawnSync(process.execPath, [pnpm, 'store', 'prune', '--store-dir', store], { cwd: cache, stdio: 'inherit' });
  }
} catch (error) {
  console.error(error.message);
  writeFileSync(result, JSON.stringify({ failed: error.place ?? error.message, changed: !!error.changed }));
  process.exitCode = 1;
}
