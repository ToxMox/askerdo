// Opt-in check of the track card's line about broken instructions in a disposable, built T3 checkout with the overlay:
// node integration/t3/ui/drift-check.mjs <checkout> [shots folder]. Offline: every request but the page aborts.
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

const panel = { track: { ...describeTrack(longTrack()), focus: null }, questions: [], workers: null, continuity: null,
  answerHere: true, drift: { missing: 3, long: 1 } };
const entry = resolve(root, 'src/askerdo-drift-fixture.tsx');
const fixture = `
  import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
  import { createRoot } from 'react-dom/client';
  import { ThisTrack } from './components/askerdo/TrackTab';
  import { PanelContext } from './components/askerdo/panelContext';
  const base = ${JSON.stringify(panel)};
  window.show = (dark, change) => {
    const html = document.documentElement, vars = APP_THEME_VARIABLES;
    html.classList.toggle('dark', dark);
    html.dataset.themeId = 't3-chat';
    const colors = dark ? T3_CHAT_THEME.variants.dark : T3_CHAT_THEME.colors;
    for (const [role, value] of Object.entries(colors)) if (vars[role]) html.style.setProperty(vars[role], value);
    localStorage.clear();
    window.root?.unmount();
    window.root = createRoot(document.querySelector('main'));
    const board = { panel: { ...base, ...change }, answer: async () => {} }, session = { working: false, compacting: false, active: false, model: null, context: null, limits: null, agents: null };
    window.root.render(<PanelContext.Provider value={{ board, session, go() {}, open() {} }}><ThisTrack board={board} openMap={() => {}} /></PanelContext.Provider>);
  };`;
const result = await build({
  root, configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [{ name: 'askerdo-drift', enforce: 'pre',
    resolveId: id => id === entry ? entry : undefined,
    load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'DriftFixture' } },
});
const js = result[0].output[0].code;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
page.setDefaultTimeout(5000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/*', route => route.request().isNavigationRequest()
  ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body class="bg-background text-foreground"><main class="p-2"></main></body></html>' })
  : route.abort());
await page.goto('https://fixture.invalid/');
await page.addStyleTag({ content: css });
await page.addScriptTag({ content: js });
if (shots) mkdirSync(shots, { recursive: true });
const card = page.locator('main > section'), line = card.locator('[data-askerdo-drift]');
const report = [];
try {
  for (const dark of [false, true]) for (const width of [238, 438, 900]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(d => window.show(d), dark);
    await line.waitFor();
    const text = await line.innerText();
    assert.match(text, /3 files .*1 rule/);
    assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'card overflow at ' + width);
    assert.ok(await line.evaluate(el => { const b = el.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth + 1; }), 'line clipped at ' + width);
    const [ink, wash] = await line.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
    report.push([dark ? 'dark' : 'light', width, (await line.boundingBox()).height + 'px', ink, wash].join(' | '));
    if (shots) await card.screenshot({ path: resolve(shots, 'drift-' + (dark ? 'dark' : 'light') + '-' + width + '.png') });
  }
  // Only the conversation holding the track sees it, and a panel without drift shows nothing.
  for (const change of [{ answerHere: false }, { drift: undefined }]) {
    await page.evaluate(c => window.show(false, c), change);
    await card.waitFor();
    assert.equal(await line.count(), 0, JSON.stringify(change));
  }
  assert.deepEqual(errors, []);
} catch (error) {
  throw new Error(error.message + '\nPage errors: ' + errors.join('; '));
} finally {
  await browser.close();
}
console.log(report.join('\n'));
