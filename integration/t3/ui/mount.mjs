// Generate a frontend overlay in a new directory. Never modify the input checkout.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import { artwork } from '../artwork.mjs';
import { GUIDE_HOME, guideHref, guideIndex, published } from '../../../lib/guide-index.mjs';
import { buildStyleNote, continuityRequest } from '../contract.mjs';
import { nativeDigest } from '../release/native.mjs';
import { change, files, HostChanged, hostOfSet, hosts, nightly } from './hosts.mjs';

// What the panel reads of an open chat, under the names T3's chat screen has for it. ChatHost.tsx types each one by its
// first name. After a | stand the names other T3 versions have for the same value. name=a:b|c gives an object with the part T3 has:
// { a: b } or { c }.
const chatValues = `
  routeThreadRef embedded activeThread serverThread serverProjection activeProject serverConfig providerStatuses activeLatestRun latestRunSettled
  activeRuntime phase canSteer isWorking isCompacting pendingApprovals pendingUserInputs pendingBackgroundTasks hasActiveSubagents hasDeferredTurnWork
  subagentsTabStatus subagentsSurfaceAvailable rawChildSubagentShells childSubagentShells agentFamily=childShellsComplete:subagentChildShellsComplete|excludedChildIds reopenedRemoteTasks messages
  serverThreadHistory threadHistoryControls activeContextWindow freshSessionPending pendingHandoff|hasPendingHandoff pendingHandoffSelection
  pendingHandoffSelectionUsable multipleModelSelections queuedRunEdit composerSendHeld hasHeldQueuedRuns activeEnvironmentUnavailable missingWorkspace
  isPreparingWorktree isRevertingCheckpoint threadDetailLoading syncingPrimaryThread feedbackUploading isSendBusy backgroundSubmissionPending
  runtimeMode terminalUiState activeServerOrderedTerminalIds activeProviderInstanceId activeUsageModel providerSubagentModelLabel
  providerSubagentEffortLabel isGitRepo addDiffSurfaceStable addSubagentsSurfaceStable scheduleComposerFocusStable promptRef composerRef legendListRef
`.trim().split(/\s+/);
// Each value as an argument. A name T3's code has nowhere is found here, minutes before the type check would.
function chatArguments(code) {
  return chatValues.map(value => {
    const [list, whole] = value.split('=').reverse(), choices = list.split('|').map(choice => choice.split(':'));
    const names = choices.map(choice => choice.at(-1)), at = names.findIndex(name => new RegExp('\\b' + name + '\\b').test(code));
    if (at < 0) throw new HostChanged(files.chatView, 'reads ' + names.join(' or '), 0, names[0]);
    if (whole) return whole + ': { ' + choices[at].join(': ') + ' }';
    return at === 0 ? names[0] : names[0] + ': ' + names[at];
  }).join(', ');
}
// Every change to a file of T3's, in the order it is made. `find` is all of T3's text a change relies on. An import goes
// above T3's own, so it relies on none. The rest of what the panel takes from T3 stands in t3*.ts beside this file.
export const edits = Object.freeze([
  { file: files.chatView, take: ['AskerDoComposer', 'AskerDoRoom', 'AskerDoTimeline', 'useAskerDo'], from: 'ChatHost', changes: [
    ['reads the chat', '  if (!activeThread) {\n    return embedded ? null : <NoActiveThreadState />;', code => '  const askerdo = useAskerDo({ ' + chatArguments(code) + ' });\n$&'],
    ['makes room for the panel', '          <ThreadFindCanvas\n', '          <AskerDoRoom on={askerdo}>\n$&'],
    ['makes room for the panel', '          </ThreadFindCanvas>', '$&\n          </AskerDoRoom>'],
    ['draws the timeline', '                <ThreadTimeline\n', '                <AskerDoTimeline\n'],
    ['draws the message box', '                              <ChatComposer\n', '                              <AskerDoComposer\n'],
  ] },
  { file: files.composer, take: ['AskerDoLimits', 'AskerDoStrip', 'useAskerDoCommands'], from: 'chatSlots', changes: [
    ['puts its strip in the composer', '            {showCollapsedMobilePromptRow ? (', '            <AskerDoStrip />\n$&'],
    ['shows the provider limits in the bottom row', '                <div\n                  data-chat-composer-actions="right"\n', '                <AskerDoLimits />\n$&'],
    ['lists its commands in the slash menu', '    selectedProviderSlashCommands,\n    showSkillsInSlashMenu',
      '    selectedProviderSlashCommands: useAskerDoCommands(selectedProviderSlashCommands, composerTrigger?.query),\n    showSkillsInSlashMenu'],
  ] },
  { file: files.presentation, take: ['StyleDetails'], from: 'StyleDetails', changes: [
    ['shows the reply style of a draft', '      <div className="space-y-1">\n', '      <StyleDetails comment={comment} />\n$&'],
  ] },
  { file: files.assistantRow, take: ['AnsweredQuestion'], from: 'TimelineAnswers', changes: [
    ['shows questions and answers in the chat', '<ChatMarkdown\n              text={messageText}', '<AnsweredQuestion as={ChatMarkdown} ctx={ctx} row={row}\n              text={messageText}'],
  ] },
  { file: files.userRow, take: ['ReplyBubble'], from: 'TimelineAnswers', changes: [
    ['shows sent answers in the chat', '<CollapsibleUserMessageBody\n', '<ReplyBubble as={CollapsibleUserMessageBody} ctx={ctx} row={row}\n'],
  ] },
]);

