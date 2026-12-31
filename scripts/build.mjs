/* Writes the generated docs and stamps: docs/guide/reply-rules.md whole from the
 * contract builder, docs/guide/cli.md below its marker from the CLI's own help,
 * and server/version.json, the plugin version the board server carries wherever
 * it runs. board-code.json names the release that last changed the board's code,
 * so no PC is told to update a board that would stay the same. --check rebuilds and compares against the committed files instead of
 * writing. */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pluginRoot, pluginVersion } from '../lib/node-helpers.mjs';
import { CLI_MARKER, cliReferenceBody } from './build-cli-ref.mjs';
import { rulesPage } from './build-rules-ref.mjs';

const version = pluginVersion();
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

const cliNow = read(join(pluginRoot, 'docs', 'guide', 'cli.md'));
const at = cliNow.indexOf(CLI_MARKER);
if (at < 0) {
  console.error('docs/guide/cli.md has lost its generated-part marker; put it back under the hand-written head');
  process.exit(1);
}

/* What server/Dockerfile copies, without the stamps. An edit at the same version may come after its release, so `edited`
 * has the next version ask for its own board too: one asked for too often is safe, one that is missed is not. */
function boardCode() {
  const now = read(join(pluginRoot, 'board-code.json')), was = now ? JSON.parse(now) : {};
  const hash = createHash('sha256'), root = join(pluginRoot, 'server');
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)).replaceAll('\\', '/')).sort())
    if (!['version.json', 'build.json'].includes(file)) hash.update(file + '\0').update(readFileSync(join(root, file), 'latin1').replaceAll('\r\n', '\n') + '\0');
  const code = hash.digest('hex');
  const same = was.code === code, here = was.release === version, edited = here && (was.edited || !same);
  return JSON.stringify({ release: version, board: same && (here || !was.edited) ? was.board : version, code, ...(edited && { edited }) }, null, 2) + '\n';
}

const outputs = [
  ['docs/guide/reply-rules.md', rulesPage()],
  ['docs/guide/cli.md', cliNow.slice(0, at + CLI_MARKER.length) + '\n' + cliReferenceBody()],
  ['server/version.json', JSON.stringify({ version }, null, 2) + '\n'],
  ['board-code.json', boardCode()],
];

if (process.argv.includes('--check')) {
  for (const [rel, out] of outputs) {
    if (read(join(pluginRoot, rel)) !== out) {
      console.error(rel + ' is stale; run: node scripts/build.mjs');
      process.exit(1);
    }
  }
  console.log(outputs.map(([rel]) => rel).join(', ') + ' are current');
} else {
  for (const [rel, out] of outputs) writeFileSync(join(pluginRoot, rel), out);
  console.log('built ' + outputs.map(([rel]) => rel).join(', ') + ' at version ' + version);
}
