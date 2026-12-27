// Opt-in check of the pickup button in a disposable, built T3 checkout with the overlay:
// node integration/t3/ui/pickup-check.mjs <checkout> [shots folder]. Offline: every request but the page aborts.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.argv[2]) throw new Error('Expected a T3 checkout with the overlay and web build');
const root = resolve(process.argv[2], 'apps/web'), shots = process.argv[3];
const from = createRequire(resolve(root, 'package.json'));
const { chromium } = from('playwright');
const { build } = await import(pathToFileURL(from.resolve('vite')));
const css = readdirSync(resolve(root, 'dist/assets')).filter(file => file.endsWith('.css'))
  .map(file => readFileSync(resolve(root, 'dist/assets', file), 'utf8')).join('\n');

const entry = resolve(root, 'src/askerdo-pickup-fixture.tsx');
const fixture = `
  import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
  import { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { PortalContainerContext } from './components/ui/portal-container';
  import { PickupContext, usePickup } from './components/askerdo/pickup';
  import { TrackPickup } from './components/askerdo/TrackPickup';
  import { useCommands } from './components/askerdo/useCommands';
  const log = window.log = [];
  const say = (...row) => { log.push(row); };
  const all = [
    { id: 'TR-3', name: 'Import page', focus: 'Read the second file.' },
    { id: 'TR-5', name: 'Settings page', focus: 'Draw the form.', pickup: 'free' },
    { id: 'TR-8', name: 'Meters', focus: 'Waits on the layout', pickup: 'parked' },
    { id: 'TR-9', name: 'Every export format the sample project has to keep reading after the storage move', focus: 'Compare one sample file for each format with the copy saved before the move.', pickup: 'free' },
  ];
  // The local server, as far as the button sees it.
  const world = window.world = { held: undefined, reply: undefined, letting: undefined, accept: true, title: 'Reading sample files' };
  const page = () => ({ at: Date.now(), track: world.held, tracks: {
    held: all.filter(t => t.id === world.held).map(t => ({ ...t, section: 'held' }))[0],
    ready: all.filter(t => t.id !== world.held && t.pickup !== 'parked').map(t => ({ ...t, section: 'ready', pickup: 'free' })),
    parked: all.filter(t => t.id !== world.held && t.pickup === 'parked').map(t => ({ ...t, section: 'parked' })), elsewhere: [] } });
  const client = { read: async () => page(),
    async pickUp(track) {
      say('pickUp', track.id);
      await new Promise(done => setTimeout(done, world.wait ?? 200));
      if (world.reply) return world.reply;
      world.held = track.id;
      return { status: 'saved', track: { id: track.id, name: track.name }, posts: true, start: 'This thread holds the track.\\nStart here.' };
    },
    async locateBoard() { return { kind: 'real', origin: 'https://board.invalid' }; } };
  const delivery = { blocked: null, working: false, send: async (operation, text, prefix, only) => {
    say('send', text.split('\\n')[0], ...(text.includes('form') ? [text.split('\\n').at(-1)] : [])); return world.accept ? { accepted: true, detail: '' } : { accepted: false, detail: 'Finish the slash command first.' }; } };
  function Gallery() {
    const [holder, hold] = useState();
    const [shown, show] = useState(page);
    window.again = async () => show(page());
    const pickup = usePickup({ chat: 'one', client, held: shown.tracks.held, letting: world.letting, refresh: window.again, delivery,
      title: { current: world.title, offered: shown.track && { track: shown.track, leg: 2, name: 'x', text: 'demo ' + shown.track }, rename: async text => { say('rename', text); world.title = text; } } });
    // The message box, as far as a typed command sees it. The project page is read only on request.
    const [reading, read] = useState(false);
    const command = useCommands({ local: true, dock: { chat: 'one', open: false, go: (view, to) => { say('go', view, to?.record); read(true); }, show: page => say('page', page) },
      composer: () => ({ answeringPendingUserInput: false, shownPendingApprovalIds: [] }), connected: async () => !world.offline,
      read: on => on && setTimeout(() => { show(page()); read(true); }, 50), desk: undefined, panel: undefined, letGo: async () => ({ status: 'saved' }), pickup, delivery,
      project: reading ? { client, page: shown, fresh: async () => { const next = page(); show(next); return next; }, refresh: async () => {}, locateBoard: client.locateBoard } : undefined });
    window.type = text => { window.box = text; return command({ prompt: text, extra: () => false, here: () => true,
      put: (from, to) => { if (window.box !== from) return false; window.box = to; return true; }, say: (type, title, why) => say('told', why) }); };
    const rows = [shown.tracks.held, ...shown.tracks.ready, ...shown.tracks.parked].filter(Boolean);
    return <PortalContainerContext value={holder}><PickupContext value={pickup}>
      <ul aria-label="Tracks" className="space-y-1 rounded-xl border border-border bg-card p-3 text-xs">{rows.map(t =>
        <li key={t.id} data-track={t.id} className="flex items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-foreground/[.04]">
          <div className="min-w-0 flex-1"><p className="text-[13px] font-medium">{t.id} {t.name}</p><p className="line-clamp-2 text-muted-foreground">{t.focus}</p></div>
          <div className="shrink-0"><TrackPickup track={t} /></div></li>)}</ul>
      <div id="holder" ref={hold} />
    </PickupContext></PortalContainerContext>;
  }
  window.show = dark => {
    const html = document.documentElement, vars = APP_THEME_VARIABLES;
    html.classList.toggle('dark', dark);
    html.dataset.themeId = 't3-chat';
    const colors = dark ? T3_CHAT_THEME.variants.dark : T3_CHAT_THEME.colors;
    for (const [role, value] of Object.entries(colors)) if (vars[role]) html.style.setProperty(vars[role], value);
    window.root ??= createRoot(document.querySelector('main'));
    window.root.render(<Gallery />);
  };`;
