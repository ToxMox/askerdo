// Opt-in check of the Now view in a disposable, built T3 checkout with the overlay:
// node integration/t3/ui/now-check.mjs <checkout> [shots folder] [scene]. Offline: every request but the page aborts.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { standInBoard } from './stand-in-board.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (!process.argv[2]) throw new Error('Expected a T3 checkout with the overlay and web build');
const root = resolve(process.argv[2], 'apps/web'), [, , , shots, only] = process.argv;
const from = createRequire(resolve(root, 'package.json'));
const { chromium } = from('playwright');
const { build } = await import(pathToFileURL(from.resolve('vite')));
const css = readdirSync(resolve(root, 'dist/assets')).filter(file => file.endsWith('.css'))
  .map(file => readFileSync(resolve(root, 'dist/assets', file), 'utf8')).join('\n');
const entry = resolve(root, 'src/askerdo-now-fixture.tsx');
const fixture = readFileSync(fileURLToPath(new URL('now-fixture.jsx', import.meta.url)), 'utf8') + standInBoard;
const result = await build({
  root, configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [{ name: 'askerdo-now', enforce: 'pre', resolveId: id => id === entry ? entry : undefined, load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'NowFixture' } },
});
const js = result[0].output[0].code;
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
async function open(scene, options) {
  const page = await browser.newPage({ viewport: { width: 440, height: 900 }, ...options });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => { throw error; });
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body class="bg-background text-foreground"><main class="p-3"></main></body></html>' })
    : route.abort());
  await page.goto('https://fixture.invalid/');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: js });
  await page.evaluate(name => window.show(name, true), scene);
  const presses = () => page.evaluate(() => window.presses);
  return { page, presses };
}
const scenes = only ? only.split(',') : ['agents', 'oneagent', 'fleet', 'normal', 'crowded', 'quiet', 'loading', 'notrack', 'away', 'offline', 'error', 'long'];
const snap = async (page, name) => { if (shots) await page.screenshot({ fullPage: true, path: resolve(shots, 'now-' + name + '.png') }); };
try {
  if (!only) {
    const { page, presses } = await open('normal');
    const row = name => page.locator('[data-askerdo-agent]').filter({ has: page.getByRole('button', { name: new RegExp('^' + name) }) }).first();
    const last = async () => (await presses()).at(-1);
    // Stop needs two presses, sends once, and says when T3 refuses.
    const helper = row('Background helper');
    await helper.hover();
    const stop = helper.getByRole('button', { name: /^Stop/ });
    await stop.dblclick();
    assert.deepEqual(await presses(), [], 'one press stopped an agent');
    await page.waitForTimeout(400);
    await stop.click();
    await helper.getByRole('button', { name: /^Stopping/ }).waitFor();
    assert.deepEqual(await presses(), [['stop', 'Background helper']]);
    await page.evaluate(() => { window.fail = 'T3 could not stop it.'; });
    const other = row('Installer test');
    await other.hover();
    await other.getByRole('button', { name: /^Stop/ }).click();
    await page.waitForTimeout(400);
    await other.getByRole('button', { name: /^Stop it/ }).click();
    await other.getByRole('alert').waitFor();
    await page.evaluate(() => { window.fail = undefined; });
    // A message goes once, and Escape leaves the box without closing the panel.
    await other.hover();
    await other.getByRole('button', { name: 'Message' }).click();
    const box = page.getByRole('textbox', { name: 'Message Installer test' });
    await box.press('Escape');
    assert.equal(await box.count(), 0);
    assert.equal(await page.evaluate(() => document.body.dataset.closed), undefined);
    await other.hover();
    await other.getByRole('button', { name: 'Message' }).click();
    await box.fill('Try the smaller download');
    await snap(page, 'message');
    await box.press('Enter');
    await page.getByText('Sent to Installer test.').waitFor();
    assert.deepEqual(await last(), ['message', 'Installer test', 'Try the smaller download']);
    await page.locator('[data-askerdo-agent]').getByRole('button', { name: 'Open Mac worker check' }).click();
    assert.deepEqual(await last(), ['open', 'Mac worker check']);
    // A task opens in place, and its agent count finds its agents.
    const card = page.locator('[data-askerdo-task="T-664"]');
    await card.locator('[data-askerdo-task-toggle] > span:last-child').click();
    await card.getByText('Settings button in the header').waitFor();
    await card.getByRole('button', { name: '4 steps done' }).click();
    await card.getByText('Read the brief').waitFor();
    await snap(page, 'task-open');
    // Its agents stand on the card, and nowhere else.
    assert.equal(await card.locator('[data-askerdo-agent]').count(), 2);
    assert.equal(await page.locator('[data-askerdo-agent]').filter({ has: page.getByRole('button', { name: /^Background helper/ }) }).count(), 1, 'an agent is listed twice');
    // The main thread leads: one dot for each agent the list shows, amber for the one that waits.
    const main = page.locator('[data-askerdo-task="T-672"] [data-askerdo-main-head]');
    assert.equal(await main.locator('[data-askerdo-dot]').count(), await page.locator('[data-askerdo-agent]:visible').count());
    assert.equal(await main.locator('[data-askerdo-dot=needsYou]').count(), 1);
    // Its number is a press of its own and leaves the card as it is.
    await card.locator('[data-askerdo-number="T-664"]').first().click();
    assert.equal(await card.locator('[data-askerdo-task-toggle]').getAttribute('aria-expanded'), 'true');
    // As a list the agents stand apart, and the task that waits keeps its card and its Answer.
    const count = await page.locator('[data-askerdo-agent]:visible').count();
    await page.getByRole('button', { name: 'List', exact: true }).click();
    assert.equal(await page.locator('[data-askerdo-agent]:visible').count(), count);
    await page.locator('[data-askerdo-task="T-672"]').getByRole('button', { name: /^Answer/ }).waitFor();
    await page.getByRole('button', { name: 'Task', exact: true }).click();
    // A number in a step's text is a press too.
    await card.locator('ol [data-askerdo-number="K-31"]').waitFor();
    // A mouse press leaves no buttons on an agent once the pointer is gone. The keyboard still brings them.
    const alone = await open('oneagent'), agent = alone.page.locator('[data-askerdo-task] [data-askerdo-agent]:visible').first();
    const shown = () => agent.locator('[data-askerdo-agent-actions]').evaluate(el => getComputedStyle(el).opacity);
    await alone.page.locator('[data-askerdo-task-toggle]:visible').first().click();
    assert.equal(await shown(), '1');
    await alone.page.mouse.move(1, 1);
    assert.equal(await shown(), '0', 'the buttons stay after a press');
    await alone.page.keyboard.press('Tab');
    assert.equal(await shown(), '1', 'the keyboard brings no buttons');
    await alone.page.close();
    // A struck step is counted nowhere, and stands in its own list crossed out.
    const struck = page.locator('[data-askerdo-task="T-660"]'), toggle = struck.locator('[data-askerdo-task-toggle]');
    assert.match(await struck.innerText(), /\b1 of 3\b/);
    assert.equal(await toggle.locator('span[aria-hidden] > span').count(), 3, 'one block for each step that counts');
    await toggle.locator('> span').last().click();
    await struck.getByRole('button', { name: /^1 step done, 1 crossed/ }).click();
    assert.equal(await struck.getByText('Ask for the tools').evaluate(el => getComputedStyle(el).textDecorationLine), 'line-through');
    await snap(page, 'struck');
    await toggle.locator('> span').last().click();
    await page.locator('[data-askerdo-task="T-672"]').getByRole('button', { name: /^Answer/ }).click();
    assert.deepEqual(await last(), ['go', 'Questions', { record: 'Q90' }]);
    // A call that cannot be undone asks once more, and Escape takes it back.
    const call = page.locator('[data-askerdo-call]'), before = (await presses()).length;
    assert.match(await call.innerText(), /log\.\s+Asked \S+ ago\./, 'the reason and its age run together');
    await call.getByRole('button', { name: 'Withdraw' }).click();
    await call.getByRole('button', { name: 'Cancel' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal((await presses()).length, before);
    await call.getByRole('button', { name: 'Withdraw' }).click();
    await page.waitForTimeout(400);
    await call.getByRole('button', { name: 'Withdraw' }).click();
    await call.getByRole('status').waitFor();
    assert.deepEqual((await presses()).slice(before), [['choose', 'Withdraw', true], ['refresh']]);
    // The details open by keyboard and hold every fact and action.
    await helper.getByRole('button', { name: /^Background helper/ }).focus();
    await page.keyboard.press('Enter');
    const details = page.getByRole('dialog', { name: 'Background helper details' });
    await details.getByText('Its own checkout').waitFor();
    await snap(page, 'details');
    await page.keyboard.press('Escape');
    await details.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.body.dataset.closed), undefined);
    await page.close();

    // More than thirty agents: whoever needs the user stays in sight and the rest wait on one line.
    const big = await open('crowded');
    const rows = big.page.locator('[data-askerdo-agent]:visible'), folded = await rows.count();
    assert.ok(folded < 16, folded + ' rows drawn');
    await big.page.locator('[data-askerdo-agent]').getByRole('button', { name: 'Open Mac worker check' }).waitFor();
    await big.page.locator('[data-askerdo-crew]').first().click();
    assert.equal(await rows.count(), folded + 15);
    await big.page.close();

    // A finger reaches the same actions from the details.
    const phone = await open('normal', { hasTouch: true, isMobile: true });
    await phone.page.getByRole('button', { name: /^Background helper/ }).first().tap();
    await phone.page.getByRole('dialog').getByRole('button', { name: /^Stop/ }).tap();
    await snap(phone.page, 'touch');
    await phone.page.waitForTimeout(400);
    await phone.page.getByRole('dialog').getByRole('button', { name: /^Stop/ }).tap();
    assert.deepEqual(await phone.presses(), [['stop', 'Background helper']]);
    await phone.page.close();
  }
  // A task with one agent is one card: the task's name and number once, with what the agent does under it.
  if (!only) {
    const { page } = await open('oneagent');
    const only = page.locator('[data-askerdo-task="T-776"]');
    assert.match(await only.innerText(), /Put the finished work together[\s\S]*Rewriting the guide/);
    assert.equal((await page.locator('main').innerText()).split('T-776').length, 2, 'the number stands more than once');
    assert.match(await page.locator('main').innerText(), /T-774/);
    await page.evaluate(() => window.show('quiet', true));
    await page.getByText('TR-19').first().waitFor();
    await page.close();
  }
  // A board that was not read is never told as a chat without a track.
  if (!only) {
    const { page } = await open('away');
    assert.equal(await page.getByRole('button', { name: 'Pick up a track' }).count(), 0);
    assert.doesNotMatch(await page.locator('main').innerText(), /has no track/);
    await page.evaluate(() => window.show('notrack', true));
    await page.getByRole('button', { name: 'Pick up a track' }).waitFor();
    // A question's own words and its answers can be read on a phone.
    await page.setViewportSize({ width: 320, height: 900 });
    await page.evaluate(() => window.show('normal', true));
    for (const text of ['Which folder holds the project there?', 'The projects folder', 'A new folder'])
      assert.ok(await page.locator('[data-askerdo-line]').getByText(text).first().evaluate(el => { const { width } = el.getBoundingClientRect(); return width > 40 && (getComputedStyle(el).display === "inline" || el.scrollWidth <= el.clientWidth + 1); }), text + ' cannot be read at 320 px');
    await page.close();
  }
  if (shots) for (const scene of scenes) {
    const { page } = await open(scene);
    for (const dark of [true, false]) for (const width of [320, 440, 900, 1400]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(([name, d]) => window.show(name, d), [scene, dark]);
      if (scene === 'offline') await page.evaluate(() => window.drop());
      await page.waitForTimeout(150);
      await page.screenshot({ fullPage: true, path: resolve(shots, 'now-' + scene + '-' + (dark ? 'dark' : 'light') + '-' + width + '.png') });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), scene + ' overflows at ' + width + ': ' + await page.evaluate(() => [...document.querySelectorAll('main *')].filter(el => el.getBoundingClientRect().right > innerWidth).map(el => el.className).slice(0, 4).join(' / ')));
    }
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('Now view passed');
