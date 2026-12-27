// What the panel shows of a thread beside its board rows: the timing and reply settings in force, a signed-in
// board page for one press, and the activity past the thread's own track.
import { basename } from 'node:path';
import { boardLoginLink, boardToken, boardUrl, loginUrl } from '../../lib/board-call.mjs';
import { loadConfig } from '../../lib/node-helpers.mjs';
import { checkoutOf, repoOf } from '../../lib/project-id.mjs';
import { feedRows } from '../../server/web/feed.mjs';
import { mainPolicy, normProjectDir, SETTINGS, timingLabel, valuesOf } from '../../server/verbs/profile-rules.mjs';
import { trustedBoardUrl } from './companion-replies.mjs';
import { buildStyleNote } from './contract.mjs';
import { createDriftRead } from './drift.mjs';
import { changedFields, shownLine } from './panel.mjs';
import { chatTitle } from './project-view.mjs';

const percent = n => Number.isSafeInteger(n) && n >= 1 && n <= 99;
const SHOWN = ['main.on', 'main.strategy', 'main.window', 'main.wrap', 'agent.on', 'agent.strategy', 'agent.soft', 'agent.hard', 'agent.remind',
  'agent.hardDeny', 'dispatch.inject', 'dispatch.stateNote', 'dispatch.outputRule', 'pointers.knowledge'];
// The board's labels alone: never a profile's name, rules, record paths or arbitrary values.
export function sharedSettings(eff) {
  const effective = valuesOf(eff), rows = [];
  for (const key of SHOWN) {
    const source = eff.settings[key];
    if (!source || !['built-in', 'default', 'project', 'workstream', 'track'].includes(source.level)) continue;
    const { kind, choices, values } = SETTINGS[key], label = timingLabel(key, effective['main.strategy']), value = effective[key] ?? source.value;
    let shown;
    if (kind === 'bool' && typeof value === 'boolean') shown = value ? 'On' : 'Off';
    if (kind === 'choice' && values.includes(value)) shown = choices[value];
    if (kind === 'percent' && percent(value)) shown = value + '%';
    if (kind === 'tokens' && Number.isSafeInteger(value) && value > 0) shown = value.toLocaleString('en-US') + ' tokens';
    // Keep the source next to the configured number, including on older panels.
    if (shown && value !== source.value && (key === 'main.wrap' || key === 'agent.hard')) {
      const by = key === 'main.wrap' ? 'main.window' : 'agent.soft';
      if (kind === 'percent' ? !percent(source.value) : !Number.isSafeInteger(source.value) || source.value <= 0) continue;
      const configured = kind === 'percent' ? source.value + '%' : source.value.toLocaleString('en-US') + ' tokens';
      rows.push({ key, label: label + ' raised to ' + shown + ' by ' + timingLabel(by, effective['main.strategy']), shown: configured + ' configured', level: source.level });
    } else if (shown) rows.push({ key, label, shown, level: source.level });
  }
  const { on, window, wrap, strategy = 'handoff', ...rest } = mainPolicy(effective), band = eff.settings['band.colour']?.value;
  // Unusable marks, such as a window saved at 99%, leave everything else in force.
  const timed = !Object.keys(rest).length && typeof on === 'boolean' && percent(window) && percent(wrap) && window < wrap && ['checkpoint', 'handoff'].includes(strategy);
  return { ...(timed && { meter: { on, window, wrap, strategy } }), ...(timed && rows.length && { sharedSettings: rows }),
    ...(band && band !== 'none' && SETTINGS['band.colour'].values.includes(band) && { bandColour: band }) };
}

// `cwd` is the thread's folder on this PC, absent for a thread on another one: then only the board's own levels count.
const drifts = new Map();
const driftIn = cwd => { if (!drifts.has(cwd)) { if (drifts.size > 20) drifts.clear(); drifts.set(cwd, createDriftRead()); } return drifts.get(cwd); };
export async function threadSettings(call, { track, cwd, provider, handoff, workstreamName }) {
  const dir = cwd && normProjectDir(cwd), repo = (dir && repoOf(dir)) || undefined;
  const eff = await call('resolveSession', { ...(dir && { cwd: dir, repo, repos: repo ? { [dir]: repo } : {} }), track: track.key, replyPreferences: true });
  const drift = dir && await driftIn(cwd)(cwd, eff).catch(() => undefined);
  const title = chatTitle({ pattern: eff.settings['session.name']?.value, project: dir ? basename(repo ? dir : checkoutOf(dir) || dir) : '',
    track: { id: track.id, name: track.name }, handoff, workstream: track.workstream, workstreamName });
  return { ...sharedSettings(eff), ...(eff.replyPreferences && { styleNote: buildStyleNote({ ...loadConfig(), ...eff.replyPreferences }, provider) }),
    ...(drift && { drift }), ...(title && { chatTitle: title }) };
}

// The board's address, and a link that signs a browser in once where the board can give one.
export async function boardPage(next, limit = 4000) {
  const token = boardToken(), base = trustedBoardUrl(boardUrl(), token);
  if (base.pathname !== '/') throw new Error('The board is not served at its root');
  const link = next && await Promise.race([boardLoginLink(next, { url: base.href, token }), new Promise(done => { setTimeout(done, limit).unref?.(); })]).catch(() => undefined);
  const page = link?.url && new URL(loginUrl(base.href, link.url));
  return { origin: base.origin, ...(base.protocol === 'http:' && !['127.0.0.1', '[::1]'].includes(base.hostname) && { configured: true }),
    ...(page && page.origin === base.origin && /^\/login\/[\w-]{16,256}$/.test(page.pathname) && !page.search && !page.hash && { page: page.pathname }) };
}

export function activityRows({ lines, wsNames }, own) {
  if (!Array.isArray(lines) || lines.length > 300) throw new Error('Invalid activity');
  const label = value => shownLine(value, 160);
  if (own) {
    const mine = line => own.some(id => line.by === 'session:' + id || line.by === 'user:' + id || line.for === id);
    const by = Map.groupBy(lines, mine);
    return [...activityRows({ lines: by.get(false) ?? [], wsNames }),
      ...activityRows({ lines: by.get(true) ?? [], wsNames }).map(row => ({ ...row, by: 'chat' }))].sort((a, b) => b.at - a.at);
  }
  // A setting or rule list put on a record is logged under the list's own name, never the record's.
  const names = new Map(lines.filter(line => line.kind !== 'profile').map(line => [line.id, line.name]));
  return feedRows(lines.map(line => line.kind === 'profile' ? { ...line, name: names.get(line.id) ?? '' } : line), { wsNames }).flatMap(row => {
    if (row.heading || !/^(?:T-|TR-|WS-|K-|Q)[1-9]\d*(?:\.\d+)?$/.test(row.id)) return [];
    const at = Date.parse(row.ts), action = label(row.act);
    if (!(at >= 0) || !action || action.length > 100) return [];
    return [{ id: row.id, at, action, count: row.count, ...changedFields(row.fields), name: row.kind === 'handoff' ? '' : label(row.name), place: label(row.ws || row.project) }];
  });
}
