// Shared registration for user and legacy project callbacks. No board access,
// grant, provider launch or change to provider trust.
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hookNode, hookNodeWas } from './hook-node.mjs';
import { ownerHookDigest, packageOwnerHooks, verifyOwnerHooks } from './release/owner-hooks.mjs';
import { reviewDigest, reviewRegistration, verifyReview } from './release/review.mjs';
import { packageStart, startDigest, startFolder, verifyStart } from './start-text.mjs';
import { loadConfig } from '../../lib/node-helpers.mjs';
import { wordsFor } from './system-words.mjs';

const its = wordsFor(process.platform);
const sha = data => createHash('sha256').update(data).digest('hex');
const stat = path => lstatSync(path, { throwIfNoEntry:false });
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const check = (ok, message) => { if (!ok) throw new Error(message); };

export function ownerArgs(bundle, directory, provider) {
  check(['codex','antigravity'].includes(provider), 'Choose codex or antigravity.');
  check(isAbsolute(bundle) && isAbsolute(directory), 'Use absolute package and profile folders.');
  return ['--permission','--allow-net','--allow-fs-read=' + bundle,
    '--allow-fs-read=' + join(directory,'desktop'), join(bundle,'integration/t3/owner-hook.mjs'), directory, provider];
}

function hookCommand(node, args) {
  const odd = [...new Set(args.join('').match(/[^\p{L}\p{M}\p{N}_: .\\/=~*-]/gu) ?? [])];
  check(!odd.length, 'A hook command cannot hold ' + odd.join(' ') + ' and the AskerDo folder has it in its path: ' + args.at(-2));
  // A Mac's zsh stops at a bare * that matches no file, so there it is quoted too.
  const quoted = node.startsWith('/') ? /[ *]/ : / /;
  return [node, ...args.map(a => quoted.test(a) ? '"' + a + '"' : a)].join(' ');
}

// The owner hook also gives a Codex conversation its rules with each message and after a compaction.
// Codex cuts a hook's text at 10,000 characters unless the entry allows more.
const asks = { codex:'PostToolUse', 'codex-prompt':'UserPromptSubmit', 'codex-compact':'SessionStart' };
export const asksRules = target => target === 'codex-prompt' || target === 'codex-compact';
// An earlier entry also ran after each Antigravity tool, first under these names and then under today's.
export const EARLIER_TOOLS = 'run_command|read_file|view_file|write_to_file|replace_file_content|multi_replace_file_content';
// was: an entry that many versions back, known only so an update can take it out.
export function ownerConfig(bundle, directory, provider, node = hookNode(), was = 0) {
  const command = hookCommand(node, ownerArgs(bundle,directory,asks[provider] ? 'codex' : provider));
  const hook = { type:'command', command };
  if (asks[provider]) return { hooks:{[asks[provider]]:[{hooks:[{...hook,timeout:10,...(!was && {additionalContextLimit:60000})}]}]} };
  const matcher = [undefined,'run_command|read_file|write_file|edit_file',EARLIER_TOOLS][was];
  return { askerdo:{...(matcher && {PostToolUse:[{matcher,hooks:[hook]}]}),PreInvocation:[hook]} };
}

// Its own registration and folder, apart from the owner hook, so neither one's trust covers or resets the other's.
const starts = provider => provider?.endsWith('-start') === true;
export function startConfig(directory, pin, provider, node = hookNode(), was = 0) {
  const folder = startFolder(directory);
  // A worktree names its project in its own .git file, which can be anywhere.
  const args = ['--permission','--allow-fs-read=*',join(folder,pin,'chat-start.mjs'),provider.slice(0,-6)];
  const hook = { type:'command', command:hookCommand(node, args), timeout:10 };
  return provider === 'codex-start' ? { hooks:{SessionStart:[{hooks:[hook]}]} } :
    { 'askerdo-start':{SessionStart:[hook],...(!was && {PreToolUse:[{matcher:'call_mcp_tool|mcp_askerdo_.*',hooks:[hook]}]})} };
}

// The finish client is prepared apart from its registration. Name the missing
// step. Files on disk never show that Codex trusts the hook.
export function finishSetup(store) {
  let digest;
  try { digest = reviewDigest(); }
  catch { return { state:'damaged', step:'Restore the finish client sources in this AskerDo checkout.' }; }
  const prepare = 'node "' + join(import.meta.dirname,'release','review.mjs') + '" prepare ' + digest;
  try {
    if (!stat(join(store,digest))) return { state:'absent', step:'After reviewing the finish client, run ' + prepare + ' to prepare it.' };
    return { state:'ready', publicPin:verifyReview(store,digest).publicPin };
  } catch {
    return { state:'damaged', step:'Inspect ' + join(store,digest) + '. If nothing there needs keeping, move that folder aside and run ' + prepare + ' to prepare it again.' };
  }
}

