// Opt-in check of the panel's shell in a disposable, built T3 checkout with the overlay:
// node integration/t3/ui/shell-check.mjs <checkout> [shots folder]. Offline: every request but the page aborts.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { longTrack } from '../lab/long-track.mjs';
import { describeTrack } from '../panel.mjs';

if (!process.argv[2]) throw new Error('Expected a T3 checkout with the overlay and web build');
const root = resolve(process.argv[2], 'apps/web'), shots = process.argv[3];
const from = createRequire(resolve(root, 'package.json'));
const { chromium } = from('playwright');
const { build } = await import(pathToFileURL(from.resolve('vite')));
const css = readdirSync(resolve(root, 'dist/assets')).filter(file => file.endsWith('.css'))
  .map(file => readFileSync(resolve(root, 'dist/assets', file), 'utf8')).join('\n');

const entry = resolve(root, 'src/askerdo-shell-fixture.tsx');
const fixture = `
  import { initializeGT } from 'gt-react';
  initializeGT({ defaultLocale: 'en', locales: ['en'], loadTranslations: async () => ({}) });
  import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
  import { useReducer, useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { PortalContainerContext } from './components/ui/portal-container';
  import { threadConnection } from './components/askerdo/view';
  import { samplePanel } from './components/askerdo/Sample';
  import { useDock } from './components/askerdo/useDock';
  import { useTiming } from './components/askerdo/useTiming';
  import { Workspace } from './components/askerdo/Workspace';
  import { deskStore, sampleCard } from './components/askerdo/questionDesk';
  const long = ${JSON.stringify(describeTrack(longTrack()))};
  const now = Date.now(), hex = 'a'.repeat(64);
  const longName = 'Bring every meter, fader and routing screen in line with the new layout before the public test build goes out';
  const track = (id, name, section, done, total, more) => ({ id, name, section, path: '/r/' + id, state: section === 'parked' ? 'parked' : section === 'ready' ? 'waiting' : 'active', progress: { done, total }, ...more });
  function pageFor(crowded) {
    const ready = [track('TR-41', 'Export presets', 'ready', 3, 9), track('TR-42', 'Undo across windows', 'ready', 0, 6)];
    const elsewhere = [track('TR-44', 'Mixer layout', 'elsewhere', 12, 20, { running: { app: 'Claude', ref: 'aa', tasks: [{ id: 'T-900', name: 'Build the mixer', state: 'running' }] }, questions: { open: 1, blocking: 1 } })];
    if (crowded) for (let i = 0; i < 14; i++) elsewhere.push(track('TR-' + (60 + i), i ? 'Side line ' + i : longName, 'elsewhere', i, 20));
    const parked = [track('TR-50', 'Mac version', 'parked', 0, 7, { parked: { reason: 'After this one', wakes: null } })];
    return { at: now, project: 'northwind', track: 'TR-35', questions: [{ id: 'Q2', name: 'Sample size', kind: 'choice', blocking: true, path: '/r/Q2', ticket: hex, ask: 'Which sample?', because: 'x', pick: 'a',
      options: [{ type: 'a', option: 'Small', then: 'Faster' }], from: { track: 'TR-44', trackName: 'Mixer layout', thisChat: false } }], calls: [], news: [],
      tracks: { ready, elsewhere, parked, totals: { ready: crowded ? 12 : 2, elsewhere: elsewhere.length, parked: 1 } }, totals: { questions: crowded ? 14 : 1, blocking: 1, calls: 1 } };
  }
  window.log = [];
  function Shell({ name }) {
    const dock = useDock('chat');
    const [, draw] = useReducer(n => n + 1, 0);
    window.dock = dock; window.draw = draw;
    const crowded = name === 'crowded', alone = name === 'alone', offline = window.offline || name === 'offline', ended = name === 'ended', none = name === 'none' || name === 'loading' || ended;
    const base = samplePanel({ stage: name === 'normal' ? 'running' : 'question', started: now });
    const panel = { ...base, answerScope: hex, answerHere: true, settingsMap: true, bandColour: crowded ? 'aqua' : undefined,
      track: crowded ? { ...long, name: longName } : { ...base.track, done: 6, total: 11, map: { ...base.track.map, reviewed: 5 }, finished: [{ id: 'T-270', name: 'Sketch the header', at: now }],
        activity: [{ id: 'K-12', at: now - 60000, name: 'Meters keep their colors', action: 'recorded', count: 1 }] } };
    const seen = name === 'loading' ? undefined : { v: 1, thread: 't', live: true, now, board: 'ready', host: { here: true }, track: alone || none ? null : { id: panel.track.id, name: panel.track.name, version: 1 } };
    const connection = { ...threadConnection(undefined, seen, offline ? { from: 'server', trouble: 'off' } : seen && { from: 'server' }, true),
      ...(name === 'waits' && !window.calledOff && { letting: { action: 'handoff', track: panel.track.id, name: panel.track.name, agents: ['Build the mixer', 'Draw the meters'], cancel: async () => { window.log.push('cancel'); window.calledOff = true; draw(); } } }),
      ...(ended && { finishedTrack: { id: 'TR-35', name: longName, dismiss: () => {} } }) };
    const board = alone || none ? undefined : { panel, ...(offline && { asOf: now - 300000 }),
      ...(!offline && { handoffTrack: async note => { window.log.push('handoff ' + !!note.focus); return { status: 'saved' }; }, readActivity: async () => { window.log.push('history'); if (window.historyFails) throw new Error('no'); return [{ id: 'K-77', at: now, name: 'Dark meters at night', action: 'recorded', count: 1, place: 'Audio' }]; },
        locateBoard: async () => { window.log.push('locate'); if (window.boardGone) throw new Error('no'); return { kind: 'real', origin: 'https://board.invalid' }; } }) };
    const project = none && !ended ? undefined : { page: pageFor(crowded), client: {}, failed: offline ? 'The project could not be read just now.' : undefined, refresh: async () => {} };
    const timing = useTiming('b'.repeat(64), { usedTokens: 87000, maxTokens: 258000, autoCompactThreshold: 245000 }, false, undefined, undefined, undefined);
    if (!dock.open) return <button onClick={dock.toggle}>Open</button>;
    return <Workspace dock={dock} connection={connection} recheck={async () => { window.log.push('recheck'); }} project={project} board={board} boardPanel={board && panel}
      model="Astra" effort="High" branch="feature/meters" title="Header work" working={!offline} compacting={false} context={{ usedTokens: crowded ? 239000 : 87000, maxTokens: 258000, autoCompactThreshold: 245000 }}
      limits={<p>Weekly 41% used</p>} agents={crowded ? 12 : 2} active count={crowded ? 9 : name === 'normal' ? 0 : board ? 1 : 0} blocking={board && name !== 'normal' ? 1 : 0}
      timingControl={timing} onAgents={() => window.log.push('agents')} onChanges={() => window.log.push('changes')} styleNote="Lead with the answer." workRequest="Keep going."
      t3Project={{ environmentId: 'e', workspaceRoot: 'D:/x', title: 'Northwind', faviconPath: null, projectIcon: window.icon }}
      {...ended && { pickup: { press: async track => { window.log.push(track.pickup + ' ' + track.id); } }, questions: { desk: { host: { store: deskStore('ended'), once: false, refresh: async () => {} }, tasks: [], asleep: [], dropped: [], answered: [],
        cards: [sampleCard({ id: 'Q9', name: 'Cover art', blocking: false, ask: 'Which cover?', because: 'It reads well small.', pick: 'a', options: [{ type: 'a', option: 'Blue', then: 'Blue it is' }] }, { id: 'TR-35', name: longName })] } } }}
      track={board && panel.track.name} />;
  }
  function Frame({ name }) {
    const [holder, hold] = useState();
    return <PortalContainerContext value={holder}><div className="flex h-dvh flex-col bg-background text-foreground @container/ado">
      <div className="relative flex min-h-0 min-w-0 flex-1"><div className="min-h-0 min-w-0 flex-1" /><Shell key={name} name={name} /></div></div>
      <div id="holder" ref={hold} /></PortalContainerContext>;
  }
  window.show = (name, dark = true) => {
    const html = document.documentElement;
    html.classList.toggle('dark', dark);
    html.dataset.themeId = 't3-chat';
    for (const [role, value] of Object.entries(dark ? T3_CHAT_THEME.variants.dark : T3_CHAT_THEME.colors)) if (APP_THEME_VARIABLES[role]) html.style.setProperty(APP_THEME_VARIABLES[role], value);
    window.root ??= createRoot(document.querySelector('main'));
    window.root.render(<Frame name={name} />);
  };`;
