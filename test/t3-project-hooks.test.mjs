import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ownerHookDigest } from '../integration/t3/release/owner-hooks.mjs';
import { projectHook, projectHookStatus, ownerArgs } from '../integration/t3/project-hooks.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const isolated = home => ({
  windowsHide: true, encoding: 'utf8', timeout: 120000, cwd: home,
  env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, PATHEXT: process.env.PATHEXT,
    HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, TEMP: home, TMP: home },
});

test('project owner hooks require a current review and preserve other handlers through removal', t => {
  const home = tempDir('askerdo-t3-', t);
  const project = join(home,'project'), directory = join(home,'user data','.askerdo','t3');
  mkdirSync(project);
  for (const provider of ['codex','antigravity']) {
    const codex = provider === 'codex';
    const options = {project,directory,provider};
    const status = () => projectHookStatus(options);
    assert.equal(status(),'absent');
    const preview = projectHook(options);
    const {path} = preview;
    assert.equal(preview.action,'install');
    assert.equal(existsSync(path),false);
    if (codex) assert.equal(existsSync(directory),false);
    const existing = {hooks:[{type:'command',command:'other-command'}]};
    const other = codex ? {hooks:{PostToolUse:[existing],Stop:[existing]}} :
      {another:{PreInvocation:existing.hooks}};
    mkdirSync(join(project,codex ? '.codex' : '.agents'));
    writeFileSync(path,'{"hook":1,"hook":2}');
    assert.throws(() => projectHook(options));
    writeFileSync(path,JSON.stringify(other));
    assert.throws(() => projectHook(options,preview.approval));
    const plan = projectHook(options);
    assert.ok(!JSON.stringify(plan).includes('other-command'));
    projectHook(options,plan.approval);
    assert.equal(projectHook(options).action,'unchanged');
    const installed = readFileSync(path,'utf8');
    assert.equal(status(),'current');
    const digest = ownerHookDigest();
    writeFileSync(path,installed.replaceAll(digest,'a'.repeat(64)));
    assert.equal(status(),'outdated');
    writeFileSync(path,installed);
    const file = join(directory,'owner-hooks',digest,'integration/t3/owner-hook.mjs');
    const original = readFileSync(file);
    try {
      appendFileSync(file,'\n');
      assert.equal(status(),'damaged');
    } finally { writeFileSync(file,original); }
    const config = JSON.parse(installed);
    const handler = codex ? config.hooks.PostToolUse[1].hooks[0] : config.askerdo.PreInvocation[0];
    const args = ownerArgs(join(directory,'owner-hooks',digest),directory,provider);
    assert.ok(handler.command.includes('"' + args[2] + '"'));
    if (Number(process.versions.node.split('.')[0]) >= 26) {
      const result = spawnSync(process.execPath,args,{...isolated(home),input:'{}'});
      assert.equal(result.status,0,result.stderr);
      assert.deepEqual(JSON.parse(result.stdout),{});
    }
    const remove = {...options,remove:true};
    handler.timeout = 15;
    writeFileSync(path,JSON.stringify(config));
    assert.equal(status(),'unverified');
    assert.throws(() => projectHook(remove));
    writeFileSync(path,installed);
    projectHook(remove,projectHook(remove).approval);
    assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),other);
    unlinkSync(path);
    projectHook(options,preview.approval);
    projectHook(remove,projectHook(remove).approval);
    assert.equal(existsSync(path),false);
  }
});
