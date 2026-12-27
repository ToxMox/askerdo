/* A map press is always explicit about its scope. Preview runs the very same verb
   inside a rolled-back savepoint, including profile selection, drops and conflicts. */
import { createHash } from 'node:crypto';
import { readTx, tx } from '../db.mjs';
import { UsageError } from '../verbs/labels.mjs';
import { loadProfiles, settingsSet, settingsUnset, sharedProjectRecord } from '../verbs/profiles.mjs';
import { SETTINGS, activeAt, adjustedLimits, profileOf, settingsOf, settingRows, subAt } from '../verbs/profile-rules.mjs';
import { mapGraph } from './map-graph.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = message => { throw new UsageError(message); };
const allowed = key => Object.hasOwn(SETTINGS, key) && !SETTINGS[key].list &&
  !SETTINGS[key].contract && !SETTINGS[key].defaultOnly;
/* Each upper limit by the keys whose edit can move it. */
const UPPER = { 'main.window': 'main.wrap', 'main.wrap': 'main.wrap', 'agent.soft': 'agent.hard', 'agent.hard': 'agent.hard' };
const current = 'Settings or connections changed. Reload the map and review again.';

function inventory(db) {
  const data = loadProfiles(db);
  const nodes = mapGraph(db, data);
  const byId = new Map(nodes.map(n => [n.id, n]));
  const fields = db.stmt(`SELECT key, workstream, json_extract(fields,'$.profiles') AS adds,
    json_extract(fields,'$.profileDrops') AS drops FROM records WHERE kind IN ('workstream','track','task') ORDER BY key`).all();
  const work = new Map(fields.map(r => [r.key, r]));
  const ws = new Map(nodes.filter(n => n.kind === 'workstream').map(n => [n.key, n]));
  const level = n => {
    const c = { level: n.kind, key: n.key ? n.id.split(':')[0] : n.record || n.repo, ref: n.record || n.repo };
    if (n.repo) c.repo = n.repo;
    if (n.key) {
      const row = work.get(n.key);
      c.held = { add: JSON.parse(row.adds || '[]'), drop: JSON.parse(row.drops || '[]') };
    }
    return c;
  };
  const levels = new Map(nodes.map(n => [n.id, level(n)]));
  const pick = id => byId.get(id) || fail('This item is no longer on the settings map.');
  function routes(n) {
    const tail = [];
    if (n.kind === 'task') {
      tail.unshift(n);
      n = pick(n.parents[0]);
    }
    if (n.kind === 'track') {
      tail.unshift(n);
      n = pick(n.parents[0]);
    }
    // A task can name its own workstream in addition to its track.
    if (tail.at(-1)?.kind === 'task') n = ws.get(work.get(tail.at(-1).key).workstream) || n;
    if (n.kind === 'workstream') {
      tail.unshift(n);
      return n.parents.map(id => id === 'default' ? [id, ...tail.map(t => t.id)] : ['default', id, ...tail.map(t => t.id)]);
    }
    return [n.kind === 'default' ? ['default', ...tail.map(t => t.id)] : ['default', n.id]];
  }
  const paths = new Map(nodes.map(n => [n.id, routes(n)]));
  const chain = ids => ids.map(id => levels.get(id));
  return { data, nodes, pick, chain, paths, revision: digest([nodes, fields, data]) };
}

function view(inv, focus, project) {
  const target = inv.pick(focus || 'default');
  const paths = inv.paths.get(target.id);
  const ids = project ? paths.find(path => path[1] === project && inv.pick(project).kind === 'project') : paths[0];
  if (!ids) fail('This project does not contain the selected item.');
  const chain = inv.chain(ids);
  const rows = settingRows(inv.data, chain, null, { board: true, under: [] })
    .filter(r => allowed(r.key) && r.editable)
    .map(({ key, label, tab, kind, line, takes, value, layer, min, max, values, choices }) => ({
      key, label, tab, kind, line, takes, value, min, max, values, choices,
      source: ids[chain.findIndex(c => c.level === layer)] || null,
    }));
  const adjusted = adjustedLimits(Object.fromEntries(rows.map(r => [r.key, r.value])));
  for (const r of rows) if (adjusted[r.key]) r.adjusted = adjusted[r.key];
  return { focus: target.id, project: chain[1]?.level === 'project' ? ids[1] : '',
    projects: paths.map(p => p[1]).filter(id => id && inv.pick(id).kind === 'project'), rows };
}