const result = await build({
  root, configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [{ name: 'askerdo-shell', enforce: 'pre', resolveId: id => id === entry ? entry : undefined, load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'ShellFixture' } },
});
const js = result[0].output.find(file => file.type === 'chunk').code;
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
async function open(name, options) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, ...options });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => { throw error; });
  await page.route('**/*', route => route.request().isNavigationRequest() && !route.request().url().includes('board.invalid')
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><main></main></body></html>' })
    : route.abort());
  await page.goto('https://fixture.invalid/');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: js });
  await page.evaluate(n => window.show(n), name);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  const tab = name => page.getByRole('tab', { name: new RegExp('^' + name) });
  return { page, panel: page.getByRole('complementary', { name: 'AskerDo' }), tab, selected: () => page.locator('[role=tab][aria-selected=true]').innerText(),
    focused: () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent) };
}
try {
  // Every earlier link lands on its view and record.
  const { page, tab, selected, focused, panel } = await open('normal');
  for (const [from, view, record] of [[['visit', 'Questions', 'question-Q4'], 'Questions', 'Q4'], [['visit', 'Track', 'T-281'], 'Tracks', 'T-281'],
    [['visit', 'Workers'], 'Now'], [['visit', 'Continuity'], 'Tracks'], [['inspectSession', 'compactions'], 'Activity'], [['inspectSession', 'replies'], 'Questions'], [['inspectSession'], 'Now']]) {
    await page.evaluate(([call, ...args]) => window.dock[call](...args), from);
    await page.waitForFunction(v => document.querySelector('[role=tab][aria-selected=true]')?.textContent.startsWith(v), view);
    assert.equal(await page.evaluate(() => window.dock.target.record), record);
  }
  await page.evaluate(() => window.dock.visit('Track', 'T-281'));
  await page.waitForFunction(() => document.activeElement?.closest('[data-askerdo-task="T-281"]'));

  // The place in a view survives a board drop and coming back.
  await page.setViewportSize({ width: 440, height: 700 });
  const area = panel.getByRole('tabpanel');
  await tab('Tracks').click();
  await area.evaluate(el => { el.scrollTop = 180; });
  await page.waitForTimeout(100);
  const place = await area.evaluate(el => el.scrollTop);
  assert.ok(place > 60, 'the view has to scroll for this check');
  await page.evaluate(() => { window.offline = true; window.draw(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => { window.offline = false; window.draw(); });
  await page.waitForTimeout(150);
  assert.match(await selected(), /^Tracks/);
  assert.equal(await area.evaluate(el => el.scrollTop), place);
  await page.setViewportSize({ width: 1400, height: 900 });

  // Search by keyboard alone: open, move, go, and leave again.
  await tab('Now').focus();
  await page.keyboard.press('Control+k');
  const field = page.getByRole('combobox', { name: 'Search AskerDo' });
  await field.waitFor();
  assert.ok(await field.evaluate(el => el === document.activeElement));
  const reads = () => page.evaluate(() => window.log.filter(x => x === 'history').length);
  const before = await reads();
  await page.keyboard.type('meters');
  await page.getByRole('option', { name: /Dark meters/ }).waitFor();
  assert.ok(await reads() - before <= 1, 'the history is read once, not for each letter');
  await field.fill('final layout');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.closest('[data-askerdo-task="T-280"]'));
  assert.match(await selected(), /^Tracks/);
  await page.keyboard.press('Control+k');
  await field.waitFor();
  await page.keyboard.press('Escape');
  await field.waitFor({ state: 'detached' });
  assert.match(await selected(), /^Tracks/);
  await page.waitForFunction(() => document.activeElement?.id.endsWith('Tracks-tab'));

  // The strip is one tab stop, the arrows walk it and a press opens the task.
  const segments = page.locator('[data-askerdo-segment]');
  assert.equal(await page.locator('[data-askerdo-segment][tabindex="0"]').count(), 1);
  await page.locator('[data-askerdo-segment][tabindex="0"]').focus();
  await page.keyboard.press('End');
  assert.ok(await segments.last().evaluate(el => el === document.activeElement));
  await page.locator('[role=tooltip][data-open]').waitFor();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.dock.target.record), 'T-281');

  // Switcher: pick another track by keyboard.
  await page.locator('[data-askerdo-switcher]').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: /Export presets/ }).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.dock.target.record), 'TR-41');
  // A number in its list shows that track and closes the list. The header's own never opens it.
  await page.locator('[data-askerdo-switcher]').click();
  await page.getByRole('option', { name: /Undo across windows/ }).locator('[data-askerdo-number]').click();
  await page.getByRole('listbox', { name: 'Tracks' }).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.dock.target.record), 'TR-42');
  await page.locator('[data-askerdo-switcher] [data-askerdo-number]').click();
  assert.deepEqual([await page.evaluate(() => window.dock.target.record), await page.getByRole('listbox', { name: 'Tracks' }).count()], ['TR-35', 0]);

  // Settings opens the board's page once, and says how to go on when the board is gone.
  await page.evaluate(() => { window.log.length = 0; window.open = href => { window.log.push(href); return null; }; });
  // The board has its own button at every width.
  await page.getByRole('button', { name: 'Open the board', exact: true }).click();
  await page.waitForFunction(() => window.log.length === 2);
  assert.deepEqual(await page.evaluate(() => window.log.splice(0)), ['locate', 'https://board.invalid/']);
  // At the usual width the track's name has the room and these wait under More.
  const settings = async () => { await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Settings', exact: true }).click(); };
  await settings();
  await page.waitForFunction(() => window.log.length === 2);
  assert.deepEqual(await page.evaluate(() => window.log), ['locate', 'https://board.invalid/settings?scope=track&record=TR-35']);
  await page.evaluate(() => { window.log.length = 0; });
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Notifications', exact: true }).click();
  await page.waitForFunction(() => window.log.length === 2);
  assert.equal(await page.evaluate(() => window.log[1]), 'https://board.invalid/notifications');
  await page.evaluate(() => { window.boardGone = true; });
  await settings();
  await page.locator('[data-askerdo-settings=failed]').getByRole('button', { name: 'Try again' }).waitFor();
  await page.getByRole('button', { name: 'Dismiss' }).click();

  // The panel is dragged by its edge, by hand or keyboard, keeps its width when opened again and leaves the chat its room.
  const wide = async () => Math.round((await panel.boundingBox()).width), edge = page.getByRole('separator', { name: 'Width of the AskerDo panel' });
  const usual = await wide(), { x, y } = await edge.boundingBox();
  const drag = async (from, to) => { await page.mouse.move(from, y + 300); await page.mouse.down(); await page.mouse.move(to, y + 300, { steps: 4 }); await page.mouse.up(); };
  await drag(x + 3, x - 117);
  assert.equal(await wide(), usual + 120);
  await edge.press('ArrowRight');
  assert.equal(await wide(), usual + 104);
  await panel.getByRole('button', { name: 'Close AskerDo workspace' }).click();
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  assert.equal(await wide(), usual + 104);
  await drag((await edge.boundingBox()).x + 3, 5);
  assert.equal(await wide(), 1400 - 360);
  await edge.dblclick();
  assert.equal(await wide(), usual);
  // The usual width follows the window again.
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.waitForTimeout(80);
  assert.equal(await wide(), 360);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.waitForTimeout(80);
  // Its own zoom makes the content larger in the same panel, which then lays out as a narrower one. It outlives a close.
  await drag((await edge.boundingBox()).x + 3, 700);
  const roomy = await wide();
  const title = async () => (await page.locator('[data-askerdo-switcher] bdi').boundingBox()).height, plain = await title();
  await page.getByRole('button', { name: 'Panel zoom' }).click();
  for (let i = 0; i < 3; i++) await page.getByRole('menuitem', { name: 'Larger' }).click();
  await page.keyboard.press('Escape');
  const more = page.getByRole('button', { name: 'More', exact: true });
  assert.deepEqual([await wide(), Math.round(await title() / plain * 100), await more.isVisible()], [roomy, 150, true]);
  await panel.getByRole('button', { name: 'Close AskerDo workspace' }).click();
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  assert.equal(Math.round(await title() / plain * 100), 150);
  if (shots) await panel.screenshot({ path: resolve(shots, 'shell-zoomed.png') });
  await page.locator('[data-askerdo-switcher]').hover();
  await page.keyboard.down('Control');
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 100);
  await page.keyboard.up('Control');
  await more.waitFor({ state: 'hidden' });
  assert.equal(await title(), plain);
  await edge.dblclick();
  await more.waitFor();

  // Without room for both it covers the chat at full height, and has no edge to drag.
  await page.setViewportSize({ width: 640, height: 700 });
  assert.deepEqual([(await panel.boundingBox()).height, await edge.isVisible()], [700, false]);
  // A press beside it closes it.
  await page.mouse.click(40, 300);
  await panel.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.setViewportSize({ width: 1400, height: 900 });

  // Escape leaves a page first, then the panel, and focus returns to the button that opened it.
  await more.click();
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('button', { name: /^Back to/ }).waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Back to'));
  await page.keyboard.press('Escape');
  await tab('Tracks').waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'tab');
  // The focused tab's own hint takes one Escape first.
  if (await page.locator('[role=tooltip][data-open]').count()) await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.equal(await focused(), 'Open');
  await page.close();

  // Narrow: everything folded away is in the menu.
  const small = await open('normal', { viewport: { width: 320, height: 800 }, hasTouch: true });
  await small.page.getByRole('button', { name: 'More', exact: true }).tap();
  await small.page.getByRole('menuitem', { name: 'Reminder timing' }).tap();
  await small.page.getByRole('region', { name: 'Reminder timing' }).waitFor();
  // Escape closes the card alone, even while focus is still on its way there.
  await small.page.getByRole('button', { name: 'More', exact: true, includeHidden: true }).dispatchEvent('keydown', { key: 'Escape', code: 'Escape' });
  await small.page.getByRole('region', { name: 'Reminder timing' }).waitFor({ state: 'hidden' });
  await small.panel.waitFor();
  await small.page.getByRole('button', { name: 'More', exact: true }).tap();
  await small.page.getByRole('menuitem', { name: 'Handoff' }).tap();
  await small.page.getByRole('button', { name: /^Back to/ }).tap();
  await small.page.close();

  // The Handoff page hands off, in one press.
  const leaves = await open('normal');
  await leaves.page.evaluate(() => window.dock.show('handoff'));
  await leaves.panel.getByRole('button', { name: /^Hand off / }).dblclick();
  await leaves.page.waitForTimeout(80);
  assert.deepEqual((await leaves.page.evaluate(() => window.log)).filter(line => line.startsWith('handoff')), ['handoff true']);
  await leaves.page.close();

  // A handoff pressed while agents still work says which ones it waits for, and can be called off.
  const waits = await open('waits');
  assert.match(await waits.panel.locator('[data-askerdo-letting]').innerText(), /Build the mixer[^]*Draw the meters/);
  await waits.panel.getByRole('button', { name: 'Call it off' }).click();
  await waits.panel.locator('[data-askerdo-letting]').waitFor({ state: 'detached' });
  assert.deepEqual(await waits.page.evaluate(() => window.log), ['cancel']);
  await waits.page.close();

  // A finish can be taken back from the line that tells it, and that line names what is still open.
  const ended = await open('ended');
  assert.match(await ended.panel.locator('[data-askerdo-finished]').innerText(), /TR-35[^]*Cover art/);
  await ended.panel.getByRole('button', { name: /^Open it again/ }).click();
  assert.ok((await ended.page.evaluate(() => window.log)).includes('finished TR-35'));
  await ended.page.close();

  if (shots) for (const name of ['normal', 'question', 'crowded', 'waits', 'ended', 'alone', 'none', 'loading', 'offline']) for (const dark of [true, false]) {
    const { page, panel } = await open(name);
    await page.evaluate(([n, d]) => window.show(n, d), [name, dark]);
    for (const width of [320, 440, 900, 1400]) {
      await page.setViewportSize({ width, height: width < 900 ? 1100 : 700 });
      await page.mouse.move(1, 1);
      await page.waitForTimeout(80);
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth), name + ' overflows at ' + width);
      await panel.screenshot({ path: resolve(shots, ['shell', name, dark ? 'dark' : 'light', width].join('-') + '.png') });
    }
    await page.close();
  }
  if (shots) {
    const { page } = await open('crowded');
    const shot = async name => { await page.waitForTimeout(350); await page.screenshot({ path: resolve(shots, 'shell-open-' + name + '.png') }); };
    for (const width of [320, 1400]) {
      await page.setViewportSize({ width, height: 800 });
      await page.locator('[data-askerdo-switcher]').click(); await shot('switcher-' + width); await page.keyboard.press('Escape');
      await page.locator('[data-askerdo-context]').click(); await shot('context-' + width); await page.keyboard.press('Escape');
      await page.locator('[data-askerdo-project-mark]').click(); await shot('project-' + width); await page.keyboard.press('Escape');
      await page.locator('[data-askerdo-state]').click(); await shot('state-' + width); await page.keyboard.press('Escape');
      await page.evaluate(() => window.dock.show('search'));
      await page.getByRole('combobox', { name: 'Search AskerDo' }).fill('layout'); await shot('search-' + width); await page.keyboard.press('Escape');
      await page.locator('[data-askerdo-segment]').nth(5).hover(); await shot('segment-' + width);
      await page.getByRole('button', { name: 'More', exact: true }).click(); await shot('menu-' + width);
      if (width === 1400) { await page.getByRole('menuitem', { name: 'Reminder timing' }).click(); await shot('timing-' + width); }
      await page.keyboard.press('Escape');
      await page.evaluate(() => window.dock.show('help')); await shot('help-' + width);
      await page.evaluate(() => window.dock.show('handoff')); await shot('handoff-' + width);
      await page.evaluate(() => window.dock.show(undefined));
    }
    await page.evaluate(() => { window.offline = true; window.draw(); window.dock.update({ stage: 'question', started: Date.now() }); });
    await shot('sample-1400');
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('Panel shell passed for links, place, search, strip, switcher, settings, pages and touch');
