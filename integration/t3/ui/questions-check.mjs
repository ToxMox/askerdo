// Opt-in check of the question card in the chat, above the message box and in Questions, in a disposable, built T3 checkout:
// node integration/t3/ui/questions-check.mjs <checkout> [shots folder]. Offline: every request but the page aborts.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { shapeBlock } from '../../../server/ask-shape.mjs';
import { standInBoard } from './stand-in-board.mjs';

if (!process.argv[2]) throw new Error('Expected a T3 checkout with the overlay and web build');
const root = resolve(process.argv[2], 'apps/web'), shots = process.argv[3];
const from = createRequire(resolve(root, 'package.json'));
const { chromium } = from('playwright');
const { build } = await import(pathToFileURL(from.resolve('vite')));
const css = readdirSync(resolve(root, 'dist/assets')).filter(file => file.endsWith('.css'))
  .map(file => readFileSync(resolve(root, 'dist/assets', file), 'utf8')).join('\n');

// A question as the board hands it to a reply. The other told ones are in an older reply's form, a table.
const told = shapeBlock({ id: 'Q203', kind: 'look', name: 'The new question card', ask: 'Does the question card look right to you?', gates: ['T-12'], where: 'This chat',
  try: [{ do: 'Press a letter key', expect: 'it is selected' }], checked: ['It opens', 'It closes'] });
