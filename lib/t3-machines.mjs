/* Which T3 machines have AskerDo on this board. Each PC's local server adds its own T3
   environment id to the project map it already sends, so the board and its access stay as they are. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sandboxHome } from './node-helpers.mjs';

const PREFIX = 't3.environment/';
const ID = /^[a-zA-Z0-9_.:-]{1,256}$/;
export const isMachineName = (name) => String(name).startsWith(PREFIX);

/* The home T3 and its helpers use: a scratch store never reaches this PC's own. */
export function t3Home(env = process.env) {
  const seam = sandboxHome(env);
  return seam ? seam.home || null : homedir();
}

/* A PC without T3 gets none of its files, watches or settings: T3's own folder, or an installed connector's, says it is here. */
export const hasT3 = (home = t3Home()) => Boolean(home) && [['.t3'], ['.askerdo', 't3']].some((at) => existsSync(join(home, ...at)));

/* This PC's entry for the map it sends. The path names T3's id file, so no project path ever falls under it. */
export function ownMachine(home) {
  const file = home && join(home, '.t3', 'userdata', 'environment-id');
  try {
    const id = readFileSync(file, 'utf8').trim();
    return ID.test(id) ? { [PREFIX + id]: file.replace(/\\/g, '/') } : {};
  } catch { return {}; }
}
export const machinesHere = (home) => Object.keys(ownMachine(home)).map((k) => k.slice(PREFIX.length));
/* T3 creates its id once, so the file's time says when to send again */
export function machineStamp(home) {
  try { return String(statSync(join(home, '.t3', 'userdata', 'environment-id')).mtimeMs); } catch { return ''; }
}

/* The PC on this board that runs the T3 environment, or null: one nobody reported counts as without AskerDo. */
export async function machineOf(id, call) {
  if (!ID.test(id)) return null;
  const r = await call('pcMap', {}).catch(() => null);
  const row = (r && Array.isArray(r.maps) ? r.maps : []).find((m) => m && m.map && Object.hasOwn(m.map, PREFIX + id));
  return row ? { pc: row.pc } : null;
}

const markOf = (dir, id) => join(dir, 'local', 't3-warned', createHash('sha256').update(id).digest('hex').slice(0, 32));
/* True once per machine on this PC. A mark that cannot be written stays quiet, since a repeat is the worse fault. */
export function firstWarning(dir, id) {
  const mark = markOf(dir, id);
  try {
    mkdirSync(join(dir, 'local', 't3-warned'), { recursive: true });
    writeFileSync(mark, '', { flag: 'wx' });
    return true;
  } catch { return false; }
}
/* AskerDo arrived there: were it removed later, the user hears that once too. */
export const clearWarning = (dir, id) => { try { rmSync(markOf(dir, id), { force: true }); } catch {} };

export const NO_ASKERDO = 'That computer does not have AskerDo on this board, so an agent there works with less. It cannot read the task\'s history,'
  + ' it gets no reminders of your decisions or project facts, and it cannot update its task itself. Its work also uses more of this thread\'s memory.'
  + ' Installing AskerDo there and joining it to this board fixes all of that.';