function original(path) {
  const info = stat(path);
  if (!info) return null;
  check(info.isFile() && info.nlink === 1 && info.size <= 1024*1024, 'Expected a regular project hooks file.');
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readFileSync(path));
}

function local(dir) {
  check(isAbsolute(dir) && stat(dir)?.isDirectory() && !relative(dir,realpathSync.native(dir)),
    'Use the original project and profile folders.');
}

function plan({project, userFolder, directory, provider, remove = false, reviewDirectory, inspect = false}) {
  const finish = provider === 'codex-stop', start = starts(provider);
  check((finish ? isAbsolute(reviewDirectory) : ['codex','codex-prompt','codex-compact','antigravity','codex-start','antigravity-start'].includes(provider)) && typeof remove === 'boolean' &&
    isAbsolute(directory), 'Expected a provider and an absolute profile folder.');
  const codex = provider.startsWith('codex');
  const event = finish ? 'Stop' : start ? 'SessionStart' : asks[provider];
  const name = start ? 'askerdo-start' : 'askerdo';
  const entry = data => codex ? data.hooks[event][0] : data[name];
  check((project === undefined) !== (userFolder === undefined), 'Choose one hook location.');
  if (project !== undefined) local(project);
  const folder = userFolder ?? join(project, codex ? '.codex' : '.agents');
  check(isAbsolute(folder), 'Expected an absolute provider folder.');
  if (userFolder !== undefined) {
    for (let dir = folder; ; dir = dirname(dir)) {
      if (stat(dir)) { local(dir); break; }
      check(dir !== dirname(dir), 'Cannot find the provider folder.');
    }
  }
  if (stat(folder)) local(folder);
  const path = join(folder,'hooks.json');
  const raw = original(path);
  let config;
  try {
    const source = raw?.replace(/^\uFEFF/,'') ?? '{}';
    // JSON.parse silently discards duplicate properties. Count syntactic
    // keys outside strings and require every one to survive the round trip.
    let keys = 0;
    config = JSON.parse(source, (key,value,context) => {
      if (object(value)) keys += Object.keys(value).length;
      if (typeof value === 'number' && String(value) !== context.source) throw new Error();
      return value;
    });
    for (const [token] of source.matchAll(/"(?:\\.|[^"\\])*"|:/g)) if (token === ':') keys--;
    if (keys) throw new Error();
  }
  catch { throw new Error('Cannot parse the project hooks. No changes made.'); }
  check(object(config), 'Expected a JSON object for project hooks.');
  const store = finish ? reviewDirectory : start ? startFolder(directory) : join(directory,'owner-hooks');
  const digest = remove ? null : finish ? reviewDigest() : start ? startDigest() : ownerHookDigest();
  const make = (pin,publicPin,node = hookNode(),was = 0) => finish ?
    reviewRegistration({folder:join(store,pin,'client'),publicPin}) : start ? startConfig(directory,pin,provider,node,was) :
    ownerConfig(join(store,pin),directory,provider,node,was);
  const group = codex ? config.hooks?.[event] : config[name];
  check(!codex || ((config.hooks === undefined || object(config.hooks)) &&
    (group === undefined || Array.isArray(group))), 'Unsupported Codex hook layout.');
  const pattern = finish ? /review-client\.mjs/gi : start ? /chat-start\.mjs/gi : /owner-hook\.mjs/gi;
  const count = value => (JSON.stringify(value ?? null).match(pattern) ?? []).length;
  const matches = codex ? (group ?? []).filter(g => count(g)) :
    group === undefined ? [] : [group];
  const old = matches[0];
  let registered;
  // A moved copy could otherwise fire as well as the entry we manage.
  const managed = codex && !finish && !start ? Object.values(asks).reduce((n,e) =>
    n + (Array.isArray(config.hooks?.[e]) ? count(config.hooks[e].find(g => count(g))) : 0),0) : count(old);
  check(count(config) === managed, 'Another callback exists. Review its registration first.');
  if (matches.length) {
    const command = (codex ? old?.hooks?.[0] : old?.[start ? 'SessionStart' : 'PreInvocation']?.[0])?.command;
    const pin = (finish ? /[\\/]([0-9a-f]{64})[\\/]client[\\/]/ : start ? /chat-start[\\/]([0-9a-f]{64})[\\/]/ : /owner-hooks[\\/]([0-9a-f]{64})[\\/]/).exec(command)?.[1];
    const publicPin = finish && / ([A-Za-z0-9_-]{59})$/.exec(command)?.[1];
    registered = pin;
    // Another Node than today's is still this entry, only out of date.
    const was = command?.split(' ')[0], node = !finish && was && hookNodeWas(was) ? was : undefined;
    check(matches.length === 1 && pin && (!finish || publicPin) && [0,1,2].some(was => isDeepStrictEqual(old,entry(make(pin,publicPin,node,was)))),
      'Another or modified hook is present. Left it untouched.');
  }
  if (inspect && !old) return {review:{action:'install'}};
  const client = finish && !remove && finishSetup(store);
  if (client && client.state !== 'ready') {
    if (inspect) return {review:{action:registered === digest ? 'damaged' : 'update'}};
    throw new Error((client.state === 'absent' ? 'The finish client is not prepared on this ' + its.pc + '. ' :
      'The prepared finish client is changed or incomplete. ') + client.step + ' Then repeat this command.');
  }
  const update = remove ? null : entry(make(digest,client?.publicPin));
  const action = remove ? old ? 'remove' : 'unchanged' :
    old ? isDeepStrictEqual(old,update) ? 'unchanged' : 'update' : 'install';
  if (action !== 'unchanged') {
    if (codex) {
      const list = [...group ?? []];
      // Codex keys trust by group index. Keep later handlers in their slots.
      if (old && remove && list.indexOf(old) < list.length - 1) list[list.indexOf(old)] = {hooks:[]};
      else if (old) list.splice(list.indexOf(old),1,...(update ? [update] : []));
      else list.push(update);
      config.hooks ??= {};
      if (list.length) config.hooks[event] = list;
      else delete config.hooks[event];
      if (!Object.keys(config.hooks).length) delete config.hooks;
    } else if (update) config[name] = update;
    else delete config[name];
  }
  const next = Object.keys(config).length ? JSON.stringify(config,null,2)+'\n' : null;
  check(!next || Buffer.byteLength(next) <= 1024*1024, 'The updated hooks file would be too large.');
  const approval = sha(JSON.stringify([provider,path,raw,next,action,userFolder ? 'user' : 'project']));
  return {review:{provider,path,action,approval,entry:update ?? old ?? null},store,digest,raw,next};
}

