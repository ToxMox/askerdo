/* The icon package as the repo committed it. scripts/check-icons.mjs
 * reads the committed bytes rather than repainting the art, and it runs HERE as
 * a function so a drift fails the suite. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, VIEWBOX } from '../scripts/check-icons.mjs';
import { pluginRoot } from '../lib/node-helpers.mjs';

test('the checker is green over every committed icon, and names what it read', () => {
  const { problems, seen } = check(pluginRoot);
  assert.deepEqual(problems, []);
  /* twenty one exports in the manifest plus the five favicon SVGs */
  assert.equal(seen.length, 26);
  for (const line of ['tray-waiting.ico 16:dib 20:dib 24:dib 32:dib 48:dib',
    'tray-light-blocking.ico 16:dib 20:dib 24:dib 32:dib 48:dib',
    'tray-asleep.ico 16:dib 20:dib 24:dib 32:dib 48:dib',
    'tray-light-asleep.ico 16:dib 20:dib 24:dib 32:dib 48:dib',
    'favicon-asleep-32.png 32x32 rgba8',
    'favicon-asleep.svg viewBox ' + VIEWBOX,
    'tray-light-waiting-asleep.ico 16:dib 20:dib 24:dib 32:dib 48:dib',
    'favicon-waiting-asleep.svg viewBox ' + VIEWBOX,
    'app.ico 16:dib 24:dib 32:dib 48:dib 64:dib 128:dib 256:png',
    'favicon-32.png 32x32 rgba8',
    'favicon.svg viewBox ' + VIEWBOX]) {
    assert.ok(seen.includes(line), line);
  }
});

/* THE RESOURCE ICON, read out of the COMMITTED EXE rather than the build
   script: winresource writes each frame's payload verbatim, so a frame of
   app.ico appearing whole in the exe is the resource being there. */
test('the built exe carries app.ico as its resource icon', () => {
  const exe = readFileSync(join(pluginRoot, 'assets', 'askerdo-tray.exe'));
  const app = readFileSync(join(pluginRoot, 'assets', 'app.ico'));
  const count = app.readUInt16LE(4);
  const found = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16;
    const size = app.readUInt32LE(at + 8);
    const offset = app.readUInt32LE(at + 12);
    const frame = app.subarray(offset, offset + size);
    if (exe.includes(frame)) found.push(app[at] === 0 ? 256 : app[at]);
  }
  assert.deepEqual(found, [16, 24, 32, 48, 64, 128, 256],
    'every frame of app.ico rides in the exe as a resource');
});
