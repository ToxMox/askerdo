import assert from 'node:assert/strict';
import { boardJoinCode, startBoard } from '../lib/board-call.mjs';
import { profileAdd, profileDefine } from '../server/verbs/profiles.mjs';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { nativePins, watchedPins } from '../integration/t3/release/support-release.mjs';
import { execNode, runNode } from './helpers/run-node.mjs';
import { childEnv, tempDir } from './helpers/sandbox.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const identity = file => {
  const { ino, mtimeNs } = statSync(file, { bigint: true });
  return [ino, mtimeNs, sha(readFileSync(file))];
};

// One mapping for each opening quote in the compiled line. This is
// the shape of the stock Vite source map, without copying an upstream build.
function vlq(value) {
  const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let n = value < 0 ? -value * 2 + 1 : value * 2, text = '';
  do {
    const code = n & 31;
    n >>>= 5;
    text += digits[code | (n ? 32 : 0)];
  } while (n);
  return text;
}

function bundle({ terminal, companion, nativeBoard, nativeFinish }, marker) {
  const name = 'ChatView-' + marker + '.js';
  const entry = 'assets/index-' + marker + '.js';
  let source = '          configPath: serverConfig.keybindingsConfigPath, ';
  let code = '/* AskerDo */ const a=x?{configPath:q.keybindingsConfigPath,';
  const rows = [];
  let from = 0, to = 0;
  for (const [key, pin] of Object.entries({ source: terminal, companion, nativeBoard, nativeFinish })) {
    if (pin === undefined) continue;
    source += key + ': ';
    code += key + ':';
    rows.push([code.length - from, 0, 0, source.length - to].map(vlq).join(''));
    from = code.length;
    to = source.length;
    source += '"' + pin + '", ';
    code += '`' + pin + '`,';
  }
  source = source.trimEnd() + '\n          open: async (target, signal) => {\n          }';
  code += 'open:async(e,t)=>{}}:null;\n//# sourceMappingURL=' + name + '.map';
  const mappings = rows.join(',');
  return { entry, name, code, graph: {
    'index.html': { file: entry, isEntry: true, dynamicImports: ['_' + name] },
    ['_' + name]: { file: 'assets/' + name, name: 'ChatView' },
  }, map: { file: name, version: 3, names: [], sources: ['../../src/components/ChatView.tsx'],
    sourcesContent: [source], mappings } };
}

// The shape since the panel keeps its pins as constants of a module of its own.
function apart({ nativeBoard, nativeFinish }, marker) {
  const data = bundle({ nativeBoard, nativeFinish }, marker), lines = Object.entries({ nativeBoard, nativeFinish }).map(([key, pin]) => 'export const ' + key + ': string = "' + pin + '";');
  data.map.sources.push('../../src/components/askerdo/built.ts');
  data.map.sourcesContent = ['configPath: serverConfig.keybindingsConfigPath, nativeBoard, nativeFinish,', lines.join('\n') + '\n'];
  const start = 'var a=', first = start + '`' + nativeBoard + '`,b=';
  data.code = first + '`' + nativeFinish + '`;const c=x?{configPath:q.keybindingsConfigPath,nativeBoard:a,nativeFinish:b,open:async(e,t)=>{}}:null;\n//# sourceMappingURL=' + data.name + '.map';
  const quotes = lines.map(line => line.indexOf('"'));
  data.map.mappings = [[start.length, 1, 0, quotes[0]], [first.length - start.length, 0, 1, quotes[1] - quotes[0]]].map(row => row.map(vlq).join('')).join(',');
  return data;
}

