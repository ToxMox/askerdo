import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const components = 'apps/web/src/components';
export const files = Object.freeze({
  chatView: components + '/ChatView.tsx',
  composer: components + '/chat/ChatComposer.tsx',
  presentation: components + '/composerContextPresentation.tsx',
  assistantRow: components + '/chat/TimelineAssistantRows.tsx',
  userRow: components + '/chat/TimelineUserMessageRow.tsx',
});

// Every Nightly the panel was built for, oldest first. The last is the current target, and
// `install/pack.mjs --nightly` adds the next one. An entry without blobs only names old installs.
export const nightlies = JSON.parse(readFileSync(new URL('./nightlies.json', import.meta.url), 'utf8'));
export const nightly = nightlies.at(-1).release;

// Each supported T3 build pins the Git blobs of every host file the overlay edits.
// A checkout mounts only when all five match one build; mixed sources are refused.
// The panel names each part of T3's contracts, which T3 has since build 6701.
export const hosts = Object.freeze(Object.fromEntries(nightlies.filter(n => n.blobs && Number(n.release.split('.').at(-1)) >= 6701)
  .map(({ release, commit, blobs }) => [release, { commit, blobs }])));

export function blobId(code) {
  return createHash('sha1').update('blob ' + Buffer.byteLength(code) + '\0').update(code).digest('hex');
}

function candidates(code, file, expected, table) {
  const id = blobId(code);
  const names = Object.keys(table).filter(name => table[name].blobs[file] === id && (!expected || name === expected));
  if (!names.length) {
    const label = file.split('/').pop().replace(/\.tsx?$/, '');
    throw new Error('Expected the unmodified T3 ' + label + ' of ' + (expected ?? Object.keys(table).join(' or ')) +
      '. Review the new host first.');
  }
  return names;
}

// Name the build an unmodified host file belongs to; with `expected`, only that build counts.
export function hostOf(code, file, expected, table = hosts) {
  const names = candidates(code, file, expected, table);
  if (names.length !== 1) throw new Error('T3 ' + file + ' is identical in ' + names.join(' and ') + '. Name the build.');
  return names[0];
}

// The build of a whole checkout: one build must pin every file. A Nightly can leave all five as they were, and then the
// newest of those builds is meant, the current target.
export function hostOfSet(sources, table = hosts) {
  let common;
  for (const file of Object.values(files)) {
    if (typeof sources[file] !== 'string') throw new Error('Missing T3 host file ' + file);
    const names = candidates(sources[file].replace(/\r\n/g, '\n'), file, undefined, table);
    common = common ? common.filter(name => names.includes(name)) : names;
  }
  if (!common.length)
    throw new Error('The T3 host files do not form one supported build. Mount one complete, unmodified build.');
  return common.at(-1);
}

// The line where most of the expected lines still stand together, or 0.
function closest(code, wanted) {
  const lines = code.split('\n').map(line => line.trim());
  const parts = wanted.split('\n').map(line => line.trim()).filter(line => line.length > 6);
  let best = 0, line = 0;
  for (let i = 0; i < lines.length; i++) {
    const near = lines.slice(i, i + parts.length + 3);
    const score = parts.filter(part => near.includes(part)).length;
    if (score > best && parts.includes(lines[i])) [best, line] = [score, i + 1];
  }
  return line;
}

// A host file whose code no longer reads as one of our changes assumes.
export class HostChanged extends Error {
  constructor(file, purpose, found, wanted) {
    super(file + ' has changed where AskerDo ' + purpose);
    Object.assign(this, { file, purpose, found, wanted });
  }

  // Told by its line in T3's own file, before any of our changes moved it.
  tell(code) {
    const at = code.indexOf(this.wanted), line = at < 0 ? closest(code, this.wanted) : code.slice(0, at).split('\n').length;
    return this.file + (line ? ':' + line : '') + ' has changed where AskerDo ' + this.purpose + '. ' +
      (this.found ? 'This code is there ' + this.found + ' times' : 'This code is gone') + ':\n' + this.wanted.replace(/^/gm, '    ');
  }
}

// One change to a host file. `find` is the upstream code it relies on, with its neighbours, and
// has to stand there exactly `times` times. A list holds each reviewed wording of that code.
// In `put`, $& is the code found.
export function change(code, file, purpose, find, put, times = 1) {
  const wordings = [find].flat(), counts = wordings.map(text => code.split(text).length - 1);
  const total = counts.reduce((a, b) => a + b);
  const at = counts.findIndex(count => count === times);
  if (total !== times || at < 0) throw new HostChanged(file, purpose, total, wordings[Math.max(0, counts.findIndex(Boolean))]);
  return code.split(wordings[at]).join(put.replaceAll('$&', () => wordings[at]));
}