function mountFile(raw, { file, take, from, changes }) {
  const code = changes.reduce((text, [purpose, find, put]) => change(text, file, purpose, find, typeof put === 'function' ? put(raw) : put), raw.replace(/\r\n/g, '\n'));
  return 'import { ' + take.join(', ') + ' } from "' + (file.includes('/chat/') ? '../' : './') + 'askerdo/' + from + '";\n' + code;
}

// The Guide's page index, baked from this checkout's README and docs/guide at mount time with
// the Claude pane's own functions: links point at the manifest's public repo at its version tag,
// and a page not public at that tag gets no link.
export function guideCatalog(root = new URL('../../../', import.meta.url)) {
  const read = page => { try { return readFileSync(new URL(page, root), 'utf8'); } catch { return undefined; } };
  const manifest = JSON.parse(read('.claude-plugin/plugin.json') ?? '{}');
  const version = String(manifest.version ?? '');
  const repo = String(manifest.repository ?? '').replace(/\/+$/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repo))
    throw new Error('The plugin manifest needs a release version and a GitHub repository for the Guide');
  const readme = read(GUIDE_HOME);
  const names = readdirSync(new URL('docs/guide/', root)).filter(name => /\.md$/i.test(name)).map(name => 'docs/guide/' + name);
  for (const m of String(readme ?? '').matchAll(/docs\/guide\/[\w.-]+\.md/g)) if (!names.includes(m[0])) names.push(m[0]);
  const all = [GUIDE_HOME, ...names];
  const texts = all.map(read);
  const pages = guideIndex(all.filter((_, i) => texts[i] !== undefined), texts.filter(text => text !== undefined))
    .map(({ after, ...p }) => ({ ...p, href: published({ after }, version) ? guideHref(repo, p.page, version) : '' }));
  if (!pages.length) throw new Error('No guide pages to index');
  return { version, repo, pages };
}

