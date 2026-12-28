// Opt-in check of the Tracks and Activity views in a disposable, built T3 checkout with the overlay:
// node integration/t3/ui/tracks-check.mjs <checkout> [shots folder] [state]. Offline: every request but the page aborts.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.argv[2]) throw new Error('Expected a T3 checkout with the overlay and web build');
const root = resolve(process.argv[2], 'apps/web'), shots = process.argv[3], only = process.argv[4];
const from = createRequire(resolve(root, 'package.json'));
const { chromium } = from('playwright');
const { build } = await import(pathToFileURL(from.resolve('vite')));
const css = readdirSync(resolve(root, 'dist/assets')).filter(file => file.endsWith('.css'))
  .map(file => readFileSync(resolve(root, 'dist/assets', file), 'utf8')).join('\n');

const now = Date.now(), ago = minutes => now - minutes * 60000, day = 24 * 60;
const task = (n, name, state, after = [], more = {}) => ({ id: 'T-' + n, name, state, review: false, waits: after.map(id => 'after T-' + id), dependencies: after.map(id => 'T-' + id), ...more });
const mapOf = (rows, done, more = {}) => {
  const counts = { ready: 0, waiting: 0, running: 0, unconfirmed: 0, reviews: rows.filter(row => row.review).length };
  for (const row of rows) counts[row.state]++;
  return { counts, rows, reviewed: 3, looks: rows.filter(row => row.look).length, uncovered: 2, coverage: [{ id: 'T-204', name: 'Save the mixer layout with the project' }, { id: 'T-206', name: 'Show clipping on every meter' }], held: false, ...more };
};
const rows = [
  task(212, 'Draw the channel strip at every width', 'running', [], { steps: { done: 3, total: 5 } }),
  task(213, 'Keep fader moves in step across windows', 'running', [], { otherSession: true, steps: { done: 1, total: 4 } }),
  task(214, 'Import presets from the old format', 'unconfirmed', [], {}),
  task(215, 'Add keyboard control for pan and mute', 'waiting', [212], {}),
  task(216, 'Group channels into buses', 'waiting', [212, 213], { steps: { done: 0, total: 6 } }),
  task(217, 'Write the preset file description', 'ready', []),
  task(218, 'Try the mixer with a screen reader', 'ready', [], { look: true }),
  task(219, 'Warn before a preset replaces unsaved work', 'waiting', [214, 217], {}),
  task(220, 'Review the mixer round', 'waiting', [215, 216, 219], { review: true }),
  task(221, 'Look at the mixer on a small screen', 'waiting', [220], { look: true, waits: ['after T-220', 'after Q41'] }),
  task(222, 'Prepare the next version', 'waiting', [221], {}),
];
const question = { id: 'Q41', name: 'preset overwrite', blocking: true, ask: 'When a preset would replace unsaved work, what should the mixer do?', because: 'Both keep the work.', pick: 'a', ticket: 'x',
  options: [{ type: 'a', option: 'Ask first', then: 'A small prompt opens.' }, { type: 'b', option: 'Keep a copy', then: 'The old state is saved.' }], waiting: [{ id: 'T-221', name: 'Look at the mixer on a small screen' }, { id: 'T-219', name: 'Warn before a preset replaces unsaved work' }] };