export function mapModel(db, { focus, project } = {}) {
  return readTx(db, () => {
    const inv = inventory(db);
    const nodes = inv.nodes.map(({ id, kind, name, parents }) => {
      const sub = subAt(inv.data, inv.chain([id])[0]);
      const own = new Set(sub.add.flatMap(n => Object.keys(settingsOf(profileOf(inv.data, n))).filter(allowed)));
      const projects = inv.paths.get(id).map(path => path[1]).filter(p => p && inv.pick(p).kind === 'project');
      return { id, kind, name, parents, projects, own: [...own], drops: sub.drop.length };
    });
    // A link from a record page can name the immutable key of an older label holder.
    const selected = inv.nodes.find(n => n.key && n.key === focus)?.id || focus;
    return { ...view(inv, selected, project), nodes, revision: inv.revision };
  });
}

// The upper limit in force on each side of an edit to its pair, when either side is adjusted.
function limitsOf(key, before, after) {
  const upper = UPPER[key];
  const [was, now] = [before, after].map(v => v.rows.find(r => r.key === upper));
  if (!was?.adjusted && !now?.adjusted) return null;
  return [{ key: upper, before: was.adjusted?.value ?? was.value, after: now.adjusted?.value ?? now.value, by: now.adjusted?.by ?? null }];
}

// Resolve just the changed key for every real route, including workstreams shared
// by multiple projects. One task counts once even if both of its routes change.
function readings(inv, key) {
  const result = new Map();
  for (const n of inv.nodes) for (const ids of inv.paths.get(n.id)) {
    const active = activeAt(inv.data, inv.chain(ids));
    let value = SETTINGS[key].def, source = null;
    for (let i = active.length - 1; i >= 0; i--) {
      const found = active[i].findLast(p => settingsOf(profileOf(inv.data, p))[key] !== undefined);
      if (found) { source = ids[i]; value = settingsOf(profileOf(inv.data, found))[key]; break; }
    }
    result.set(JSON.stringify(ids), { source, value: JSON.stringify(value), ids, node: n });
  }
  return result;
}

export function mapChange(db, form, device, save = false) {
  return tx(db, () => {
    const { focus, project, key, op, value, revision, confirmation } = form;
    if (!device || !focus || !allowed(key) || !['set', 'unset'].includes(op) ||
        (op === 'set' && typeof value !== 'string')) fail('Choose a setting and a place to change it.');
    const inv = inventory(db);
    if (inv.revision !== revision) fail(current);
    const target = inv.pick(focus);
    const selected = v => v.rows.find(r => r.key === key) || fail(current);
    const viewBefore = view(inv, focus, project);
    const before = selected(viewBefore);
    if (op === 'unset' && before.source !== focus) fail('This value is inherited.');
    const previous = readings(inv, key);
    const input = { at: target.kind, key, record: target.record || sharedProjectRecord(target.repo), repo: target.repo };
    const actor = { pc: device, user: true };
    db.exec('SAVEPOINT map_change');
    try {
      const change = op === 'set' ? settingsSet(db, { ...input, value }, actor, { localOverride: true }) : settingsUnset(db, input, actor);
      const next = inventory(db);
      const viewAfter = view(next, focus, project);
      const after = selected(viewAfter);
      const limits = limitsOf(key, viewBefore, viewAfter);
      const affected = new Map(), exceptions = new Set();
      for (const [path, row] of readings(next, key)) {
        const old = previous.get(path);
        if (!old) fail('The change would alter project membership. Review the project profiles first.');
        previous.delete(path);
        const { node, ids } = row;
        if (row.value !== old.value || row.source !== old.source) {
          affected.set(node.id, { id: node.id, kind: node.kind, name: node.name, outside: !ids.includes(focus) || affected.get(node.id)?.outside === true });
        } else if (ids.includes(focus) && node.id !== focus) {
          const lower = ids.slice(ids.indexOf(focus) + 1);
          if (lower.includes(row.source) || next.chain(lower).some(c => subAt(next.data, c).drop.includes(change.profile))) exceptions.add(node.id);
        }
      }
      if (previous.size) fail('This change would remove a project from the map. Use All settings to review it.');
      for (const id of affected.keys()) exceptions.delete(id);
      const impact = { label: before.label, before: before.value, after: after.value,
        source: after.source, affected: [...affected.values()], exceptions: exceptions.size, profile: change.profile,
        ...(limits ? { limits } : {}) };
      const proof = digest([device, revision, focus, project, op, key, value, impact]);
      if (save && confirmation !== proof) fail(current);
      if (!save) db.exec('ROLLBACK TO map_change');
      db.exec('RELEASE map_change');
      return { ...impact, confirmation: proof };
    } catch (e) {
      db.exec('ROLLBACK TO map_change; RELEASE map_change');
      throw e;
    }
  });
}
