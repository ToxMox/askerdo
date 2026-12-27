#!/usr/bin/env node
/* Names the checkout each file lies in, for the mod: the top of a worktree or a second clone of the
 * project's repo, '' for a file of another repo or of none.
 *
 *   node scripts/checkout.mjs --cwd <the project's folder> <file> [<file> ...]
 *
 * Prints a JSON list, one entry a file. */
import { runAsScript } from '../lib/mod-scripts.mjs';

/* the body lives in lib/mod-scripts.mjs, which the local server runs in process */
await runAsScript('checkout');
