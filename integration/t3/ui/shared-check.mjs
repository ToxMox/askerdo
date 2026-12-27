// Opt-in check of the shared interface pieces in a disposable, built T3 checkout with the overlay:
// node integration/t3/ui/shared-check.mjs <checkout> [shots folder]. Offline: every request but the page aborts.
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

const entry = resolve(root, 'src/askerdo-shared-fixture.tsx');
const fixture = `
  import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
  import { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { PortalContainerContext } from './components/ui/portal-container';
  import { HoverCard, Tooltip } from './components/askerdo/HoverCard';
  import { Meter, SectionHeading, StateDot } from './components/askerdo/SharedParts';
  import { stateColors } from './components/askerdo/stateColors';
  const words = { running: 'Running', done: 'Done', needsYou: 'Needs you', review: 'Review', waiting: 'Waiting', failed: 'Failed' };
  const press = name => () => { document.body.dataset.pressed = name; };
  const action = 'rounded px-1.5 py-0.5 hover:bg-foreground/10 focus-visible:outline-2';
  function Gallery() {
    const [holder, hold] = useState();
    return <PortalContainerContext value={holder}>
      <section aria-label="Panel" className="space-y-4 rounded-xl border border-border bg-card p-3 text-xs"
        onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) document.body.dataset.closed = 'yes'; }}>
        <SectionHeading title="Workers" note="3 of 6 active" />
        <div className="flex flex-wrap gap-1">{Object.keys(words).map(state => <span key={state} className={'inline-flex items-center gap-1 rounded px-1.5 py-0.5 ' + stateColors[state].badge}>
          <StateDot state={state} size="small" />{words[state]}</span>)}</div>
        <div className="space-y-2"><Meter value={38} mark={50} label="Context used" /><Meter value={85} warn /><Meter value={60} tone="done" /><Meter value={70} tone="allowance" /></div>
        <button type="button" className={action} onClick={press('before')}>Before</button>
        <div className="flex justify-between gap-2">
          <HoverCard pin label="Question details" card={<div className="space-y-2 p-3"><p>Which layout should the panel open with?</p>
            <button type="button" className={action} onClick={press('answer')}>Answer it</button></div>}>
            <button type="button" className={action}>Question</button>
          </HoverCard>
          <Tooltip text="One plain line about this control."><button type="button" className={action}>Plain</button></Tooltip>
        </div>
      </section>
      <div id="holder" ref={hold} />
    </PortalContainerContext>;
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
  plugins: [{ name: 'askerdo-shared', enforce: 'pre', resolveId: id => id === entry ? entry : undefined, load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'SharedFixture' } },
});
const js = result[0].output[0].code;
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
async function open(options) {
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, ...options });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => { throw error; });
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body class="bg-background text-foreground"><main class="p-2"></main></body></html>' })
    : route.abort());
  await page.goto('https://fixture.invalid/');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: js });
  await page.evaluate(() => window.show(true));
  const said = name => page.evaluate(key => document.body.dataset[key], name);
  const trigger = page.getByRole('button', { name: 'Question', exact: true });
  const card = page.locator('#holder').getByRole('dialog', { name: 'Question details' });
  return { page, said, trigger, card, answer: card.getByRole('button', { name: 'Answer it' }) };
}
const within = async (page, locator) => {
  const box = await locator.boundingBox(), size = page.viewportSize();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height, 'the card leaves the window: ' + JSON.stringify(box));
};
try {
  const { page, said, trigger, card, answer } = await open();
  // Mouse: hover shows, leaving hides, a press holds the card so its action can be reached.
  await trigger.hover();
  await card.waitFor();
  await page.mouse.move(2, 630);
  await card.waitFor({ state: 'detached' });
  await trigger.hover();
  await card.waitFor();
  // Past the half second in which Base UI itself reads a press as a wish to keep the card.
  await page.waitForTimeout(700);
  await trigger.click();
  await page.mouse.move(2, 630);
  await page.waitForTimeout(500);
  await within(page, card);
  await answer.click();
  assert.equal(await said('pressed'), 'answer');
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  assert.equal(await said('closed'), undefined, 'Escape closed the card and the panel together');
  await trigger.click();
  await card.waitFor();
  await trigger.click();
  await card.waitFor({ state: 'detached' });
  await page.mouse.move(2, 630);

  // Keyboard: focus shows, Enter goes in, Tab reaches the action, Escape comes back without reopening.
  await page.evaluate(() => document.activeElement.blur());
  await page.getByRole('button', { name: 'Before' }).focus();
  await page.keyboard.press('Tab');
  await card.waitFor();
  assert.ok(await trigger.evaluate(el => el === document.activeElement), 'showing a card must not take focus');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'dialog');
  await page.keyboard.press('Tab');
  assert.ok(await answer.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  assert.ok(await trigger.evaluate(el => el === document.activeElement), 'focus returns to the trigger');
  await page.waitForTimeout(300);
  assert.equal(await card.count(), 0);
  assert.equal(await said('closed'), undefined);
  await page.keyboard.press('Escape');
  assert.equal(await said('closed'), 'yes', 'the next Escape belongs to the panel');

  // A plain line stays inside the window.
  await page.getByRole('button', { name: 'Plain' }).focus();
  const line = page.locator('#holder').getByRole('tooltip');
  await line.waitFor();
  await within(page, line);
  await page.evaluate(() => document.activeElement.blur());
  await line.waitFor({ state: 'detached' });
  for (const dark of [false, true]) for (const width of [238, 320, 440, 900]) {
    await page.setViewportSize({ width, height: 640 });
    await page.evaluate(d => window.show(d), dark);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width);
    await trigger.click();
    await card.waitFor();
    await within(page, card);
    if (shots) await page.screenshot({ path: resolve(shots, 'shared-' + (dark ? 'dark' : 'light') + '-' + width + '.png') });
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });
  }

  // Touch: a tap holds the card, a tap elsewhere puts it away.
  const phone = await open({ hasTouch: true, isMobile: true });
  await phone.trigger.tap();
  await phone.answer.tap();
  assert.equal(await phone.said('pressed'), 'answer');
  await phone.page.getByText('3 of 6 active').tap();
  await phone.card.waitFor({ state: 'detached' });
  if (shots) await phone.page.screenshot({ path: resolve(shots, 'shared-touch.png') });
} finally {
  await browser.close();
}
console.log('Shared pieces passed for mouse, keyboard and touch');
