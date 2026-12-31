// The pinned T3 source with its packages, kept in one folder so the next build only does what changed.
// Every build starts from the archive's own bytes: a kept file that differs, is new or is gone is put right first.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const DAY = 24 * 60 * 60 * 1000;
const remove = path => rmSync(path, { recursive: true, force: true, maxRetries: 6 });

// Every file of the source, and of its packages by name alone. What Vite and pnpm note beside the packages is neither.
export function contents(source) {
  const files = {}, packages = createHash('sha256');
  const visit = (folder, inside) => {
    for (const entry of readdirSync(join(source, folder), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const name = folder ? folder + '/' + entry.name : entry.name;
      if (inside && /^\.(vite|cache|pnpm-)/.test(entry.name)) continue;
      if (entry.isDirectory()) visit(name, inside || entry.name === 'node_modules');
      else if (inside) packages.update(name + '\n');
      else files[name] = sha(readFileSync(join(source, name)));
    }
  };
  visit('', false);
  return { files, packages: packages.digest('hex') };
}

// The source of a new T3 in `work`, with the packages of the last one, so pnpm brings only what T3 changed. They hold their
// own path, so they are kept where they were made. `keep` is for a window that passed: anything else starts without them.
export function nextSource(work, unpack) {
  const source = join(work, 'source'), last = join(work, 'last');
  remove(source);
  mkdirSync(source, { recursive: true });
  unpack(source);
  const move = folder => {
    for (const entry of readdirSync(join(last, folder), { withFileTypes: true })) {
      const name = join(folder, entry.name);
      if (!entry.isDirectory() || !existsSync(join(source, folder))) continue;
      if (entry.name === 'node_modules') renameSync(join(last, name), join(source, name));
      else move(name);
    }
  };
  if (existsSync(last)) move('');
  // pnpm would believe this note by the files' dates, and T3's carry the date of their commit.
  remove(join(source, 'node_modules/.pnpm-workspace-state-v1.json'));
  for (const cache of ['.vite', '.vite-temp', '.cache']) remove(join(source, 'apps/web/node_modules', cache));
  remove(last);
  return { source, keep: () => renameSync(source, last) };
}

// Puts the kept source back to the archive's bytes. False when it cannot, and then it is made again.
export function restore(slot) {
  const source = join(slot, 'source');
  let kept;
  try { kept = JSON.parse(readFileSync(join(slot, 'contents.json'), 'utf8')); } catch { return false; }
  remove(join(source, 'apps/web/dist'));
  const now = contents(source);
  if (now.packages !== kept.packages) return false;
  for (const name of Object.keys(now.files)) if (!Object.hasOwn(kept.files, name)) remove(join(source, name));
  for (const [name, digest] of Object.entries(kept.files)) {
    if (now.files[name] === digest) continue;
    const stock = join(slot, 'stock', name);
    if (!existsSync(stock) || sha(readFileSync(stock)) !== digest) return false;
    cpSync(stock, join(source, name));
  }
  return true;
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

// Builds of the same source side by side each get a folder of their own.
function take(root, key) {
  for (let n = 1; ; n++) {
    const slot = join(root, key + '-' + n), lock = slot + '.lock';
    try { mkdirSync(lock); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let owner;
      try { owner = Number(readFileSync(join(lock, 'pid'), 'utf8')); } catch { owner = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 5000 ? process.pid : 0; }
      if (owner && alive(owner)) continue;
      remove(lock);
      try { mkdirSync(lock); } catch { continue; }
    }
    writeFileSync(join(lock, 'pid'), String(process.pid));
    return { slot, free: () => remove(lock) };
  }
}

function tidy(root) {
  for (const name of readdirSync(root)) {
    const slot = join(root, name), used = /^[a-f0-9]{12}-\d+$/.test(name) && statSync(join(slot, 'contents.json'), { throwIfNoEntry: false });
    // Another build may be cleaning up the same folder.
    if (used && Date.now() - used.mtimeMs > 2 * DAY && !existsSync(slot + '.lock')) try { remove(slot); } catch { /* Next time. */ }
  }
}

// The folder the tests use too (`git config askerdo.scratch`, scripts/run-tests.mjs), else this account's temp folder.
function base() {
  const set = spawnSync('git', ['config', '--get', 'askerdo.scratch'], { cwd: import.meta.dirname, encoding: 'utf8', windowsHide: true }).stdout?.trim();
  return set && isAbsolute(set) ? set : tmpdir();
}

// `make` fills an empty folder with the source and its packages, and answers with the files a build changes.
export async function withSource(key, make, use) {
  const root = join(base(), 'askerdo-t3-build');
  mkdirSync(root, { recursive: true });
  const { slot, free } = take(root, sha(key).slice(0, 12)), source = join(slot, 'source');
  try {
    if (restore(slot)) {
      const now = new Date();
      utimesSync(join(slot, 'contents.json'), now, now);
      console.log('Using the prepared T3 source in ' + slot);
    } else {
      remove(slot);
      mkdirSync(source, { recursive: true });
      const changed = await make(source, root);
      for (const name of changed) { mkdirSync(dirname(join(slot, 'stock', name)), { recursive: true }); cpSync(join(source, name), join(slot, 'stock', name)); }
      writeFileSync(join(slot, 'contents.json'), JSON.stringify(contents(source)));
    }
    return await use(source, { root, slot });
  } finally { free(); tidy(root); }
}

// Windows tar cannot make links, and T3's web client needs none of them. Reads tar's long list of an archive and leaves each one out.
export const withoutLinks = list => [...list.matchAll(/^l.*? (t3code-.+?) -> /gm)].map(([, path]) => '--exclude=' + path.replace(/[[\]*?\\]/g, '?'));
