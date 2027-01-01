// Opt-in check of the band above the message box in a disposable, built T3 checkout with the overlay:
// node integration/t3/ui/band-check.mjs <checkout> [shots folder]. Offline: every request but the page aborts.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { standInBoard } from './stand-in-board.mjs';

if (!process.argv[2]) throw new Error('Expected a T3 checkout with the overlay and web build');
const root = resolve(process.argv[2], 'apps/web'), shots = process.argv[3];
const from = createRequire(resolve(root, 'package.json'));
const { chromium } = from('playwright');
const { build } = await import(pathToFileURL(from.resolve('vite')));
const css = readdirSync(resolve(root, 'dist/assets')).filter(file => file.endsWith('.css'))
  .map(file => readFileSync(resolve(root, 'dist/assets', file), 'utf8')).join('\n');

const entry = resolve(root, 'src/askerdo-band-fixture.tsx');
const fixture = `
  import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
  import { useMemo, useReducer, useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { createPortal, flushSync } from 'react-dom';
  import { OwnerWindowContext } from '~/lib/ownerWindow';
  import { PortalContainerContext } from './components/ui/portal-container';
  import { sessionBand } from './components/askerdo/Band';
  import { LimitRows } from './components/askerdo/ContextCards';
  import { ChatRecords } from './components/askerdo/panelContext';
  import { LimitRings } from './components/askerdo/LimitRings';
  import { QuestionLine } from './components/askerdo/QuestionLine';
  import { samplePanel } from './components/askerdo/Sample';
  import { deskStore } from './components/askerdo/questionDesk';
  import { threadClient } from './components/askerdo/threadPanel';
  import { useDesk } from './components/askerdo/useDesk';
  import { threadConnection } from './components/askerdo/view';
  const calls = window.calls = [];
  const now = Date.now(), min = 60000;
  const options = [
    { type: 'a', option: 'After this track', then: 'Parked, and it wakes by itself when this track finishes.' },
    { type: 'b', option: 'Alongside it', then: 'Starts now, on its own track.', catch: 'Both would change the same files.' },
    { type: 'c', option: 'Not planned', then: 'Dropped until you bring it up.' }];
  const steps = (...rows) => rows.map(row => typeof row === 'string' ? { text: row } : row);
  const ask = {
    choice: { id: 'Q193', name: 'Mac panel timing', blocking: false, ask: 'When should the Mac version of the panel start?',
      because: 'The Mac build reuses the finished Windows installer, so an earlier start means doing it twice.', pick: 'a', options },
    go: { id: 'Q201', name: 'Tidy the old checkouts', blocking: true, ask: 'Shall I remove the seven finished checkouts?', because: '', pick: 'a',
      options: [{ type: 'a', option: 'Go', then: 'Removes all seven.' }, { type: 'b', option: 'Hold', then: 'Leaves them where they are.' }],
      review: { kind: 'go', ask: '', steps: steps('Check that every branch is merged', 'Remove the seven folders') },
      waiting: [{ id: 'T-690', name: 'Free up the disk' }] },
    oneWay: { id: 'Q202', name: 'Publish the release', blocking: true, ask: 'Shall I publish version 2.4 now?', because: '', pick: 'a',
      options: [{ type: 'a', option: 'Go', then: 'It is public right away.' }, { type: 'b', option: 'Hold', then: 'Nothing is published.' }],
      review: { kind: 'go', ask: '', steps: steps('Build it', { text: 'Publish it', oneWay: true }) } },
    look: { id: 'Q203', name: 'The new band', blocking: false, ask: 'Does the new band look right to you?', because: '', pick: null,
      options: [{ type: 'a', option: 'Looks right', then: 'The task closes.' }, { type: 'b', option: 'Something is off', then: 'The task opens again.' }],
      look: { ask: '', where: 'Above the message box', steps: steps('Hover the ring', 'Answer a question') } },
    general: { id: 'Q204', name: 'Name for the export', blocking: false, ask: 'What should the export file be called?', because: '', pick: null, options: [],
      review: { kind: 'general', ask: '', why: 'The name shows in every download.', steps: [] } },
    four: { id: 'Q206', name: 'The size picker shows more at once', blocking: false, ask: 'How should the size picker show the poster sizes when it opens?', because: 'It hides most sizes now.', pick: 'a',
      options: ['Every size at once, over the whole page', 'Every size in a narrow list, scrolling', 'Three sizes, and a button for more', 'Only the size in use'].map((option, i) =>
        ({ type: 'abcd'[i], option, then: 'The next build has it.', ...(i === 1 && { catch: 'You scroll for the rest.' }) })) },
    many: { id: 'Q205', name: 'Where the recordings of every rehearsal should be kept from now on', blocking: true,
      ask: 'Which folder should hold the recordings of every rehearsal from now on?', because: 'They grow by 40 GB a month.', pick: 'd',
      options: ['The project folder', 'A folder on the second drive', 'The network share', 'An external disk', 'Do not keep them'].map((option, i) =>
        ({ type: 'abcde'[i], option, then: 'New recordings go there.' })) },
  };
  // The same questions as the thread view carries them.
  const own = key => { const { review, look, ...q } = ask[key], more = review ?? look, kind = look ? 'look' : review?.kind ?? 'choice';
    return { ...q, kind, askedAt: now - 9 * min, path: '/r/' + q.id, from: { track: 'TR-19', trackName: 'Everyday use in T3', thisChat: true },
      ...(more && { detail: { ask: '', ...(more.why && { why: more.why }), ...(more.where && { where: more.where }), steps: more.steps } }) }; };
  const elsewhere = { id: 'Q2', name: 'Mixer layout', kind: 'choice', blocking: true, version: 1, path: '/r/Q2', ask: 'Which sample should we use?',
    because: 'The next test needs one.', pick: 'b', from: { track: 'TR-2', trackName: 'Mixer', pc: 'studio', thisChat: false },
    options: [{ type: 'a', option: 'Small', then: 'Faster' }, { type: 'b', option: 'Large', then: 'Covers more', catch: 'Slower' }] };
  function panelOf(extra = {}) {
    const base = samplePanel({ stage: 'running', started: now });
    return { ...base, testMode: undefined, workers: [], continuity: { ...base.continuity, wrap: false }, questions: [],
      track: { ...base.track, id: 'TR-19', name: 'Everyday use in T3', done: 4, total: 12, map: undefined, held: false,
        ready: [{ id: 'T-666', name: 'Install without build tools' }],
        inHand: [{ id: 'T-684', name: 'Rebuild the band above the message box', unconfirmed: false }],
        focus: { id: 'T-684', since: now - 47 * min, steps: { done: 4, total: 9 }, waits: [], intent: 'One quiet line that grows only when something needs you.' },
        work: [{ id: 'T-684', total: 9, start: 4, workers: [{ kind: 'self', name: 'This chat', ran: '47m' }],
          checks: [{ n: 5, state: 'current', text: 'Draw the hover cards' }] }] }, ...extra };
  }
  const quota = (label, left, pace, hours, more) => ({ label, left, pace, source: '', resets: [{ at: now + hours * 60 * min }], ...more });
  const limits = [quota('5 hours', 72, 60, 3), quota('Weekly', 41, 58, 82, { credit: { availableCount: 1, nextExpiresAt: new Date(now + 9e8).toISOString() } })];
  const seen = { v: 1, thread: 't', live: true, now, board: 'ready', host: { here: true }, track: { id: 'TR-19', name: 'Everyday use in T3', version: 1 } };
  const link = (more, read = { from: 'server' }) => threadConnection(undefined, more === null ? undefined : { ...seen, ...more }, read, true);
  const page = { at: now, project: 'shop-site', questions: [elsewhere], calls: [], totals: { questions: 2, blocking: 1, calls: 0 },
    tracks: { ready: [{ name: 'Mac panel' }], elsewhere: [], parked: [], totals: { ready: 3, elsewhere: 0, parked: 0 } },
    news: [{ id: 'n1', status: 'waiting', text: 'A note from another session: the installer is ready' }] };
  const context = { usedTokens: 136000, maxTokens: 1000000, autoCompactThreshold: 400000, updatedAt: new Date(now - 2 * min).toISOString() };
  const idle = { compactions: 2, entries: [], partial: false, handoffs: 0, latest: { when: now - 70 * min, before: 381000, after: 42000, duration: 9000 },
    run: { status: 'running', started: now - 9 * min, ended: null, settling: false, work: { commands: 14, edits: 6, tools: 21 }, compactions: 0, issues: 0 } };
  const long = 'Rebuild the band above the message box so that it stays one quiet line however long the name of the task in hand turns out to be';
  const above = { above: 'Q193' };
  const states = {
    draft: { panel: () => undefined, dock: { newDraft: true, context: null, title: null, activity: undefined, working: false, connection: threadConnection('draft', undefined, undefined, true) } },
    noTrack: { panel: () => undefined, dock: { step: 'Check the layout at every width', connection: link({ track: null }) } },
    quiet: { panel: () => panelOf() },
    task: { panel: () => panelOf() },
    longTask: { mine: ['many'], panel: () => { const p = panelOf(); return { ...p, track: { ...p.track, inHand: [{ ...p.track.inHand[0], name: long }, { id: 'T-1', name: 'Another' }] } }; } },
    choice: { mine: ['choice'] }, above: { mine: ['choice'], above: 'Q193' },
    four: { mine: ['four'] }, many: { mine: ['many'] },
    several: { mine: ['choice', 'go', 'look', 'general'] }, go: { mine: ['go'] }, oneWay: { mine: ['oneWay'] }, look: { mine: ['look'] }, general: { mine: ['general'] },
    confirm: { mine: ['choice'], twice: true },
    approval: { mine: ['choice'], dock: { signal: { previous: false, open: 1, unfinished: false, waiting: 'approval', background: false } } },
    compacting: { dock: { compacting: true } },
    replies: { arrivals: [{ id: 'Q9', name: 'Meter colors', version: 2 }], dock: { connection: { ...link(), pendingReplies: { provider: 'Claude', answers: 2, edited: 0, messages: 2, held: 2, next: () => 'm1' }, sendNow: { stops: false, send: async id => { calls.push(['now', id]); return true; } } } } },
    away: { dock: { connection: link({ board: 'away', live: false }) } },
    offline: { panel: () => undefined, dock: { connection: link(null, { trouble: 'off' }) } },
  };
  const agent = (name, driver, used, extra) => ({ id: () => name, name, depth: 0, kind: 'chat', status: 'running', state: 'running', active: true, machine: 'This PC', remote: false,
    logo: { driver, name: driver === 'codex' ? 'Codex' : 'Claude' }, model: driver === 'codex' ? 'GPT-5.5' : 'Opus 5.6', effort: 'high', started: now - 12 * min,
    doing: 'Running the layout check at four widths', branch: 't3-band', checkout: 'own', chat: () => ({ environmentId: 'e', threadId: name }), stop: () => name, used, ...extra });
  const crew = [agent('Rebuild the band above the message box', 'claudeAgent', 212000), agent('Tracks view', 'codex', 88000),
    agent('Panel header', 'claudeAgent', 371000), agent('Project data', 'claudeAgent', 40000), agent('Installer check', 'codex')];
  const asking = agent('Installer check', 'codex', 61000, { status: 'waiting', state: 'needsYou', request: 'approval', requestedAt: now - 3 * min, doing: 'Asks to run the installer' });
  const kept = new Map([...crew, asking].filter(a => a.used).map(a => [a.name, { used: a.used, limit: 400000, compacts: true, at: now, calls: 42, last: now - 20000 }]));
  const readings = { watch: () => () => {}, get: a => kept.get(a.name) };
  const feed = list => ({ total: list.length, active: list.length, summary: '', groups: [], recent: [], list, readings, actions: { stop: async a => { calls.push(['stop', a.name]); return undefined; }, open: a => calls.push(['open chat', a.name]) } });
  Object.assign(states, {
    agents: { dock: { roster: feed(crew.slice(0, 2)) } },
    oneAgent: { dock: { roster: feed(crew.slice(0, 1)) } },
    crowd: { mine: ['go', 'choice'], panel: () => { const p = panelOf(); return { ...p, track: { ...p.track, inHand: [{ ...p.track.inHand[0], name: long }] } }; }, arrivals: [{ id: 'Q9', name: 'Meter colors', version: 2 }],
      dock: { roster: feed([...crew.slice(0, 4), asking]) } },
    oneAsks: { dock: { roster: feed([asking]) } },
    counted: { dock: { agents: 3 } },
    failed: { panel: () => undefined, dock: { connection: link({ track: null }), working: false, activity: { ...idle, run: { ...idle.run, status: 'failed', ended: now } } } },
  });
  const boards = {}, chatOf = name => name + '/' + (window.run ?? 0);
${standInBoard}
  function Band({ name }) {
    const [, draw] = useReducer(n => n + 1, 0);
    const [open, toggle] = useState(false);
    const state = states[name], panel = state.panel ? state.panel() : panelOf();
    const board = boards[name] ??= boardOf({ mine: (state.mine ?? []).map(own) }, () => boards[name].draw?.());
    board.draw = draw;
    const said = (kind, ...rest) => { calls.push([kind, ...rest]); };
    const dock = { open, toggle: () => toggle(!open), go: (view, to) => said('go', view, to), project: 'shop-site', title: 'Session on the T3 panel',
      folder: 'C:/src/shop-site', branch: 'summer-poster', model: 'Opus 5.6', effort: 'High', working: true, compacting: false,
      context, activity: idle, signal: { previous: false, open: 0, unfinished: false, waiting: null, background: false },
      limits: <LimitRows items={limits} used={false} now={now} provider={{ driver: 'claudeAgent', name: 'Claude' }} />,
      connection: link(), recheck: async () => said('recheck'), inspectSession: () => {}, visit: () => {}, ...state.dock, ...window.docks?.[name] };
    const view = board.view();
    const project = useMemo(() => panel && { page, client: board.client, refresh: async () => draw() }, [board]);
    const desk = useDesk(panel && { chat: chatOf(name), read: { view, client: board.client }, live: true, once: !state.twice, refresh: async () => draw(), messages: [],
      draft: text => { said('draft', text); return 'Added to the draft. Review before sending.'; },
      delivery: { blocked: state.blocked ?? null, closed: null, working: false, steers: true, releasable: false,
        send: async (operation, text, prefix, options) => { said('send', operation, text, options); return { accepted: true, detail: 'Reply sent to T3.', messageId: 'm' }; } } }, project);
    if (state.above) queueMicrotask(() => deskStore(chatOf(name)).raise(state.above));
    return <section aria-label={name} className="rounded-2xl border border-border bg-card">
      <ChatRecords value={{ go: dock.go, board: panel && { panel, locateBoard: async path => { said('locate', path); } }, project, questions: { desk } }}>{sessionBand(dock, { panel, desk, arrivals: state.arrivals, project }).strip}</ChatRecords>
      <div className="px-3 py-3 text-sm text-muted-foreground">Ask anything</div></section>;
  }
  function Other() {
    const project = { refresh: async () => { calls.push(['refresh']); }, client: { answer: async (q, pick) => { calls.push(['project', q.id, pick]);
      if (window.changed) return { status: 'refresh' };
      return { status: 'saved', id: q.id, to: { track: 'TR-2', pc: 'studio', thisChat: false } }; } } };
    return <section aria-label="other" className="flex rounded-xl border border-border bg-card p-2">
      <QuestionLine source={{ from: 'project', once: !window.asks, question: elsewhere, project, noted: () => !!window.noted }} open={() => calls.push(['open'])} answered={note => calls.push(['answered', note.choice])} /></section>;
  }
  // The message box's bottom row: the limits between the attach button and T3's own controls.
  const claude = [quota('5 hours', 59, 55, 2, { kind: 'session', checked: now - 4 * min }), quota('Weekly', 32, 29, 49, { kind: 'weekly', checked: now - 4 * min }),
    quota('Weekly, Fable', 0, 29, 49, { kind: 'weekly', otherModel: true })];
  const providers = [{ id: 'c', name: 'Claude', driver: 'claudeAgent', own: true, items: claude },
    { id: 'o', name: 'Codex', driver: 'codex', own: false, items: [quota('Weekly', 100, 40, 90, { kind: 'weekly', checked: now - 200 * min })] },
    { id: 'a', name: 'Antigravity', driver: 'antigravity', own: false, items: [quota('Weekly', 8, 40, 30, { kind: 'weekly' })] }];
  const second = [{ ...providers[0], where: 'Signed in on studio' }, { id: 'c2', name: 'Claude', driver: 'claudeAgent', own: false, place: 'laptop', where: 'Signed in on laptop',
    items: [quota('Weekly', 97, 95, 160, { kind: 'weekly', checked: now - 9 * min })] }, ...providers.slice(1)];
  const Limits = ({ used = true, accounts = false, others = false }) => <section aria-label={'limits ' + (others ? 'others' : accounts ? 'accounts' : used ? 'used' : 'left')} className="rounded-2xl border border-border bg-card">
    <div className="flex min-w-0 items-center px-2 py-2"><button type="button" className="me-2 size-8 shrink-0">+</button>
      <LimitRings providers={others ? providers.slice(1) : accounts ? second : providers} used={used} now={now} open={() => calls.push(['usage'])} />
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2"><span className="truncate text-sm">Opus 5.6 High</span><span className="size-8 shrink-0 rounded-full bg-primary" /></div></div></section>;
  const Gallery = ({ only }) => <div className="space-y-3">{(only ?? Object.keys(states)).map(name => <Band key={name} name={name} />)}{!only && <><Limits /><Limits used={false} /><Limits accounts /><Limits others /></>}{!only && <Other />}</div>;
  function paint(doc, dark) {
    const html = doc.documentElement, vars = APP_THEME_VARIABLES;
    html.classList.toggle('dark', dark);
    html.dataset.themeId = 't3-chat';
    const colors = dark ? T3_CHAT_THEME.variants.dark : T3_CHAT_THEME.colors;
    for (const [role, value] of Object.entries(colors)) if (vars[role]) html.style.setProperty(vars[role], value);
  }
  let base, serial = 0;
  window.show = (dark, only) => {
    paint(document, dark);
    base ??= createRoot(document.querySelector('main'));
    flushSync(() => base.render(<Gallery key={only ? 'only' + ++serial : 'all'} only={only} />));
  };
  window.boardOfSeveral = () => boards.several.view().questions.at(-1).id;
  window.change = (name, id, more) => { const board = boards[name]; board.next({ questions: board.view().questions.map(q => q.id === id ? { ...q, ...more } : q) }); board.draw(); };
  window.reset = name => { delete boards[name]; window.run = (window.run ?? 0) + 1; calls.length = 0; window.show(true, [name]); };
  window.popout = name => {
    const child = window.open('about:blank', '', 'width=420,height=640');
    for (const style of document.querySelectorAll('style')) child.document.head.append(child.document.importNode(style, true));
    const chat = child.document.createElement('main'), popups = child.document.createElement('div');
    chat.style.marginTop = '320px';
    popups.id = 'popups';
    child.document.body.append(chat, popups);
    child.document.body.className = 'bg-background text-foreground';
    paint(child.document, true);
    createRoot(document.createElement('div')).render(createPortal(<OwnerWindowContext value={child}>
      <PortalContainerContext value={popups}><Band name={name} /></PortalContainerContext></OwnerWindowContext>, chat));
  };`;
