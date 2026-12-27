/* The settings map's navigation graph: Everywhere, each project the board can name,
   and every workstream, track and task, each with its parents in resolution order
   and the record the settings verb takes for it. Navigation only: it resolves nothing. */
import { createHash } from 'node:crypto';
import { resolveRecord } from '../verbs/labels.mjs';
import { REPO_KEY, isDirKey, isRepoKey, normProjectDir } from '../verbs/profile-rules.mjs';

const KINDS = ['workstream', 'track', 'task'];
const listOf = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []);
const jsonList = (s) => { try { return listOf(JSON.parse(s)); } catch { return []; } };
const isDir = (s) => /^([A-Za-z]:)?\//.test(String(s).trim().replace(/\\/g, '/'));
const dirOf = (s) => { try { return normProjectDir(s); } catch { return null; } };
/* the identities sameDir and a shared name compare by */
const dirId = (d) => d.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
// The settings verb indexes remote subscriptions by their exact shared name.
const repoId = (r) => String(r).trim();
const parts = (s) => String(s).replace(/\\/g, '/').split('/').filter(Boolean);
const byNum = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });

/* Every project the subscriptions and the workstreams name: a remote with the folders
   its entry lists, else a folder alone. `of` maps a name to its project, never guessing a
   folder's remote: only a remote entry listing the folder ties them (as projectKeys does). */
function projectsOf(data, wsRows) {
  const byRepo = new Map();
  const byDir = new Map();
  const dirRepo = new Map();
  const subs = Object.entries(data.subscriptions || {});
  const repoProject = (name) => {
    const id = repoId(name);
    if (!byRepo.has(id)) byRepo.set(id, { ident: 'repo:' + id, repo: String(name).trim(), dirs: [] });
    return byRepo.get(id);
  };
  for (const [k, v] of subs) {
    if (!isRepoKey(k) || !k.slice(REPO_KEY.length).trim()) continue;
    const p = repoProject(k.slice(REPO_KEY.length));
    for (const raw of listOf(v && v.dirs)) {
      const d = dirOf(raw);
      if (!d || p.dirs.some((x) => dirId(x) === dirId(d))) continue;
      p.dirs.push(d);
      if (!dirRepo.has(dirId(d))) dirRepo.set(dirId(d), p);
    }
  }
  const dirProject = (d) => {
    const id = dirId(d);
    if (dirRepo.has(id)) return dirRepo.get(id);
    if (!byDir.has(id)) byDir.set(id, { ident: 'dir:' + id, dir: d });
    return byDir.get(id);
  };
  const of = (name) => (isDir(name) ? (dirOf(name) ? dirProject(dirOf(name)) : null) : repoProject(name));
  /* subscription keys keep the user's spelling, so they claim a folder before a lowercased shared name */
  for (const [k] of subs) if (isDirKey(k) && dirOf(k)) dirProject(dirOf(k));
  for (const w of wsRows) for (const d of jsonList(w.dirs)) if (dirOf(d)) dirProject(dirOf(d));
  const wsProjects = new Map();
  for (const w of wsRows) {
    /* chainOver's order: the shared names first, then the folders */
    const seen = [];
    for (const n of [...jsonList(w.repos), ...jsonList(w.dirs)]) {
      const p = of(n);
      if (p && !seen.includes(p)) seen.push(p);
    }
    wsProjects.set(w.key, seen);
  }
  return { all: [...byRepo.values(), ...byDir.values()], wsProjects };
}

/* 'p-' and a hash prefix of the project's identity, lengthened only where two collide. */
function projectIds(all) {
  const hex = all.map((p) => createHash('sha256').update(p.ident).digest('hex'));
  let len = 12;
  const ids = () => hex.map((h) => 'p-' + h.slice(0, len));
  while (new Set(ids()).size < all.length && len < 64) len += 4;
  ids().forEach((id, i) => { all[i].id = id; });
}