// Reuse the installer's exact shape checks. Return no commands, paths or
// approvals. A match on disk cannot establish that a provider trusts it.
export function projectHookStatus({ project, userFolder, directory, provider, reviewDirectory }) {
  try {
    const {review,store,digest} = plan({project,userFolder,directory,provider,reviewDirectory,inspect:true});
    if (review.action === 'install') return 'absent';
    if (review.action === 'update') return 'outdated';
    if (review.action === 'damaged') return 'damaged';
    if (provider === 'codex-stop') return 'current';
    try { if (starts(provider)) verifyStart(directory,digest); else verifyOwnerHooks(store,digest); }
    catch { return 'damaged'; }
    return 'current';
  } catch { return 'unverified'; }
}

export function projectHook(options, approved) {
  const {review,store,digest,raw,next} = plan({...options,inspect:false});
  if (approved === undefined) return review;
  check(approved === review.approval, 'The project or hook changed. Review it again.');
  if (digest && starts(options.provider)) packageStart(options.directory,digest,loadConfig() ?? {});
  else if (digest && options.provider !== 'codex-stop') packageOwnerHooks(store,digest);
  if (review.action === 'unchanged') return review;
  const {path} = review;
  const folder = dirname(path);
  if (!stat(folder)) mkdirSync(folder,{recursive:true,mode:0o700});
  local(folder);
  const temp = join(folder,'.askerdo-'+randomUUID()+'.tmp');
  let staged = false;
  try {
    if (next !== null && raw !== null) {
      writeFileSync(temp,next,{flag:'wx',mode:0o600});
      staged = true;
    }
    check(original(path) === raw, 'The hook file changed. Review it again.');
    if (next === null) unlinkSync(path);
    else if (raw === null) writeFileSync(path,next,{flag:'wx',mode:0o600});
    else { renameSync(temp,path); staged = false; }
    check(original(path) === next, 'Hook update unconfirmed. Inspect the project file.');
  } finally { if (staged) unlinkSync(temp); }
  return review;
}

if (import.meta.main) {
  try {
    const [action,provider,project,approved] = process.argv.slice(2);
    check(['win32','darwin'].includes(process.platform) && ['install','remove'].includes(action) &&
      ['codex','antigravity'].includes(provider) && project && [5,6].includes(process.argv.length),
      'Expected install or remove, codex or antigravity, an absolute project folder and optionally the review hash.');
    if (action === 'install') check(process.versions.node.split('.')[0] === '26' &&
      !relative(process.execPath,realpathSync.native(hookNode())),
      'Use the Node 26 at ' + hookNode() + '.');
    const result = projectHook({project,directory:join(homedir(),'.askerdo','t3'),provider,remove:action==='remove'}, approved);
    console.log(JSON.stringify({...result,preview:!approved,providerTrustChanged:false},null,2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