const activity = [
  ['T-212', 4, 'Draw the channel strip at every width', 'task updated', 3, ['checklist']], ['T-211', 22, 'Snap faders to whole decibels', 'task updated, now done'], ['T-212', 31, 'Draw the channel strip at every width', 'task taken in hand'],
  ['K-88', 45, 'Meters read peak, never average', 'decision created'], ['T-214', 70, 'Import presets from the old format', 'task let go'], ['Q40', 95, 'meter scale', 'question answered'],
  ['T-211', 130, 'Snap faders to whole decibels', 'task taken in hand'], ['T-219', 131, 'Warn before a preset replaces unsaved work', 'task created'], ['TR-7', day + 40, 'Mixer rebuild', 'track updated', 1, ['goal', 'name']],
  ['T-210', day + 80, 'Move the master meter to the header', 'task updated, now done'], ['T-209', day * 2 + 10, 'Tidy the old meter code', 'task updated, now dropped'],
].map(([id, minutes, name, action, count = 1, fields]) => ({ id, at: ago(minutes), name, action, count, fields }));
const panel = {
  answerHere: true, answerScope: 'a'.repeat(64), settingsMap: true, widerActivity: true, canFinish: true, canHandoff: true, canWriteDetails: true, lookScope: 'b'.repeat(64),
  sharedSettings: [{ key: 'main.context', label: 'Context before a handoff', shown: '400k', level: 'track' }, { key: 'agent.model', label: 'Model for agents', shown: 'opus', level: 'project' }, { key: 'dispatch.review', label: 'Review each round', shown: 'on', level: 'default' }],
  taskResults: [{ action: 'complete', id: 'T-211' }, { action: 'add', id: 'Q43' }, { action: 'update' }],
  overview: { id: 'WS-4', total: 9, inbox: { total: 5, due: 1 }, closed: [{ id: 'TR-2', name: 'First playable mixer', state: 'done' }, { id: 'TR-4', name: 'Meter drawing', state: 'done' }], tracks: [
    { id: 'TR-9', name: 'Preset library', state: 'waiting', done: 6, total: 14, ready: 3, handoff: true, reviewDue: true, held: false, stalled: false },
    { id: 'TR-11', name: 'Plugin hosting', state: 'active', done: 2, total: 20, ready: 1, handoff: false, held: false, stalled: false },
    { id: 'TR-12', name: 'Touch gestures', state: 'parked', done: 1, total: 8, ready: 0, handoff: true, held: false, stalled: false, unpark: 'when TR-7 ends' },
    { id: 'TR-13', name: 'Loudness report', state: 'waiting', done: 9, total: 9, ready: 0, handoff: false, held: true, stalled: true }] },
  questions: [question], textQuestions: [], decisions: [{ id: 'K-88', kind: 'choice', gates: ['T-212'] }].slice(1),
  track: { id: 'TR-7', name: 'Mixer rebuild', goal: 'Rebuild the mixer so every control works by mouse, touch and keyboard, and a project opens with the mixer exactly as it was left. Presets from the old version keep working.',
    done: 23, total: 34, ready: rows.filter(row => row.state === 'ready').map(({ id, name }) => ({ id, name })), inHand: [{ id: 'T-212', name: 'Draw the channel strip at every width', unconfirmed: false }],
    finished: [{ id: 'T-211', name: 'Snap faders to whole decibels', at: ago(6), commit: '3f9a2c1' }],
    work: [{ id: 'T-212', total: 5, start: 0, commit: '8c01b7e', workers: [{ kind: 'self', name: 'This chat', ran: '31m' }, { kind: 'agent', name: 'strip layout', ran: '12m' }], checks: [
      { n: 1, state: 'done', text: 'Lay out the strip at 320 px' }, { n: 2, state: 'done', text: 'Lay out the strip at 900 px' }, { n: 6, state: 'struck', text: 'Lay out the strip at 1400 px' }, { n: 3, state: 'done', text: 'Keep names readable' },
      { n: 4, state: 'current', text: 'Draw the meter beside the fader' }, { n: 5, state: 'open', text: 'Check both themes' }] }],
    facts: { since: ago(190), stalled: false, previousGoal: 'Rebuild the mixer.' },
    focus: { id: 'T-212', since: ago(31), steps: { done: 3, total: 5 }, waits: [], intent: 'The strip is the part of the mixer people touch most.', note: { text: 'Names wrap to two lines below 360 px.', at: ago(9) } },
    map: mapOf(rows, 23), found: { since: ago(190), handoff: true, here: 7, elsewhere: 1, unplaced: 1, tasks: [['T-219', 'Warn before a preset replaces unsaved work', 'open'], ['T-211', 'Snap faders to whole decibels', 'done'],
      ['T-212', 'Draw the channel strip at every width', 'open'], ['T-1004', 'Save the mixer layout with the project it belongs to', 'done'], ['T-208', 'Print the mixer', 'dropped'], ['T-220', 'Review the mixer round', 'open']].map(([id, name, state]) => ({ id, name, state })) }, activity },
  workers: [], continuity: { cycle: 3, hasSnapshot: true, savedCycle: 3, revision: 4, phase: 'idle', wrap: false, intent: 'Rebuild the mixer.', next: 'Draw the meter beside the fader, then check both themes.', decisions: ['Meters read peak, never average.', 'One strip width per window size.'], verification: ['The strip holds at 320 px.'] },
};
const track = (id, name, section, more) => ({ id, name, section, workstream: 'WS-4', workstreamName: 'Mixer', path: '/r/' + id, ...(more?.pickup && { ticket: 'd'.repeat(64) }), state: section === 'elsewhere' ? 'active' : section === 'parked' ? 'parked' : 'waiting', ...more });
const page = { at: ago(1), project: 'studio-mixer', track: 'TR-7', questions: [], calls: [], totals: { questions: 1, blocking: 1, calls: 0 },
  tracks: { held: track('TR-7', 'Mixer rebuild', 'held', { progress: { done: 23, total: 34 } }), totals: { ready: 3, elsewhere: 2, parked: 2 },
    ready: [track('TR-9', 'Preset library', 'ready', { pickup: 'free', progress: { done: 6, total: 14 }, ready: 3, goal: 'A place to keep, find and share presets.', questions: { open: 1, blocking: 1 }, handoff: { id: 'TR-9.3', focus: 'Build the search box over the preset list, then sort by last used.', at: ago(300) } }),
      track('TR-14', 'Undo history', 'ready', { pickup: 'parked', woken: true, progress: { done: 3, total: 7 }, ready: 1, goal: 'Undo for every mixer move.', handoff: { id: 'TR-14.1', focus: 'Group fader moves into one step.', at: ago(3000) } }),
      track('TR-15', 'Export stems', 'ready', { pickup: 'free', state: 'new', progress: { done: 0, total: 5 }, ready: 2, goal: 'Render each channel to its own file.' })],
    elsewhere: [track('TR-13', 'Loudness report', 'elsewhere', { progress: { done: 9, total: 12 }, running: { app: 'Claude', ref: '3f2a', pc: 'studio', seenAt: ago(260), quietSince: ago(260), tasks: [{ id: 'T-301', name: 'Draw the loudness curve', state: 'unconfirmed' }] } }),
      track('TR-11', 'Plugin hosting', 'elsewhere', { progress: { done: 2, total: 20 }, running: { app: 'T3', ref: '9c1b', pc: 'laptop', seenAt: ago(2), tasks: [{ id: 'T-288', name: 'Load a plugin in its own process', state: 'running' }, { id: 'T-289', name: 'Show plugin windows', state: 'running' }] } })],
    parked: [track('TR-12', 'Touch gestures', 'parked', { pickup: 'parked', progress: { done: 1, total: 8 }, parked: { reason: 'Needs the new channel strip first.', wakes: 'when TR-7 ends' } }),
      track('TR-16', 'Cloud sync', 'parked', { pickup: 'parked', progress: { done: 0, total: 11 }, parked: { reason: 'No server chosen yet.', wakes: null } })] },
  news: [{ id: 'n3', kind: 'decision-create', text: 'A decision from another session on this PC: K-88 Meters read peak, never average', detail: 'Average hides clipping, and clipping is what people look for.', at: ago(45), from: { who: 'you', thisPc: true }, record: 'K-88', path: '/r/K-88', status: 'told' },
    { id: 'n4', kind: 'track-note', text: 'A note from another session on studio: TR-7 Mixer rebuild', detail: 'The old preset reader is ready to use.', at: ago(12), from: { who: 'session', pc: 'studio' }, record: 'TR-7', path: '/r/TR-7', status: 'waiting' }] };
