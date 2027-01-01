// A press on Update in the panel (docs/t3/install.md, "A new AskerDo version") on a scratch profile: a real package, a real
// signed release and a server here in GitHub's place. The claude program is a stand-in, and T3 is never started.
//   new-version-profile.mjs <package of an earlier AskerDo .cmd> <file of a later release .exe> [--unsigned]
// --unsigned is for a later file that no maker signed yet: this scratch install alone then takes it without a signature.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { PANEL } from '../../../lib/t3-thread.mjs';
import { t3Dir } from '../../../lib/t3-posts.mjs';
import { finish, json, profile, put, step } from './scratch-pc.mjs';

const unsigned = process.argv.includes('--unsigned'), [installed, release] = process.argv.slice(2).filter(one => one !== '--unsigned').map(file => resolve(file)), name = basename(release), version = /-(\d+\.\d+\.\d+)-/.exec(name)[1];
const whole = readFileSync(release), changed = Buffer.from(whole);
changed[changed.length >> 1] ^= 1;
let serves = 'cut', asked = [];
const files = createServer((request, answer) => {
  asked.push([request.url, request.headers['user-agent']]);
  const bytes = serves === 'changed' ? changed : whole;
  if (request.url === '/latest') return answer.end(JSON.stringify({ tag_name: 'v' + version, body: '## What is new\n\n- **One** thing\n- Another\n',
    assets: [{ name, size: bytes.length, digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), browser_download_url: 'http://127.0.0.1:' + files.address().port + '/' + name }] }));
  if (request.url !== '/' + name) return answer.writeHead(404).end();
  answer.writeHead(200, { 'content-length': bytes.length });
  if (serves === 'cut') answer.write(bytes.subarray(0, 40e6), () => request.socket.destroy());
  else answer.end(bytes);
});

