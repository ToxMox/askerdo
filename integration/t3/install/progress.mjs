// What the setup says of itself while an update installs it, for the notice in T3 (lib/t3-release.mjs reads it). The version
// that is installed says it, so an update that an earlier AskerDo began ends the same way.
import { readFileSync } from 'node:fs';
import { pluginHere } from '../../../lib/plugin-updates.mjs';
import { writeAtomic } from '../../../lib/store-io.mjs';
import { stepsOf, updatedFile, updateFile } from '../../../lib/t3-release.mjs';
import { t3Follow } from '../../../lib/t3-update.mjs';
import { newerNightly } from '../ui/localVersion.ts';

const read = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
export const PARTS = ['read', 'copy', 'switch', 'threads'];

// Whether this PC then takes the screens of the T3 it runs, which the package of `has` does not bring.
export const screensFollow = (has, running, approved, at) => !!has && !!running && newerNightly(has, running) && t3Follow().mode !== 'off' && !!approved?.includes(at.packages);

// Says nothing in a setup that no update runs. `running` is the T3 here, `t3` the one the package was made for.
export function progress(at, { version, t3, running, approved }) {
  const claim = read(updateFile(at.local));
  if (claim?.state !== 'working' || claim.version !== version) return { part() {}, done() {} };
  const screens = screensFollow(t3, running, approved, at), plugin = claim.steps ? claim.steps.includes('plugin') : pluginHere()?.version === version;
  let said = { version, t3, pid: process.pid, at: Date.now(), steps: stepsOf({ plugin, screens }), ...(screens && { screens: running }), of: PARTS.length };
  // The notice is worth no install, so a file that cannot be written now stays as it was.
  const write = more => { said = { ...said, ...more }; try { writeAtomic(updatedFile(at.local), JSON.stringify(said)); } catch { /* the next part */ } };
  return { part: name => write({ part: PARTS.indexOf(name) + 1 }), done: () => write({ part: PARTS.length, done: Date.now() }) };
}