const events = { compactions: 1, partial: true, handoffs: 0, run: { status: 'running', started: ago(20), ended: null, settling: false, work: { commands: 3, edits: 4, tools: 2 }, compactions: 0, issues: 0 }, entries: [
  { name: 'Command', status: 'running', n: 1, latestRun: true, names: ['npm run build'] }, { name: 'File change', status: 'completed', n: 4, latestRun: true, names: ['src/mixer/strip.ts', 'src/mixer/meter.ts'] },
  { name: 'Command', status: 'failed', n: 1, latestRun: true, names: ['Run the mixer tests'] }, { name: 'Command', status: 'failed', n: 1, names: ['npx playwright test tests/mixer/strip-at-every-width.spec.ts --project=chromium --reporter=line --retries=0'] },
  { name: 'Compaction', status: 'completed', n: 1, boundary: { before: 312000, after: 48000, when: ago(64), duration: 41000, work: { commands: 3, edits: 4, tools: 2 } } }, { name: 'Tool', status: 'completed', n: 7, names: ['Read', 'Grep'] }] };

// Five lanes of 26 tasks each, a review after every wave, and names of real length.
const parts = ['Check', 'Draw', 'Move', 'Write', 'Test'], things = ['the channel strip', 'preset files', 'the meter bridge', 'keyboard control', 'window layouts'];
const crowd = Array.from({ length: 130 }, (_, i) => { const lane = i % 5, step = Math.floor(i / 5);
  return task(400 + i, parts[(i + step) % 5] + ' ' + things[lane] + (step % 3 ? ' for size ' + (step + 1) : ' in every theme'), i < 4 ? 'running' : i === 4 ? 'ready' : 'waiting',
    i < 5 ? [] : step % 6 === 0 && lane === 0 ? [395 + i, 396 + i, 397 + i] : [395 + i], { review: i % 29 === 28, look: i % 31 === 30 || undefined, steps: i % 4 ? undefined : { done: i < 4 ? 2 : 0, total: 5 } }); });