test('PC setup previews and installs the launcher, joins without Claude and preserves local settings', async t => {
  const clean = tempDir('askerdo-t3-',t);
  const cli = fileURLToPath(new URL('../bin/askerdo.mjs',import.meta.url));
  const bootstrap = (...args) => runNode([cli,'setup','--json',...args],{
    env:childEnv({HOME:clean,USERPROFILE:clean,LOCALAPPDATA:clean}),cwd:clean});
  const preview = await bootstrap();
  assert.equal(preview.status,0,preview.stderr);
  const {pc,launcher,create} = JSON.parse(preview.stdout);
  assert.deepEqual(create,[join(clean,'.claude','askerdo','cli.mjs'),join(clean,'.claude','askerdo','pc')]);
  assert.ok(!existsSync(join(clean,'.claude')));
  const installed = await bootstrap('--install');
  assert.equal(installed.status,0,installed.stderr);
  assert.deepEqual(JSON.parse(installed.stdout).created,create);
  assert.deepEqual(readdirSync(pc),[]);
  const preserved = identity(launcher);
  // A T3-only home joins with the generated launcher. The companion's
  // ordinary saved-board reader gets no token or board address from its environment.
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  profileDefine(board.db,{name:'sample',set:['contract.weather=off']},'user');
  profileAdd(board.db,{name:'sample',record:'default'},'user');
  const {code} = await boardJoinCode('sample-pc',{url:board.url,token:board.token});
  const run = args => execNode(args,{cwd:clean,
    env:{HOME:clean,USERPROFILE:clean,LOCALAPPDATA:clean,SystemRoot:process.env.SystemRoot}});
  const {stdout,stderr} = await run([launcher,'join',board.url,code,'--device','sample-pc','--json']);
  const saved = readFileSync(join(pc,'config.json'),'utf8');
  const config = JSON.parse(saved);
  assert.ok(config.boardToken && config.boardToken !== board.token);
  assert.ok(!(stdout+stderr).includes(config.boardToken));
  assert.equal(config.weather,false);
  await run([fileURLToPath(new URL('../integration/t3/lab/joined-home.mjs',import.meta.url)),board.url+'/']);
  assert.deepEqual(JSON.parse((await bootstrap('--install')).stdout).created,[]);
  assert.deepEqual(identity(launcher),preserved);
  assert.ok(readFileSync(join(pc,'config.json'),'utf8') === saved);
  writeFileSync(launcher,'// another installation');
  const different = identity(launcher);
  assert.equal(JSON.parse((await bootstrap()).stdout).launcherStatus,'different');
  assert.deepEqual(JSON.parse((await bootstrap('--install')).stdout).created,[]);
  assert.deepEqual(identity(launcher),different);
  unlinkSync(join(pc,'config.json'));
  rmdirSync(pc);
  writeFileSync(pc,'occupied');
  assert.equal((await bootstrap()).status,1);
  assert.deepEqual(readdirSync(join(clean,'.claude','askerdo')).sort(),['cli.mjs','pc']);
});

const pins = { terminal:sha('terminal'), companion:sha('companion'), nativeBoard:sha('native board'), nativeFinish:sha('native finish') };

test('the connector build a panel expects is read only when its source, its bundle and their map agree', t => {
  const home = tempDir('askerdo-t3-', t);
  let counter = 0;
  function stage(helpers = pins, change = () => {}, shape = bundle) {
    const data = shape(helpers, String(++counter)), path = join(home, 'build-' + counter);
    mkdirSync(join(path, '.vite'), { recursive: true });
    mkdirSync(join(path, 'assets'));
    change(data, path);
    const { name, entry, code, graph, map } = data;
    writeFileSync(join(path, 'index.html'), '<script src="/' + entry + '"></script>');
    writeFileSync(join(path, entry), 'import("./' + name + '")');
    writeFileSync(join(path, '.vite/manifest.json'), JSON.stringify(graph));
    writeFileSync(join(path, 'assets', name), code);
    writeFileSync(join(path, 'assets', name + '.map'), JSON.stringify(map));
    return path;
  }
  const source = (data, from, to) => { data.map.sourcesContent[0] = data.map.sourcesContent[0].replace(from, to); };
  const compiled = (data, from, to) => { data.code = data.code.replace(from, to); };
  const watched = data => { source(data, 'target, signal)', 'target, signal, watch)'); compiled(data, 'open:async(e,t)', 'open:async(e,t,n)'); };
  const expected = { board: pins.nativeBoard, finish: pins.nativeFinish };
  for (const path of [stage(), stage(pins, watched), stage({ ...pins, terminal: undefined, companion: undefined }), stage(pins, undefined, apart)]) for (const read of [nativePins, watchedPins]) assert.deepEqual(read(path), expected);
  // Chunks of an earlier build stay beside the current one in the installed folder.
  const kept = stage(pins, (_, path) => writeFileSync(join(path, 'assets/ChatView-other.js'), 'AskerDo'));
  assert.deepEqual(watchedPins(kept), expected);
  assert.throws(() => nativePins(kept));
  for (const [helpers, change, shape] of [
    [{ ...pins, nativeBoard: undefined, nativeFinish: undefined }],
    [{ ...pins, companion: undefined }],
    [{ ...pins, nativeFinish: pins.nativeBoard }],
    [pins, data => compiled(data, pins.nativeBoard, sha('other'))],
    [pins, data => source(data, pins.nativeBoard, sha('other'))],
    [pins, data => compiled(data, '//#', '/* ' + sha('extra') + ' */\n//#')],
    [pins, data => { data.map.mappings = 'AAAA'; }],
    [pins, data => { data.graph['index.html'].dynamicImports = []; }],
    [pins, data => compiled(data, pins.nativeBoard, sha('other')), apart],
    [pins, data => compiled(data, 'nativeBoard:a,nativeFinish:b', 'nativeBoard:b,nativeFinish:a'), apart],
    [pins, data => { data.map.mappings = 'AAAA'; }, apart],
  ]) {
    const path = stage(helpers, change, shape);
    for (const read of [nativePins, watchedPins]) assert.throws(() => read(path));
  }
});
