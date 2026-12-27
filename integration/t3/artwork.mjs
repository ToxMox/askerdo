// Build-time only. Use the exact SVG bytes from the desktop mod, including its
// media query for light and dark themes. Never load external images or SVG input.
import { markFace, statusPicture, roadMark, roadMarkPicture } from '../../lib/mod-core.mjs';

export const marks = Object.fromEntries([
  {}, { waiting: 1 }, { blocking: 1 }, { asleep: 1 }, { waiting: 1, asleep: 1 },
].map(counts => {
  const face = markFace(counts);
  const { source } = statusPicture({ kind: 'mark', face });
  return [face, 'data:image/svg+xml;base64,' + Buffer.from(source).toString('base64')];
}));

// Make the same choices as the Claude map without importing the host into the renderer.
const byState = flags => Object.fromEntries(['running', 'ready', 'waiting', 'unconfirmed']
  .map(is => [is, roadMark({ is, ...flags })]));
export const road = {
  task: byState({}), review: byState({ review: true }), look: byState({ look: true }),
  done: roadMark({ is: 'done' }), reviewed: roadMark({ is: 'done', review: true }),
  coverage: roadMark({ is: 'done', unreviewed: true }), lock: roadMark({ lock: true }),
};
const symbols = new Set(Object.values(road).flatMap(v => typeof v === 'string' ? v : Object.values(v)));
export const pictures = Object.fromEntries([...symbols].map(mark => {
  const { source } = roadMarkPicture(mark);
  return [mark, 'data:image/svg+xml;base64,' + Buffer.from(source).toString('base64')];
}));
export const artwork = '// Generated from the shared AskerDo desktop pictures.\n' +
  Object.entries({ marks, road, pictures }).map(([name, data]) =>
    'export const ' + name + ' = ' + JSON.stringify(data, null, 2) + ' as const;\n').join('');
