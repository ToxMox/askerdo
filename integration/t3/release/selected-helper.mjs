// The board helper the installed frontend selects, as status --t3 finds it.
// The frontend's own files are not rehashed here. That takes seconds and the
// helper verifies its package before it asks T3 for anything.
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { panelHome, programFiles } from '../../../lib/places.mjs';
import { readReceipt } from './live.mjs';
import { checkInstalledNative, nativeProgram } from './native.mjs';
import { watchedPins } from './support-release.mjs';

export function selectedHelper(local) {
  if (!local || !isAbsolute(local)) throw new Error('No local application folder');
  const root = panelHome(local);
  const file = join(root, 'installed.json');
  if (lstatSync(file).size > 65536) throw new Error('Invalid install receipt');
  const { board } = watchedPins(join(root, readReceipt(readFileSync(file, 'utf8')).folder));
  const store = join(root, 'native');
  checkInstalledNative(store, 'board', board);
  return { command: nativeProgram(store, board), digest: board };
}

if (import.meta.main) {
  try { console.log(JSON.stringify(selectedHelper(programFiles()))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