/* The last path part, with parts added where two projects would read the same. */
function projectNames(all) {
  const full = (p) => parts(p.repo || p.dir);
  const tail = (p, n) => full(p).slice(-n).join('/') || p.repo || p.dir;
  const depth = new Map(all.map((p) => [p, 1]));
  for (let round = 0; round < 64; round++) {
    const groups = new Map();
    for (const p of all) {
      const k = tail(p, depth.get(p)).toLowerCase();
      groups.set(k, [...(groups.get(k) || []), p]);
    }
    let grew = false;
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      for (const p of g) if (depth.get(p) < full(p).length) { depth.set(p, depth.get(p) + 1); grew = true; }
    }
    if (!grew) break;
  }
  const names = all.map((p) => tail(p, depth.get(p)));
  /* a remote and a folder still alike after every part say which they are */
  names.forEach((n, i) => {
    const twin = names.some((m, j) => j !== i && m.toLowerCase() === n.toLowerCase());
    all[i].name = twin ? n + (all[i].repo ? ' (remote)' : ' (folder)') : n;
  });
}

/* Work record ids: the label its holder resolves by, else the label and the key, else the key. */
function workIds(db, rows) {
  const byLabel = new Map();
  for (const r of rows) if (r.label) byLabel.set(r.kind + ' ' + r.label, [...(byLabel.get(r.kind + ' ' + r.label) || []), r]);
  const ids = new Map();
  for (const group of byLabel.values()) {
    const holder = group.length > 1 ? resolveRecord(db, group[0].label, { kinds: [group[0].kind] }) : group[0];
    for (const r of group) ids.set(r.key, holder && r.key === holder.key ? r.label : r.label + ':' + r.key);
  }
  for (const r of rows) if (!ids.has(r.key)) ids.set(r.key, r.key);
  return ids;
}

/* mapGraph(db, data): data is loadProfiles(db). Nodes come Everywhere, projects,
   workstreams, tracks, tasks; each parent id names a node in the list. */
export function mapGraph(db, data) {
  const rows = db.stmt(`SELECT r.key, r.kind, r.label, r.title, r.workstream,
      CASE WHEN r.kind = 'workstream' THEN json_extract(r.fields, '$.projectRepos') END AS repos,
      CASE WHEN r.kind = 'workstream' THEN json_extract(r.fields, '$.projects') END AS dirs,
      ti.track AS onTrack
    FROM records r LEFT JOIN track_items ti ON ti.task = r.key
    WHERE r.kind IN ('workstream', 'track', 'task') ORDER BY r.id`).all();
  const { all, wsProjects } = projectsOf(data || { subscriptions: {} }, rows.filter((r) => r.kind === 'workstream'));
  projectIds(all);
  projectNames(all);
  const ids = workIds(db, rows);
  const kindOf = new Map(rows.map((r) => [r.key, r.kind]));
  const up = (key, kind) => (key && kindOf.get(key) === kind ? ids.get(key) : null);

  const out = [{ id: 'default', kind: 'default', name: 'Everywhere', parents: [], record: 'default' }];
  const projects = all.map((p) => ({
    id: p.id, kind: 'project', name: p.name, parents: ['default'],
    record: p.repo ? p.dirs[0] || null : p.dir, ...(p.repo ? { repo: p.repo } : {}),
  }));
  out.push(...projects.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }) || a.id.localeCompare(b.id)));

  const work = rows.map((r) => {
    let parents;
    if (r.kind === 'workstream') parents = (wsProjects.get(r.key) || []).map((p) => p.id);
    else if (r.kind === 'track') parents = [up(r.workstream, 'workstream')];
    else parents = [up(r.onTrack, 'track') || up(r.workstream, 'workstream')];
    parents = parents.filter(Boolean);
    const id = ids.get(r.key);
    return { id, kind: r.kind, name: String(r.title || '').trim() || r.label || r.key, parents: parents.length ? parents : ['default'], record: r.key, key: r.key };
  });
  /* alike titles within a kind carry their id */
  const seen = new Map();
  for (const n of work) { const k = n.kind + ' ' + n.name.toLowerCase(); seen.set(k, (seen.get(k) || 0) + 1); }
  for (const n of work) if (seen.get(n.kind + ' ' + n.name.toLowerCase()) > 1) n.name += ' (' + n.id + ')';
  for (const kind of KINDS) out.push(...work.filter((n) => n.kind === kind).sort((a, b) => byNum(a.id, b.id)));
  return out;
}
