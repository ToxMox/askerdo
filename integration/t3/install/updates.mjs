// Finds AskerDo packages on this PC that fit the T3 running here. Nothing is downloaded or run. When none does and the
// user turned it on, follow.mjs makes one into the first of these folders.
import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { chipHere } from '../../../lib/mac-chips.mjs';
import { versionBehind } from '../../../lib/mod-core.mjs';
import { releaseFolder } from '../../../lib/t3-release.mjs';
import { buildOf, packageFile } from '../../../lib/t3-update.mjs';
import { newerNightly } from '../ui/localVersion.ts';
import { endOfProgram, headOf } from './files.mjs';

const names = dir => { try { return readdirSync(dir); } catch { return []; } };
export const packagesIn = (dir, platform = process.platform) => {
  const found = [];
  try {
    for (const name of dir ? readdirSync(dir) : []) if (packageFile(name, platform)) for (const file of filesOf(join(dir, name))) {
      const head = readHead(file);
      // One for the other kind of Mac would only refuse to run.
      if (head && (!head.chip || head.chip === chipHere()) && statSync(file).size > head.size) found.push({ ...head, file });
    }
  } catch { /* gone or not readable */ }
  return found;
};
// A Mac's released package is an app with the script in it.
const INSIDE = 'Contents/Resources';
const filesOf = path => /\.app$/i.test(path) ? names(join(path, INSIDE)).filter(name => /\.command$/i.test(name)).map(name => join(path, INSIDE, name)) : [path];
// The app a package script is in, or undefined.
export const appAround = file => /^(.+\.app)[\\/]Contents[\\/]Resources[\\/][^\\/]+$/i.exec(file ?? '')?.[1];

function readHead(file) {
  let open;
  try {
    open = openSync(file, 'r');
    const bytes = Buffer.alloc(4096), from = at => bytes.toString('latin1', 0, readSync(open, bytes, 0, 4096, at));
    const text = from(0);
    return headOf(text.startsWith('MZ') ? from(endOfProgram(bytes)) : text);
  } catch { return null; } finally { if (open !== undefined) closeSync(open); }
}

// The ones in AskerDo's own folder. One this PC made from another AskerDo than the one in use would only put that one back.
export function ownPackages(at, data) {
  const was = buildOf(at.local), past = was?.package && was.id !== data.current?.id && basename(was.package);
  return packagesIn(at.packages, at.platform).filter(({ file }) => basename(file) !== past);
}

// Every place packages come from. A download source is one more row here: `find` returns the same rows
// with their file on this PC. Only `auto` rows install by themselves. A browser saves into a
// Downloads folder without asking, so a file there is only offered.
export const sources = [
  { where: at => at.packages, auto: true, find: ownPackages },
  // What a press on Update took from GitHub and proved (newest.mjs), left here only when its install failed.
  { where: at => releaseFolder(at.local), auto: false, find: at => at.local ? packagesIn(releaseFolder(at.local), at.platform) : [] },
  { where: (at, data) => data.from, auto: false, find: (at, data) => packagesIn(data.from, at.platform) },
];

const later = (a, b) => a !== b && newerNightly(b, a);
// The AskerDo in a package. A window made later for a newer T3 keeps the version it was made from.
export const versionOf = id => /^(\d+\.\d+\.\d+)-/.exec(id ?? '')?.[1];
export const runsOn = (p, running) => p.t3 === running || later(running, p.t3);
// The newest AskerDo, and of that one the package that brings the panel closest to the T3 running here, or null.
export async function bestPackage(at, data, running, { auto = false } = {}) {
  const now = data.current?.panel, has = now?.release.slice(1), own = versionOf(data.current?.id);
  const older = (a, b) => versionBehind(versionOf(a), b);
  // An older AskerDo never comes back for its later screens. A newer one waits for the user, unless it brings those too.
  const fits = p => runsOn(p, running) && !(auto && data.skip?.includes(p.id)) && !older(p.id, own) &&
    (!has || later(p.t3, has) || !auto && (versionBehind(own, versionOf(p.id)) || p.t3 === has && p.made > (data.current.made ?? '')));
  // Going back is a choice. Only the user ends it, by asking for a version.
  if (auto && data.hold) return null;
  const found = [];
  for (const source of sources) if (source.auto || !auto) found.push(...(await source.find(at, data)).map(p => ({ ...p, auto: source.auto })));
  return found.filter(fits).sort((a, b) => older(a.id, versionOf(b.id)) ? 1 : older(b.id, versionOf(a.id)) ? -1 :
    a.t3 === b.t3 ? (a.made < b.made ? 1 : -1) : later(a.t3, b.t3) ? -1 : 1)[0] ?? null;
}