const long = 'Rework_the_extremely_long_unbroken_identifier_that_somebody_pasted_as_a_name and then a sentence that keeps going well past any width the panel can take, with more words after it';
const many = (list, n) => Array.from({ length: n }, (_, i) => ({ ...list[i % list.length], id: 'TR-' + (100 + i), name: list[i % list.length].name + (i < list.length ? '' : ' ' + (i + 1)) }));
const clone = value => structuredClone(value);
const make = {
  normal: () => ({ panel, page }),
  crowded: () => { const p = clone(panel), g = clone(page);
    Object.assign(p.track, { total: 260, done: 130, ready: crowd.filter(row => row.state === 'ready').map(({ id, name }) => ({ id, name })), inHand: crowd.slice(0, 2).map(({ id, name }) => ({ id, name, unconfirmed: false })), work: [], focus: null,
      map: mapOf(crowd, 130, { held: true, reviewDue: true, uncovered: 12, coverage: Array.from({ length: 12 }, (_, i) => ({ id: 'T-' + (300 + i), name: 'Finished piece ' + (i + 1) })) }) });
    p.questions = [];
    p.overview.tracks = many(p.overview.tracks, 40); p.overview.total = 130;
    for (const section of ['ready', 'elsewhere', 'parked']) { g.tracks[section] = many(g.tracks[section], 14); g.tracks.totals[section] = 52; }
    return { panel: p, page: g }; },
  empty: () => { const p = clone(panel), g = clone(page);
    Object.assign(p, { questions: [], taskResults: [], sharedSettings: [], overview: { id: 'WS-4', total: 0, tracks: [] }, continuity: { cycle: 1, hasSnapshot: false, savedCycle: null, revision: 0, phase: 'idle', wrap: false, intent: '', next: '', decisions: [], verification: [] } });
    p.track = { id: 'TR-7', name: 'Mixer rebuild', goal: '', done: 0, total: 0, ready: [], inHand: [], activity: [] };
    Object.assign(g.tracks, { ready: [], elsewhere: [], parked: [], totals: { ready: 0, elsewhere: 0, parked: 0 } }); g.news = [];
    return { panel: p, page: g, events: { ...events, entries: [], compactions: 0, partial: false } }; },
  loading: () => ({ panel: { ...clone(panel), overview: undefined }, page: undefined, read: 'never' }),
  away: () => ({ failed: 'offline', read: 'fails', connection: { kind: 'offline', warning: true, label: '', title: '', detail: '' } }),
  offline: () => ({ panel, page: { ...clone(page), at: ago(47), stale: true, unavailable: ['tracks'] }, failed: 'offline', read: 'fails' }),
  error: () => { const p = clone(panel); delete p.track.map; p.track.mapGap = 'mismatch'; p.overview = undefined; p.continuity = null;
    return { panel: p, page: undefined, failed: 'offline', read: 'fails' }; },
  long: () => { const p = clone(panel), g = clone(page); p.track.name = long; p.track.goal = long + '. ' + long;
    p.track.map.rows = p.track.map.rows.map(row => ({ ...row, name: long })); p.track.inHand[0].name = long; p.track.ready = p.track.ready.map(row => ({ ...row, name: long })); p.questions[0].ask = long;
    p.track.activity = p.track.activity.map(row => ({ ...row, name: long }));
    for (const section of ['ready', 'elsewhere', 'parked']) g.tracks[section] = g.tracks[section].map(row => ({ ...row, name: long, goal: long, handoff: row.handoff && { ...row.handoff, focus: long } })); g.news[0].text = 'A decision: K-88 ' + long; g.news[0].detail = long;
    return { panel: p, page: g }; },
  notrack: () => { const g = clone(page); delete g.track; delete g.tracks.held; delete g.news; return { page: g }; },
  finished: () => { const p = clone(panel); Object.assign(p.track, { done: 34, total: 34, ready: [], inHand: [], work: [], focus: null, map: mapOf([], 34, { uncovered: 0, coverage: [] }) }); p.questions = []; p.taskResults = []; return { panel: p, page }; },
};
const states = Object.fromEntries(Object.entries(make).map(([name, state]) => [name, { events, ...state() }]));