async function pressed() {
  await new Promise(done => files.listen(0, '127.0.0.1', done));
  const pc = profile('new-version'), base = join(pc.local, 'AskerDo-T3'), { home, env, root } = pc;
  Object.assign(env, { ASKERDO_RELEASES: 'http://127.0.0.1:' + files.address().port, ASKERDO_SCHTASKS: join(home, 'none/schtasks.exe') });
  put(join(home, '.t3/userdata/environment-id'), 'lab');
  await pc.run(installed, '--yes');
  const first = json(join(pc.local, 'AskerDo-T3-Development/installed.json')).selected, now = () => json(join(base, 'state.json')).current.version;
  // As the window asks it, whichever thread is open: with none.
  const panel = async (op, body) => {
    const { port, key } = json(join(t3Dir(root), 'panel.json'));
    const answer = await fetch('http://127.0.0.1:' + port + '/t3/' + op, { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Origin: 't3code://app' }, body: JSON.stringify({ v: PANEL, ...body }) });
    const { ok, result, error } = await answer.json();
    assert.ok(ok, error);
    return result.release;
  };
  const until = async (state, limit = 120) => {
    const steps = new Set();
    for (let i = 0; i < limit * 5; i++) {
      const said = await panel('build').catch(() => ({ state: 'no answer' }));
      if (said?.step) steps.add(said.step);
      if (said?.state === state) return { ...said, steps: [...steps].join(', ') };
      await wait(200);
    }
    assert.fail('never ' + state + ': ' + JSON.stringify(await panel('build').catch(error => error.message)) + '\n' + readFileSync(join(base, 'update.log'), 'utf8'));
  };
  const fails = async why => {
    assert.equal((await panel('update', { version })).state, 'working');
    const said = await until('failed');
    assert.deepEqual([json(join(pc.local, 'AskerDo-T3-Development/installed.json')).selected, now() === version], [first, false]);
    step(why + ' (' + said.steps + '): ' + said.says);
    return said.says;
  };

  const found = await until('available', 60);
  assert.deepEqual([found.version, found.notes], [version, ['One thing', 'Another']]);
  assert.ok(!existsSync(join(base, 'release')) && asked.every(([url, who]) => url !== '/' + name && who === 'AskerDo'));
  step('the panel says ' + version + ' is out, and nothing was downloaded: ' + JSON.stringify(found));
  await fails('a download that is cut');
  serves = 'changed';
  await fails('a changed file with the checksum its page promises');
  assert.ok(!existsSync(join(base, 'release')));
  if (unsigned) {
    const newest = join(base, 'versions', pc.version(), 'integration/t3/install/newest.mjs'), was = readFileSync(newest, 'utf8');
    writeFileSync(newest, was.replace(/(export const sameMaker = .*?=> \{)/, '$1 return true;'));
    assert.notEqual(readFileSync(newest, 'utf8'), was);
  }

  // AskerDo's plugin for Claude is here too. Its stand-in for claude puts the later version in.
  serves = 'whole';
  const plugins = join(home, '.claude/plugins'), copy = join(plugins, 'cache/askerdo/askerdo', version), registry = join(plugins, 'installed_plugins.json');
  const entry = (at, installPath) => JSON.stringify({ version: 2, plugins: { 'askerdo@askerdo': [{ scope: 'user', installPath, version: at }] } });
  put(join(home, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'askerdo@askerdo': true } }));
  put(join(plugins, 'known_marketplaces.json'), JSON.stringify({ askerdo: { source: { source: 'github', repo: 'ToxMox/askerdo' }, installLocation: join(plugins, 'marketplaces/askerdo') } }));
  put(registry, entry('0.1.0', join(plugins, 'cache/askerdo/askerdo/0.1.0')));
  assert.match(await fails('the plugin comes first, and claude is not here'), /claude/);
  cpSync(join(base, 'versions', pc.version()), copy, { recursive: true });
  put(join(copy, '.claude-plugin/plugin.json'), JSON.stringify({ ...json(join(copy, '.claude-plugin/plugin.json')), version }));
  put(join(home, 'claude.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync(" + JSON.stringify(join(home, 'asked')) + ', process.argv.slice(2).join(" ")); writeFileSync(' + JSON.stringify(registry) + ', ' + JSON.stringify(entry(version, copy)) + ');');
  put(join(home, '.local/bin/claude.cmd'), '@"' + join(base, 'node/node.exe') + '" "' + join(home, 'claude.mjs') + '" %*\r\n');

  const from = Date.now(), before = asked.filter(([url]) => url === '/' + name).length;
  await panel('update', { version });
  assert.equal((await panel('update', { version })).state, 'working');
  // The update outlives the local server that took the press.
  process.kill(pc.server().pid);
  const steps = new Set();
  while (existsSync(join(base, 'update.json'))) {
    const said = (() => { try { return json(join(base, 'update.json')); } catch { return {}; } })();
    if (said.step) steps.add(said.step);
    assert.ok(said.state !== 'failed' && Date.now() - from < 600000, JSON.stringify(said) + readFileSync(join(base, 'update.log'), 'utf8'));
    await wait(200);
  }
  assert.equal(now(), version);
  assert.equal(readFileSync(join(home, 'asked'), 'utf8'), 'plugin update askerdo@askerdo');
  assert.ok(!existsSync(join(base, 'release')));
  assert.ok(asked.filter(([url]) => url === '/' + name).length <= before + 1);
  assert.notEqual(json(join(pc.local, 'AskerDo-T3-Development/installed.json')).selected, first);
  // A plugin in a scratch home starts no server, so here the package's own does.
  assert.ok(pc.server().dir.includes(version), 'the local server runs from the new version');
  assert.match(readFileSync(join(base, 'update.log'), 'utf8'), /installed but not configured/, 'the plugin ran its first step');
  // The new version's own server says the rest: the newest T3 screens, where they follow, and then once that it is installed.
  const end = await until('installed', 600), later = await until('installed');
  assert.deepEqual([end.version, later.at], [version, end.at]);
  assert.deepEqual((await pc.check()).problems, []);
  step('tried again, ' + version + ' is in after ' + Math.round((Date.now() - from) / 1000) + ' s (' + [...steps].join(', ') + '), the plugin first, then: ' + (end.steps || 'nothing more') + ', and the notice says it is installed' + (end.says ? ': ' + end.says : ''));
}

let failed = false;
try { await pressed(); } catch (error) { failed = true; console.error(error); process.exitCode = 1; }
finally { files.closeAllConnections(); files.close(); finish(failed); }
