import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nightlies } from './hosts.mjs';

// What a replay runs from a T3 checkout. Nightlies can share a driver and lockfile (6574 and
// 6587 do), so the desktop window names the build too.
const parts = {
  driver: 'apps/server/scripts/dev-replay-agent.ts',
  bin: 'apps/server/src/bin.ts',
  lock: 'pnpm-lock.yaml',
  desktop: 'apps/desktop/src/window/DesktopWindow.ts',
  presenter: 'packages/client-runtime/src/userMessage.ts',
};
const pins = [
  { release: 'v0.1.16', fixtures: 'src/orchestration-v2/testkit/fixtures', replay: {
    driver: 'e38701b7d88d80dbbed5877e92aa927c4d4d731653faed1410cdde949e6635a5',
    bin: 'a4f0563645948c97f124f4175aac1bb7ebdb983dc78f749b0cb35345fcd29305',
    lock: '0452ab4286670a116abb1e5351e68c05d12d10e184afec89a8d68678e0ff5ec2',
    desktop: '9a981c07759047e1bbb38b62774aa22ac13c6a3078fdb091c53dd01df33b6c46',
    presenter: 'a52f0cc6961cafd88be1cefb0a95f91bede62a72c9ff968c79722bbf1bf98fe8',
  } },
  // The nightly moved the ACP transcripts into the server testkit.
  ...nightlies.filter(n => n.replay).map(({ release, replay }) => ({ release, replay, fixtures: 'testkit/fixtures' })),
];

export const replayHashes = source => Object.fromEntries(Object.entries(parts).map(([part, file]) =>
  [part, createHash('sha256').update(readFileSync(join(source, file), 'utf8').replaceAll('\r\n', '\n')).digest('hex')]));

// The presenter is checked where it is used.
export function replaySource(source) {
  const here = replayHashes(source);
  // Two T3 versions can leave all four as they were, and then the newest is meant.
  const pin = pins.findLast(({ replay }) => Object.keys(parts).every(part => part === 'presenter' || replay[part] === here[part]));
  if (!pin) throw new Error('Expected a pinned T3 replay agent, CLI, lockfile and desktop window');
  return { release: pin.release, fixtures: pin.fixtures, desktop: pin.replay.desktop, presenter: pin.replay.presenter, replay: join(source, parts.driver), bin: join(source, parts.bin) };
}
