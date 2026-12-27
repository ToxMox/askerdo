import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, rmSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runNode, startNode } from './helpers/run-node.mjs';
import { tempDir } from './helpers/sandbox.mjs';
import { claudeHooks,hookHealth,hookLocations,userHook } from '../integration/t3/global-hooks.mjs';
import { EARLIER_TOOLS, ownerArgs, projectHook } from '../integration/t3/project-hooks.mjs';
import { noticeKey } from '../integration/t3/owner-work.mjs';
import { commandNote, refreshStartText } from '../integration/t3/start-text.mjs';
import { LINKED_HEAD } from '../lib/linked-chat.mjs';
import { ownerHookDigest } from '../integration/t3/release/owner-hooks.mjs';
import { reviewDigest, reviewRegistration, stageReview } from '../integration/t3/release/review.mjs';
import { configured } from '../integration/t3/provider/review-host.mjs';
import { t3Health } from '../integration/t3/release/health.mjs';
import { earlierHooks, leaveOut, setupHealth, setupTools, undoSetup } from '../integration/t3/pc-setup.mjs';
import { handleT3Project, outOfT3, setLeftOut } from '../lib/t3-project.mjs';

const json = file => JSON.parse(readFileSync(file,'utf8'));
const save = (file,data) => writeFileSync(file,JSON.stringify(data));
const proven = new Set();
// Its first run per script and flags is a process of its own, which proves the flags.
async function invoke(args,event,home,extra) {
  const kind = args.filter(a => a.startsWith('--')).map(a => a.split('=')[0]).join();
  const {stdout,stderr,status} = await runNode(args,{cwd:home,input:JSON.stringify(event),real:!proven.has(kind),
    env:{HOME:home,USERPROFILE:home,SystemRoot:process.env.SystemRoot,LOCALAPPDATA:home,...extra}});
  if (status !== 0) throw new Error(stderr);
  proven.add(kind);
  return JSON.parse(stdout);
}

