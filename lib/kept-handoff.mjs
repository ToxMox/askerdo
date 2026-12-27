// Shared location and identity check for the private half of a handoff.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const HANDOFF_DIR = 'handoffs';
export const handoffsDir = (dir) => join(dir, HANDOFF_DIR);
export const keptPath = (dir, label) => join(handoffsDir(dir), String(label).replace(/[^A-Za-z0-9.-]/g, '_') + '.json');

// Only the outgoing owner's files need to travel with the handoff. A
// disposition to delete a loose file already accounts for its absence.
export function pickupEdits(entry) {
  const snap = entry.snapshot;
  const others = (entry.ownedByOthers ?? []).map(name => name.replaceAll('\\', '/'));
  const mine = name => !others.some(dir => name === dir || name.startsWith(dir.endsWith('/') ? dir : dir + '/'));
  const tracked = Object.keys(snap?.dirty ?? {}).some(mine);
  const removed = new Set((entry.files ?? []).filter(file => file.disposition === 'delete').map(file => file.path));
  const loose = (snap?.untracked ?? []).filter(name => mine(name) && !removed.has(name));
  // A repo whose status could not be read may hold edits nobody saw.
  const unread = !snap && !!entry.commit;
  return { loose, required: unread || !!snap?.cut || tracked || !!loose.length || !!snap?.hidden?.length };
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

/* A label rests and is reused, so the file must name the handoff's key too. */
export function readKept(dir, label, key, read = readJson) {
  if (!dir) return null;
  const j = read(keptPath(dir, label));
  return j && Array.isArray(j.repos) && (!key || j.key === key) ? j : null;
}
