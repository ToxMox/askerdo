// Read only. Never evaluate a bundle, map, launcher or release-provided path.
// The caller authenticates the distribution by the operator's exact digest.
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';

const component = '../../src/components/ChatView.tsx', constants = '../../src/components/askerdo/built.ts';
const MiB = 1024 * 1024;
const invalid = () => new Error('Missing or inconsistent ChatView helper pins');

function read(file, max) {
  const info = lstatSync(file);
  if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > max ||
      relative(file, realpathSync.native(file))) throw new Error('Missing, linked or oversized release file');
  const bytes = readFileSync(file);
  if (bytes.length !== info.size) throw new Error('Release file changed during verification');
  return bytes;
}

// The stock entry imports ChatView through other chunks. Never select an
// unreferenced file just because a copy of the expected pins appears there.
function reachable(path) {
  const graph = JSON.parse(read(join(path, '.vite/manifest.json'), 4 * MiB));
  const html = read(join(path, 'index.html'), MiB).toString();
  const script = /<script\b[^>]*\bsrc=["']\/(assets\/[\w.-]+\.js)["']/i.exec(html)?.[1];
  const index = graph?.['index.html'];
  if (!script || index?.file !== script || index.isEntry !== true) throw invalid();
  const pending = new Set(['index.html']);
  for (const key of pending) {
    if (!Object.hasOwn(graph, key) || pending.size > 8192) throw invalid();
    const row = graph[key];
    for (const next of [row?.imports, row?.dynamicImports]) {
      if (next === undefined) continue;
      if (!Array.isArray(next) || next.some(item => typeof item !== 'string')) throw invalid();
      for (const item of next) pending.add(item);
    }
  }
  const candidates = [...pending].filter(key => /^_ChatView-[\w-]+\.js$/.test(key));
  const [target] = candidates;
  if (candidates.length !== 1 || graph[target]?.file !== 'assets/' + target.slice(1) || graph[target].name !== 'ChatView')
    throw invalid();
  return target.slice(1);
}

function location(code, value) {
  const index = code.indexOf(value);
  if (index < 1 || index !== code.lastIndexOf(value)) throw invalid();
  const before = code.slice(0, index - 1).split('\n');
  return { line: before.length - 1, column: before.at(-1).length };
}

// SourceMap.findEntry returns one match even if a quote has several
// mappings. Walk the v3 deltas once to require a unique match in both
// directions. Only the generated column resets at a line break.
function verifyMappings(map, file, quotes) {
  const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const columns = [0, 0, 0, 0, 0]; // generated column, source, line, column, optional name
  let line = 0;
  for (const [segment] of map.mappings.matchAll(/;|[^,;]+/g)) {
    if (segment === ';') {
      line++;
      columns[0] = 0;
      continue;
    }
    let fields = 0, value = 0, shift = 0;
    for (const char of segment) {
      const digit = digits.indexOf(char);
      if (digit < 0 || fields >= columns.length || shift > 30) throw invalid();
      value += (digit & 31) * 2 ** shift;
      shift += 5;
      if (digit & 32) continue;
      if (value === 1 || value > 0xffffffff) throw invalid();
      const delta = value & 1 ? -(value >>> 1) : value >>> 1;
      columns[fields] += delta;
      if (columns[fields] < 0 || columns[fields] > 0x7fffffff) throw invalid();
      fields++;
      value = shift = 0;
    }
    if (shift || ![1, 4, 5].includes(fields) || (fields >= 4 && columns[1] >= map.sources.length))
      throw invalid();
    const [column, from, originalLine, originalColumn] = columns;
    for (const quote of quotes) {
      const generated = line === quote.from.line && column === quote.from.column;
      const original = fields >= 4 && map.sources[from] === file &&
        originalLine === quote.to.line && originalColumn === quote.to.column;
      if (generated !== original || (generated && quote.seen)) throw invalid();
      if (generated) quote.seen = true;
    }
  }
  if (quotes.some(quote => !quote.seen)) throw invalid();
}

// The panel names the connector it opens as two constants, and its bundle opens it by their names.
function named(source, js) {
  const pins = /^export const nativeBoard: string = "([a-f0-9]{64})";\nexport const nativeFinish: string = "([a-f0-9]{64})";$/m.exec(source ?? '')?.slice(1);
  if (!pins) return;
  const used = /\?\{configPath:[\w$]+\.keybindingsConfigPath,nativeBoard:([\w$]+),nativeFinish:([\w$]+),open:async\(/.exec(js)?.slice(1);
  const held = [...js.matchAll(/(?<![\w$.])([\w$]+)=\x60([a-f0-9]{64})\x60/g)];
  if (!used || used.some((name, i) => held.filter(([, one]) => one === name).map(([, , pin]) => pin).join() !== pins[i])) throw invalid();
  return pins;
}

// Earlier panels carry them where they open it, and those from before 2026-12-24 two unused ones too. Going back brings such a panel.
function inline(source, js) {
  const original = typeof source === 'string' &&
    /^          configPath: serverConfig\.keybindingsConfigPath, (?:source: "([a-f0-9]{64})", companion: "([a-f0-9]{64})", )?nativeBoard: "([a-f0-9]{64})", nativeFinish: "([a-f0-9]{64})",\n          open: async \(target, signal(, watch)?\) => \{$/m.exec(source);
  const built = /\?\{configPath:[\w$]+\.keybindingsConfigPath,(?:source:\x60([a-f0-9]{64})\x60,companion:\x60([a-f0-9]{64})\x60,)?nativeBoard:\x60([a-f0-9]{64})\x60,nativeFinish:\x60([a-f0-9]{64})\x60,open:async\([\w$]+,[\w$]+(,[\w$]+)?\)=>\{/.exec(js);
  // Older panels pass a third parameter. The bundle and its source must agree on it.
  if (!original || !built || !!original[5] !== !!built[5] ||
      original.slice(1, 5).some((pin, i) => pin !== built[i + 1])) throw invalid();
  return original.slice(1, 5).filter(Boolean);
}

function verifiedPins(path, watched = false) {
  const assets = join(path, 'assets');
  const files = readdirSync(assets).filter(name => /^ChatView-[\w-]+\.js(?:\.map)?$/.test(name)).sort();
  const name = reachable(path);
  const mapName = name + '.map';
  if ((!watched && files.length !== 2) || !files.includes(name) || !files.includes(mapName)) throw invalid();
  const js = read(join(assets, name), 8 * MiB).toString();
  const map = JSON.parse(read(join(assets, mapName), 24 * MiB));
  if (map?.version !== 3 || map.file !== name || map.sourceRoot != null || map.sections != null ||
      typeof map.mappings !== 'string' || !map.mappings.length || map.mappings.length > 8 * MiB ||
      !Array.isArray(map.sources) || !Array.isArray(map.sourcesContent) || map.sources.length > 4096 ||
      map.sources.length !== map.sourcesContent.length ||
      map.sources.filter(key => typeof key === 'string' && /(?:^|[\\/])ChatView\.tsx$/i.test(key)).length !== 1 ||
      !js.trimEnd().endsWith('//# sourceMappingURL=' + mapName)) throw invalid();
  const text = file => map.sourcesContent[map.sources.indexOf(file)], apart = named(text(constants), js);
  const file = apart ? constants : component, source = text(file), pins = apart ?? inline(source, js);
  if (new Set(pins).size !== pins.length ||
      [source, js].some(code => code.match(/[a-f0-9]{64}/gi)?.length !== pins.length)) throw invalid();
  verifyMappings(map, file, pins.map(pin => ({ from: location(js, pin), to: location(source, pin) })));
  const [board, finish] = pins.slice(-2);
  return { board, finish };
}

export const nativePins = path => verifiedPins(path);

// Old chunks survive watched-folder reloads. Only the current entry's
// reachable ChatView is relevant to the read-only installation report.
export const watchedPins = path => verifiedPins(path, true);