const entry = resolve(root, 'src/askerdo-questions-fixture.tsx');
const fixture = `
  import { initializeGT } from 'gt-react';
  initializeGT({ defaultLocale: 'en', locales: ['en'], loadTranslations: async () => ({}) });
  import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
  import { useMemo, useReducer, useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { PortalContainerContext } from './components/ui/portal-container';
  import { ChatRecords, PanelContext, ViewVisible } from './components/askerdo/panelContext';
  import { samplePanel } from './components/askerdo/Sample';
  import { ComposerQuestion } from './components/askerdo/QuestionCard';
  import { QuestionsView } from './components/askerdo/QuestionsView';
  import { AnsweredQuestion, ReplyBubble, TimelineAnswers } from './components/askerdo/TimelineAnswers';
  import { useDesk, useTold } from './components/askerdo/useDesk';
  import { deskStore, tellLate } from './components/askerdo/questionDesk';
  import { threadClient } from './components/askerdo/threadPanel';
  const now = Date.now(), min = 60000, hex = 'a'.repeat(64);
  const calls = window.calls = [];
  const yes = (type, option, then, more) => ({ type, option, then, ...more });
  const longName = 'Bring every meter, fader and routing screen in line with the new layout before the public test build goes out to everyone who asked';
  const base = (id, name, kind, more) => ({ id, name, kind, blocking: false, path: '/r/' + id, ticket: hex, receipt: 'r-' + id, because: '', pick: null, options: [], askedAt: now - 12 * min,
    from: { track: 'TR-19', trackName: 'Panel rebuild', thisChat: true }, ...more });
  const ask = {
    choice: base('Q193', 'Mac panel timing', 'choice', { blocking: true, ask: 'When should the Mac version of the panel start?', pick: 'a',
      because: 'The Mac build reuses the finished Windows installer, so an earlier start means doing it twice.', waiting: [{ id: 'T-690', name: 'Plan the Mac build' }],
      options: [yes('a', 'After this track', 'Parked, and it wakes by itself when this track finishes.'),
        yes('b', 'Alongside it', 'Starts now on a track of its own.', { catch: 'Both would change the same files.' }), yes('c', 'Not planned', 'Dropped until you bring it up.')] }),
    go: base('Q201', 'Publish version 2.4', 'go', { blocking: true, ask: 'Shall I publish version 2.4 now?', pick: 'a',
      options: [yes('a', 'Go', 'Runs all three steps.'), yes('b', 'Go, but hold the publish', 'Stops after the build so you can try it.'), yes('c', 'Hold', 'Nothing runs.')],
      detail: { ask: '', undo: 'A published version cannot be taken back, only replaced.', steps: [{ text: 'Run every test', note: 'About four minutes' }, { text: 'Build the installer' }, { text: 'Publish to everyone', oneWay: true, note: 'It is public at once' }],
        checked: ['The installer opens on a clean PC'], unverified: ['Updating from version 2.1'] } }),
    look: base('Q203', 'The new question card', 'look', { ask: 'Does the question card look right to you?',
      options: [yes('a', 'Looks right', 'The task closes.'), yes('b', 'Something is off', 'The task opens again with your words.')],
      detail: { ask: '', where: 'This chat, above the message box', steps: [{ text: 'Press a letter key on the card', note: 'The answer with that letter is selected' }, { text: 'Hover the number' }] } }),
    todo: base('Q210', 'Store sign-in', 'todo', { blocking: true, ask: 'Can you sign in to the store on this PC?', waiting: [{ id: 'T-690', name: 'Plan the Mac build' }],
      options: [yes('a', 'Done', 'What waited goes on.'), yes('b', 'Something went wrong', 'Write what went wrong. What waits goes on waiting.')],
      detail: { ask: '', why: 'The upload needs the owner of the store account.', where: 'The browser window that just opened on this PC', steps: [{ text: 'Sign in with the owner account' }, { text: 'Type the code from your phone' }, { text: 'Press Accept on the terms page and leave the window open' }] } }),
    general: base('Q204', 'Name for the export', 'general', { ask: 'What should the export file be called?', detail: { ask: '', why: 'The name shows in every download. See D:/work/exports/README.md and https://example.com/names for the ones in use.', steps: [] } }),
    placement: base('Q205', 'field-bug: the second screen draws its meters one shade darker than the first, so two screens never match', 'general', { title: 'The second screen draws its meters one shade darker', placement: true, pick: 'a',
      ask: 'Can this go on TR-21 (Mixer layout) in Northwind instead of TR-19 (Panel rebuild) in Studio?', files: { name: 'Match the colors on the second screen', about: 'Seen today.' },
      detail: { ask: '', why: 'x', steps: [], points: [{ label: "What's wrong", text: 'The second screen draws its meters one shade darker than the first, so nobody can tell whether a channel clips.' }, { label: 'Why there', text: 'That track already changes the meter colors.' }] },
      options: [yes('a', 'Yes, put it on TR-21 (Mixer layout) in Northwind', 'After T-88 (Meter colors), before T-90 (Next Northwind release)'), yes('b', 'No, put it on TR-19 (Panel rebuild) in Studio', 'After T-71 (Fader steps), before T-72 (Check the panel)'), yes('c', "Don't fix it", 'The two screens go on looking different'), yes('d', "Let's talk", '')], grants: { pick: 'a', effects: ['Place its other finds on this track without asking again'] } }),
    reversal: base('Q206', 'Meter colors again', 'choice', { ask: 'Should the meters turn orange before they turn red?', pick: 'b', because: 'Two testers missed the jump from green to red.',
      prior: { why: 'The earlier answer was given before anyone had tried it on stage.', rulings: [{ id: 'K-12', name: 'Meters stay green until they clip', quote: 'Keep them green, orange is noise.', declined: ['Orange from minus six'] }] },
      options: [yes('a', 'Keep the ruling', 'Nothing changes.'), yes('b', 'Add orange', 'The earlier decision is replaced.')] }),
    long: base('Q207', longName, 'choice', { ask: longName + '? The answer decides ' + 'D:/a/very/long/path/without/any/break/' + 'segment/'.repeat(12) + 'file.md', pick: 'a',
      options: [yes('a', longName, longName + '. ' + longName, { catch: longName }), yes('b', 'No', 'Nothing.')], waiting: Array.from({ length: 6 }, (_, i) => ({ id: 'T-' + (700 + i), name: longName })) }),
  };
  const other = (i, more) => base('Q' + (300 + i), i ? 'Side question ' + i : 'Sample size', 'choice', { ask: 'Which sample should we use?', because: 'The next test needs one.', pick: 'a', blocking: i < 2,
    options: [yes('a', 'Small', 'Faster.'), yes('b', 'Large', 'More exact.')], from: { track: 'TR-44', trackName: i % 3 ? 'Mixer layout' : longName, thisChat: false, pc: 'studio' }, ...more });
  const answeredRow = (id, name, pick, note, more) => ({ id, name, kind: 'choice', ask: 'Which one?', options: ask.choice.options, path: '/r/' + id, pick, note, version: 2, at: now - 90 * min, ticket: hex, ...more });
  const block = q => ['❓ ' + q.id + ' (' + q.name + ') · 🔀 Choice', '', '**' + q.ask + '**', '', '| | Answer | You get |', '|---|---|---|',
    ...q.options.map(o => '| **' + q.id.slice(1) + o.type + '** | ' + o.option + ' | ' + o.then + ' |')].join('\\n');
  const saved = [{ id: 'K-31', kind: 'decision', title: 'Print in green', words: 'We always print in green.', at: now, when: 'k', state: 'saved' },
    { id: 'T-690', kind: 'note', title: 'The proof is on the desk. The green came out darker than on the screen, so the next one is printed on the matte paper and\u2026',
      text: 'The proof is on the desk. The green came out darker than on the screen, so the next one is printed on the matte paper and compared in daylight.', at: now + 1, when: 'n', state: 'saved' }];
  const typed = [{ message: 'u1', question: 'Q180', pick: 'a', name: 'Default size', state: 'saved' }, { message: 'u1', question: 'Q193', pick: 'b', name: 'Mac panel timing', state: 'unclear', why: 'mention' }];
  const scenes = {
    normal: { mine: [ask.choice, ask.look], others: [other(0)], answered: [answeredRow('Q180', 'Default size', 'a', ''), answeredRow('Q171', 'Export folder', 'b', 'Use D:/out\\nand keep the old one.')], saved, typed, asleep: true },
    kinds: { mine: [ask.go, ask.general, ask.placement], others: [] }, placement: { mine: [{ ...ask.placement, grants: undefined }], others: [] },
    todo: { mine: [ask.todo], others: [], takenBack: [{ id: 'Q211', version: 2, name: 'Phone pairing', kind: 'todo', ask: 'Can you press Allow on the phone?', takenBack: { reason: 'The phone shows up as paired.', at: now - 4 * min } },
      { id: 'Q212', version: 2, name: 'Publish version 2.4', kind: 'go', ask: 'Shall I publish version 2.4 now?', takenBack: { reason: 'The build changed, so I ask again later.', noGo: true, at: now - 9 * min } }] },
    reversal: { mine: [ask.reversal], others: [] },
    long: { mine: [ask.long], others: [other(0, { name: longName })] },
    crowded: { mine: [ask.choice, ask.go, ask.look, ask.general, ask.placement, ask.reversal, ask.long], others: Array.from({ length: 14 }, (_, i) => other(i)), answered: [answeredRow('Q180', 'Default size', 'a', '')], asleep: true },
    back: { mine: [ask.look], others: [], takenBack: [{ id: 'Q208', version: 3, name: 'Which sample to print', kind: 'choice', ask: 'Which sample should the next print use?', takenBack: { reason: 'Asked twice.', at: now - 4 * min, stands: { id: 'Q203', name: 'The new question card' } } },
      { id: 'Q209', version: 2, name: longName, kind: 'general', ask: longName + '?', takenBack: { reason: 'The export is gone, so its name no longer matters. ' + longName, at: now - 60 * min } }] },
    empty: { mine: [], others: [] }, loading: { none: true }, offline: { mine: [ask.choice], others: [other(0)], failed: true },
    alone: { alone: true, mine: [ask.choice], others: [other(0)], asleep: true }, sample: { sample: true },
  };
  const reply = \`Here is where things stand.\\n\\n\${block(ask.choice)}\\n\\nThe rest of the reply.\\n\\n\${${JSON.stringify(told)}}\\n\\nWords after it.\\n\\n\${block({ ...ask.choice, id: 'Q999', name: 'Unknown one' })}\`;
  // A row as T3's timeline hands it over.
  const rowOf = (id, text) => ({ ctx: { routeThreadKey: 'r', findActive: false }, row: { message: { id, runId: 'r1', text }, projectedItem: { item: { id: 's' } } }, text });
  const Words = ({ text }) => <div data-markdown="" className="my-2 whitespace-pre-wrap">{text}</div>;
${standInBoard}  function Scene({ name, place }) {
    const scene = scenes[name];
    const [turn, redraw] = useReducer(n => n + 1, 0);
    const [answered, answer] = useState(false);
    const board = useMemo(() => boardOf(place === 'composer' && name === 'long' ? { ...scene, mine: scene.mine.map(q => ({ ...q, blocking: true })) } : scene, redraw), []);
    const none = scene.none || scene.sample, view = board.view(), others = board.others();
    const project = useMemo(() => none ? undefined : { client: board.client, failed: scene.failed && 'no', refresh: async () => redraw(), page: { at: now, project: 'northwind', questions: others.map(q => ({ ...q, version: 1 })), calls: [],
      tracks: { ready: [], elsewhere: [], parked: [], totals: {} }, totals: { questions: 1, blocking: 0, calls: 0 } } }, [others]);
    const read = useMemo(() => ({ view, client: board.client }), [view]);
    const delivery = window.quiet ? undefined : { blocked: null, closed: null, working: !!window.working, steers: window.steers !== false, releasable: false,
      send: async (operation, text, prefix, options) => { calls.push(['send', operation, text, options]); return window.refuses ? { accepted: false, detail: 'Finish the T3 request first.' } : { accepted: true, detail: 'Sent to the thread.' }; } };
    const messages = useMemo(() => [{ id: 'u1', role: 'user', runId: 'r1', createdAt: new Date(now - 1000).toISOString(), text: 'x' }, { id: 'm1', role: 'assistant', runId: 'r1', createdAt: new Date(now + 1000).toISOString(), text: place === 'chat' ? reply : 'Done.' }], []);
    const told = useTold(messages);
    window.late = post => tellLate({ store: deskStore(name + place), delivery }, board.client, [post], messages);
    const desk = useDesk(none ? undefined : { chat: name + place, read, live: true, once: !!window.once, box: window.box, delivery, draft: text => { calls.push(['draft', text]); return 'Added to the draft.'; }, refresh: async () => redraw(), messages }, project);
    const records = { go: (view, to) => calls.push(['go', view, to]), questions: { desk }, board: { locateBoard: async path => { calls.push(['locate', path]); } } };
    if (place === 'chat') return <ChatRecords value={records}><TimelineAnswers route="r" rows={undefined} desk={desk}><div className="mx-auto max-w-3xl p-4 text-sm">
      <div className="mb-3 ms-auto w-fit max-w-lg rounded-xl bg-foreground/5 p-3"><ReplyBubble as={({ text }) => text} {...rowOf('u1', 'Small is fine, 180a. About 193b, not sure.')} /></div>
      <AnsweredQuestion as={Words} {...rowOf('m1', reply)} /></div></TimelineAnswers></ChatRecords>;
    if (place === 'composer') return <ChatRecords value={records}><div className="mx-auto w-full max-w-3xl p-3">{desk && <ComposerQuestion desk={desk} skip={told.latest} otherwise={<p>no card</p>} />}
      <div className="rounded-2xl border border-border p-4 text-muted-foreground">Message</div></div></ChatRecords>;
    const sample = scene.sample;
    const panelData = { sample, target: window.target, go: () => {}, open: () => {}, session: { working: false }, t3Project: { environmentId: 'e', workspaceRoot: 'D:/x', title: 'Northwind', faviconPath: null },
      connection: name === 'loading' ? { kind: 'checking' } : { kind: 'paired', replies: window.replies }, project, questions: { desk },
      board: sample ? { panel: samplePanel({ stage: answered ? 'ready' : 'question', started: now }), answer: async (_, pick) => { calls.push(['sample', pick]); answer(true); } } :
        scene.none ? undefined : { panel: { ...samplePanel({ stage: 'ready', started: now }), testMode: undefined, answerHere: true, answerScope: hex, questions: [] }, locateBoard: async path => { calls.push(['locate', path]); }, readAnswers: () => calls.push(['read']) } };
    return <PanelContext.Provider value={panelData}><ViewVisible.Provider value={true}><div data-panel="" className="@container/workspace p-3 text-xs"><QuestionsView /></div></ViewVisible.Provider></PanelContext.Provider>;
  }
  function Frame({ name, place }) {
    const [holder, hold] = useState();
    return <PortalContainerContext value={holder}><div className="min-h-dvh bg-background text-foreground"><Scene key={name + place} name={name} place={place} /></div><div id="holder" ref={hold} /></PortalContainerContext>;
  }
  window.show = (name, place = 'panel', dark = true) => {
    const html = document.documentElement;
    html.classList.toggle('dark', dark);
    html.dataset.themeId = 't3-chat';
    for (const [role, value] of Object.entries(dark ? T3_CHAT_THEME.variants.dark : T3_CHAT_THEME.colors)) if (APP_THEME_VARIABLES[role]) html.style.setProperty(APP_THEME_VARIABLES[role], value);
    window.root ??= createRoot(document.querySelector('main'));
    window.root.render(<Frame name={name} place={place} />);
  };`;
