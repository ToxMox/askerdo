// Opt-in check of the notices for a new T3 and a new AskerDo in a disposable, mounted T3 checkout:
// node integration/t3/ui/version-check.mjs <checkout> [shots folder]. Offline: every request but the page aborts.
// Stock T3 session atoms feed the panel, so a switch here follows the same path as a restarted T3. T3's own toasts show the
// build of a matching window, from a build.json in a scratch folder.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { windowFollows } from '../../../lib/t3-update.mjs';

const [checkout, shots] = process.argv.slice(2);
if (!checkout) throw new Error('Expected a mounted T3 checkout with its dependencies');
const root = resolve(checkout, 'apps/web');
const from = createRequire(resolve(root, 'package.json'));
const { chromium } = from('playwright');
const { build } = await import(pathToFileURL(from.resolve('vite')));
const { default: tailwind } = await import(pathToFileURL(from.resolve('@tailwindcss/vite')));
// The release the mount wrote, not one this check supplies.
const expected = /builtFor: string = "([^"]+)"/.exec(readFileSync(resolve(root, 'src/components/askerdo/built.ts'), 'utf8'))?.[1];
assert.ok(expected, 'Mount the current overlay');
const shifted = delta => expected.replace(/\d+$/, last => String(Number(last) + delta));
const other = shifted(-1);

const entry = resolve(root, 'src/askerdo-version-fixture.tsx');
const runtime = resolve(checkout, 'packages/client-runtime/src/connection').replaceAll('\\', '/');
const fixture = `
  import './index.css';
  import { GTProvider, initializeGT } from 'gt-react';
  initializeGT({ defaultLocale: 'en', locales: ['en'], loadTranslations: async () => ({}) });
  import { APP_THEME_VARIABLES, T3_CHAT_THEME } from '@t3tools/shared/themePalettes';
  import { EnvironmentId } from '@t3tools/contracts/baseSchemas';
  import { ExecutionEnvironmentDescriptor } from '@t3tools/contracts/environment';
  import { createEnvironmentSessionAtoms } from '@t3tools/client-runtime/state/session';
  import * as Registry from '${runtime}/registry.ts';
  import * as Supervisor from '${runtime}/supervisor.ts';
  import { useAtomValue } from '@effect/atom-react';
  import { Atom } from 'effect/reactivity';
  import * as Effect from 'effect/Effect';
  import * as Layer from 'effect/Layer';
  import * as Option from 'effect/Option';
  import * as Schema from 'effect/Schema';
  import * as Stream from 'effect/Stream';
  import * as SubscriptionRef from 'effect/SubscriptionRef';
  import { createRoot } from 'react-dom/client';
  import { useEffect, useState } from 'react';
  import { useDock } from './components/askerdo/useDock';
  import { Workspace } from './components/askerdo/Workspace';
  import { localVersion } from './components/askerdo/localVersion';
  import { createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
  import { ToastProvider } from './components/ui/toast';
  import { watchBuild } from './components/askerdo/buildNotice';
  // built: the T3 the window on screen was made for.
  window.watch = built => {
    createRoot(document.body.appendChild(document.createElement('div'))).render(<RouterProvider router={createRouter({ routeTree: createRootRoute({ component: () => <GTProvider><ToastProvider>{null}</ToastProvider></GTProvider> }) })} />);
    watchBuild({ call: async route => { if (route !== 'build') throw new Error(route); return { making: (await window.follows()).making }; } }, built);
  };
  const id = EnvironmentId.make('fixture');
  const transport = Effect.runSync(SubscriptionRef.make(Option.none()));
  const supervisor = { session: transport };
  const atoms = createEnvironmentSessionAtoms(Atom.runtime(Layer.succeed(Registry.EnvironmentRegistry, {
    followStream: (_id, stream) => Stream.provideService(stream, Supervisor.EnvironmentSupervisor, supervisor),
    run: (_id, effect) => Effect.provideService(effect, Supervisor.EnvironmentSupervisor, supervisor),
  })));
  window.connect = (version, os = 'windows') => Effect.runSync(SubscriptionRef.set(transport, version === null ? Option.none() :
    Option.some({ initialConfig: Effect.succeed({ environment: Schema.decodeUnknownSync(ExecutionEnvironmentDescriptor)({
      environmentId: 'fixture', label: 'Fixture', platform: { os, arch: 'x64' }, serverVersion: version,
      orchestrationProtocolVersion: 2, capabilities: { repositoryIdentity: true } }) }) })));
  function Panel({ origin, platform }) {
    const dock = { ...useDock('version'), id: 'panel' };
    useEffect(() => { dock.toggle(); }, []);
    const config = useAtomValue(atoms.initialConfigValueAtom(id)), [follows, follow] = useState(), [release, offer] = useState();
    window.follow = follow;
    window.release = found => offer(found && { ...found, update: async () => { window.pressed = (window.pressed ?? 0) + 1; } });
    return <div className="@container/ado flex h-dvh flex-col"><Workspace dock={dock} model="Fixture" working={false} context={null}
      active={false} agents={0} compacting={false} limits={null} connection={(follows || release) && { kind: 'missing', label: 'No track', title: 'No track', detail: '', warning: false, follows, release }} version={localVersion(${JSON.stringify(expected)}, origin, platform, config)} /></div>;
  }
  window.show = (dark, origin = 't3code://app', platform = 'Win32') => {
    const html = document.documentElement, vars = APP_THEME_VARIABLES;
    html.classList.toggle('dark', dark);
    html.dataset.themeId = 't3-chat';
    const colors = dark ? T3_CHAT_THEME.variants.dark : T3_CHAT_THEME.colors;
    for (const [role, value] of Object.entries(colors)) if (vars[role]) html.style.setProperty(vars[role], value);
    window.root ??= createRoot(document.querySelector('main'));
    window.root.render(<Panel origin={origin} platform={platform} />);
  };`;