const entry = resolve(root, 'src/askerdo-tracks-fixture.tsx');
const fixture = `
  import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
  import { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { PortalContainerContext } from './components/ui/portal-container';
  import { ActivityView } from './components/askerdo/ActivityView';
  import { Away } from './components/askerdo/Away';
  import { PickupContext } from './components/askerdo/pickup';
  import { PanelContext } from './components/askerdo/panelContext';
  import { TracksView } from './components/askerdo/TracksView';
  const states = ${JSON.stringify(states)}, at = ${now};
  window.calls = [];
  for (const state of Object.values(states)) for (const entry of state.events.entries) if (entry.names) entry.what = () => entry.names;
  const call = (name, result) => async (...args) => { window.calls.push([name, ...args]); await new Promise(done => setTimeout(done, 30)); if (window.refuse) throw new Error('refused'); return result; };
  const every = [...states.normal.panel.track.activity, { id: 'T-301', at: at - 9 * 60000, name: 'Draw the loudness curve', action: 'task updated, now done', count: 1, place: 'WS-4' },
    { id: 'T-55', at: at - 15 * 60000, name: 'Answer the store review', action: 'task created', count: 1, place: 'website' }];
  function App({ name, view, target: first }) {
    const { panel, page, failed, events, read, connection } = states[name];
    const pickup = { holding: page?.track, clear() {}, ...Object.fromEntries(['press', 'start'].map(act => [act, async (track, why) => { window.calls.push([act, track.id, why]); }])) };
    const [holder, hold] = useState(), [target, aim] = useState(first);
    return <PickupContext.Provider value={pickup}><Away.Provider value={failed ? { at: page?.at, shown: true } : undefined}><PanelContext.Provider value={{
      connection,
      session: { working: false, compacting: false, active: false, model: null, context: null, limits: null, agents: null, activity: events, loadOlder: () => window.calls.push(['older']) },
      board: panel && { panel, answer: call('answer'), locateBoard: call('locate', { url: 'https://board.invalid' }), draftText: text => { window.calls.push(['draft', text]); return 'Added to the draft.'; },
        finishTrack: call('finish', { status: 'asked', says: 'Asked the thread.' }), handoffTrack: call('handoff', { status: 'waiting' }), handoffDraft: { source: 's', turn: 3, checkpoint: undefined },
        readActivity: scope => { window.calls.push(['activity', scope]); return read === 'never' ? new Promise(() => {}) : read === 'fails' || window.refuse ? Promise.reject(new Error('offline')) : Promise.resolve(scope === 'all' ? every : every.filter(row => row.place !== 'website')); } },
      project: { page, failed, client: {}, refresh: call('refresh') },
      target, open: to => window.calls.push(['open', to]),
      go: (to, more) => { window.calls.push(['go', to, more]); if (to === view) aim({ view: to, ...more }); } }}>
      <PortalContainerContext value={holder}>
        <div onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) window.calls.push(['closed']); }}>{view === 'Activity' ? <ActivityView /> : <TracksView />}</div><div id="holder" ref={hold} />
      </PortalContainerContext></PanelContext.Provider></Away.Provider></PickupContext.Provider>;
  }
  let turn = 0;
  window.show = (name, dark, view = 'Tracks', target, seen) => {
    if (seen) localStorage.setItem('askerdo.activity', JSON.stringify([['b'.repeat(64), at - seen * 60000]]));
    const html = document.documentElement, vars = APP_THEME_VARIABLES;
    html.classList.toggle('dark', dark);
    html.dataset.themeId = 't3-chat';
    const colors = dark ? T3_CHAT_THEME.variants.dark : T3_CHAT_THEME.colors;
    for (const [role, value] of Object.entries(colors)) if (vars[role]) html.style.setProperty(vars[role], value);
    window.root ??= createRoot(document.querySelector('main'));
    window.calls.length = 0;
    window.root.render(<App key={++turn} name={name} view={view} target={target} />);
  };`;