const result = await build({
  root, configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [{ name: 'askerdo-questions', enforce: 'pre', resolveId: id => id === entry ? entry : undefined, load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'QuestionsFixture' } },
});
const js = result[0].output.find(file => file.type === 'chunk').code;
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
async function load(page, name, place = 'panel', set = {}, before) {
  await page.addStyleTag({ content: css + 'html,body{height:auto!important;overflow:auto!important}' });
  await page.evaluate(values => Object.assign(window, values), set);
  if (before) await page.evaluate(before);
  await page.addScriptTag({ content: js });
  await page.evaluate(([n, p]) => window.show(n, p), [name, place]);
}
async function open(name, place = 'panel', set = {}, options = {}, before) {
  const page = await browser.newPage({ viewport: { width: 700, height: 1000 }, ...options });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => { throw error; });
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><main></main></body></html>' })
    : route.abort());
  await page.goto('https://fixture.invalid/');
  await load(page, name, place, set, before);
  const card = id => page.locator('[data-askerdo-board-question="' + id + '"]').first();
  const calls = kind => page.evaluate(k => window.calls.filter(row => !k || row[0] === k), kind);
  const settled = async id => { await page.locator('[data-askerdo-board-question="' + id + '"][data-askerdo-settled]').first().waitFor(); return card(id).innerText(); };
  return { page, card, calls, settled, send: id => card(id).locator('[data-askerdo-send]') };
}
const faults = [];
// Every scenario runs, so one fault does not hide the next.
async function scenario(name, run) {
  try { await run(); } catch (error) { faults.push(name + ': ' + (error.stack ?? error).toString().split('\n').filter(line => /questions-check|Error|exceeded|locator|expected|actual|\+|\-/.test(line)).slice(0, 6).join('\n    ')); }
}
const chosen = rows => rows.map(([, { question, pick }]) => [question, pick]);
try {
  await scenario('One press saves the recommended answer and tells the thread once', async () => {
    const { page, card, calls, settled, send } = await open('normal');
    await send('Q193').evaluate(button => { button.click(); button.click(); });
    assert.match(await settled('Q193'), /After this track[^]*Sent to the thread/);
    assert.deepEqual(chosen(await calls('answer')), [['Q193', 'a']]);
    const sent = await calls('send');
    assert.equal(sent.length, 1);
    assert.match(sent[0][2], /Q193[^]*After this track/);
    assert.deepEqual((await calls('told')).map(([, { id, step }]) => [id, step]), [['Q193-2', 'sent']]);
    assert.ok(await card('Q193').evaluate(el => el === document.activeElement), 'the keyboard stays on the question');
    // Change it, with a note that holds a path and a line break, by keyboard alone.
    await card('Q193').getByRole('button', { name: 'Change' }).click();
    await card('Q193').locator('[data-askerdo-option=a]').focus();
    await page.keyboard.press('b');
    assert.equal(await card('Q193').locator('[data-askerdo-option=b]').getAttribute('aria-pressed'), 'true');
    const note = 'See D:/work/plan.md\nand https://example.com/a';
    await card('Q193').getByRole('textbox').fill(note);
    await page.keyboard.press('Control+Enter');
    assert.match(await settled('Q193'), /Changed to b/);
    assert.deepEqual((await calls('change')).map(([, { pick, note, version }]) => [pick, note, version]), [['b', note, 2]]);
    assert.ok((await calls('send'))[1][2].includes('D:/work/plan.md'));
    // Something is off needs words, and the card says so where they go.
    await card('Q203').locator('[data-askerdo-option=b]').click();
    await send('Q203').click({ force: true });
    await card('Q203').getByRole('alert').waitFor();
    assert.ok(await card('Q203').getByRole('textbox').evaluate(el => el === document.activeElement));
    assert.equal((await calls('answer')).length, 1);
    await page.close();
  });
  await scenario('Holding two sends one message with both', async () => {
    const { page, card, calls, settled } = await open('kinds');
    await card('Q201').getByRole('button', { name: 'Queue answer' }).click();
    await card('Q204').getByRole('textbox').fill('northwind.csv');
    await card('Q204').getByRole('button', { name: 'Queue answer' }).click();
    assert.equal((await calls()).length, 0);
    await page.locator('[data-askerdo-held]').getByRole('button', { name: 'Send together' }).click();
    await settled('Q201'); await settled('Q204');
    const sent = await calls('send');
    assert.equal(sent.length, 1);
    assert.match(sent[0][2], /Q201[^]*northwind\.csv/);
    assert.deepEqual((await calls('answer')).map(([, { question }]) => question), ['Q201', 'Q204']);
    // A placement says what it filed and where.
    await card('Q205').locator('[data-askerdo-send]').click();
    assert.match(await settled('Q205'), /Match the colors on the second screen is now T-801 on TR-21 \(Mixer layout\), after T-88/);
    await page.close();
  });
  await scenario('Ask, snooze, drop and take it back', async () => {
    const { page, card, calls, settled } = await open('normal');
    await card('Q193').locator('[data-askerdo-option=b]').click();
    await card('Q193').getByRole('button', { name: 'Discuss' }).click();
    await card('Q193').getByRole('status').filter({ hasText: 'stays open' }).waitFor();
    assert.match((await calls('send'))[0][2], /option b/);
    assert.equal((await calls('answer')).length, 0);
    const snooze = card('Q193').getByRole('button', { name: 'Snooze' });
    await snooze.click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Snooze');
    await snooze.click();
    await card('Q193').getByLabel('When a task finishes').selectOption({ label: 'Plan the Mac build' });
    await page.getByRole('button', { name: /Mac panel timing/ }).waitFor();
    assert.equal((await calls('snooze'))[0][1].wakeOn, 'T-690');
    await page.close();
    const drop = await open('normal');
    await drop.card('Q203').getByRole('button', { name: 'Drop question' }).click();
    assert.match(await drop.settled('Q203'), /Dropped/);
    await drop.card('Q203').getByRole('button', { name: 'Undo' }).click();
    await drop.send('Q203').waitFor();
    assert.deepEqual((await drop.calls()).map(row => row[0]), ['drop', 'undo']);
    await drop.page.close();
  });
  await scenario('A to do says what to do, needs words when it went wrong, and a go-ahead taken back gave no go', async () => {
    const { page, card, calls, send, settled } = await open('todo');
    assert.match(await card('Q210').innerText(), /browser window[^]*owner account[^]*Done[^]*Something went wrong/);
    await card('Q210').locator('[data-askerdo-option=b]').click();
    await send('Q210').click({ force: true });
    await card('Q210').getByRole('alert').waitFor();
    assert.equal((await calls('answer')).length, 0);
    await card('Q210').locator('[data-askerdo-option=a]').click();
    await send('Q210').click();
    await settled('Q210');
    assert.deepEqual(chosen(await calls('answer')), [['Q210', 'a']]);
    await page.locator('[data-askerdo-question-row=Q212] > button').click();
    assert.match(await card('Q212').innerText(), /no go given/);
    if (shots) await page.screenshot({ path: resolve(shots, 'no-go-given.png') });
    await page.close();
  });
  await scenario('One the thread took back says why and comes back', async () => {
    const { page, card, calls, send } = await open('back');
    await page.locator('[data-askerdo-question-row=Q208] > button').click();
    assert.match(await card('Q208').innerText(), /Taken back[^]*Asked twice[^]*Q203/);
    await card('Q208').getByRole('button', { name: 'Bring it back' }).click();
    await send('Q208').waitFor();
    assert.deepEqual((await calls()).map(([route, { question }]) => [route, question]), [['undo', 'Q208']]);
    await page.close();
  });
  // The board's refusal shows in its words and the note stays. A press that never arrived says so.
  for (const [fails, words] of [['refused', /needs this answered on its own page/], ['lost', /did not reach the board/]]) await scenario(fails, async () => {
    const { page, card, calls, send } = await open('normal', 'panel', { fails });
    await card('Q193').getByRole('textbox').fill('Keep this.');
    await send('Q193').click();
    await card('Q193').getByRole('alert').filter({ hasText: words }).waitFor();
    assert.equal(await card('Q193').getByRole('textbox').inputValue(), 'Keep this.');
    assert.equal((await calls('send')).length, 0);
    await page.close();
  });
  // A reply lost on the way back is looked up. Only a board that cannot be read leaves that to the user.
  await scenario('A save whose reply was lost', async () => {
    const { page, settled, send } = await open('normal', 'panel', { fails: 'kept' });
    await send('Q193').click();
    assert.match(await settled('Q193'), /After this track[^]*The board has it/);
    await page.close();
    const away = await open('normal', 'panel', { fails: 'unread' });
    await away.send('Q193').click();
    const again = away.card('Q193').getByRole('button', { name: 'Read again' });
    await again.waitFor();
    await away.page.evaluate(() => { window.fails = undefined; });
    await again.click();
    await away.card('Q193').getByRole('alert').filter({ hasText: 'did not reach the board' }).waitFor();
    assert.equal(await again.count(), 0);
    await away.page.close();
    // The board lists it by itself later, and then nothing is in doubt.
    const cut = await open('normal', 'panel', { fails: 'cut' });
    await cut.send('Q193').click();
    assert.doesNotMatch(await cut.settled('Q193'), /not saved|did not confirm/);
    await cut.page.close();
  });
  // A reload of T3 keeps what was picked and written, until it is sent.
  await scenario('A reload keeps the words on a card', async () => {
    const { page, card, settled, send } = await open('normal');
    await card('Q193').locator('[data-askerdo-option=b]').click();
    await card('Q193').getByRole('textbox').fill('Not before May.');
    await page.reload();
    await load(page, 'normal');
    assert.equal(await card('Q193').getByRole('textbox').inputValue(), 'Not before May.');
    assert.equal(await card('Q193').locator('[data-askerdo-option=b]').getAttribute('aria-pressed'), 'true');
    await send('Q193').click();
    await settled('Q193');
    // Opening the answer to change it is no edit yet, so nothing of it is kept.
    await card('Q193').getByRole('button', { name: 'Change' }).click();
    assert.equal(await card('Q193').getByRole('textbox').inputValue(), 'Not before May.');
    assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('askerdo.drafts') ?? ''), /Not before May/);
    await page.reload();
    await load(page, 'normal');
    assert.equal(await card('Q193').getByRole('textbox').inputValue(), '');
    await page.close();
  });
  // In the reply the card takes the place of the block, and stays when it is answered. A question the board does not know stays as written.
  await scenario('In the reply the card takes the place of the block', async () => {
    const { page, card, settled, send, calls } = await open('normal', 'chat');
    await card('Q193').waitFor();
    assert.equal(await page.locator('[data-markdown]:visible').filter({ hasText: 'Q193' }).count(), 0);
    // The board's own block goes whole, its list and last line with it, and the reply's next words stay.
    await card('Q203').waitFor();
    assert.equal(await page.locator('[data-markdown]:visible').filter({ hasText: /203a|T-12|Something is off/ }).count(), 0);
    assert.equal(await page.locator('[data-markdown]:visible').filter({ hasText: 'Words after it.' }).count(), 1);
    assert.equal(await page.locator('[data-markdown]').filter({ hasText: 'Q999' }).count(), 1);
    await card('Q193').getByText('As written in the reply').click();
    await page.locator('[data-markdown]:visible').filter({ hasText: 'Q193' }).waitFor();
    assert.match(await page.locator('[data-askerdo-typed]').innerText(), /180a[^]*saved[^]*193b[^]*not saved/);
    // What the thread saved by itself, with the way back.
    const saved = id => page.locator('[data-askerdo-saved="' + id + '"]');
    await saved('T-690').locator('p[tabindex]').hover();
    await page.getByText(/compared in daylight/).waitFor();
    if (shots) await page.screenshot({ path: resolve(shots, 'saved-note.png') });
    await page.mouse.move(0, 0);
    await saved('T-690').getByRole('button', { name: /^Undo/ }).click();
    await saved('T-690').locator('s').waitFor();
    await saved('K-31').getByRole('button', { name: /^Undo/ }).click();
    await saved('K-31').locator('s').waitFor();
    assert.equal(await saved('K-31').getByRole('button', { name: /^Undo/ }).count(), 0);
    assert.deepEqual((await calls('undo')).map(([, { record, at }]) => [record, at]), [['T-690', 'n'], ['K-31', undefined]]);
    // T3 takes no message now, and the thread reads the answer from the board meanwhile.
    await page.evaluate(() => { window.refuses = true; });
    await send('Q193').click();
    await settled('Q193');
    await card('Q193').getByRole('status').filter({ hasText: 'not been told yet' }).waitFor();
    await page.evaluate(() => { window.refuses = false; window.taken = true; return window.late({ id: 'Q193-2', at: Date.now(), question: { id: 'Q193' } }); });
    await card('Q193').getByRole('status').filter({ hasText: 'The thread has it' }).waitFor();
    assert.match(await card('Q193').innerText(), /You answered a/);
    assert.equal((await calls('send')).length, 1);
    await page.close();
  });
  // In the chat and above the message box its number opens it in the panel. In Questions, which shows it already, the number opens its board page.
  await scenario('A card\'s number opens its question', async () => {
    for (const [place, kind, opened] of [['chat', 'go', ['go', 'Questions', { record: 'Q193' }]], ['composer', 'go', ['go', 'Questions', { record: 'Q193' }]], ['panel', 'locate', ['locate', '/r/Q193']]]) {
      const { page, card, calls } = await open('normal', place);
      await card('Q193').locator('[data-askerdo-number="Q193"]').click();
      assert.deepEqual(await calls(kind), [opened]);
      await page.close();
    }
  });
  // While T3's own question box is open the card folds, and its press answers the box instead of sending a message.
  await scenario('The card folds under T3\'s own box and answers it', async () => {
    const { page, card, settled, send, calls } = await open('normal', 'chat', {}, {}, () => { window.box = { answer: async text => { window.calls.push(['box', text]); return true; } }; });
    await page.locator('[data-askerdo-boxed=Q193]').waitFor();
    assert.equal(await card('Q193').isVisible(), false);
    await page.locator('[data-askerdo-boxed=Q193] summary').first().click();
    await send('Q193').click();
    await settled('Q193');
    assert.match((await calls('box'))[0][1], /Q193/);
    assert.equal((await calls('send')).length, 0);
    await page.close();
  });
  // Above the message box: it can be left in the panel, and an answer leaves its receipt until put away.
  await scenario('Above the message box: it can be left in the panel', async () => {
    const { page, send, settled } = await open('normal', 'composer');
    await send('Q193').click();
    await settled('Q193');
    await page.getByRole('button', { name: 'Put this away' }).click();
    await page.getByText('no card').waitFor();
    await page.close();
    // One the board has without a message from here makes room by itself.
    const known = await open('normal', 'composer', { fails: 'kept' });
    await known.send('Q193').click();
    await known.page.getByText('no card').waitFor();
    await known.page.close();
    const left = await open('normal', 'composer');
    await left.card('Q193').getByRole('button', { name: /Leave it in the panel/ }).click();
    await left.page.getByText('no card').waitFor();
    assert.equal((await left.calls()).length, 0);
    await left.page.close();
  });
  // The user's one-press setting sends from the answer itself, except where something must be read first.
  await scenario('The one-press setting sends from the answer itself', async () => {
    const { page, card, calls, settled } = await open('normal', 'panel', { once: true });
    await card('Q193').locator('[data-askerdo-option=c]').click();
    await settled('Q193');
    assert.deepEqual(chosen(await calls('answer')), [['Q193', 'c']]);
    await page.close();
    const go = await open('kinds', 'panel', { once: true });
    await go.card('Q201').locator('[data-askerdo-option=a]').click();
    assert.equal((await go.calls('answer')).length, 0);
    await go.page.close();
  });
  // Another track's question opens where it stands, and a link lands on its question.
  await scenario('A question of another track opens where it stands', async () => {
    const { page, card, calls, settled, send } = await open('crowded', 'panel', { target: { view: 'Questions', record: 'Q312' } });
    await page.waitForFunction(() => document.activeElement?.closest('[data-askerdo-board-question="Q312"]'));
    await send('Q312').click();
    assert.match(await settled('Q312'), /picks it up on studio/);
    assert.equal((await calls('send')).length, 0);
    await page.close();
  });
  // The band's link lands on the questions from other tracks. Sent replies open inside Answered.
  await scenario('Links into Elsewhere and the sent replies', async () => {
    const { page } = await open('normal', 'panel', { target: { view: 'Questions', section: 'elsewhere' } });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Elsewhere');
    await page.close();
    const sent = await open('normal', 'panel', { target: { view: 'Questions', section: 'replies' }, replies: [{ ordinal: 3, kind: 'board', label: '193a', count: 1, status: 'replied' }] });
    await sent.page.locator('section[aria-label=Answered] [data-askerdo-replies][open]').waitFor();
    await sent.page.waitForFunction(() => document.activeElement?.closest('[data-askerdo-replies]'));
    await sent.page.close();
  });
  // A window that cannot reach the thread says so before and after, and nothing is left to do.
  await scenario('A thread that cannot be told now says so before and after', async () => {
    const { page, card, send, settled } = await open('alone', 'panel', { quiet: true });
    assert.match(await card('Q193').innerText(), /by itself as soon as T3 takes it/);
    await send('Q193').click();
    assert.match(await settled('Q193'), /has not been told yet[^]*by itself/);
    await page.close();
  });
  await scenario('A sample saves and sends nothing', async () => {
    const { page, card, calls, send } = await open('sample');
    await send('Q4').click();
    await page.getByText('Nothing was saved or sent').waitFor();
    assert.deepEqual((await calls()).map(row => row[0]), ['sample']);
    await page.close();
  });

  const scenes = [...['normal', 'kinds', 'todo', 'reversal', 'long', 'crowded', 'empty', 'loading', 'offline', 'alone', 'back', 'sample'].map(name => [name, 'panel']), ['normal', 'chat'], ['normal', 'composer'], ['todo', 'composer'], ['long', 'composer']];
  for (const [name, place] of scenes) for (const dark of shots ? [true, false] : [true]) {
    const { page } = await open(name, place);
    await page.evaluate(([n, p, d]) => window.show(n, p, d), [name, place, dark]);
    for (const width of [320, 440, 900, 1400]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(80);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' ' + place + ' overflows at ' + width);
      if (shots) await page.screenshot({ fullPage: true, path: resolve(shots, ['questions', place, name, dark ? 'dark' : 'light', width].join('-') + '.png') });
    }
    await page.close();
  }
  if (shots) {
    const { page, card, settled, send } = await open('normal', 'panel', {}, { viewport: { width: 440, height: 900 } });
    const shot = name => page.screenshot({ fullPage: true, path: resolve(shots, 'questions-open-' + name + '.png') });
    await card('Q193').getByRole('button', { name: 'Snooze' }).click(); await shot('snooze'); await page.keyboard.press('Escape');
    await card('Q193').getByRole('button', { name: 'Queue answer' }).click(); await shot('held');
    await card('Q193').getByRole('button', { name: 'Send a' }).click(); await settled('Q193'); await card('Q203').locator('[data-askerdo-option=a]').click(); await send('Q203').click(); await page.waitForTimeout(100);
    await page.getByRole('button', { name: /^Answered/ }).click(); await shot('answered');
    await page.close();
  }
} finally {
  await browser.close();
}
assert.deepEqual(faults, []);
console.log('Question cards passed in the chat, above the message box and in Questions');
