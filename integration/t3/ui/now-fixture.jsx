// Scenes for now-check.mjs. It loads this text into the checkout, so imports are relative to apps/web/src.
import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
import { useMemo, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PortalContainerContext } from './components/ui/portal-container';
import { AgentRow } from './components/askerdo/AgentRow';
import { NowView } from './components/askerdo/NowView';
import { PanelContext } from './components/askerdo/panelContext';
import { useAgentLinks } from './components/askerdo/useAgentTasks';
import { useDesk } from './components/askerdo/useDesk';
import { threadClient } from './components/askerdo/threadPanel';

const now = Date.now(), min = 60_000;
window.presses = [];
const calls = { push: ([name, body]) => press(name)(body.question, body.pick) };
const press = name => (...rest) => { window.presses.push([name, ...rest.map(r => r?.name ?? r)]); };
const claude = { driver: 'claudeAgent', name: 'Claude' }, codex = { driver: 'codex', name: 'Codex' }, anti = { driver: 'antigravity', name: 'Antigravity' };
let made = 0;
export function agent(name, facts = {}) {
  const id = 'agent-' + ++made;
  return { id: () => id, name, depth: 0, kind: 'builtin', status: 'running', state: 'running', active: true, machine: 'This PC', remote: false,
    logo: claude, model: 'Opus 5.6', effort: 'High', started: now - 12 * min, updated: now, doing: 'Working', ledger: () => id,
    chat: () => ({ environmentId: 'here', threadId: id }), stop: () => ({}), ...facts };
}
const read = new Map();
// T3 has a context figure for its own chats alone. Claude's own agents get theirs from AskerDo.
const contexts = { chat: 'claude-opus-5-6', rows: [] }, digests = [];
const reading = (a, { used, limit, compacts, at, ...calls }) => {
  read.set(a.id(), a.kind === 'chat' ? { ...calls, used, limit, compacts, at } : calls);
  if (used && a.kind === 'builtin' && a.logo === claude) digests.push(crypto.subtle.digest('SHA-256', new TextEncoder().encode(a.id())).then(hash => contexts.rows.push({
    agent: [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join(''), used, model: contexts.chat, at, ...(limit < 400000 && { compactedAt: limit }) })));
  return a;
};
const chatContext = { usedTokens: 136000, maxTokens: 1000000, autoCompactThreshold: 400000, updatedAt: new Date(now - 2 * min).toISOString() };
export const crew = [
  reading(agent('Background helper', { doing: 'Running the helper tests', started: now - 38 * min, branch: 't664-helper', checkout: 'own', background: 1 }),
    { used: 212000, limit: 400000, compacts: true, at: now - 4000, calls: 342, last: now - 4000 }),
  reading(agent('Helper tests', { depth: 1, doing: 'Reading a test file', started: now - 6 * min }), { calls: 63, last: now, calling: true }),
  reading(agent('Mac worker check', { kind: 'chat', writable: true, machine: 'Studio Mac', remote: true, request: 'approval', requestedAt: now - 2 * min, state: 'needsYou', status: 'waiting',
    doing: 'Waits for your approval', mode: 'Asks before commands and edits', started: now - 21 * min }), { used: 96000, limit: 400000, compacts: true, at: now - 2 * min, calls: 120, last: now - 2 * min }),
  reading(agent('Installer test', { kind: 'chat', writable: true, machine: 'Game PC', remote: true, logo: codex, model: 'Astra', pr: { number: 12, url: 'https://github.com/a/b/pull/12' },
    doing: 'Unpacking the download', started: now - 14 * min }), { used: 372000, limit: 400000, compacts: true, at: now - 9000, calls: 88, last: now - 9000 }),
  agent('Layout sweep', { logo: codex, model: 'Astra', doing: 'Reading the styles', started: now - 3 * min }),
  agent('Mac second check', { kind: 'chat', machine: 'Studio Mac', remote: true, offline: true, stop: undefined, doing: 'Reading the test log', started: now - 18 * min }),
  agent('Look review', { kind: 'chat', logo: anti, model: 'Neon', status: 'failed', state: 'failed', active: false, limited: true, resumes: now + 60 * min,
    doing: 'Limit reached, resumes 2:40 PM', started: now - 9 * min, ended: now - min }),
  reading(agent('Watches the release build and reports each failing check with its log', { doing: 'Waiting for the long build of the whole workspace to end', started: now - 95 * min }),
    { used: 41000, limit: 200000, at: now - 9 * min, calls: 1204, last: now - 7 * min }),
];
const readings = { get: a => read.get(a.id()), watch: () => () => {} };
const actions = { stop: async a => { press('stop')(a); return window.fail; }, open: press('open'), message: async (a, text) => { press('message')(a, text); return window.fail; } };

function Agents() {
  const links = useAgentLinks(crew, undefined, contexts, chatContext);
  return <div className="space-y-5 text-xs">{(innerWidth < 400 ? ['narrow'] : innerWidth < 1000 ? ['two'] : ['two', 'one']).map(layout => <div key={layout} role="list">
    {crew.map(a => <AgentRow key={a.id()} agent={a} actions={actions} readings={readings} layout={layout} measured={links.measured(a)} />)}</div>)}</div>;
}

const words = ['Read the brief', 'Write the reconnect step', 'Cover a restart of the helper', 'Handle a chat that moved', 'Reconnect after a restart (K-31)', 'Take over a held track', 'Settings button in the header'];
const checks = (at, total = words.length) => words.slice(0, total).map((text, i) => ({ n: i + 1, text, state: i < at ? 'done' : i === at ? 'current' : 'open' }));
const work = (id, at, total, workers, commit) => ({ id, total, start: 0, workers, checks: checks(at, total), ...(commit && { commit }) });
const question = (id, name, ask, facts = {}) => ({ id, name, kind: 'choice', ask, because: 'It decides where the build runs.', blocking: true, pick: 'a', path: '/r/' + id, askedAt: now - 9 * min, from: { track: 'TR-19' }, waiting: [],
  options: [{ type: 'a', option: 'The projects folder', then: 'The build starts there.' }, { type: 'b', option: 'A new folder', then: 'It is made first.', catch: 'Takes a second copy.' }], ...facts });
const track = { id: 'TR-19', name: 'Bring AskerDo to T3', goal: '', done: 12, total: 20,
  inHand: [{ id: 'T-672', name: 'Set up the game PC', unconfirmed: false }, { id: 'T-664', name: 'Chats connect themselves', unconfirmed: false }, { id: 'T-660', name: 'Install without build tools', unconfirmed: false }],
  work: [work('T-672', 1, 4, [{ kind: 'self', name: '', ran: '12m' }]),
    work('T-664', 4, 7, [{ kind: 'agent', name: 'Background helper', ran: '38m' }, { kind: 'agent', name: 'Helper tests', ran: '6m' }], '3e1f0c2'),
    { ...work('T-660', 1, 3, [{ kind: 'agent', name: 'Installer check', ran: '14m' }]), checks: [{ n: 1, state: 'done', text: 'Read the brief' }, { n: 2, state: 'struck', text: 'Ask for the tools' },
      { n: 3, state: 'current', text: 'Unpack without them' }, { n: 4, state: 'open', text: 'Try it on the game PC' }] }],
  focus: { id: 'T-672', since: now - 40 * min, steps: { done: 1, total: 4 }, waits: [], intent: 'Everything on the game PC runs from one folder.' },
  ready: [{ id: 'T-701', name: 'Write the upgrade notes' }, { id: 'T-702', name: 'Check the panel in the light theme' }, { id: 'T-703', name: 'Settings search' }, { id: 'T-704', name: 'Release' }],
  finished: [{ id: 'T-669', name: 'Pickup in a different folder', at: now - 32 * min, commit: 'a91be44' }, { id: 'T-668', name: 'Older one', at: now - 300 * min }] };
const panel = { questions: [question('Q90', 'Project folder', 'Which folder holds the project there?', { waiting: [{ id: 'T-672' }] }),
  question('Q91', 'Panel font', 'Should the panel follow the chat font size?', { blocking: false })], track, workers: null, continuity: null };
const call = { id: 'c1', kind: 'override', text: 'Take back the ruling on phone colors (1 record).', why: 'the ruling was saved from a pasted log', since: now - 19 * min, choices: [
  { label: 'Withdraw', does: 'Withdraws K-31 now.', ticket: 'c'.repeat(64), confirm: true }, { label: 'Keep', does: 'Leaves K-31 as written.', ticket: 'b'.repeat(64) }] };
const project = { page: { at: now, agents: contexts, project: 'AskerDo', questions: [], calls: [call], tracks: { ready: [], elsewhere: [], parked: [], totals: { ready: 2, elsewhere: 0, parked: 0 } },
  totals: { questions: 0, blocking: 0, calls: 1 } },
  refresh: async () => press('refresh')(), client: { choose: async (c, sure) => { press('choose')(c.label, sure); return { status: window.fail ? 'refresh' : 'saved' }; } } };
const delivery = { blocked: null, working: false, releasable: false, state: () => undefined, send: async (op, text) => { press('send')(text); return { accepted: !window.fail, detail: 'Finish the slash command first.' }; } };
const board = { panel, delivery, draftText: () => 'Added to your draft.', locateBoard: async () => ({ kind: 'real', origin: 'https://board.invalid' }) };
const steps = ['Read what the band needs', 'Draw the agent row', 'Wire the live figures', 'Check it at four widths'].map((text, i) => ({ id: 's' + i, text, status: i < 2 ? 'completed' : i === 2 ? 'running' : 'pending' }));
const background = [{ id: () => 'b1', kind: 'command', name: 'Build the web client', command: 'pnpm --filter web run build\n  --log-level error', started: now - 3 * min, awaited: true },
  { id: () => 'b2', kind: 'monitor', name: 'Watch the release checks', started: now - 41 * min }];
const roster = list => ({ total: list.length, active: list.filter(a => a.active).length, summary: '', groups: [], recent: [], list, actions, readings });
const session = facts => ({ working: true, compacting: false, active: true, logo: claude, model: 'Opus 5.6', context: chatContext, limits: null, agents: 0, steps, onAgents: press('all'),
  signal: { previous: false, open: 2, unfinished: false, waiting: null, background: false }, activity: { entries: [], compactions: 0, partial: false, handoffs: 0, background,
    step: { id: () => 's1', kind: 'command', name: 'Build the parts for the Mac', command: 'node pack.mjs --mac', started: now - 3 * min, more: 2 } }, ...facts });
const crewOf = (n, facts = {}) => Array.from({ length: n }, (_, i) => reading(agent('Sweep part ' + (i + 1), { depth: 1, doing: 'Reading file ' + (i + 1), started: now - (n - i) * min, ...facts }),
  { calls: 10 + i, last: now - i * 1000, ...(i % 5 && { used: 30000 * (i % 12 + 1), limit: 400000, compacts: true, at: now }) }));
const many = [...crew.slice(0, 2), agent('Installer check', { kind: 'chat', logo: codex, model: 'Astra', doing: 'Unpacking the download' }), agent('Whole project sweep', { kind: 'workflow', doing: 'Reading every file', effort: undefined }), ...crewOf(18), crew[2],
  ...Array.from({ length: 12 }, (_, i) => agent('Solo helper ' + (i + 1), { started: now - i * min }))];
const ended = [agent('Different folder fix', { status: 'completed', state: 'done', active: false, ended: now - 4 * min, started: now - 38 * min, doing: 'Merged, with its own tests passing' }),
  agent('Old check', { status: 'failed', state: 'failed', active: false, ended: now - 90 * min, started: now - 100 * min, doing: 'The build ran out of memory', error: 'The build ran out of memory' })];
const idle = { working: false, active: false, steps: undefined, activity: undefined, roster: undefined };
const missing = { kind: 'missing', label: 'Not connected', title: '', detail: '', warning: false };
const long = 'Make every single surface that names a project, a track or a chat show the picked icon and the whole name in each language we support';
const base = { go: press('go'), open: press('page'), session: session({ roster: roster([...crew, agent('Installer check', { kind: 'chat', logo: codex, model: 'Astra', doing: 'Unpacking the download' }), ...ended]) }), board, project };
// The main thread has no task of its own here. One agent works, and another thread has a task of the same track.
const alone = agent('T-776: Docs repair', { doing: 'Rewriting the guide', started: now - 9 * min, branch: 't776-docs', checkout: 'own' });
const lane = { ...track, id: 'TR-164', name: 'The panel tells the truth about its own thread', done: 9, total: 15, focus: undefined, finished: [],
  inHand: [{ id: 'T-776', name: 'Put the finished work together', unconfirmed: false }],
  work: [work('T-776', 2, 5, [{ kind: 'agent', name: 'Docs repair', ran: '9m' }])] };
const mapped = { counts: { ready: 1, waiting: 0, running: 2, unconfirmed: 0, reviews: 0 }, reviewed: 0, looks: 0, uncovered: 0, coverage: [], held: false,
  rows: [{ id: 'T-774', name: 'Check the setup on the Mac', state: 'running', review: false, waits: [], dependencies: [], otherSession: true }] };
const calmProject = { ...project, page: { ...project.page, calls: [] } };
// One agent on each of eight tasks, one of them on two, and the main thread on its own.
const fleetTasks = [['T-701', 'The old checkout pages and their links are gone', 'remove the old checkout'], ['T-702', 'A gift card is an ordinary product that also has a balance, and the cart takes both', 'gift cards'],
  ['T-703', 'The shop opens its own delivery window', 'its own delivery window'], ['T-704', 'Search that forgives a typing mistake', 'forgiving search'], ['T-705', 'Pictures that load as they come into view', 'late pictures'],
  ['T-706', 'A size table for shoes', 'the size table'], ['T-707', 'Order mails in plain text too', 'plain order mails']];
const fleet = fleetTasks.map(([id, , job], i) => reading(agent(id + ': ' + job, { doing: i % 2 ? 'Running the cart tests' : 'Running cd D:/work/project && node scripts/check.mjs --all', started: now - (i + 5) * min }),
  { used: 60000 + i * 48000, limit: 400000, compacts: true, at: now - 1000, calls: 30 + i * 7, last: now - (i === 5 ? 6 * min : i * 9000), calling: i === 0 }));
const fleetTrack = { ...track, finished: [], inHand: [['T-700', 'Put the finished work together'], ...fleetTasks].map(([id, name]) => ({ id, name, unconfirmed: false })),
  work: [work('T-700', 1, 3, [{ kind: 'self', name: '', ran: '9m' }]), ...fleetTasks.slice(0, 5).map(([id, , job], i) => work(id, i, 5 + i % 3, [{ kind: 'agent', name: job, ran: '9m' }]))], focus: undefined };
const states = {
  fleet: { ...base, session: session({ roster: roster([...fleet, agent('T-707: check the mails on the Mac', { kind: 'builtin', machine: 'Studio Mac', logo: codex, model: 'Astra', doing: 'Opening the first mail' }),
    agent('Look up the old price list', { doing: 'Reading the package' }), ...ended]) }), board: { ...board, panel: { ...panel, questions: [question('Q90', 'First folder', 'Which folder should the window open first?', { waiting: [{ id: 'T-703' }] })], track: fleetTrack } } },
  oneagent: { ...base, project: calmProject, session: session({ roster: roster([alone]) }), board: { ...board, panel: { ...panel, questions: [], track: { ...lane, map: mapped } } } },
  normal: { ...base, since: { new: 0, started: 0, done: 1 } },
  crowded: { ...base, session: session({ roster: roster([...many, ...ended]) }) },
  quiet: { ...base, session: session(idle), project: { ...project, page: { ...project.page, calls: [] } }, board: { ...board, panel: { ...panel, questions: [], track: { ...track, inHand: [], work: [], finished: [] } } } },
  loading: { ...base, session: session(idle), project: undefined, board: undefined, connection: { ...missing, kind: 'checking' } },
  // The board was never read, so nothing about a track is known.
  away: { ...base, session: session(idle), project: { ...project, page: undefined, failed: 'The project could not be read just now.' }, board: undefined, connection: { ...missing, kind: 'offline', warning: true } },
  notrack: { ...base, session: session(idle), project: { ...project, page: { ...project.page, calls: [] } }, board: undefined, connection: missing,
    start: { sample: press('sample'), reconnect: { track: 'TR-19', open: press('reconnect') } } },
  error: { ...base, project: { ...project, failed: 'The project could not be read just now.' }, session: session({ working: false, roster: roster(crew.slice(2, 5)), signal: { previous: false, open: 2, unfinished: true, waiting: null, background: false } }),
    board: { ...board, panel: { ...panel, track: { ...track, inHand: track.inHand.map((t, i) => ({ ...t, unconfirmed: i === 1 })) } } } },
  long: { ...base, session: session({ roster: roster([agent(long, { doing: long, machine: 'The very long studio machine name', kind: 'chat', writable: true, pr: { number: 12345, url: 'https://github.com/a/b/pull/12345' } })]), steps: [{ id: 'x', text: long, status: 'running' }] }),
    board: { ...board, panel: { ...panel, questions: [question('Q90', long, long, { waiting: [{ id: 'T-672' }] })], track: { ...track, inHand: track.inHand.map(t => ({ ...t, name: long })) } } } },
};
let scenesDrawn = 0;
// The questions come from the thread view, as they do in the panel.
const withRuns = board => board && { ...board, panel: { ...board.panel, agentRuns: (board.panel.track.work ?? []).flatMap(({ id, workers }) =>
  workers.filter(w => w.kind === 'agent').map(w => ({ job: w.name, id, name: id }))) } };
const Now = data => function Scene() {
  const [, draw] = useReducer(n => n + 1, 0), [chat] = useState(() => 'now' + ++scenesDrawn);
  const stand = useMemo(() => boardOf({ mine: data.board?.panel.questions ?? [] }, draw), []);
  const desk = useDesk(data.board && { chat, read: { view: stand.view(), client: stand.client }, live: true, once: true, delivery, refresh: async () => draw(), messages: [], draft: () => 'Added to your draft.' }, data.project);
  return <PanelContext value={{ ...data, board: withRuns(data.board), questions: { desk }, target: window.target }}><NowView /></PanelContext>;
};
// The board drops while the view stays up.
function Offline() {
  const [away, drop] = useState(false);
  window.drop = () => drop(true);
  const { board: _, ...rest } = base;
  return <PanelContext value={away ? { ...rest, connection: { ...missing, kind: 'offline', warning: true } } : base}><NowView /></PanelContext>;
}
const scenes = { agents: Agents, offline: Offline, ...Object.fromEntries(Object.entries(states).map(([name, data]) => [name, Now(data)])) };
function Frame({ scene: Scene }) {
  const [holder, hold] = useState();
  return <PortalContainerContext value={holder}>
    <section aria-label="Panel" className="rounded-xl border border-border bg-card p-3"
      onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) document.body.dataset.closed = 'yes'; }}><Scene /></section>
    <div id="holder" ref={hold} />
  </PortalContainerContext>;
}
window.show = async (scene, dark) => {
  await Promise.all(digests);
  const html = document.documentElement, vars = APP_THEME_VARIABLES;
  html.classList.toggle('dark', dark);
  html.dataset.themeId = 't3-chat';
  const colors = dark ? T3_CHAT_THEME.variants.dark : T3_CHAT_THEME.colors;
  for (const [role, value] of Object.entries(colors)) if (vars[role]) html.style.setProperty(vars[role], value);
  window.root ??= createRoot(document.querySelector('main'));
  window.root.render(<Frame key={scene} scene={scenes[scene]} />);
};