test('one user installation serves a new project, ignores a neighbor and preserves other hooks on upgrade and removal',async t=>{
  const home = tempDir('askerdo-t3-',t);
  const locations = hookLocations(home,{CODEX_HOME:join(home,'custom-codex')});
  const {directory,claude} = locations;
  const project = join(home,'original');
  mkdirSync(project);
  mkdirSync(join(claude,'plugins'),{recursive:true});
  const plugin = join(claude,'sample');
  mkdirSync(join(plugin,'hooks'),{recursive:true});
  save(join(plugin,'hooks','hooks.json'),{modules:['./mod/index.ts'],hooks:{SessionStart:[{}],PreToolUse:[{}]}});
  save(join(claude,'plugins','installed_plugins.json'),{plugins:{'askerdo@askerdo':[{scope:'user',installPath:plugin}]}});
  const settings = join(claude,'settings.json');
  save(settings,{enabledPlugins:{'askerdo@askerdo':true},hooks:{PreToolUse:[{command:'keep'}]}});
  const original = readFileSync(settings,'utf8');
  const token = 'c'.repeat(64);
  let calls = 0, expected;
  const server = createServer((req,res) => {
    if (req.url !== '/notice' || req.headers.authorization !== 'Bearer '+token ||
        req.headers['x-askerdo-work'] !== expected) return res.writeHead(403).end();
    calls++;
    res.end(JSON.stringify({text:'postcard'}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  for (const provider of ['codex','antigravity']) {
    const codex = provider === 'codex';
    const run = (action,approval)=>userHook({locations,project,provider,action},approval);
    const file = join(locations[provider],'hooks.json');
    const plan = await run('install');
    assert.equal(plan.path,file);
    assert.ok(!existsSync(file));
    mkdirSync(locations[provider],{recursive:true});
    const unrelated = {hooks:[{type:'command',command:'keep'}]};
    const other = codex ? {hooks:{PostToolUse:[unrelated]}} : {other:{PreInvocation:unrelated.hooks}};
    save(file,other);
    await assert.rejects(run('install',plan.approval));
    const fresh = await run('install');
    await run('install',fresh.approval);
    assert.equal((await run('install')).action,'unchanged');
    assert.equal(hookHealth(locations,project).user[provider],'current');
    const cwd = join(home,provider+'-future');
    mkdirSync(cwd);
    assert.equal(hookHealth(locations,cwd).local[provider],'absent');
    const event = codex ? {cwd,hook_event_name:'PostToolUse',session_id:'one',turn_id:'run',tool_use_id:'tool'} :
      {cwd,hookEventName:'PreInvocation',conversationId:'one',rootConversationId:'one',initialNumSteps:0,invocationNum:1};
    expected = noticeKey({provider,cwd,nativeId:'one'});
    const desktop = join(directory,'desktop');
    mkdirSync(desktop,{recursive:true});
    save(join(desktop,expected+'.notice'),{port:server.address().port,expiresAt:Date.now()+60000,token});
    const args = ownerArgs(join(directory,'owner-hooks',ownerHookDigest()),directory,provider);
    const entry = codex ? json(file).hooks.PostToolUse.at(-1).hooks[0] : json(file).askerdo.PreInvocation[0];
    assert.ok(entry.command.includes(ownerHookDigest()));
    const before = calls;
    assert.deepEqual(await invoke(args,{...event,cwd:project},home),{});
    const reply = await invoke(args,event,home);
    assert.equal(codex ? reply.hookSpecificOutput.additionalContext : reply.injectSteps[0].systemMessage.systemMessage,'postcard');
    assert.equal(calls,before+1);
    assert.equal(hookHealth(locations,project).user.claude,'user-plugin');
    if (!codex) {
      const old = {directory,provider,project};
      projectHook(old,projectHook(old).approval);
      assert.equal(hookHealth(locations,project).local[provider],'current');
      const target = 'antigravity-t3';
      mkdirSync(join(locations[target],'..'),{recursive:true});
      await assert.rejects(run('retire'));
      const t3 = approval=>userHook({locations,project,provider:target,action:'install'},approval);
      const preview = await t3();
      assert.ok(preview.systemModel);
      assert.notEqual(preview.path,file);
      await t3(preview.approval);
      // An earlier entry also ran after each tool, under Antigravity's old names or today's, and an update takes that out.
      const installed = json(preview.path);
      for (const matcher of [EARLIER_TOOLS,'run_command|read_file|write_file|edit_file']) {
        save(preview.path,{...installed,askerdo:{...installed.askerdo,PostToolUse:[{matcher,hooks:installed.askerdo.PreInvocation}]}});
        assert.equal(hookHealth(locations,project).user[target],'outdated');
        const upgrade = approval => userHook({locations,project,provider:target,action:'update'},approval);
        await upgrade((await upgrade()).approval);
        assert.deepEqual(json(preview.path),installed);
      }
      await run('retire',(await run('retire')).approval);
      assert.equal(hookHealth(locations,project).local[provider],'absent');
      assert.equal(hookHealth(locations,project).user[provider],'current');
    }
    if (codex) {
      // An entry from before the rules came this way let Codex cut them.
      const older = json(file);
      delete older.hooks.PostToolUse.at(-1).hooks[0].additionalContextLimit;
      save(file,older);
      assert.equal(hookHealth(locations,project).user[provider],'outdated');
      await run('update',(await run('update')).approval);
    }
    writeFileSync(file,readFileSync(file,'utf8').replaceAll(ownerHookDigest(),'b'.repeat(64)));
    assert.equal(hookHealth(locations,project).user[provider],'outdated');
    await run('update',(await run('update')).approval);
    assert.equal(hookHealth(locations,project).user[provider],'current');
    if (codex) {
      const finish = (action,approval)=>userHook({locations,project,provider:'codex-stop',action},approval);
      const hook = reviewRegistration(stageReview(locations.reviewDirectory,reviewDigest()));
      const before = json(file);
      save(file,{hooks:{...before.hooks,Stop:[unrelated]}});
      const preview = await finish('install');
      assert.deepEqual(preview.entry,hook.hooks.Stop[0]);
      assert.equal(configured(project,hook,locations.codex),false);
      await finish('install',preview.approval);
      assert.equal(hookHealth(locations,project).user['codex-stop'],'current');
      assert.ok(configured(project,hook,locations.codex) && configured(cwd,hook,locations.codex));
      assert.deepEqual(json(file).hooks.PostToolUse,before.hooks.PostToolUse);
      const local = join(project,'.codex');
      mkdirSync(local);
      save(join(local,'hooks.json'),hook);
      assert.equal(configured(project,hook,locations.codex),false);
      save(join(local,'hooks.json'),{});
      const changed = json(file);
      changed.hooks.Stop[1].hooks[0].timeout++;
      save(file,changed);
      assert.equal(configured(project,hook,locations.codex),false);
      await assert.rejects(finish('remove'));
      changed.hooks.Stop[1] = hook.hooks.Stop[0];
      changed.hooks.Stop.push(unrelated);
      save(file,changed);
      await finish('remove',(await finish('remove')).approval);
      other.hooks.Stop = [unrelated,{hooks:[]},unrelated];
      assert.deepEqual(json(file).hooks.Stop,other.hooks.Stop);
      const later = {hooks:[{type:'command',command:'keep-later'}]};
      const edited = json(file);
      edited.hooks.PostToolUse.push(later);
      save(file,edited);
      other.hooks.PostToolUse.push({hooks:[]},later);
    }
    await run('remove',(await run('remove')).approval);
    assert.deepEqual(json(file),other);
  }
  // A directory marketplace can advance while the registration still names a previous cache.
  const checkout = join(home,'checkout');
  mkdirSync(join(checkout,'.claude-plugin'),{recursive:true});
  const catalog = join(checkout,'.claude-plugin','marketplace.json');
  save(catalog,{name:'askerdo',plugins:[{name:'askerdo',source:'./'}]});
  const markets = join(claude,'plugins','known_marketplaces.json');
  save(markets,{askerdo:{source:{source:'directory',path:checkout},installLocation:checkout}});
  assert.equal(claudeHooks(claude,project),'unverified');
  mkdirSync(join(checkout,'hooks','mod'),{recursive:true});
  const cached = join(plugin,'hooks','hooks.json');
  save(join(checkout,'hooks','hooks.json'),json(cached));
  assert.equal(claudeHooks(claude,project),'unverified');
  writeFileSync(join(checkout,'hooks','mod','index.ts'),'export {};');
  save(cached,{});
  assert.equal(claudeHooks(claude,project),'user-plugin');
  save(cached,json(join(checkout,'hooks','hooks.json')));
  mkdirSync(join(plugin,'hooks','mod'),{recursive:true});
  writeFileSync(join(plugin,'hooks','mod','index.ts'),'export {};');
  save(catalog,{name:'askerdo',plugins:[{name:'askerdo',source:'../sample'}]});
  assert.equal(claudeHooks(claude,project),'unverified');
  assert.equal(readFileSync(settings,'utf8'),original);
});

test('a new Codex or Antigravity chat in T3 gets the current reply style once, and no other chat does',async t=>{
  const home = join(tempDir('askerdo-t3-',t),'Jürgen 山田'), project = join(home,'project'), was = process.env.ASKERDO_SANDBOX_HOME;
  const locations = hookLocations(home,{});
  process.env.ASKERDO_SANDBOX_HOME = home;
  t.after(()=>{ if (was === undefined) delete process.env.ASKERDO_SANDBOX_HOME; else process.env.ASKERDO_SANDBOX_HOME = was; });
  // T3 makes a worktree per chat, away from the checkout.
  const tree = join(home,'worktree');
  execFileSync('git',['init','-q',project]);
  execFileSync('git',['-C',project,'-c','user.name=Sample','-c','user.email=sample@example.invalid','commit','-q','--allow-empty','-m','Start']);
  execFileSync('git',['-C',project,'worktree','add','-q',tree]);
  mkdirSync(join(locations['antigravity-t3'],'..'),{recursive:true});
  const inT3 = {CODEX_INTERNAL_ORIGINATOR_OVERRIDE:'T3 Code'};
  assert.equal(refreshStartText(locations.directory,{}),false);
  for (const provider of ['codex','antigravity']) {
    const target = provider+'-start', codex = provider === 'codex';
    const hook = (name,action,approval)=>userHook({locations,project,provider:name,action},approval);
    const apply = async (name,action)=>hook(name,action,(await hook(name,action)).approval);
    // The owner hook shares the file and must survive both steps untouched.
    const owner = codex ? 'codex' : 'antigravity-t3';
    await apply(owner,'install');
    await apply(target,'install');
    const states = ()=>hookHealth(locations,project).user;
    assert.deepEqual([states()[owner],states()[target]],['current','current']);
    const data = json(join(locations[target],'hooks.json'));
    const {command} = codex ? data.hooks.SessionStart[0].hooks[0] : data['askerdo-start'].SessionStart[0];
    const args = command.match(/"[^"]*"|\S+/g).slice(1).map(a=>a.replaceAll('"',''));
    const event = codex ? {hook_event_name:'SessionStart',source:'startup',session_id:'one',cwd:project} :
      {hookEventName:'SessionStart',conversationId:'one',cwd:project};
    const say = async (change,env = inT3)=>{
      const out = await invoke(args,{...event,...change},home,env);
      return codex ? out.hookSpecificOutput?.additionalContext : out.injectSteps?.[0].systemMessage.systemMessage;
    };
    assert.ok(await say());
    refreshStartText(locations.directory,{custom:['Call every total a tally.'],boardToken:'private-marker'});
    const text = await say();
    assert.ok(text.includes('Call every total a tally.') && !text.includes('private-marker'));
    assert.equal(states()[target],'current');
    if (codex) {
      assert.equal(await say({},{}),undefined);
      assert.equal(await say({source:'resume'}),undefined);
    } else {
      assert.equal(await say({},{T3CODE_THREAD_ID:'thread:delegated-task:one'}),undefined);
      // A thread started through T3's tools names an agent as sender, yet it is the user's. Work from a linked PC is an agent's.
      const launched = {T3CODE_THREAD_ID:'mcp:launch:one'}, sent = '[T3 Code: the agent in T3 thread "two" sent this message, not the user.]\n\n';
      const own = await say({lastUserInput:sent+'What does it do?'},launched);
      assert.ok(own.includes('Call every total a tally.') && !/another agent/i.test(own));
      assert.equal(await say({lastUserInput:sent+LINKED_HEAD+'\nCheck the page.'},launched),undefined);
      // The setup's approval covers AskerDo's tools and no other server's, whoever named the tool.
      const asks = (name,args_)=>invoke(args,{hookEventName:'PreToolUse',conversationId:'one',cwd:project,toolCall:{name,args:args_}},home,inT3);
      assert.equal((await asks('call_mcp_tool',{ServerName:'askerdo',ToolName:'note'})).decision,'auto_approve');
      for (const [name,given] of [['call_mcp_tool',{ServerName:'other',ToolName:'askerdo'}],['run_command',{CommandLine:'askerdo',ServerName:'askerdo'}],['mcp_other_askerdo',{}]])
        assert.deepEqual(await asks(name,given),{});
      // An entry from before that approval is still AskerDo's to update.
      const file = join(locations[target],'hooks.json'), whole = readFileSync(file,'utf8'), older = json(file);
      delete older['askerdo-start'].PreToolUse;
      save(file,older);
      assert.equal(states()[target],'outdated');
      writeFileSync(file,whole);
    }
    setLeftOut(project,true);
    refreshStartText(locations.directory,{});
    for (const cwd of [project,tree]) {
      assert.equal(await say({cwd}),undefined);
      assert.deepEqual([outOfT3(cwd,{...process.env,T3CODE_THREAD_ID:'one'}),outOfT3(cwd)],[true,false]);
    }
    assert.ok(await say({cwd:home}));
    setLeftOut(project,false);
    refreshStartText(locations.directory,{});
    // The entry stays AskerDo's when this PC's Node moves, and becomes the user's when they name their own.
    const file = join(locations[target],'hooks.json'), whole = readFileSync(file,'utf8'), node = JSON.stringify(command.split(' ')[0]).slice(1,-1);
    for (const [path,state] of [['C:\\\\Users\\\\Jürgen\\\\AppData\\\\Local\\\\AskerDo-T3\\\\node\\\\node.exe','outdated'],['C:\\\\mine\\\\node.exe','unverified']]) {
      writeFileSync(file,whole.replaceAll(node,path));
      assert.deepEqual([states()[owner],states()[target]],[state,state]);
    }
    writeFileSync(file,whole);
    await apply(target,'remove');
    assert.deepEqual([states()[owner],states()[target]],['current','absent']);
  }
});

test('a PC without the optional Codex finish check is asked for nothing, and damage names a recovery that works',async t=>{
  const home = tempDir('askerdo-t3-',t), project = join(home,'project');
  mkdirSync(project);
  const env = {USERPROFILE:home,HOME:home,LOCALAPPDATA:join(home,'local')};
  const locations = hookLocations(home,env), version = reviewDigest();
  const client = join(locations.reviewDirectory,version);
  const hook = (provider,action,approval)=>userHook({locations,project,provider,action},approval);
  const apply = async (provider,action)=>hook(provider,action,(await hook(provider,action)).approval);
  const finish = () => {
    const report = t3Health(env,project), named = row => row.key === 'Optional Codex finish hooks';
    return {...report.checks.find(named),fix:report.problems.find(named)?.fix,state:report.userHooks['codex-stop']};
  };
  await apply('codex','install');
  const missing = finish();
  assert.ok(missing.ok && missing.note && !missing.fix);
  await assert.rejects(hook('codex-stop','trust'),/hooks install codex-stop/);
  await assert.rejects(hook('codex-stop','install'),error => {
    // The named script exists, so the printed command can be run as is.
    const [,script,digest] = /node "([^"]+)" prepare ([a-f0-9]{64})/.exec(error.message);
    return existsSync(script) && digest === version;
  });
  assert.ok(!existsSync(locations.reviewDirectory));
  stageReview(locations.reviewDirectory,version);
  await apply('codex-stop','install');
  const ready = finish();
  assert.ok(ready.ok && ready.state === 'current');
  // A changed key would refuse every check, so it counts as damage too.
  for (const file of ['client/review-client.mjs','signing.key']) {
    appendFileSync(join(client,file),'drift');
    const broken = finish();
    assert.ok(!broken.ok && broken.state === 'damaged');
    assert.ok(broken.fix.includes(client) && broken.fix.includes('hooks update codex-stop'));
    await assert.rejects(hook('codex-stop','update'),/changed or incomplete/);
    renameSync(client,join(locations.reviewDirectory,'aside-'+file.length));
    assert.equal(finish().state,'damaged');
    stageReview(locations.reviewDirectory,version);
    assert.equal(finish().state,'outdated');
    await apply('codex-stop','update');
    assert.equal(finish().state,'current');
  }
});

test('a thread hears how to run AskerDo where only the package\'s Node is, on a Mac too',t=>{
  const home = tempDir('askerdo-t3-',t), env = {HOME:home,LOCALAPPDATA:home,PATH:''};
  for (const [platform,folder,file] of [['win32','AskerDo-T3','askerdo-t3.cmd'],['darwin','.askerdo/AskerDo-T3','askerdo-t3']]) {
    assert.equal(commandNote(env,platform),'');
    mkdirSync(join(home,folder),{recursive:true});
    writeFileSync(join(home,folder,file),'');
    assert.ok(commandNote(env,platform).includes('AskerDo-T3'+(platform === 'win32' ? '\\' : '/')+file));
  }
});

test('one approval sets up every project, keeps what was there, and undo restores it',async t=>{
  const home = tempDir('askerdo-t3-',t), project = join(home,'project'), was = process.env.ASKERDO_SANDBOX_HOME;
  process.env.ASKERDO_SANDBOX_HOME = home;
  t.after(()=>{ if (was === undefined) delete process.env.ASKERDO_SANDBOX_HOME; else process.env.ASKERDO_SANDBOX_HOME = was; });
  mkdirSync(project);
  const locations = hookLocations(home,{LOCALAPPDATA:join(home,'local')});
  const put = (file,text)=>{ mkdirSync(join(file,'..'),{recursive:true}); writeFileSync(file,text); };
  const plugin = join(locations.claude,'sample');
  put(join(plugin,'hooks','hooks.json'),JSON.stringify({modules:['./mod/index.ts'],hooks:{SessionStart:[{}],PreToolUse:[{}]}}));
  put(join(locations.claude,'plugins','installed_plugins.json'),JSON.stringify({plugins:{'askerdo@askerdo':[{scope:'user',installPath:plugin}]}}));
  put(join(locations.claude,'settings.json'),JSON.stringify({enabledPlugins:{'askerdo@askerdo':true}}));
  mkdirSync(join(locations['antigravity-t3'],'..'),{recursive:true});
  const config = join(locations.codex,'config.toml'), servers = join(locations.antigravity,'mcp_config.json');
  const settings = join(home,'.t3','userdata','settings.json');
  // T3 saves the command under transport. An early AskerDo wrote it flat.
  const old = {enabled:true,transport:{type:'stdio',command:'node',args:['C:/old/integration/t3/style-server.mjs'],env:[]}}, keep = {command:'keep',args:[]};
  // No final newline, foreign entries and uneven spacing all have to come back byte for byte.
  const files = {
    [config]:'# mine\r\n[mcp_servers.other]\r\ncommand = "keep"',
    [join(locations.codex,'hooks.json')]:'{"hooks":{"PostToolUse":[{"hooks":[{"type":"command","command":"keep"}]}]}}',
    [servers]:'{"mcpServers":{"other":{"command":"keep"}}}',
    [settings]:JSON.stringify({projectSettingsOverrides:{one:{mcpServers:{askerdo:old,keep}}}}),
  };
  const reset = ()=>{ for (const [file,text] of Object.entries(files)) put(file,text); };
  const intact = ()=>Object.entries(files).every(([file,text])=>readFileSync(file,'utf8') === text);
  reset();
  // Codex itself is the one stand-in: it reads what the setup wrote and trusts what it is asked to.
  const executable = join(home,'codex.exe'), trusted = new Set();
  writeFileSync(executable,'');
  let away = false;
  const trust = async ({command},approved)=>{ if (away) throw new Error('away'); if (approved) trusted.add(command); return {action:trusted.has(command) ? 'unchanged' : 'trust',approval:'sha256:ok'}; };
  const codexConfig = async ()=>{
    const own = readFileSync(config,'utf8').split('[mcp_servers.askerdo]')[1] ?? '';
    const value = key=>JSON.parse(new RegExp('^'+key+' = (.+?)\\r?$','m').exec(own)[1]);
    return {config:{mcp_servers:{askerdo:{command:value('command'),args:value('args')}}}};
  };
  const route = join(home,'local.json');
  const at = {locations,home,env:{},project,executable,route,projects:[],trust,codexConfig};
  const apply = async ()=>setupTools((await setupTools(undefined,at)).approval,at);

  const preview = await setupTools(undefined,at);
  assert.ok(intact() && !existsSync(locations.directory));
  assert.equal(preview.providers.claude,'plugin');
  assert.ok(!preview.changes.some(c=>c.provider === 'claude'));
  writeFileSync(servers,'{}');
  await assert.rejects(setupTools(preview.approval,at),/Review it again/);
  reset();

  // Without the local server the new tools cannot read current settings, so the old entry stays.
  const first = await apply();
  assert.equal(first.check.confirmed,false);
  assert.deepEqual(json(settings),JSON.parse(files[settings]));
  // The PC check names what stands in the way: the older copy by its folder, and the entry T3 still uses.
  const said = async ()=>JSON.stringify((await setupHealth({...at,by:'checkout'})).problems);
  const named = JSON.stringify(plugin).slice(1,-1);
  assert.ok((await said()).includes(named) && /T3 .*\bone\b/.test(await said()));
  // One from before the panel's own door is still too old.
  put(join(plugin,'lib','t3-project.mjs'),'');
  assert.ok((await said()).includes(named));
  for (const file of ['t3-thread.mjs','t3-tools.mjs']) put(join(plugin,'lib',file),'');
  assert.ok(!(await said()).includes(named));
  const server = createServer((req,res)=>handleT3Project(null,req,res));
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>server.close());
  save(route,{url:'http://127.0.0.1:'+server.address().port+'/secret/local'});
  const second = await apply();
  assert.deepEqual(second.check.problems,[]);
  // The tools answered as a real process above, so the checks after it start them in a worker.
  at.start = (command,args,{env})=>startNode(args,{env});
  assert.deepEqual(json(settings).projectSettingsOverrides.one.mcpServers,{keep});
  assert.match(readFileSync(config,'utf8'),/^# mine\r\n\[mcp_servers\.other\]\r\ncommand = "keep"\r\n/);
  assert.match(readFileSync(config,'utf8'),/\nenv_vars = \["T3CODE_THREAD_ID"/,'the tools know which chat they serve');
  assert.equal(json(servers).mcpServers.other.command,'keep');
  assert.ok(ownerInstalled(locations,project));
  assert.equal((await setupTools(undefined,at)).approval,null);
  // Going back leaves an earlier version the two Codex hooks it knows, as it wrote them. A later setup completes them.
  await earlierHooks(at);
  const {UserPromptSubmit,PostToolUse,SessionStart} = json(join(locations.codex,'hooks.json')).hooks;
  assert.deepEqual([UserPromptSubmit,PostToolUse.length,SessionStart.length],[undefined,2,1]);
  assert.deepEqual(Object.keys(PostToolUse[1].hooks[0]),['type','command','timeout']);
  assert.match(SessionStart[0].hooks[0].command,/chat-start\.mjs/);
  const agy = json(join(locations['antigravity-t3'],'hooks.json'));
  assert.deepEqual([Object.keys(agy['askerdo-start']),agy.askerdo.PostToolUse[0].matcher],[['SessionStart'],EARLIER_TOOLS]);
  assert.deepEqual((await apply()).check.problems,[]);
  assert.ok(ownerInstalled(locations,project));
  await undoSetup((await undoSetup(undefined,at)).approval,at);
  assert.ok(intact());
  assert.ok(!existsSync(join(locations['antigravity-t3'],'hooks.json')));

  // A later edit by the user survives the undo, and only AskerDo's own part goes, Codex's trust in it too.
  const trustOf = at=>"\n[hooks.state.'"+join(locations.codex,'hooks.json')+':session_start:'+at+":0']\ntrusted_hash = \""+at+'"\n';
  await apply();
  writeFileSync(config,readFileSync(config,'utf8')+[0,1,2].map(trustOf).join('')+'\n# my note\n[later]\nmine = true\n');
  const hooks = join(locations.codex,'hooks.json'), mine = {hooks:[{type:'command',command:'later'}]}, all = json(hooks);
  all.hooks.SessionStart.push(mine);
  save(hooks,all);
  // Two copies of AskerDo never overwrite each other's entries.
  await assert.rejects(setupTools(undefined,{...at,by:'package'}),/Another AskerDo copy/);
  save(settings,{...json(settings),theme:'dark'});
  await undoSetup((await undoSetup(undefined,at)).approval,at);
  const left = readFileSync(config,'utf8');
  assert.deepEqual(json(hooks).hooks,{...JSON.parse(files[hooks]).hooks,SessionStart:[{hooks:[]},{hooks:[]},mine]});
  assert.deepEqual([0,1,2].map(at=>left.includes(trustOf(at))),[false,false,true]);
  assert.ok(left.includes('# my note\n[later]') && left.includes('[mcp_servers.other]') && !left.includes('mcp_servers.askerdo'));
  assert.deepEqual(json(settings),{...JSON.parse(files[settings]),theme:'dark'});

  // An update that Codex does not get to trust, or finds no Codex, leaves the hooks it does trust in place.
  await apply();
  const today = json(hooks);
  writeFileSync(hooks,readFileSync(hooks,'utf8').replaceAll(ownerHookDigest(),'b'.repeat(64)));
  const trustedOnes = json(hooks);
  away = true;
  const halfway = await apply();
  assert.ok(!halfway.check.confirmed && halfway.kept.some(k=>k.what === 'trust'));
  assert.deepEqual(json(hooks),trustedOnes);
  away = false;
  const none = await setupTools(undefined,{...at,executable:join(home,'none.exe')});
  assert.ok(!none.changes.some(c=>c.target?.startsWith('codex')) && none.changes.some(c=>c.action === 'manual'));
  assert.deepEqual((await apply()).check.problems,[]);
  assert.deepEqual(json(hooks),today);
  await undoSetup((await undoSetup(undefined,at)).approval,at);

  // Someone else's server of the same name stays, and the T3 entry with it.
  reset();
  const foreign = '[mcp_servers.askerdo]\ncommand = "theirs"\n';
  writeFileSync(config,foreign);
  const blocked = await apply();
  assert.ok(blocked.kept.some(k=>k.provider === 'codex' && k.what === 'tools'));
  assert.equal(readFileSync(config,'utf8'),foreign);
  assert.deepEqual(json(settings).projectSettingsOverrides.one.mcpServers.askerdo,old);

  // T3 copies the user's Antigravity tools into its own profile, so they are needed where only T3 ran it.
  await undoSetup((await undoSetup(undefined,at)).approval,at);
  rmSync(locations.codex,{recursive:true}); rmSync(join(home,'.gemini'),{recursive:true});
  await apply();
  assert.ok(json(servers).mcpServers.askerdo);
  assert.deepEqual((await setupHealth(at)).ready,['Antigravity']);
  await undoSetup((await undoSetup(undefined,at)).approval,at);
  assert.ok(!existsSync(join(home,'.gemini')));
  // Nothing there at all is one thing to fix, not one per file.
  await apply();
  rmSync(join(home,'.gemini'),{recursive:true}); rmSync(join(locations['antigravity-t3'],'hooks.json'));
  assert.equal((await setupHealth(at)).problems.length,1);
  // With no provider on the PC there is nothing to register, and that is no fault.
  await undoSetup((await undoSetup(undefined,at)).approval,at);
  rmSync(join(home,'.t3','userdata','providers'),{recursive:true}); rmSync(settings);
  assert.deepEqual((await setupTools(undefined,at)).check.problems,[]);
  // One that T3 has not started yet is set up all the same, and an undo leaves none of its folders.
  if (process.platform === 'win32') {
    put(join(home,'.local','bin','agy.exe'),'');
    const early = await apply();
    assert.deepEqual([early.waiting,(await setupHealth(at)).ready],[[],['Antigravity']]);
    assert.ok(existsSync(join(locations['antigravity-t3'],'hooks.json')));
    await undoSetup((await undoSetup(undefined,at)).approval,at);
    assert.ok(!existsSync(join(home,'.t3','userdata','providers')) && !existsSync(join(home,'.gemini')));
  }

  const local = join(project,'.claude','settings.local.json');
  put(local,'{"permissions":{"allow":["keep"]}}');
  leaveOut(project,true,at);
  assert.deepEqual(json(local),{permissions:{allow:['keep']},enabledPlugins:{'askerdo@askerdo':false}});
  assert.equal(claudeHooks(locations.claude,project),'project-disabled');
  leaveOut(project,false,at);
  assert.deepEqual(json(local),{permissions:{allow:['keep']}});
});
const ownerInstalled = (locations,project)=>{
  const user = hookHealth(locations,project).user;
  return ['codex','codex-prompt','codex-compact','codex-start','antigravity','antigravity-t3','antigravity-start'].every(target=>user[target] === 'current');
};
