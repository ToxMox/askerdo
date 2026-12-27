// Opt-in check of the notice for a T3 these screens cannot talk to, in a disposable, mounted T3 checkout:
// node integration/t3/ui/connect-check.mjs <checkout> [shots folder]. Offline: the T3 server is a fixture.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout, shots] = process.argv.slice(2);
if (!checkout) throw new Error('Expected a mounted T3 checkout with its dependencies');
const root = resolve(checkout, 'apps/web');
const from = createRequire(resolve(root, 'package.json'));
const { chromium } = from('playwright');
const { build } = await import(pathToFileURL(from.resolve('vite')));
const { default: tailwind } = await import(pathToFileURL(from.resolve('@tailwindcss/vite')));
const entry = resolve(root, 'src/askerdo-connect-fixture.ts');
const result = await build({
  root, configFile: false, logLevel: 'error', resolve: { alias: { '~': resolve(root, 'src') } },
  plugins: [tailwind(), { name: 'askerdo-connect', enforce: 'pre', resolveId: id => id === entry ? entry : undefined,
    load: id => id === entry ? `import './index.css'; import { ORCHESTRATION_PROTOCOL_VERSION } from '@t3tools/contracts/environment';
      window.protocol = ORCHESTRATION_PROTOCOL_VERSION; import './components/askerdo/serverCheck';` : undefined }],
  build: { write: false, lib: { entry, formats: ['iife'], name: 'ConnectFixture' } },
});
const js = result[0].output[0].code, css = result[0].output.find(file => file.fileName.endsWith('.css')).source;

const browser = await chromium.launch();
// One start of T3, by its server's protocol number, and whether it runs a frontend of the user's.
async function start(protocol, custom = true) {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  let asked = 0;
  await page.route('**/*', route => {
    if (route.request().url().endsWith('/.well-known/t3/environment')) {
      // T3 is still starting at the first request.
      return asked++ ? route.fulfill({ json: { serverVersion: 'fixture', ...protocol !== null && { orchestrationProtocolVersion: protocol } } }) : route.abort();
    }
    return route.request().isNavigationRequest() ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><div id="root"></div></body></html>' }) : route.abort();
  });
  await page.addInitScript(custom => {
    window.desktopBridge = { isCustomFrontend: () => custom, restoreBundledFrontend: async () => { window.restored = true; },
      getLocalEnvironmentBootstraps: () => [{ id: 'wsl:one', httpBaseUrl: 'https://other.invalid' }, { id: 'primary', httpBaseUrl: 'https://fixture.invalid' }] };
  }, custom);
  await page.goto('https://fixture.invalid/');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: js });
  return { page, notice: page.locator('[data-askerdo-cannot-connect]'), answered: () => asked > 1 };
}
try {
  const { page: first } = await start(null, false), ours = await first.evaluate(() => window.protocol);
  // An answer without a number is the first protocol, as T3's own client reads it.
  for (const protocol of [ours + 1, null]) {
    const { page, notice } = await start(protocol);
    await notice.waitFor();
    for (const width of [320, 900]) {
      await page.setViewportSize({ width, height: 600 });
      assert.ok(await notice.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'overflow at ' + width);
      if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: resolve(shots, 'connect-' + width + '.png') }); }
    }
    assert.notEqual(await page.evaluate(() => window.restored), true, 'T3 forgets the approval, so only the user switches');
    await notice.getByRole('button').click();
    assert.equal(await page.evaluate(() => window.restored), true);
  }
  for (const [protocol, custom] of [[ours, true], [ours + 1, false]]) {
    const { page, notice, answered } = await start(protocol, custom);
    if (custom) while (!answered()) await page.waitForTimeout(100);
    await page.waitForTimeout(500);
    assert.equal(await notice.count(), 0);
  }
  console.log('A T3 with another protocol is explained, and protocol ' + ours + ' stays quiet');
} finally { await browser.close(); }
