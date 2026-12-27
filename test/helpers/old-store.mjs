/* The old stores frozen under test/fixtures/old-store/ (written by the file store's own writers, since gone). */
import { cpSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitFile } from '../../server/frontmatter.mjs';

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'old-store');

/* A copy of the frozen store `name` at `<dir>/askerdo`. */
export function oldStore(name, dir) {
  const root = join(dir, 'askerdo');
  cpSync(join(FIXTURE_DIR, name), root, { recursive: true });
  return root;
}

/* A record file as the old readers split it: the front, the text under the
   `# ` title (a question's gist), and each `## ` section's text trimmed. */
export function fileParts(text) {
  const { fields, rest } = splitFile(text);
  const lines = rest.split('\n');
  let i = 0;
  const gist = [];
  if (lines.some((l) => l.startsWith('# '))) {
    while (!lines[i].startsWith('# ')) i++;
    for (i++; i < lines.length && !lines[i].startsWith('## '); i++) gist.push(lines[i]);
  }
  const sections = {};
  while (i < lines.length) {
    if (!lines[i].startsWith('## ')) { i++; continue; }
    const head = lines[i++].slice(3).trim();
    const body = [];
    for (; i < lines.length && !lines[i].startsWith('## '); i++) body.push(lines[i]);
    sections[head] = body.join('\n').trim();
  }
  return { front: fields, gist: gist.join('\n').trim(), sections };
}

/* Today's front key order per kind, frozen from the old writers. */
let keyOrder;

/* A front's known keys sit in today's order (a key the order does not name may sit anywhere). */
export function inTodaysOrder(kind, keys) {
  keyOrder ||= JSON.parse(readFileSync(join(FIXTURE_DIR, 'key-order.json'), 'utf8'));
  const order = keyOrder[kind];
  if (!order) throw new Error('no frozen key order for ' + kind);
  return keys.filter((k) => order.includes(k)).join() === order.filter((k) => keys.includes(k)).join();
}
