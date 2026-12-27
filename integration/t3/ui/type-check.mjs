// Opt-in. Uses the isolated React check's TypeScript install with the real
// mounted web program. Nothing is installed and no files are emitted.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, join, resolve } from 'node:path';
import { artwork } from '../artwork.mjs';
import { checkChatCompiler } from './compile-check.mjs';
import { builtModule, guideModule, shared, shipped } from './mount.mjs';
import { replaySource } from './replay-source.mjs';

const [prefix, checkout] = process.argv.slice(2);
if (!prefix || !checkout) throw new Error('Supply an isolated dependency prefix and a mounted T3 checkout');
checkChatCompiler(checkout);
const { release } = replaySource(checkout);
const ts = createRequire(resolve(prefix, 'type-check.cjs'))('typescript');
if (ts.version !== '5.9.3') throw new Error('Expected the pinned TypeScript 5.9.3');
const web = resolve(checkout, 'apps/web');
const components = resolve(web, 'src/components');
const source = fileURLToPath(new URL('./', import.meta.url));
const config = ts.readConfigFile(join(web, 'tsconfig.json'), ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
const args = ts.parseJsonConfigFileContent(config.config, ts.sys, web);
const program = ts.createProgram(args.fileNames, args.options);
const expected = [...readdirSync(source).filter(name => /\.tsx?$/.test(name)), 'artwork.ts', 'built.ts'].sort();
const included = readdirSync(join(components, 'askerdo')).filter(name => /\.tsx?$/.test(name)).sort();
if (JSON.stringify(expected) !== JSON.stringify(included)) throw new Error('Mounted AskerDo source set differs');
const guide = guideModule();
for (const [name, expectedText] of [['guidePages.mjs', guide.js], ['guidePages.d.mts', guide.types]]) {
  if (readFileSync(join(components, 'askerdo', name), 'utf8') !== expectedText)
    throw new Error('Remount the current guide index');
}
for (const path of shared) {
  if (!readFileSync(join(components, 'askerdo', basename(path))).equals(readFileSync(join(source, '../../..', path))))
    throw new Error('Remount ' + path);
}
const problems = [...args.errors];
const host = ['chat/TimelineAssistantRows.tsx', 'chat/TimelineUserMessageRow.tsx', 'ChatView.tsx', 'chat/ChatComposer.tsx', 'composerContextPresentation.tsx'];
for (const name of [...host, ...expected.map(file => 'askerdo/' + file)]) {
  const file = program.getSourceFile(join(components, name));
  if (!file) throw new Error('TypeScript did not load ' + name);
  if (name.startsWith('askerdo/')) {
    const body = name === 'askerdo/artwork.ts' ? artwork : name === 'askerdo/built.ts' ? builtModule(release) : readFileSync(join(source, name.slice(8)), 'utf8');
    if (file.text !== shipped(body)) throw new Error('Remount the current version of ' + name);
  }
  problems.push(...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file));
}
if (problems.length) {
  console.error(ts.formatDiagnostics(problems, {
    getCanonicalFileName: name => name, getCurrentDirectory: () => web, getNewLine: () => '\n',
  }));
  process.exitCode = 1;
} else console.log('Mounted TypeScript passed for ' + (expected.length + host.length) + ' sources in the T3 web program.');
