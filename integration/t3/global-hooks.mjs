// Global means the provider's own user directory, on this machine.
// Registration, Codex trust and retiring a project entry are distinct reviews.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { sandboxHome } from '../../lib/node-helpers.mjs';
import { panelHome, programFilesOf } from '../../lib/places.mjs';
import { hookNode, shared } from './hook-node.mjs';
import { asksRules, finishSetup, projectHook, projectHookStatus } from './project-hooks.mjs';
import { codexHookTrust } from './codex-hook-trust.mjs';
import { findCodex } from './codex-program.mjs';
import { reviewRoot } from './release/review.mjs';
import { wordsFor } from './system-words.mjs';

const its = wordsFor(process.platform);
const check = (ok, why) => { if (!ok) throw new Error(why); };
const providers = ['codex','codex-prompt','codex-compact','codex-stop','codex-start','antigravity','antigravity-t3','antigravity-start'];
const driver = target => target === 'antigravity-t3' ? 'antigravity' : target;
// Each has its own trust review in Codex.
export const events = {codex:'postToolUse','codex-prompt':'userPromptSubmit','codex-compact':'sessionStart','codex-stop':'stop','codex-start':'sessionStart'};
const plugin = 'askerdo@askerdo';
const distinct = (project,folder,provider) =>
  !!relative(folder,join(project,provider.startsWith('codex') ? '.codex' : '.agents'));

function read(file) {
  const info = lstatSync(file,{throwIfNoEntry:false});
  if (!info) return {};
  check(info.isFile() && info.size < 4*1024*1024, 'Cannot verify the provider configuration.');
  return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
}

// A directory marketplace loads AskerDo from its source. The registry's cache
// can still point at an older version even after a new chat picked up the edit.
function claudePluginRoot(home, entry) {
  const market = read(join(home,'plugins','known_marketplaces.json')).askerdo;
  if (market?.source?.source !== 'directory') return entry.installPath;
  const root = market.installLocation;
  check(isAbsolute(root) && isAbsolute(market.source.path) && !relative(root,market.source.path) &&
    !/^[/\\]{2}/.test(root), 'Check the local AskerDo marketplace.');
  function local(file) {
    check(!relative(file,realpathSync.native(file)), 'Check the local AskerDo plugin path.');
    return file;
  }
  const catalog = read(local(join(root,'.claude-plugin','marketplace.json')));
  const matches = catalog.plugins?.filter(p => p.name === 'askerdo');
  const source = matches?.[0]?.source;
  check(catalog.name === 'askerdo' && matches?.length === 1 && typeof source === 'string' &&
    (source === '.' || source.startsWith('./')) && !source.split(/[/\\]/).includes('..'),
    'Check the local AskerDo plugin source.');
  const folder = join(root,source);
  check(lstatSync(local(join(folder,'hooks','mod','index.ts'))).isFile(), 'Check the local AskerDo module.');
  local(join(folder,'hooks','hooks.json'));
  return folder;
}

