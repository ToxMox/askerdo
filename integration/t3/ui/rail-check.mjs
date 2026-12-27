// Opt-in check of the Track map's station rail in a disposable, built T3 checkout with the overlay:
// node integration/t3/ui/rail-check.mjs <checkout> [shots folder]. Offline: every request but the page aborts.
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

// A long held track, a short one with a review in hand, and one whose held finish has nothing left to go.
const road = (done, rows, extra = {}) => {
  const tasks = rows.map((row, i) => ({ id: 'T-' + (done + i + 1), name: 'Station ' + (i + 1), ...row, word: { is: row.is } }));
  return { id: 'TR-1', name: 'Rail', done, total: done + rows.length, reviewsDone: 1, tasks,
    readySet: tasks.filter(task => task.is === 'ready'), review: { locked: false, uncovered: [] }, ...extra };
};
const tracks = {
  long: describeTrack(longTrack()),
  short: describeTrack(road(4, [{ is: 'running', review: true }, { is: 'ready' }, { is: 'waiting', review: true }],
    { review: { locked: false, uncovered: [{ id: 'T-4', name: 'Station 4' }] } })),
  end: describeTrack(road(5, [], { review: { locked: true, uncovered: [{ id: 'T-5', name: 'Station 5' }] } })),
};

const entry = resolve(root, 'src/askerdo-rail-fixture.tsx');
const fixture = `
  import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
  import { createRoot } from 'react-dom/client';
  import { TrackMap } from './components/askerdo/TrackMap';
  const tracks = ${JSON.stringify(tracks)};
  window.show = (name, dark) => {
    const html = document.documentElement, vars = APP_THEME_VARIABLES;
    html.classList.toggle('dark', dark);
    html.dataset.themeId = 't3-chat';
    const colors = dark ? T3_CHAT_THEME.variants.dark : T3_CHAT_THEME.colors;
    for (const [role, value] of Object.entries(colors)) if (vars[role]) html.style.setProperty(vars[role], value);
    window.root ??= createRoot(document.querySelector('main'));
    window.root.render(<TrackMap key={name} track={{ ...tracks[name], focus: null }} />);
  };`;
const result = await build({
  root, configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [{ name: 'askerdo-rail', enforce: 'pre', resolveId: id => id === entry ? entry : undefined, load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'RailFixture' } },
});
const js = result[0].output[0].code;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(5000);
await page.route('**/*', route => route.request().isNavigationRequest()
  ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body class="bg-background text-foreground"><main class="p-2"></main></body></html>' })
  : route.abort());
await page.goto('https://fixture.invalid/');
await page.addStyleTag({ content: css });
await page.addScriptTag({ content: js });
if (shots) mkdirSync(shots, { recursive: true });
const rail = page.getByRole('img', { name: /^Station rail/ });
const report = [];
try {
  for (const name of Object.keys(tracks)) for (const dark of [false, true]) for (const width of [238, 320, 900]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(([n, d]) => window.show(n, d), [name, dark]);
    await rail.waitFor();
    await page.waitForFunction(() => document.querySelector('[data-askerdo-rail]')?.dataset.askerdoRail);
    // The rail measures its card after layout, so read it once that measure has drawn.
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const seen = await rail.evaluate(el => {
      const box = el.getBoundingClientRect(), inside = [...el.querySelectorAll('*')].every(child => {
        const b = child.getBoundingClientRect();
        return !b.width || (b.left >= box.left - 0.5 && b.right <= box.right + 0.5);
      });
      const parts = Object.fromEntries([...el.querySelectorAll('[data-askerdo-rail-part]')].map(part => [part.dataset.askerdoRailPart, part.textContent]));
      const pink = getComputedStyle(el.querySelector('[data-askerdo-review]') ?? el).backgroundColor + getComputedStyle(el.querySelector('[data-askerdo-review]') ?? el).borderColor;
      return { form: el.dataset.askerdoRail, inside, fits: el.scrollWidth <= el.clientWidth + 1, parts, pink,
        reviews: el.querySelectorAll('[data-askerdo-review]').length, locks: el.querySelectorAll('[data-askerdo-rail-lock]').length };
    });
    const label = await rail.getAttribute('aria-label');
    assert.ok(seen.fits && seen.inside, name + ' overflows at ' + width);
    assert.equal(seen.locks, tracks[name].map.held ? 1 : 0, name + ' padlock at ' + width);
    if (seen.form !== 'fraction') assert.ok(seen.reviews > 0 && /206, 35, 142|255, 98, 196/.test(seen.pink), name + ' review pink at ' + width);
    assert.match(label, /\d+ done/);
    report.push([name, dark ? 'dark' : 'light', width, seen.form, Object.entries(seen.parts).map(([k, v]) => k + ':' + v).join(' '), seen.reviews, seen.locks].join(' | '));
    if (shots) await page.locator('[data-askerdo-target="map"]').screenshot({ path: resolve(shots, 'rail-' + name + '-' + (dark ? 'dark' : 'light') + '-' + width + '.png') });
  }
  assert.deepEqual(errors, []);
} catch (error) {
  throw new Error(error.message + '\nPage errors: ' + errors.join('; ') + '\n' + (await page.locator('main').innerHTML()).slice(0, 600));
} finally {
  await browser.close();
}
console.log(report.join('\n'));
