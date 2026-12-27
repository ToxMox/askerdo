// The main process policies of the pinned T3's desktop, for the replays that load the built client in a hidden Electron window.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { replaySource } from './replay-source.mjs';

const checkout = process.argv[2];
if (!checkout) throw new Error('Expected pinned T3 source');

function stock(file, digest) {
  const source = readFileSync(join(checkout, 'apps/desktop/src', file), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(createHash('sha256').update(source).digest('hex'), digest, 'Review the changed upstream ' + file);
  return source;
}

const protocol = stock('electron/ElectronProtocol.ts', 'd1e7dde1780a0e7cfc6d90ac80daffecfff7cc5199a311b8685cf7acb229fbbc');
const desktop = stock('window/DesktopWindow.ts', replaySource(checkout).desktop);
const policy = stripTypeScriptTypes([
  protocol.match(/const DESKTOP_PRODUCTION_SCHEME = .*;\nconst DESKTOP_DEVELOPMENT_SCHEME = .*;/)[0],
  protocol.match(/function registerDesktopSchemePrivilegesSync\([\s\S]*?\n}/)[0],
  protocol.match(/function makeDesktopContentSecurityPolicy\([\s\S]*?\n}/)[0],
].join('\n'));
const permission = desktop.match(/window\.webContents\.session\.setPermissionRequestHandler\([\s\S]*?\n    \);/)[0];

// The stock header policy of T3's main process, bundled in memory from the pinned checkout.
async function headerPolicy() {
  const source = stock('window/RemoteRequestHeaders.ts', 'd63c10cbb7206589bf8bc57445efbbf5ff69ed7a6dc894b2f811be21d394856b');
  const root = resolve(checkout, 'apps/web');
  const from = createRequire(resolve(root, 'package.json'));
  const { build } = await import(pathToFileURL(from.resolve('vite')));
  const entry = resolve(root, 'src', 'askerdo-headers.ts');
  const result = await build({
    root, configFile: false, envFile: false, logLevel: 'error',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [{ name: 'askerdo-electron', enforce: 'pre',
      resolveId: id => id === entry ? entry : undefined, load: id => id === entry ? source : undefined }],
    build: { write: false, lib: { entry, formats: ['cjs'], name: 'Probe' } },
  });
  const [chunk, ...rest] = [result].flat().flatMap(item => item.output);
  assert.ok(!rest.length && chunk.isEntry && !chunk.imports.length && !chunk.dynamicImports.length);
  return chunk.code;
}

// The hidden desktop replays load the built web assets and take only the main process policies from here.
export async function desktopPolicies() {
  return { policy, permission, headers: await headerPolicy() };
}
