/* the name a session that resumes or starts a track takes in the app's session list,
   written as a pattern of tokens in braces. Pure: the settings table checks a pattern, the mod fills one. */

export const NAME_TOKENS = Object.freeze([
  ['project', "the project's folder name, as the AskerDo pane's top line shows it"],
  ['track', "the track's id, such as TR-12"],
  ['leg', 'the leg this session runs: the handoff it resumed from plus one, 1 on a new track'],
  ['track-name', "the track's name"],
  ['workstream', "the workstream's id, such as WS-3"],
  ['workstream-name', "the workstream's name"],
]);

/* the project first, then the track's id with its leg, then the track's name */
export const NAME_DEFAULT = '{project} · {track}.{leg} {track-name}';
export const NAME_MAX = 120;
/* what a name may run to once filled: past it the end is cut */
const FILLED_MAX = 100;
const TOKEN_RE = /\{([^{}]*)\}/g;

/* the braces' words that name no token, each once, in the order typed */
export function unknownTokens(pattern) {
  const known = new Set(NAME_TOKENS.map(([t]) => t));
  const bad = [];
  for (const m of String(pattern ?? '').matchAll(TOKEN_RE)) {
    const t = m[1].trim().toLowerCase();
    if (!known.has(t) && !bad.includes(m[0])) bad.push(m[0]);
  }
  return bad;
}

export const tokenList = () => NAME_TOKENS.map(([t]) => '{' + t + '}').join(', ');

/* facts: { project, track, leg, trackName, workstream, workstreamName }; an empty pattern is the default.
   A token with no fact goes empty and the spaces it leaves close up */
export function fillName(pattern, facts = {}) {
  const p = String(pattern ?? '').trim() || NAME_DEFAULT;
  const f = facts || {};
  const of = { project: f.project, track: f.track, leg: f.leg, 'track-name': f.trackName, workstream: f.workstream, 'workstream-name': f.workstreamName };
  const out = p.replace(TOKEN_RE, (all, t) => {
    const k = t.trim().toLowerCase();
    if (!Object.hasOwn(of, k)) return all;
    const v = of[k];
    return v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim();
  }).replace(/\s+/g, ' ').trim();
  return out.length > FILLED_MAX ? out.slice(0, FILLED_MAX).trim() : out;
}

/* the board's leg number from the newest handoff's id (`TR-12.4` runs leg 5); none yet is leg 1 */
export function legAfter(handoffId) {
  const n = Number((/\.(\d+)$/.exec(String(handoffId || '')) || [])[1]) || 0;
  return n + 1;
}
