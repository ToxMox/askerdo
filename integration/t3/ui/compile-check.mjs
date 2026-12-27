// Rely on the pinned Vite plugin's own compiler. An otherwise successful
// Vite build silently skips ChatView on a ref violation. T3's worktree
// setup then receives a new route object at every render and cannot settle.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function checkChatCompiler(checkout) {
  const web = resolve(checkout, 'apps/web');
  const from = createRequire(join(web, 'package.json'));
  const plugin = createRequire(from.resolve('@vitejs/plugin-react'));
  const { transformSync } = plugin('oxc-transform-react');
  // AskerDo's part of the chat screen redraws with it, so it has to be as steady.
  for (const file of ['ChatView.tsx', 'askerdo/ChatHost.tsx']) {
    const result = transformSync(file, readFileSync(join(web, 'src/components', file), 'utf8'), {
      jsx: { runtime: 'automatic' }, reactCompiler: { reportDiagnostics: true },
    });
    if (result.fatal || result.errors.length)
      throw new Error(file + ' could not be optimized. ' + result.errors.map(error =>
        [error.message, error.codeframe].filter(Boolean).join('\n')).join('\n'));
    if (!result.code.includes('react/compiler-runtime')) throw new Error('Missing compiled ' + file);
  }
}
