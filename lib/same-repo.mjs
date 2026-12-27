/* The other checkouts of a project's repo, a worktree or a second clone: one place answers for the mod and the
   local server. Apart from project-id.mjs, which the thread start hook carries and Codex trusts by its bytes. */
import { dirname, isAbsolute } from 'node:path';
import { sharedName, topOf } from './project-id.mjs';

/* A Windows network folder, //machine/share. */
const share = (path) => /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/.exec(path)?.slice(1).join('/').toLowerCase();

/* path => the top of the checkout it lies in, '' for a file of another repo or of none. */
export function checkoutFinder(cwd) {
  const project = sharedName(cwd);
  return (path) => {
    if (!project || !isAbsolute(String(path || ''))) return '';
    /* a machine that is off holds the whole server up for many seconds, so only the project's own share is looked at */
    if (share(String(path)) && share(String(path)) !== share(cwd)) return '';
    const dir = dirname(String(path));
    return sharedName(dir) === project ? topOf(dir) : '';
  };
}
