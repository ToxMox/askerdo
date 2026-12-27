// Read this PC before anything changes. No writes, and one unauthenticated
// request at most: whether the configured board answers.
import { existsSync, readFileSync, statfsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { boardHealth, boardUrl } from '../../../lib/board-call.mjs';
import { claudeCarries, launcherTarget } from '../../../lib/launcher.mjs';
import { nodeOnPath, packageCommand, typedCommand } from '../hook-node.mjs';
import { settingsFault } from '../../../lib/node-helpers.mjs';
import { packageHome, packageNode, panelHome, t3App } from '../../../lib/places.mjs';
import { claudeHooks, hookLocations, setupLocations } from '../global-hooks.mjs';
import { codexLine, findCodex } from '../codex-program.mjs';
import { launcherStatus } from '../setup-cli.mjs';
import { newerNightly } from '../ui/localVersion.ts';
import { readReceipt } from '../release/live.mjs';
import { launcherCopy, launcherFile } from './chats.mjs';
import { appVersion, nodeVersion, signature } from './codesign.mjs';
import { powershell } from './powershell.mjs';
import { its, mac } from './system.mjs';
import { appAround } from './updates.mjs';

// The publisher Windows records in every certificate these two sign with. The
// T3 helper checks the same identities (tray/src/t3/runtime.rs).
// On a Mac it is the team Apple gave them, for T3 with the app's own name.
export const T3_PUBLISHER = mac ? 'ARK85ZXQ4Z/com.t3tools.t3code' : '1.3.6.1.4.1.311.97.849799012.157006516.202799654.730961711';
// Whose certificate a released AskerDo carries. A package a PC made for itself has none.
export const ASKERDO_PUBLISHER = '1.3.6.1.4.1.311.97.895458305.663663966.259252296.759290202';
export const NODE_PUBLISHER = mac ? 'HX7739G8FX' : '1.3.6.1.4.1.311.97.368317130.201670760.425010060.754072028';
const REINSTALL = 'Install T3 Code Nightly again from t3.codes, open it once, then run this again.';

const json = path => { try { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
export function programs(files) {
  if (mac) return macPrograms(files.filter(Boolean));
  const text = powershell(`$ErrorActionPreference='SilentlyContinue'
    $out=@{}
    foreach($p in $env:LOOK_AT.Split('|')){ if(Test-Path -LiteralPath $p -PathType Leaf){
      $s=Get-AuthenticodeSignature -LiteralPath $p
      $out[$p]=@{valid=([string]$s.Status -eq 'Valid');who=@($s.SignerCertificate.EnhancedKeyUsageList|ForEach-Object{$_.ObjectId});by=[string]$(if($s.SignerCertificate){$s.SignerCertificate.GetNameInfo('SimpleName',$false)});version=(Get-Item -LiteralPath $p).VersionInfo.FileVersion}
    }}
    $out['control']=(Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy').VerifiedAndReputablePolicyState
    ConvertTo-Json $out -Depth 4 -Compress`, { LOOK_AT: files.join('|') });
  const found = text ? JSON.parse(text) : null;
  return { read: !!found, control: found?.control === 1, of: path => found?.[path] ?? null };
}

// The same answers from macOS. Node has to be started for its version, so only Node's own makers' file is.
function macPrograms(files) {
  const found = Object.fromEntries(files.filter(path => existsSync(path)).map(path => {
    const sign = signature(path);
    return [path, { ...sign, version: path.endsWith('.app') ? appVersion(path) : sign.valid && sign.who.includes(NODE_PUBLISHER) ? nodeVersion(path) : '' }];
  }));
  return { read: true, control: false, of: path => found[path] ?? null };
}

// Who the system says signed all of these, or null when one of them is unsigned or changed.
function signer(look, files) {
  const [first, ...rest] = files.map(file => { const found = look.of(file); return found?.valid ? found.by : null; });
  return first && rest.every(by => by === first) ? first : null;
}

export function places({ home, local }) {
  const base = packageHome(local), root = panelHome(local);
  return { home, local, base, root, node: packageNode(local), versions: join(base, 'versions'), packages: join(base, 'packages'),
    state: join(base, 'state.json'), native: join(root, 'native'),
    app: t3App(local), beta: t3App(local, { name: 'T3 Code (Beta)' }),
    // A Mac's own Node moves with each update of Homebrew, so nothing here leans on it.
    systemNode: mac ? null : join(process.env.ProgramFiles ?? 'C:\\Program Files', 'nodejs', 'node.exe'),
    settings: join(home, '.t3', 'userdata', 'desktop-settings.json') };
}

export function panelReceipt(at) {
  try { return readReceipt(readFileSync(join(at.root, 'installed.json'), 'utf8')); } catch { return null; }
}

// Where T3 loads its interface from: ours, another folder, or its own (null).
export function chosenFolder(at) {
  return json(at.settings)?.customFrontend?.directory ?? null;
}
export const samePlace = (a, b) => typeof a === 'string' && typeof b === 'string' && relative(a.toLowerCase(), b.toLowerCase()) === '';

function t3(at, look, wanted) {
  const app = look.of(at.app);
  if (!app) return existsSync(at.beta)
    ? { state: 'stop', text: 'T3 Code Beta is installed, but AskerDo\'s panel needs T3 Code Nightly.', next: 'Install T3 Code Nightly from t3.codes, open it once, then run this again.' }
    : { state: 'stop', text: 'T3 Code Nightly is not installed for ' + its.user + '.', next: 'Install it from t3.codes, open it once, then run this again.' };
  if (!app.valid || !app.who?.includes(T3_PUBLISHER))
    return { state: 'stop', text: its.system + ' could not confirm that this T3 Code comes from T3 Tools and is unchanged.', next: REINSTALL };
  const version = app.version;
  if (version === wanted) return { state: 'ok', text: 'T3 Code Nightly ' + version + ', signed by T3 Tools', version };
  if (newerNightly(wanted, version))
    return { state: 'ok', text: 'T3 Code Nightly ' + version + ', signed by T3 Tools. The panel was made for ' + wanted + ' and works with later versions', version };
  return { state: 'stop', text: 'T3 Code here is ' + version + '. This package needs ' + wanted + ' or later.',
    next: 'Update T3 Code, then run this again.', version };
}

function claude(at, env) {
  const folder = hookLocations(at.home, env).claude;
  const state = claudeHooks(folder);
  if (state === 'user-plugin') return { state: 'ok', text: 'The AskerDo plugin for Claude Code is installed and stays as it is' };
  if (state === 'absent') return { state: 'note', text: 'Claude Code has no AskerDo plugin, so Claude threads in T3 will not have AskerDo\'s rules and tools.',
    next: 'If you use Claude here, run these two in a terminal: claude plugin marketplace add ToxMox/askerdo   then   claude plugin install askerdo@askerdo' + (nodeOnPath(env) ? '' : '   The plugin needs Node, so before them: ' + its.getNode) };
  return { state: 'note', text: 'The AskerDo plugin for Claude Code is ' + ({ disabled: 'turned off', 'limited-scope': 'installed for some projects only',
    'check-duplicate': 'set up more than once' }[state] ?? 'in a state this check cannot read') + '. This setup leaves it alone.' };
}

function launcher(at, env) {
  const file = launcherFile(at), copy = launcherCopy(at);
  if (copy?.ours) return { status: 'ours', line: { state: 'ok', text: 'The AskerDo command here is the one this setup added' } };
  const status = launcherStatus(at.home, env);
  const target = launcherTarget(file);
  if (status === 'absent') return claudeCarries(env)
    ? { status: 'later', line: { state: 'ok', text: 'Claude Code adds the AskerDo command itself the next time it starts' } }
    : { status, line: { state: 'ok', text: 'No AskerDo command on this ' + its.pc + ' yet' } };
  if (status === 'stale') return claudeCarries(env)
    ? { status: 'later', line: { state: 'note', text: 'The AskerDo command points at a copy that is gone: ' + target + '.', next: 'Start Claude Code once. It repairs the command.' } }
    : { status, line: { state: 'note', text: 'The AskerDo command points at a copy that is gone: ' + target + '. This setup repairs it.' } };
  return { status, target, line: { state: 'ok', text: 'The AskerDo command here ' + (target ? 'runs ' + target : 'is your own') + ' and stays as it is' } };
}

function codex(at, env) {
  const { locations, env: own } = setupLocations(env);
  return existsSync(locations.codex) ? [codexLine(findCodex({ home: at.home, env: own, codexHome: locations.codex }))] : [];
}

// first is a package that is about to install, which can go on without a board.
async function board(env, first) {
  const url = boardUrl(env);
  if (!url) return { url, unread: ![null, 'missing'].includes(settingsFault(env).fault), line: { state: 'note', text: [null, 'missing'].includes(settingsFault(env).fault) ? 'This ' + its.pc + ' is on no AskerDo board yet. The board keeps your questions, tracks and decisions.' :
    'This ' + its.pc + '\'s AskerDo settings cannot be read, so its board is not known.', next: first ? 'You can install now, and get a board with it or later.' :
      'For one on this ' + its.pc + ' alone run   ' + typedCommand(packageCommand()) + ' run board here   To join one that another ' + its.other + ' is on, choose Add a PC in the ' + its.icon + ' there, then here run   ' + typedCommand(packageCommand()) + ' run join <board address> <code>' } };
  const where = (() => { try { return new URL(url).host; } catch { return url; } })();
  if (await boardHealth(url, 5000)) return { url, line: { state: 'ok', text: 'The AskerDo board at ' + where + ' answers' } };
  return { url, line: { state: 'note', text: 'The AskerDo board at ' + where + ' does not answer right now.', next: (first ? 'You can install now. ' : '') + 'The panel connects once the board answers.'
    + (mac && !/^(localhost|127\.|\[::1\])/.test(where) ? ' If the board is running, look in System Settings, Privacy & Security, Local Network, and turn on node.' : '') } };
}

// `parts` are the package file that runs and the connector's programs, for who signed them.
export async function readPc(at, manifest, parts = {}, env = process.env) {
  // A signature on a Mac's script does not travel with it, so there the app around it is asked.
  const { connector = [] } = parts, file = mac ? appAround(parts.file) : parts.file, look = programs([at.app, at.systemNode, at.node, ...file ? [file] : [], ...connector]);
  const node = path => { const n = look.of(path); return !!n?.valid && n.who?.includes(NODE_PUBLISHER) && /^26\./.test(n.version) ? n.version : null; };
  const command = launcher(at, env), hub = await board(env, !!manifest.id);
  const app = look.read ? t3(at, look, manifest.t3) : { state: 'stop', text: 'Windows PowerShell did not answer, so T3 Code could not be checked.', next: 'Run this again in a new window.' };
  const systemNode = node(at.systemNode);
  const lines = [app, claude(at, env), ...codex(at, env), command.line, hub.line];
  if (mac) lines.push({ state: 'ok', text: 'AskerDo in T3 uses its own copy of Node, so an update of yours changes nothing' });
  else if (!systemNode) lines.push({ state: 'ok', text: 'Node 26 is not installed, and AskerDo in T3 does not need it. It uses its own copy' });
  if (!nodeOnPath(env) && !['absent', 'unverified'].includes(claudeHooks(hookLocations(at.home, env).claude))) lines.push({ state: 'note',
    text: 'The AskerDo plugin for Claude Code needs Node, and this ' + its.pc + ' has none on its PATH.', next: its.node });
  const by = signer(look, connector), from = file && look.of(file);
  if (from?.valid) lines.push({ state: 'ok', text: 'This package is signed by ' + from.by });
  else if (from?.by) lines.push({ state: 'note', text: its.system + ' could not confirm the signature of ' + from.by + ' on this package.', next: 'Copy it again from where you got it, unless you know why.' });
  if (look.control && !by) lines.push({ state: 'note', text: 'Smart App Control is on in Windows. It blocks programs without a paid signature, and the AskerDo connector here has none, so connecting a thread to a board may fail.' });
  const { bavail, bsize } = statfsSync(at.local);
  if (bavail * bsize < 1e9) lines.push({ state: 'stop', text: 'Less than 1 GB is free on this drive.', next: 'Free some space, then run this again.' });
  return { lines, connectorBy: by, t3: app.version, systemNode, ownNode: node(at.node), launcher: command.status, board: hub.url, unread: hub.unread,
    receipt: panelReceipt(at), chosen: chosenFolder(at) };
}
