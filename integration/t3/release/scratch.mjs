// A private folder that is gone afterwards. On its own, so a helper that carries it
// does not change with the list of supported T3 versions.
import { lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const stat = path => lstatSync(path, { throwIfNoEntry: false });

export function scratch(parent, action) {
  if (!stat(parent)?.isDirectory()) throw new Error('Expected a real directory: ' + parent);
  const path = mkdtempSync(join(realpathSync(parent), 'askerdo-web-'));
  const before = stat(path);
  let failed = false;
  try {
    return action(path);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    // A successfully published stage has been renamed away.
    const after = stat(path);
    if (after?.isDirectory() && after.dev === before.dev && after.ino === before.ino)
      // Windows can refuse this for a moment. It must not hide why the work failed.
      try { rmSync(path, { recursive: true, force: true, maxRetries: 3 }); } catch (error) { if (!failed) throw error; }
  }
}