// Claude owns plugin installation, cache and hook loading. Never copy the
// plugin commands into settings.json or edit the live marketplace cache.
export function claudeHooks(home, project) {
  try {
    const settings = read(join(home,'settings.json'));
    const local = project ? ['settings.json','settings.local.json'].map(file => read(join(project,'.claude',file))) : [];
    const registry = read(join(home,'plugins','installed_plugins.json'));
    const entries = registry.plugins?.[plugin] ?? [];
    const users = entries.filter(p => p.scope === 'user');
    const manuallyRegistered = [settings,...local].some(s =>
      /askerdo[^"]*(?:sync|dialog-policy|owner-hook)\.mjs/i.test(JSON.stringify(s.hooks ?? {})));
    if (users.length > 1 || manuallyRegistered) return 'check-duplicate';
    if (settings.disableAllHooks || settings.allowManagedHooksOnly || settings.enabledPlugins?.[plugin] === false)
      return 'disabled';
    if (!users.length) return entries.length ? 'limited-scope' : 'absent';
    if (settings.enabledPlugins?.[plugin] !== true) return 'unverified';
    const manifest = read(join(claudePluginRoot(home,users[0]),'hooks','hooks.json'));
    if (!manifest.modules?.includes('./mod/index.ts') ||
        !['SessionStart','PreToolUse'].every(k => manifest.hooks?.[k]?.length)) return 'unverified';
    if (local.some(s => s.disableAllHooks || s.allowManagedHooksOnly || s.enabledPlugins?.[plugin] === false))
      return 'project-disabled';
    return 'user-plugin';
  } catch { return 'unverified'; }
}

// The folder of the AskerDo copy Claude starts with, or null.
export function claudeCopy(home) {
  if (['absent','disabled','limited-scope'].includes(claudeHooks(home))) return null;
  try { return claudePluginRoot(home,read(join(home,'plugins','installed_plugins.json')).plugins[plugin].find(p => p.scope === 'user')); }
  catch { return null; }
}

export function hookLocations(home,env = {}) {
  check(isAbsolute(home),'Use an absolute home directory.');
  const codex = env.CODEX_HOME || join(home,'.codex');
  const gemini = env.GEMINI_HOME || join(home,'.gemini');
  // Stock T3 gives its default instance a separate --gemini-dir. Its copy
  // of user customizations does not include hooks.json.
  const instance = createHash('sha256').update('antigravity').digest('hex');
  const t3 = join(home,'.t3','userdata','providers','antigravity',instance,'config');
  const claude = env.CLAUDE_CONFIG_DIR || join(home,'.claude');
  check([codex,gemini,claude].every(p => isAbsolute(p)), 'Check the provider home directories.');
  const reviewDirectory = join(panelHome(programFilesOf(home,env)),'finish-reviews');
  return { codex, 'codex-prompt':codex, 'codex-compact':codex, 'codex-stop':codex, 'codex-start':codex, reviewDirectory, antigravity:join(gemini,'config'), 'antigravity-t3':t3,
    // The chat start text describes T3, so it goes only where T3's own Antigravity reads.
    'antigravity-start':t3,
    claude, directory:join(home,'.askerdo','t3') };
}

export function hookHealth(locations,project) {
  const user = { claude:claudeHooks(locations.claude,project) }, local = {};
  for (const target of providers) {
    const provider = driver(target);
    const options = {provider,directory:locations.directory,reviewDirectory:locations.reviewDirectory};
    user[target] = projectHookStatus({...options,userFolder:locations[target]});
    if (project && ['codex','codex-stop','antigravity'].includes(target))
      local[provider] = distinct(project,locations[target],provider) ? projectHookStatus({...options,project}) : 'absent';
  }
  return {user,local,finishClient:finishSetup(locations.reviewDirectory).state};
}

// fresh: T3 can start Antigravity but has not yet. It makes this folder at a fixed place and keeps what is there.
export async function userHook({locations,project,provider:target,action,executable,fresh = false},approved) {
  check(providers.includes(target),'Select ' + providers.join(', ') + '. Claude uses the user plugin.');
  const provider = driver(target);
  const directory = locations.directory, userFolder = locations[target];
  const finish = target === 'codex-stop', start = target.endsWith('-start'), codex = target in events, userOnly = start || asksRules(target);
  check(!userOnly || action !== 'retire','This hook has no project copy to retire.');
  const options = {directory,userFolder,provider,reviewDirectory:locations.reviewDirectory};
  const legacy = {directory,provider,project,remove:true,reviewDirectory:locations.reviewDirectory};
  check(isAbsolute(project),'Choose an absolute project path.');
  const separate = distinct(project,userFolder,provider);
  if (action === 'retire') check(separate,'Choose a project distinct from the user settings location.');
  if (locations[target] === locations['antigravity-t3']) check(fresh || lstatSync(join(userFolder,'..'),{throwIfNoEntry:false})?.isDirectory(),
    'The default T3 Antigravity profile is unavailable. Check the installed provider first.');
  if (action === 'trust' || action === 'retire') {
    const status = projectHookStatus(options);
    check(status === 'current',finish && status !== 'unverified' ?
      'The Codex finish hook is ' + status + '. Preview hooks ' + (status === 'absent' ? 'install' : 'update') +
        ' codex-stop first, then review its trust.' : 'Verify the installed user hook first.');
    if (codex) {
      const command = projectHook(options).entry.hooks[0].command;
      const trust = await codexHookTrust({executable,home:userFolder,project,command,event:events[target]},
        action === 'trust' ? approved : undefined);
      if (action === 'trust') return trust;
      check(trust.action === 'unchanged','Review Codex user hook trust before retiring the project entry.');
    }
    check(action === 'retire','Antigravity has no Codex trust step.');
    if (provider === 'antigravity') {
      for (const profile of ['antigravity','antigravity-t3']) {
        if (lstatSync(join(locations[profile],'..'),{throwIfNoEntry:false})?.isDirectory())
          check(projectHookStatus({...options,userFolder:locations[profile]}) === 'current',
            'The project hook serves both Antigravity profiles. Verify both user registrations before retiring it.');
      }
    }
    return projectHook(legacy,approved);
  }
  check(['install','update','remove'].includes(action),'Choose install, update, remove, trust or retire.');
  const remove = action === 'remove';
  const local = separate && !userOnly ? projectHookStatus(legacy) : 'absent';
  if (!remove) check(local !== 'unverified','Check the project hook before adding a user hook.');
  const review = projectHook({...options,remove}, approved);
  return {...review,target,scope:'user',projectStatus:local,providerTrustChanged:false,
    ...(start && !remove && {delivers:'Your reply style and the T3 tools, once, before the first reply of a new thread in T3. Silent elsewhere.' +
      (codex ? '' : ' Antigravity then also uses AskerDo\'s own tools there without asking.')}),
    ...(asksRules(target) && !remove && {delivers:'The rules in force, before the first reply of a thread in T3 and again only when they change or ' +
      'Codex shortened the conversation. Silent elsewhere.'}),
    ...(locations[target] === locations['antigravity-t3'] && !remove && {systemModel:'T3 cannot use this instance for background text generation with global hooks.'}),
    ...(codex && !remove && {trust:'Review this user command separately in Codex.'}),
    ...(finish && !remove && {selection:'Only the turn you select for a check. Otherwise silent.'}),
    ...(!remove && local !== 'absent' && {migration:'Verify the user hook and retire this project copy before resuming normal use.'})};
}

export function hookArguments(args) {
  const [action='status',provider,approved] = args;
  const approvalFormat = action === 'trust' ? /^sha256:[a-f0-9]{64}$/ : /^[a-f0-9]{64}$/;
  if (action === 'status') check(args.length <= 1,'Status takes no options.');
  else check(args.length === 2 || (args.length === 3 && approvalFormat.test(approved)),
    'Use hooks <operation> <provider> and optionally the reviewed hash.');
  return {action,provider,approved};
}

export function setupLocations(base = process.env) {
  const sandbox = sandboxHome(base);
  check(!sandbox?.problem && sandbox?.from !== 'ASKERDO_ROOT','Check the selected home directory.');
  const home = sandbox?.home ?? homedir(), env = sandbox ? {} : base;
  return {locations:hookLocations(home,env),home,env};
}

// Every registered command names one of these: this PC's own Node (hook-node.mjs), or the package's copy.
export function checkRuntime() {
  const same = path => { try { return !relative(realpathSync.native(path),process.execPath); } catch { return false; } };
  const mac = process.platform === 'darwin';
  check((mac || process.platform === 'win32') && process.versions.node.split('.')[0] === '26' && [hookNode(),shared].some(same), mac ?
    'Use Node 26 from Homebrew or from Node\'s own installer, or run this through askerdo-t3 run on a Mac set up from the AskerDo package.' :
    'Use Node 26 from Program Files, or run this through askerdo-t3.cmd run on a PC set up from the AskerDo package.');
}

export async function setupHooks(args) {
  const {action,provider,approved} = hookArguments(args);
  const {locations,home,env} = setupLocations(), project = process.cwd();
  if (action === 'status') return hookHealth(locations,project);
  checkRuntime();
  const codex = provider in events && ['trust','retire'].includes(action) ? findCodex({home,env,codexHome:locations.codex}) : null;
  check(codex?.path !== '', codex?.why + ' ' + codex?.fix);
  if (provider === 'codex-stop' && action !== 'remove') {
    check(process.platform !== 'darwin','The finish check is not available on a Mac.');
    let root;
    try { root = reviewRoot(); }
    catch { throw new Error('The finish check needs this Windows account\'s own AppData\\Local folder. Check LOCALAPPDATA and run this without a separate test home.'); }
    check(!relative(locations.reviewDirectory,root) && !relative(locations.codex,join(home,'.codex')),
      'The installed finish check uses the default Codex home on this ' + its.pc + '.');
  }
  const result = await userHook({locations,project,provider,action,executable:codex?.path},approved);
  return {...result,...(codex && {codex:codex.path,...(codex.note && {note:codex.note})}),preview:approved === undefined};
}