const result = await build({
  root, configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [{ name: 'askerdo-pickup', enforce: 'pre', resolveId: id => id === entry ? entry : undefined, load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'PickupFixture' } },
});
const js = result[0].output[0].code;
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
async function open(world = {}, options) {
  const page = await browser.newPage({ viewport: { width: 440, height: 520 }, ...options });
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => { throw error; });
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body class="bg-background text-foreground"><main class="p-2"></main></body></html>' })
    : route.abort());
  await page.goto('https://fixture.invalid/');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: js });
  await page.evaluate(value => { Object.assign(window.world, value); window.show(true); }, world);
  const row = id => page.locator('[data-track="' + id + '"]');
  return { page, row, button: id => row(id).getByRole('button'), popup: page.locator('#holder').getByRole('dialog'), log: () => page.evaluate(() => window.log) };
}
async function pictures(name, page) {
  if (!shots) return;
  for (const dark of [false, true]) for (const width of [320, 440, 900, 1400]) {
    await page.setViewportSize({ width, height: 520 });
    await page.evaluate(d => window.show(d), dark);
    await page.waitForTimeout(250);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' overflows at ' + width);
    await page.screenshot({ path: resolve(shots, 'pickup-' + name + '-' + (dark ? 'dark' : 'light') + '-' + width + '.png') });
  }
}
try {
  // A chat with no track: one press picks up, sends the note once and says so.
  const free = await open({ wait: 5000 });
  await pictures('free', free.page);
  await free.button('TR-5').focus();
  await free.page.keyboard.press('Enter');
  await free.row('TR-5').getByText('Picking up').waitFor();
  assert.ok(await free.button('TR-8').isDisabled(), 'a second pickup could start beside the first');
  await pictures('busy', free.page);
  await free.row('TR-5').getByText('Started').waitFor({ timeout: 12000 });
  assert.deepEqual(await free.log(), [['pickUp', 'TR-5'], ['send', 'This thread holds the track.']]);

  // The first message did not go out: the note waits and a press sends it.
  const unsent = await open({ accept: false });
  await unsent.button('TR-5').click();
  await unsent.row('TR-5').getByRole('button', { name: 'Start' }).waitFor();
  await unsent.page.evaluate(() => { window.world.accept = true; });
  await unsent.row('TR-5').getByRole('button', { name: 'Start' }).click();
  await unsent.row('TR-5').getByText('Started').waitFor();

  // A thread with a track: one press parks that one and takes the other, and the button says so first.
  const held = await open({ held: 'TR-3' });
  await held.button('TR-5').hover();
  await held.page.getByText(/TR-3 is parked first/).waitFor();
  await held.button('TR-5').click();
  await held.row('TR-5').getByText('Started').waitFor();
  assert.deepEqual((await held.log()).map(entry => entry[0]), ['pickUp', 'send']);

  // While its agents still work the pickup waits, names them and offers no second press.
  const agents = ['Print the sheets'];
  const waits = await open({ held: 'TR-3', reply: { status: 'waiting', agents } });
  await waits.button('TR-5').click();
  await waits.row('TR-5').getByText('Waits for agents').hover();
  await waits.page.getByText(/Print the sheets/).waitFor();
  assert.equal(await waits.button('TR-5').count(), 0);
  // The board's own word keeps it there after a reload, and the wait ends with the pickup.
  await waits.page.evaluate(agents => { window.world.letting = { action: 'pickup', track: 'TR-5', agents }; return window.again(); }, agents);
  await waits.row('TR-5').getByText('Waits for agents').waitFor();
  await pictures('waits', waits.page);
  await waits.page.evaluate(() => { window.world.letting = undefined; window.world.held = 'TR-5'; return window.again(); });
  await waits.row('TR-5').getByText('Waits for agents').waitFor({ state: 'detached' });

  // Refused: the row says so, and the reason is one press away.
  const refused = await open({ reply: { status: 'refused', says: 'TR-5 is held by the thread Meter layout on studio, last heard 3 minutes ago.' } });
  await refused.button('TR-5').click();
  await refused.row('TR-5').getByText('Not picked up').click();
  await refused.popup.getByRole('alert').waitFor();
  await pictures('refused', refused.page);
  await refused.page.evaluate(() => { window.world.reply = undefined; });
  await refused.popup.getByRole('button', { name: 'Try again' }).click();
  await refused.row('TR-5').getByText('Started').waitFor();

  // Typed in the message box: the same pickup, with the user's words behind the note.
  const typed = await open();
  const type = async (at, text) => { assert.equal(await at.page.evaluate(t => window.type(t), text), true); await at.page.waitForTimeout(400); };
  const box = at => at.page.evaluate(() => window.box);
  await type(typed, '/askerdo resume TR-5 start with the form');
  await typed.row('TR-5').getByText('Started').waitFor();
  assert.equal(await box(typed), '');
  assert.deepEqual(await typed.log(), [['go', 'Tracks', 'TR-5'], ['pickUp', 'TR-5'], ['send', 'This thread holds the track.', 'start with the form']]);

  // Typed in a thread with a track, it does the same as the press.
  const moved = await open({ held: 'TR-3' });
  await type(moved, '/askerdo track pickup TR-5');
  await moved.row('TR-5').getByText('Started').waitFor();
  assert.equal(await box(moved), '');

  // Refused, unknown or unconnected: the words stay and the reason shows.
  for (const [world, text, why] of [
    [{ reply: { status: 'refused', says: 'TR-5 is held by another session.' } }, '/askerdo resume TR-5', /another session/],
    [{}, '/askerdo resume TR-44', /TR-44/], [{ offline: true }, '/askerdo board', /./]]) {
    const kept = await open(world);
    await type(kept, text);
    await kept.page.waitForFunction(() => window.log.some(entry => entry[0] === 'told'));
    assert.equal(await box(kept), text);
    assert.match((await kept.log()).find(entry => entry[0] === 'told')[1], why);
  }

  // The board and its settings open in the browser.
  const pages = await open();
  await pages.page.evaluate(() => { window.open = href => { window.log.push(['open', href]); return null; }; });
  for (const text of ['/askerdo board', '/askerdo settings', '/askerdo help']) await type(pages, text);
  assert.deepEqual(await pages.log(), [['open', 'https://board.invalid/'], ['open', 'https://board.invalid/settings'], ['page', 'help']]);

  // A title AskerDo did not set stays until the press. One it set follows the track.
  const title = await open({ held: 'TR-3' });
  assert.deepEqual(await title.log(), []);
  await title.row('TR-3').getByRole('button', { name: /^Name this thread/ }).click();
  await title.page.evaluate(() => { window.world.held = 'TR-5'; return window.again(); });
  await title.page.waitForFunction(() => window.log.length === 2);
  assert.deepEqual(await title.log(), [['rename', 'demo TR-3'], ['rename', 'demo TR-5']]);
} finally {
  await browser.close();
}
console.log('Pickup passed for a free thread, a thread with a track, one whose agents still work, a refusal, typed commands and the title');