const result = await build({
  root, configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [{ name: 'askerdo-band', enforce: 'pre', resolveId: id => id === entry ? entry : undefined, load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'BandFixture' } },
});
const js = result[0].output[0].code;
if (shots) mkdirSync(shots, { recursive: true });
const shot = (page, name) => shots ? page.screenshot({ path: resolve(shots, 'band-' + name + '.png'), fullPage: name.startsWith('all') }) : undefined;

const browser = await chromium.launch();
async function open(options) {
  const page = await browser.newPage({ viewport: { width: 760, height: 900 }, ...options });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => { throw error; });
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body class="bg-background text-foreground"><main class="p-2"></main></body></html>' })
    : route.abort());
  await page.goto('https://fixture.invalid/');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: js });
  await page.evaluate(() => window.show(true));
  const calls = kind => page.evaluate(kind => window.calls.filter(call => !kind || call[0] === kind), kind);
  return { page, calls, band: name => page.getByRole('region', { name, exact: true }) };
}
const letter = (band, type) => band.locator('[data-askerdo-line-answer="' + type + '"]');
const part = (band, name) => band.locator('[data-askerdo-' + name + ']');
try {
  const { page, calls, band } = await open();
  const reset = name => page.evaluate(name => { window.hold = window.changed = false; window.fails = undefined; window.reset(name); }, name);
  if (shots && !process.env.QUICK) for (const dark of [true, false]) {
    for (const width of [320, 440, 760, 900, 1400]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(dark => { document.querySelector('main').style.marginTop = ''; window.show(dark); }, dark);
      await shot(page, 'all-' + (dark ? 'dark' : 'light') + '-' + width);
    }
    // Every card, over the band that opens it.
    for (const [name, target] of [['several', 'toggle'], ['task', 'work'], ['noTrack', 'work'], ['choice', 'questions'], ['go', 'questions'], ['choice', 'line-answer="b"'],
      ['task', 'elsewhere'], ['task', 'context'], ['replies', 'pending-replies'], ['crowd', 'agents'], ['counted', 'agents'], ['offline', 'trouble']])
      for (const width of dark ? [320, 760] : [760]) {
        await page.setViewportSize({ width, height: 640 });
        await page.evaluate(([dark, name]) => { window.show(dark, [name]); document.querySelector('main').style.marginTop = '500px'; }, [dark, name]);
        await part(band(name), target).hover();
        await page.waitForTimeout(450);
        await shot(page, 'card-' + name + '-' + target.replace(/\W/g, '') + '-' + (dark ? 'dark' : 'light') + '-' + width);
        await page.mouse.move(1, 1);
      }
  }
  await page.evaluate(() => { document.querySelector('main').style.marginTop = '560px'; });

  // The narrowest chat: nothing spills out and no two parts overlap.
  for (const width of [320, 400, 440, 760]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.show(true));
    const faults = await page.evaluate(() => [...document.querySelectorAll('[data-askerdo-strip]')].flatMap(strip => {
      const edge = strip.getBoundingClientRect(), name = strip.closest('section').getAttribute('aria-label');
      const boxes = [...strip.querySelectorAll('button')].map(b => [b.getAttribute('aria-label') ?? b.textContent, b.getBoundingClientRect(),
        [b, ...b.matches('[data-askerdo-work]') ? b.children : []].some(part => part.scrollWidth > part.clientWidth + 1)])
        .filter(([, r]) => r.width > 1);
      return boxes.flatMap(([label, r, spills], i) => [
        ...(r.left < edge.left - 1 || r.right > edge.right + 1 ? [name + ': ' + label + ' leaves the band'] : []),
        ...(spills ? [name + ': ' + label + ' is cut'] : []),
        ...boxes.slice(i + 1).filter(([, o]) => r.left < o.right - 1 && o.left < r.right - 1 && r.top < o.bottom - 1 && o.top < r.bottom - 1)
          .map(([other]) => name + ': ' + label + ' covers ' + other)]);
    }));
    assert.deepEqual(faults, [], width + ' px');
  }

  // A question costs one line of the screen, whatever its length, and none once it is folded away.
  for (const [width, fit] of [[238, 'button'], [440, 'letters'], [760, 'letters'], [950, 'letters'], [1400, 'letters']]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of ['four', 'many', 'choice', 'several', 'go', 'look', 'general', 'oneWay']) {
      await reset(name);
      const high = async () => (await part(band(name), 'strip').boundingBox()).height;
      assert.ok(await high() < 76, name + ' at ' + width + ' px: ' + await high());
      if (name === 'four') assert.equal(await part(band(name), 'line-fit').getAttribute('data-askerdo-line-fit'), fit, width + ' px');
      if (shots && name === 'four') await band(name).screenshot({ path: resolve(shots, 'four-' + width + '.png') });
      await part(band(name), 'fold').click();
      assert.ok(await high() < 46, name + ' folded at ' + width + ' px: ' + await high());
      if (shots && name === 'four') await band(name).screenshot({ path: resolve(shots, 'four-folded-' + width + '.png') });
      await part(band(name), 'unfold').click();
      assert.equal(await part(band(name), 'line-fit').count(), 1);
    }
  }
  // Folding with the keyboard keeps it at the same place, and a question that changed since comes back by itself.
  const at = () => page.evaluate(() => document.activeElement.getAttributeNames().find(name => /^data-askerdo-(fold|unfold|line-answer)$/.test(name)));
  await page.setViewportSize({ width: 950, height: 900 });
  await reset('several');
  await part(band('several'), 'next-question').click();
  await part(band('several'), 'fold').press('Enter');
  assert.equal(await at(), 'data-askerdo-unfold');
  const last = await page.evaluate(() => window.boardOfSeveral());
  await page.evaluate(id => window.change('several', id, { back: 'Back from a snooze' }), last);
  await part(band('several'), 'line').waitFor();
  assert.equal(await part(band('several'), 'line').getAttribute('data-askerdo-line'), last);
  await part(band('several'), 'fold').press('Enter');
  await part(band('several'), 'unfold').press('Enter');
  assert.equal(await at(), 'data-askerdo-fold');
  await reset('four');
  await letter(band('four'), 'b').press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await at(), 'data-askerdo-line-answer');
  // A letter shows its words first, and only Send saves it.
  await page.setViewportSize({ width: 950, height: 900 });
  await reset('four');
  await letter(band('four'), 'b').click();
  assert.equal((await calls('answer')).length, 0);
  assert.ok(await band('four').getByText('Every size in a narrow list, scrolling').last().isVisible());
  assert.ok((await part(band('four'), 'strip').boundingBox()).height < 76);
  if (shots) await band('four').screenshot({ path: resolve(shots, 'four-armed-950.png') });
  await part(band('four'), 'line-send').click();
  await part(band('four'), 'line-notice').waitFor();
  assert.deepEqual((await calls('answer')).map(call => call[1].pick), ['b']);

  // The provider limits: another model's limit counts for nothing, every number sits in the middle of its ring,
  // the row gives way before T3's controls do, and a press opens T3's Usage page.
  for (const [width, layout, shown] of [[1000, 'beside', ['41', '68', '0', '92']], [700, 'beside', ['41', '68', '0', '92']], [600, 'behind', ['41', '68', '0', '92']], [440, 'behind', ['41', '68', '0', '92']], [360, 'own', ['41', '68']]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.show(true));
    const row = band('limits used').locator('[data-askerdo-limits-row="' + layout + '"]');
    await row.waitFor();
    assert.deepEqual(await row.locator('text').allTextContents(), shown);
    const off = await row.locator('[data-askerdo-limit]').evaluateAll(rings => rings.map(ring => {
      const a = ring.getBoundingClientRect(), b = ring.querySelector('text').getBoundingClientRect();
      return Math.abs(a.left + a.width / 2 - b.left - b.width / 2);
    }));
    assert.ok(off.every(d => d < .6), 'centered: ' + off);
    assert.ok(await band('limits used').evaluate(box => box.firstElementChild.scrollWidth <= box.firstElementChild.clientWidth));
    if (layout === 'own') {
      await row.getByRole('button').hover();
      const card = page.getByRole('tooltip');
      await card.getByText('Codex limits').waitFor();
      if (shots) await shot(page, 'limits-card');
      await page.mouse.move(1, 1);
    }
  }
  // At 360 px a thread whose own provider has no limits still shows one, with the rest in its card.
  assert.deepEqual(await band('limits others').locator('[data-askerdo-limits-row="own"] text').allTextContents(), ['0']);
  await band('limits others').getByRole('button', { name: /^Codex limits: / }).hover();
  await page.getByRole('tooltip').getByText('Antigravity limits').waitFor();
  await page.mouse.move(1, 1);
  // Two accounts of one provider share its logo, and the second is named by its machine while there is room.
  for (const [width, layout, logos, named] of [[1000, 'named', 3, 1], [720, 'beside', 3, 0], [500, 'behind', 5, 0], [360, 'own', 2, 0]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.show(true));
    const row = band('limits accounts').locator('[data-askerdo-limits-row="' + layout + '"]');
    await row.waitFor();
    assert.deepEqual(await row.locator('text').allTextContents(), layout === 'own' ? ['41', '68'] : ['41', '68', '3', '0', '92']);
    assert.equal(await row.locator('button svg:not([data-askerdo-limit] > svg)').count(), logos, layout);
    assert.equal(await row.getByText('laptop', { exact: true }).count(), named);
    assert.ok(await band('limits accounts').evaluate(box => box.firstElementChild.scrollWidth <= box.firstElementChild.clientWidth));
    if (shots) await band('limits accounts').screenshot({ path: shots + '/accounts-' + width + '.png' });
    if (layout !== 'named' && layout !== 'own') continue;
    await row.getByRole('button', { name: layout === 'own' ? /^Claude limits: / : /^Claude limits on laptop: Weekly 3% used/ }).hover();
    await page.getByRole('tooltip').getByText(layout === 'own' ? 'Claude limits on laptop' : 'Signed in on laptop').waitFor();
    if (shots) await shot(page, 'accounts-card-' + width);
    await page.mouse.move(1, 1);
  }
  assert.deepEqual(await band('limits left').locator('text').allTextContents(), ['59', '32']);
  await band('limits used').getByRole('button', { name: /^Claude limits: 5 hours 41% used, Weekly 68% used/ }).click();
  assert.equal((await calls('usage')).length, 1);
  await page.setViewportSize({ width: 760, height: 900 });

  // A number in the band opens its own record and never the button it stands in, by mouse or keyboard.
  await reset('task');
  const number = id => band('task').locator('[data-askerdo-number="' + id + '"]');
  await number('TR-19').click();
  for (const key of ['Enter', 'Space']) await number('TR-19').press(key);
  assert.deepEqual(await calls('go'), Array(3).fill(['go', 'Tracks', { record: 'TR-19' }]));
  await number('T-684').click();
  assert.deepEqual([(await calls('go')).length, await calls('locate')], [3, [['locate', '/r/T-684']]]);

  // A double click while the save is on its way answers once, and the outcome replaces the question.
  await reset('choice');
  await page.evaluate(() => { window.hold = true; });
  await letter(band('choice'), 'b').dblclick();
  assert.deepEqual((await calls('answer')).map(call => call[1].pick), ['b']);
  await page.evaluate(() => { window.hold = false; window.release(); });
  await part(band('choice'), 'line-notice').waitFor();
  assert.equal((await calls('answer')).length, 1);

  // A press that never arrived keeps the question and says so.
  await reset('choice');
  await page.evaluate(() => { window.fails = 'lost'; });
  await letter(band('choice'), 'a').click();
  await band('choice').getByRole('alert').waitFor();
  assert.equal(await letter(band('choice'), 'a').count(), 1);

  // The two-press setting: Escape takes it back, the keyboard can finish it.
  await reset('confirm');
  await letter(band('confirm'), 'c').press('Enter');
  await part(band('confirm'), 'line-send').press('Escape');
  assert.equal((await calls('answer')).length, 0);
  await letter(band('confirm'), 'c').press('Enter');
  await part(band('confirm'), 'line-send').press('Enter');
  await part(band('confirm'), 'line-notice').waitFor();
  assert.deepEqual((await calls('answer')).map(call => call[1].pick), ['c']);

  // An idle thread is told in one message, and the question to confirm fits the narrowest band.
  await reset('confirm');
  for (const width of [238, 438, 900]) {
    await page.setViewportSize({ width, height: 900 });
    await letter(band('confirm'), 'b').click();
    const send = part(band('confirm'), 'line-send');
    await send.waitFor();
    assert.equal((await calls()).length, 0);
    if (shots) await shot(page, 'confirm-' + width);
    assert.deepEqual(await band('confirm').locator('[data-askerdo-strip]').evaluate(strip => {
      const edge = strip.getBoundingClientRect(), boxes = [...strip.querySelectorAll('button')].map(b => [b.getAttribute('aria-label') ?? b.textContent, b.getBoundingClientRect(), b.scrollWidth > b.clientWidth + 1]);
      return boxes.flatMap(([label, r, cut], i) => [...(r.left < edge.left - 1 || r.right > edge.right + 1 || cut ? [label] : []),
        ...boxes.slice(i + 1).filter(([, o]) => r.left < o.right - 1 && o.left < r.right - 1 && r.top < o.bottom - 1 && o.top < r.bottom - 1).map(([other]) => label + ' covers ' + other)]);
    }), [], width + ' px');
    await send.press('Escape');
  }
  await letter(band('confirm'), 'b').click();
  await part(band('confirm'), 'line-send').dblclick();
  await part(band('confirm'), 'line-notice').waitFor();
  assert.deepEqual((await calls('answer')).map(call => call[1].pick), ['b']);
  const told = await calls('send');
  assert.equal(told.length, 1);
  assert.match(told[0][2], /193b/);
  await page.setViewportSize({ width: 760, height: 900 });

  // Nothing is answered from the line when a step can't be undone.
  await reset('oneWay');
  assert.equal(await letter(band('oneWay'), 'a').count(), 0);
  await part(band('oneWay'), 'line-open').click();
  assert.deepEqual(await calls(), [['go', 'Questions', { record: 'Q202' }]]);

  // Something is off needs words, so it opens the question.
  await reset('look');
  await letter(band('look'), 'b').click();
  assert.deepEqual(await calls(), [['go', 'Questions', { record: 'Q203' }]]);

  // The next question is one press away, and its answers go to it.
  await reset('several');
  await part(band('several'), 'next-question').click();
  await letter(band('several'), 'a').click();
  await part(band('several'), 'line-notice').waitFor();
  assert.deepEqual((await calls('answer')).map(call => call[1].question), ['Q193']);

  // The card that did nothing: pressed, it stays open, its rows go to the panel and Escape closes only it.
  await reset('task');
  await part(band('task'), 'elsewhere').click();
  const card = page.locator('[data-askerdo-card="Elsewhere"]');
  await page.mouse.move(1, 1);
  await page.waitForTimeout(300);
  await card.getByRole('button').first().click();
  assert.deepEqual(await calls(), [['go', 'Questions', { section: 'elsewhere' }]]);
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'hidden' });

  // The paused replies go from their own card.
  await reset('replies');
  await part(band('replies'), 'pending-replies').click();
  await part(page, 'send-queue').click();
  assert.deepEqual(await calls('now'), [['now', 'm1']]);
  await page.keyboard.press('Escape');

  // An agent stops only on a second press.
  await reset('agents');
  await part(band('agents'), 'agents').click();
  await page.locator('[data-askerdo-card="Agents"] [data-askerdo-task="T-684"] [data-askerdo-main-head="2"]').waitFor(); // The panel's own cards, with the crowned thread.
  const row = page.locator('[data-askerdo-card="Agents"] [data-askerdo-agent]').first();
  await row.hover();
  const stop = row.getByRole('button', { name: /^Stop/ });
  await stop.click();
  assert.equal((await calls('stop')).length, 0);
  await page.waitForTimeout(450);
  await stop.click();
  assert.equal((await calls('stop')).length, 1);
  // A press that leads to the panel puts the card away, which would cover it.
  await part(page, 'agents-panel').click();
  await page.locator('[data-askerdo-card="Agents"]').waitFor({ state: 'detached' });

  // Another track's question goes through the project, and a question that changed is not counted as answered.
  for (const changed of [false, true]) {
    await page.evaluate(changed => { window.show(true); window.calls.length = 0; window.changed = changed; }, changed);
    await letter(band('other'), 'b').click();
    if (changed) await band('other').getByRole('alert').waitFor();
    else await page.waitForFunction(() => window.calls.some(call => call[0] === 'answered'));
    assert.deepEqual(await calls('project'), [['project', 'Q2', 'b']]);
    assert.equal((await calls('answered')).length, changed ? 0 : 1);
    await page.evaluate(() => window.show(true, ['task']));
  }

  // Under the two-press setting that question waits for Send as well.
  await page.evaluate(() => { window.asks = true; window.show(true); window.calls.length = 0; window.changed = false; });
  await letter(band('other'), 'b').click();
  await part(band('other'), 'line-send').waitFor();
  assert.equal((await calls('project')).length, 0);
  await page.evaluate(() => { window.asks = false; window.show(true, ['task']); });

  // A note started on the card is not in sight here, so the line opens the question and sends nothing.
  await page.evaluate(() => { window.noted = true; window.show(true); window.calls.length = 0; });
  assert.equal(await letter(band('other'), 'b').count(), 0);
  await part(band('other'), 'line-open').click();
  assert.deepEqual(await calls(), [['open']]);
  await page.evaluate(() => { window.noted = false; });

  // With the question's card above the message box, a wide band keeps the task in sight on one row.
  await page.setViewportSize({ width: 1100, height: 900 });
  await reset('above');
  assert.ok(await band('above').getByText('Rebuild the band above the message box').isVisible());
  assert.ok((await part(band('above'), 'strip').boundingBox()).height < 48);
  if (shots) await shot(page, 'above-1100');

  // A chat in its own window opens its cards there.
  await reset('task');
  const [child] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => { window.popout('crowd'); })]);
  child.setDefaultTimeout(5000);
  await child.locator('[data-askerdo-agents]').click();
  await child.locator('#popups [data-askerdo-card="Agents"]').waitFor();
  assert.equal(await page.locator('[data-askerdo-card="Agents"]').count(), 0);
  if (shots) {
    await child.waitForTimeout(300);
    // Playwright's own picture waits for fonts a bare window never loads.
    const { data } = await (await page.context().newCDPSession(child)).send('Page.captureScreenshot');
    writeFileSync(resolve(shots, 'band-popout.png'), Buffer.from(data, 'base64'));
  }

  // A finger gets no hover, so its first tap shows the answer and only Send saves it.
  const phone = await open({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await phone.page.evaluate(() => window.reset('choice'));
  await letter(phone.band('choice'), 'a').tap();
  assert.equal((await phone.calls('answer')).length, 0);
  if (shots) await shot(phone.page, 'touch');
  await part(phone.band('choice'), 'line-send').tap();
  await part(phone.band('choice'), 'line-notice').waitFor();
  assert.equal((await phone.calls('answer')).length, 1);
} finally {
  await browser.close();
}
console.log('Band passed');