export function guideModule(catalog = guideCatalog()) {
  const text = JSON.stringify(catalog, null, 2).replace(/[<>&\u007f-\uffff]/g,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  return {
    js: '// Generated by integration/t3/ui/mount.mjs from the AskerDo guide sources. Do not edit.\n' +
      'export const guide = Object.freeze(' + text + ');\n',
    types: 'export type GuideEntry = { readonly page: string; readonly title: string; readonly summary: string; readonly href: string };\n' +
      'export declare const guide: { readonly version: string; readonly repo: string; readonly pages: readonly GuideEntry[] };\n',
  };
}

// Mount one complete build; the result maps each host path to its overlay text.
export function mountSet(sources) {
  const host = hostOfSet(sources), mounted = {}, changed = [];
  for (const edit of edits) {
    try { mounted[edit.file] = mountFile(sources[edit.file], edit); }
    catch (error) { if (!(error instanceof HostChanged)) throw error; changed.push(error.tell(sources[edit.file].replace(/\r\n/g, '\n'))); }
  }
  // Name every changed place at once, so one read of upstream covers them all.
  if (changed.length) throw new Error(changed.join('\n'));
  return { host, files: mounted };
}

// AskerDo's own files that panel modules import from outside this folder. In T3's source they stand beside the modules.
export const shared = Object.freeze(['server/ask-text.mjs', 'server/ask-text.d.mts', 'integration/t3/system-words.mjs', 'integration/t3/system-words.d.mts']);
export const shipped = text => shared.reduce((all, path) => all.replace(posix.relative('integration/t3/ui', path), './' + basename(path)), text);

// What the panel knows about the build it was made for and about this checkout, as the constants of one module.
export function builtModule(host) {
  const values = { builtFor: host.replace(/^v/, ''), styleNote: buildStyleNote(), workRequest: continuityRequest, nativeBoard: nativeDigest('board'), nativeFinish: nativeDigest('finish') };
  return '// Written by integration/t3/ui/mount.mjs. Do not edit.\n' +
    Object.entries(values).map(([name, value]) => 'export const ' + name + ': string = ' + JSON.stringify(value) + ';\n').join('');
}

if (import.meta.main) {
  const [checkout, output] = process.argv.slice(2);
  if (!checkout) throw new Error('Provide a supported T3 checkout or --check-release');
  async function stock(path) {
    if (checkout !== '--check-release') return readFileSync(join(checkout, path), 'utf8');
    const response = await fetch(`https://raw.githubusercontent.com/pingdotgg/t3code/${hosts[nightly].commit}/${path}`);
    if (!response.ok) throw new Error('Release source unavailable ' + path + ' (HTTP ' + response.status + ')');
    return response.text();
  }
  const sources = {};
  for (const path of Object.values(files)) sources[path] = await stock(path);
  const { host, files: mounted } = mountSet(sources);
  if (output) {
    mkdirSync(output);
    const folder = join(output, 'apps/web/src/components/askerdo');
    mkdirSync(folder, { recursive: true });
    // Every module beside this file ships, and what it shares with the rest of AskerDo comes along.
    for (const name of readdirSync(new URL('.', import.meta.url)).filter(name => /\.tsx?$/.test(name)))
      writeFileSync(join(folder, name), shipped(readFileSync(new URL(name, import.meta.url), 'utf8')));
    for (const path of shared) copyFileSync(new URL('../../../' + path, import.meta.url), join(folder, basename(path)));
    writeFileSync(join(folder, 'artwork.ts'), artwork);
    writeFileSync(join(folder, 'built.ts'), builtModule(host));
    const guide = guideModule();
    writeFileSync(join(folder, 'guidePages.mjs'), guide.js);
    writeFileSync(join(folder, 'guidePages.d.mts'), guide.types);
    // One line at the end of T3's entry, so it relies on nothing around it.
    const entry = 'apps/web/src/main.tsx';
    mounted[entry] = (await stock(entry)).replace(/\r\n/g, '\n').trimEnd() + '\nimport "./components/askerdo/serverCheck";\n';
    for (const [path, text] of Object.entries(mounted)) {
      mkdirSync(dirname(join(output, path)), { recursive: true });
      writeFileSync(join(output, path), text);
    }
  }
  console.log('T3 ' + host + ': ChatView, ChatComposer, composerContextPresentation and both timeline rows verified ' +
    (output ? 'in overlay' : 'in memory') + '; Guide index of ' + guideCatalog().pages.length + ' pages built');
}