const result = await build({
  root, configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production'), 'import.meta.env.VITE_HTTP_URL': '""' },
  resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [{ name: 'askerdo-tracks', enforce: 'pre', resolveId: id => id === entry ? entry : undefined, load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'TracksFixture' }, rollupOptions: { output: { inlineDynamicImports: true } } },
});
const js = result[0].output[0].code;
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
const page_ = await browser.newPage({ viewport: { width: 900, height: 900 } });
const errors = [];
page_.setDefaultTimeout(5000);
page_.on('pageerror', error => errors.push(error.message));
await page_.route('**/*', route => route.request().isNavigationRequest()
  ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body class="bg-background text-foreground"><main class="p-3"></main></body></html>' }) : route.abort());
await page_.goto('https://fixture.invalid/');
await page_.addStyleTag({ content: css });
await page_.addScriptTag({ content: js });
const show = async (...args) => { await page_.evaluate(a => window.show(...a), args); await page_.waitForTimeout(120); assert.deepEqual(errors, []); };
const calls = () => page_.evaluate(() => window.calls);
const button = (name, more = { exact: true }) => page_.getByRole('button', { name, ...more });
try {
  const field = name => page_.getByRole('textbox', { name }), region = page_.getByRole('region', { name: 'Task map' });
  const active = selector => page_.waitForFunction(css => document.activeElement?.matches(css), selector);
  const sent = async kind => (await calls()).filter(([name]) => name === kind);
  // A question that holds up work goes to Questions, once, by its number.
  await show('normal', true);
  await button('Answer Q41').click();
  assert.deepEqual(await sent('go'), [['go', 'Questions', { record: 'Q41' }]]);

  // The map by keyboard: in, along the stations, into one, and back out one Escape at a time.
  await page_.locator('[data-askerdo-open-map]').focus();
  await page_.keyboard.press('Enter');
  await region.waitFor();
  const stations = page_.locator('button[data-askerdo-station]');
  assert.equal(await stations.count(), 11);
  assert.equal(await page_.locator('button[data-askerdo-station][tabindex="0"]').count(), 1);
  await page_.locator('button[data-askerdo-station][tabindex="0"]').focus();
  await page_.keyboard.press('End');
  assert.ok(await stations.last().evaluate(el => el === document.activeElement));
  await page_.keyboard.press('Home');
  // A number on the map opens its board page and leaves its row as it is.
  const first = page_.locator('button[data-askerdo-station]').first(), number = first.locator('[data-askerdo-number]').first();
  await number.click();
  assert.deepEqual([await sent('locate'), await first.getAttribute('aria-expanded')], [[['locate', '/r/' + await number.getAttribute('data-askerdo-number')]], 'false']);
  await first.focus();
  await page_.keyboard.press('Enter');
  await active('button[data-askerdo-station][aria-expanded=true]');
  await page_.keyboard.press('Escape');
  await active('button[data-askerdo-station][aria-expanded=false]');
  assert.ok(await region.isVisible());
  await page_.keyboard.press('Escape');
  await region.waitFor({ state: 'detached' });
  assert.equal((await sent('closed')).length, 0, 'leaving the map must not close the panel');
  await active('[data-askerdo-target="this"]');
  await page_.keyboard.press('Escape');
  assert.equal((await sent('closed')).length, 1);

  // A link lands on its task, even inside a folded run, and on a track inside a shut list.
  await show('crowded', true, 'Tracks', { view: 'Tracks', section: 'map' });
  const reach = async () => { for (let fold; await (fold = page_.locator('[data-askerdo-folded]')).count();) await fold.first().click(); };
  assert.ok(await stations.count() < 80, 'a long track folds its plain runs');
  await reach();
  const more = page_.getByRole('button', { name: /^Show \d+ more$/ });
  if (await more.count()) { await more.click(); await reach(); }
  assert.equal(await page_.locator('[data-askerdo-task^="T-"]').count(), 130, 'every open task can be reached');
  await page_.getByRole('searchbox', { name: 'Find a task' }).fill('t-481');
  await page_.keyboard.press('Enter');
  await active('[data-askerdo-task="T-481"] button');
  await show('crowded', true, 'Tracks', { view: 'Tracks', record: 'T-481' });
  await active('[data-askerdo-task="T-481"] button');
  await show('normal', true, 'Tracks', { view: 'Tracks', record: 'TR-16' });
  await active('[data-askerdo-track="TR-16"]');

  // Letting go of a track is one press with a note made from what is known, and a double press saves once.
  for (const [word, reason] of [['Hand off', undefined], ['Park', /\S/]]) {
    await show('normal', true);
    await button(word).dblclick();
    await page_.waitForTimeout(80);
    const [[, note], ...rest] = await sent('handoff');
    assert.equal(rest.length, 0);
    assert.match(note.state, /\S/);
    assert.match(note.focus, /\S/);
    if (reason) assert.match(note.parkReason, reason); else assert.equal(note.parkReason, undefined);
  }

  // The user's own words: Escape keeps them, and they go with the press.
  await show('normal', true);
  await button('Add a note first').click();
  await field('Where it stands').fill('The strip is drawn.');
  await field('Next step').fill('Draw the meter.');
  await page_.keyboard.press('Escape');
  await page_.locator('[data-askerdo-handoff-track]').waitFor({ state: 'detached' });
  assert.equal((await sent('closed')).length, 0);
  await button('Add a note first').click();
  assert.equal(await field('Next step').inputValue(), 'Draw the meter.');
  await button('Park').click();
  assert.equal(await field('Next step').inputValue(), 'Draw the meter.', 'the words stay when the choice changes');
  assert.ok(await button('Park TR-7').isDisabled(), 'a park needs its reason');
  await button('Hand off').click();
  await button('Hand off TR-7').dblclick();
  await page_.waitForTimeout(80);
  const handed = await sent('handoff');
  assert.equal(handed.length, 1);
  assert.deepEqual(handed[0][1], { state: 'The strip is drawn.', focus: 'Draw the meter.' });

  // Finish is offered only when nothing is open. A refusal says so and can be tried again.
  await show('normal', true);
  await button('Finish').click();
  await page_.locator('[data-askerdo-finish-held]').waitFor();
  assert.equal((await sent('finish')).length, 0);
  await show('finished', true);
  await page_.evaluate(() => { window.refuse = true; });
  await button('Finish').click();
  await page_.getByRole('alert').waitFor();
  await page_.evaluate(() => { window.refuse = false; });
  await button('Finish').dblclick();
  await page_.waitForTimeout(80);
  assert.equal((await sent('finish')).length, 2);
  // On a thread of another PC the thread is asked to do it, which is no refusal.
  await page_.getByRole('status').filter({ hasText: 'Asked the thread.' }).waitFor();
  assert.equal(await page_.getByRole('alert').count(), 0);
  // A thread takes a track in one press, whether or not it has one.
  for (const name of ['notrack', 'normal']) {
    await show(name, true);
    await button('Pick up TR-9 Preset library').first().click();
    assert.deepEqual(await sent('press'), [['press', 'TR-9', undefined]]);
  }
  await show('away', true);
  assert.equal(await page_.getByRole('button', { name: /^Pick up/ }).count(), 0);
  assert.doesNotMatch(await page_.locator('main').innerText(), /has no track/);

  // A failed read keeps the last list, and the retry asks once.
  await show('offline', true);
  assert.ok(await page_.locator('[data-askerdo-track="TR-9"]').first().isVisible());
  await button('Try again').dblclick();
  await page_.waitForTimeout(80);
  assert.equal((await sent('refresh')).length, 1);

  // The last line of a task's card does what a press on its name does, and the card goes with it.
  await show('normal', true, 'Tracks');
  await page_.locator('[data-askerdo-found] summary').click();
  await page_.locator('[data-askerdo-found] [data-askerdo-record="T-212"]').hover();
  await page_.locator('[data-askerdo-card-action]').click();
  assert.deepEqual(await sent('go'), [['go', 'Tracks', { record: 'T-212' }]]);
  await page_.locator('[data-askerdo-card-action]').waitFor({ state: 'detached' });

  // Activity: only new changes count as new, once. A search reads every project once and gives the scope back.
  await show('normal', true, 'Activity', undefined, 50);
  assert.equal(await page_.locator('[data-askerdo-new]').count(), 4);
  await show('normal', true, 'Activity');
  assert.equal(await page_.locator('[data-askerdo-new]').count(), 0);
  // One list: a record stands in it once for each day.
  assert.equal(await page_.locator('[data-askerdo-view=Activity] [data-askerdo-changed="T-301"]').count(), 1);
  // This project lists its own changes alone. All projects brings the others.
  const elsewhere = page_.locator('[data-askerdo-board-activity] [data-askerdo-changed="T-55"]');
  assert.equal(await elsewhere.count(), 0);
  const search = page_.getByRole('searchbox', { name: 'Find a change' });
  await search.pressSequentially('store');
  await page_.waitForTimeout(80);
  assert.deepEqual((await sent('activity')).map(([, scope]) => scope), ['project', 'all']);
  assert.ok(await page_.locator('[data-askerdo-board-activity] [data-askerdo-record="T-55"]').isVisible());
  await page_.keyboard.press('Escape');
  assert.equal(await button('This project').getAttribute('aria-pressed'), 'true');
  assert.equal((await sent('closed')).length, 0);
  await show('normal', true, 'Activity', { view: 'Activity', section: 'compactions' });
  await active('[data-askerdo-chat-events] button[aria-pressed=true]');
  assert.equal(await page_.locator('[data-askerdo-boundary]').count(), 1);
  await button('All', { exact: true }).last().click();
  await button('Load older').click();
  assert.equal((await sent('older')).length, 1);

  if (shots) {
    const frames = [...Object.keys(states).map(name => [name, 'Tracks']), ['normal', 'Tracks', { view: 'Tracks', section: 'map' }, 'map'], ['normal', 'Tracks', { view: 'Tracks', record: 'T-212' }, 'map-task'],
      ['normal', 'Tracks', undefined, 'handoff', () => button('Add a note first').click()], ['normal', 'Tracks', undefined, 'finish', () => button('Finish').click()],
      ['normal', 'Tracks', undefined, 'card', () => page_.locator('[data-askerdo-record="TR-9"]').first().hover()],
      ['normal', 'Tracks', undefined, 'task-card', async () => { await page_.locator('[data-askerdo-found] summary').click(); await page_.locator('[data-askerdo-found] [data-askerdo-record="T-212"]').hover(); }],
      ['normal', 'Tracks', undefined, 'pickup', () => button('Pick up TR-9 Preset library').first().click()],
      ['normal', 'Tracks', undefined, 'open', () => page_.evaluate(() => document.querySelectorAll('details').forEach(el => { el.open = true; }))],
      ['crowded', 'Tracks', { view: 'Tracks', section: 'map' }, 'map'], ['long', 'Tracks', { view: 'Tracks', section: 'map' }, 'map'], ...Object.keys(states).filter(name => name !== 'finished').map(name => [name, 'Activity'])];
    for (const [name, view, target, tag, act] of frames) for (const dark of [true, false]) for (const width of [320, 440, 900, 1400]) {
      const file = [view.toLowerCase(), name, tag, dark ? 'dark' : 'light', width].filter(Boolean).join('-');
      if (only && !file.includes(only)) continue;
      const still = tag?.endsWith('card') || tag === 'pickup';
      await page_.setViewportSize({ width, height: 900 });
      await show(name, dark, view, target, 100);
      await act?.();
      await page_.waitForTimeout(still ? 400 : 150);
      assert.ok(await page_.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow in ' + file);
      if (!still) await page_.evaluate(() => window.scrollTo(0, 0));
      const height = await page_.evaluate(() => document.documentElement.scrollHeight);
      await page_.screenshot({ path: resolve(shots, file + '.png'), ...!still && { clip: { x: 0, y: 0, width, height: Math.min(height, 2600) }, fullPage: true } });
    }
  }
} finally { await browser.close(); }
console.log('Tracks and Activity passed');