const result = await build({
  root, configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [tailwind(), { name: 'askerdo-version', enforce: 'pre',
    resolveId: id => id === entry ? entry : undefined,
    load: id => id === entry ? fixture : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'VersionFixture' } },
});
const js = result[0].output[0].code;
const css = result[0].output.find(file => file.fileName.endsWith('.css')).source;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
page.setDefaultTimeout(5000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/*', route => route.request().isNavigationRequest()
  ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body class="bg-background text-foreground"><main></main></body></html>' })
  : route.abort());
const local = mkdtempSync(join(tmpdir(), 'askerdo-version-'));
mkdirSync(join(local, 'AskerDo-T3'));
const says = (state, more) => writeFileSync(join(local, 'AskerDo-T3/build.json'), JSON.stringify({ t3: shifted(1), state, at: Date.now(), tries: 0, ...more }));
await page.exposeFunction('follows', () => windowFollows(local));
const open = async () => {
  await page.goto('https://fixture.invalid/');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: js });
};
await open();
if (shots) mkdirSync(shots, { recursive: true });
const panel = page.locator('#panel'), notice = panel.locator('[data-askerdo-version-notice]');
const state = is => panel.locator('[data-askerdo-version="' + is + '"]');
const connect = (...session) => page.evaluate(args => window.connect(...args), session);
const count = (text, part) => text.split(part).length - 1;
const report = [];
try {
  await page.evaluate(() => window.show(false));
  // The panel is under 24rem here, so Help sits in its More menu.
  await panel.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await panel.locator('summary', { hasText: 'Local installation' }).click();
  // Before T3 reports, the details say so and the panel itself stays quiet.
  await state('unconfirmed').waitFor();
  assert.equal(await notice.count(), 0);

  if (expected.includes('-nightly.')) {
    await connect(shifted(1));
    await state('newer').waitFor();
    // Said once for each later version, and a restart does not bring it back.
    const close = notice.getByRole('button', { name: 'Close' });
    await page.setViewportSize({ width: 238, height: 700 });
    assert.ok(await notice.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (shots) for (const [dark, width] of [[false, 438], [true, 900]]) {
      await page.setViewportSize({ width, height: 700 });
      await page.evaluate(d => window.show(d), dark);
      await panel.screenshot({ path: resolve(shots, 'newer-' + width + '.png') });
    }
    await close.click();
    await connect(null);
    await connect(shifted(1));
    await state('newer').waitFor();
    assert.equal(await notice.count(), 0);
    await connect(shifted(2));
    await close.click();
    await connect(shifted(1));
    await close.click();
    // A PC that makes the window itself says nothing, unless it could not make the one for this T3.
    await connect(shifted(3));
    await notice.waitFor();
    await page.evaluate(() => window.follow({}));
    await notice.waitFor({ state: 'detached' });
    await page.evaluate(t3 => window.follow({ t3, says: 'This is why.' }), shifted(3));
    assert.match(await notice.innerText(), /This is why\.$/);
    await close.click();
    await connect(shifted(1));
    await page.evaluate(() => window.follow({}));
    await page.setViewportSize({ width: 238, height: 700 });
    const details = state('newer');
    const text = await details.innerText();
    assert.ok(text.includes(expected) && text.includes(shifted(1)));
    assert.ok(await details.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  await connect(other);
  await notice.waitFor();
  for (const dark of [false, true]) for (const width of [238, 438, 900, 1400]) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate(d => window.show(d), dark);
    const text = await panel.innerText();
    // Expected is a prefix of neither release, so each is counted alone.
    assert.deepEqual([count(text, expected), count(text, other)], [1, 1], 'versions at ' + width);
    assert.ok(await notice.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1), 'overflow at ' + width);
    assert.equal(await notice.locator('button, a').count(), 0);
    report.push([dark ? 'dark' : 'light', width, Math.round((await notice.boundingBox()).height) + 'px'].join(' | '));
    if (shots) await panel.screenshot({ path: resolve(shots, 'version-' + (dark ? 'dark' : 'light') + '-' + width + '.png') });
  }

  // T3 stops and returns as the expected release: neither step may keep the old version on screen.
  await connect(null);
  await state('unconfirmed').waitFor();
  assert.equal(await notice.count(), 0);
  await connect(expected);
  await state('matches').waitFor();
  assert.equal(await notice.count(), 0);
  // A Linux server (WSL or another machine) is no evidence about Windows.
  await connect(other, 'linux');
  await state('unconfirmed').waitFor();
  assert.equal(await notice.count(), 0);
  // A browser shows none of it.
  await connect(other);
  await notice.waitFor();
  await page.evaluate(() => window.show(false, 'https://t3.example'));
  await notice.waitFor({ state: 'detached' });
  assert.equal(await panel.locator('[data-askerdo-version]').count(), 0);

  // A newer AskerDo (lib/t3-release.mjs), in each state its server names. Only one that can go ahead has a button for it.
  await connect(expected);
  await page.evaluate(() => window.show(false));
  const facts = { version: '0.12.0', page: 'https://github.com/ToxMox/askerdo/releases/tag/v0.12.0', notes: ['AskerDo in T3 says when a new version is out and installs it when you press Update.',
    'Questions keep their place in the list after an answer, and a long one folds to its first lines so that the next one stays in view on a small window.', 'The panel opens faster on a long thread.'] };
  const releases = { available: {}, download: { state: 'working', step: 'download', had: 61e6, total: 158e6 }, install: { state: 'working', step: 'install' },
    failed: { at: 1, says: 'The connection was lost during the download.' }, board: { board: { at: 'nas:17440', runs: '0.11.2', needs: '0.12.0' } }, owner: {} };
  await panel.getByRole('button', { name: /^Back to / }).click();
  const offer = (name, more) => page.evaluate(found => window.release(found), { ...facts, state: name, ...releases[name], ...more });
  const release = panel.locator('[data-askerdo-release]:visible'), named = name => release.getByRole('button', { name, exact: true });
  for (const [name, buttons] of Object.entries({ available: ['Update', 'Close'], download: [], install: [], failed: ['Try again', 'Close'], board: ['Close'], owner: ['Close'] })) {
    await offer(name);
    await release.waitFor();
    assert.deepEqual(await release.getByRole('button').evaluateAll(all => all.map(el => el.getAttribute('aria-label') ?? el.textContent)), buttons, name);
    for (const dark of [false, true]) for (const width of [238, 438, 900]) {
      await page.setViewportSize({ width, height: 700 });
      await page.evaluate(d => window.show(d), dark);
      assert.ok(await release.evaluate(el => [el, ...el.querySelectorAll('*')].every(one => one.closest('.line-clamp-2') || one.scrollWidth <= one.clientWidth + 1 || getComputedStyle(one).display === 'inline')), name + ' overflows at ' + width);
      if (shots) { await page.waitForTimeout(150); await panel.screenshot({ path: resolve(shots, 'release-' + name + '-' + (dark ? 'dark' : 'light') + '-' + width + '.png') }); }
    }
  }
  await offer('available', { notes: ['<b>one</b>'] });
  assert.ok((await release.innerText()).includes('<b>one</b>'), 'the release page is drawn as plain text');
  await named('Update').click();
  assert.equal(await page.evaluate(() => window.pressed), 1);
  // Closed, it stays away until the next version, but a failure of a later press is said.
  await named('Close').click();
  assert.equal(await release.count(), 0);
  await offer('failed');
  await named('Close').click();
  await offer('available');
  assert.equal(await release.count(), 0);
  await offer('available', { version: '0.12.1' });
  await named('Update').waitFor();
  await named('Close').click();
  // Help still has it, for a later mind.
  await page.setViewportSize({ width: 438, height: 700 });
  await panel.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await named('Update').waitFor();
  await page.evaluate(() => window.release(undefined));

  // The build of a matching window, from its first part to the reload that brings it.
  const toasts = page.locator('[data-slot="toast-title"]'), build = page.locator('[data-askerdo-build]');
  const at = part => page.locator('[data-askerdo-build="' + part + '"]').waitFor({ timeout: 15000 });
  const watch = async built => { await open(); await page.evaluate(() => window.show(false)); await page.evaluate(built => window.watch(built), built); };
  says('waiting', { waits: 1 });
  await watch(expected);
  await at('waiting');
  if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: resolve(shots, 'waiting-light-900.png') }); }
  for (const part of ['source', 'packages', 'screens', 'checks']) { says('making', { step: part }); await at(part); assert.equal(await toasts.count(), 1); }
  for (const dark of [false, true]) for (const width of [438, 1400]) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate(d => window.show(d), dark);
    assert.ok(await build.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth), 'overflow at ' + width);
    if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: resolve(shots, 'building-' + (dark ? 'dark' : 'light') + '-' + width + '.png') }); }
  }
  says('made');
  await at('install');
  await watch(shifted(1));
  await toasts.waitFor();
  assert.equal(await build.count(), 0, 'only a word that it is done');
  if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: resolve(shots, 'done-light-1400.png') }); }
  // Closed, it stays closed for that build, also after a reload. A build that ends without a window takes it away.
  says('making', { t3: shifted(2), step: 'source' });
  await watch(expected);
  await at('source');
  await page.getByRole('button', { name: 'Dismiss notification' }).click();
  await build.waitFor({ state: 'detached' });
  says('making', { t3: shifted(2), step: 'packages' });
  await page.waitForTimeout(3000);
  assert.equal(await toasts.count(), 0);
  await watch(expected);
  await page.waitForTimeout(1000);
  assert.equal(await toasts.count(), 0);
  says('making', { t3: shifted(3), step: 'checks' });
  await at('checks');
  says('changed', { t3: shifted(3) });
  await build.waitFor({ state: 'detached' });

  // On a Mac its own T3 counts, and nothing the panel says is for Windows.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }));
  await open();
  await page.setViewportSize({ width: 900, height: 700 });
  await page.evaluate(() => window.show(false, 't3code://app', 'MacIntel'));
  await connect(shifted(-1), 'darwin');
  assert.match(await notice.innerText(), /^T3 on this Mac is /);
  await connect(shifted(1), 'darwin');
  const more = async name => { await panel.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name, exact: true }).click(); };
  await more('Settings');
  await panel.locator('[data-askerdo-settings]', { hasText: 'Terminal' }).waitFor();
  await more('Help');
  await state('newer').waitFor({ state: 'attached' });
  // The guide pages' own summaries, on GitHub, cover both systems.
  const help = await panel.evaluate(el => { const all = el.cloneNode(true); all.querySelector('[aria-label="AskerDo guide pages"]').remove(); return all.textContent; });
  assert.ok(help.includes('~/.askerdo/AskerDo-T3/askerdo-t3 update') && help.includes('~/.askerdo/AskerDo-T3/askerdo-t3 check'));
  // The board's own page and menu name their entries "This PC" and "Add a PC".
  assert.deepEqual(help.replace(/This PC on|Add a PC in/g, '').match(/.{0,40}(?:\bPCs?\b|PowerShell|Ctrl|Windows|\.cmd|LOCALAPPDATA|Program Files|Backspace).{0,40}/g), null);
  if (shots) {
    await panel.locator('summary', { hasText: 'Set up AskerDo on this Mac' }).click();
    await panel.screenshot({ path: resolve(shots, 'mac-help-900.png') });
  }
  assert.deepEqual(errors, []);
} catch (error) {
  throw new Error(error.message + '\nPage errors: ' + errors.join('; '));
} finally {
  await browser.close();
  rmSync(local, { recursive: true, force: true });
}
console.log('Expected ' + expected + '\n' + report.join('\n'));
