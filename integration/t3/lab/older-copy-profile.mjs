// Runs a real package on a scratch profile shaped like a PC that already has AskerDo: an older panel T3
// already trusts, a clone from before T3 chats that owns the command, the Claude plugin and the local
// server, Codex from npm, and Antigravity never opened. T3 and the providers are never started, except
// the Codex program for its trust. Each step's words are printed.
// Usage: older-copy-profile.mjs <package.cmd> <older panel folder> <npm folder with Codex> <old commit> <new branch>
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startBoard } from '../../../lib/board-call.mjs';
import { findCodex } from '../codex-program.mjs';
import { call, codexHooks, finish, json, linked, profile, put, step, withCopy, work } from './scratch-pc.mjs';

const [packed, panel, npm] = process.argv.slice(2, 5).map(file => resolve(file)), [before, after] = process.argv.slice(5);
const repository = resolve(import.meta.dirname, '../../..'), TELLS = 'feature/t3-integration';

const pc = profile('older'), { cmd, home, local, env } = pc;
const title = text => console.log('\n===== ' + text);
const show = async (name, file, args, code) => { title(name); const from = Date.now(), said = await pc.run(file, args, code); console.log(said.trim() + '\n(' + Math.round((Date.now() - from) / 1000) + ' s)'); return said; };
const hooks = join(pc.at.codex, 'hooks.json'), antigravity = join(pc.at['antigravity-t3'], 'hooks.json');
let own, git, askerdo, claudeStart, bytes;

// Every place the setup resolves on this profile, asked of the code itself before anything runs.
async function placesInside() {
  const ask = `const { places } = await import('./integration/t3/install/check.mjs'), { place } = await import('./integration/t3/pc-setup.mjs');
    const { setupLocations } = await import('./integration/t3/global-hooks.mjs'), { storeRoot, dataDir } = await import('./lib/node-helpers.mjs');
    const { isLiveRoot } = await import('./lib/board-ensure.mjs'), os = await import('node:os');
    const at = places({ home: setupLocations().home, local: process.env.LOCALAPPDATA }), where = place(process.env, at.home), { systemNode, ...own } = at;
    console.log(JSON.stringify({ live: isLiveRoot(storeRoot(), os.homedir), paths: [...Object.values(own), storeRoot(), dataDir(), where.route, ...Object.values(where.locations)] }));`;
  const got = JSON.parse(await call(process.execPath, ['--input-type=module', '-e', ask], repository, env));
  const outside = got.paths.filter(path => typeof path !== 'string' || !resolve(path).toLowerCase().startsWith(work.toLowerCase() + '\\'));
  assert.deepEqual([got.live, outside], [false, []]);
  step(got.paths.length + ' places the setup can write are all inside ' + work + ', and its store is not the live one, so no scheduled task');
}

async function build(board) {
  rmSync(join(local, 'Programs/OpenAI'), { recursive: true });
  linked(npm, join(home, 'AppData/Roaming/npm'));
  put(join(local, 'OpenAI/Codex/bin/0123456789abcdef/codex.exe'), 'the Codex app\'s own copy');
  rmSync(join(home, '.gemini'), { recursive: true });
  // Codex there has settings and no hooks file.
  rmSync(hooks);
  rmSync(join(home, '.t3'), { recursive: true });
  put(join(local, 'agy/bin/agy.exe'), 'Antigravity');
  own = await withCopy(pc, { panel, branch: 'dev', before, to: TELLS, after, board, device: 'older-pc' });
  ({ git, askerdo, claudeStart, bytes } = own);
  step('the profile stands: panel ' + receipt().release + ', a copy at ' + await git('log', '-1', '--format=%h') + ' on ' + await git('branch', '--show-current') + ' that owns the command, the plugin and the server');
}

const problems = async () => { const said = await pc.run(cmd, 'check --json').catch(error => error.message.slice(error.message.indexOf('{'))); return JSON.parse(said); };
const receipt = () => json(join(local, 'AskerDo-T3-Development/installed.json'));

async function rehearse() {
  const first = receipt(), saved = bytes();
  const same = () => assert.deepEqual(bytes(), saved, 'the command or the plugin files changed');
  await show('Package: check', packed, 'check');
  assert.ok(receipt().selected === first.selected && !existsSync(join(home, '.askerdo')));
  title('Update the old copy');
  const at = await git('rev-parse', 'HEAD');
  console.log(await git('status', '--short', '--branch'));
  console.log(await git('fetch', 'origin'));
  console.log(await git('switch', TELLS));
  console.log((await askerdo('board', '--restart')).replace(/https?:\S+/g, '<address>'));
  console.log(await claudeStart());
  same();
  assert.equal(await git('rev-parse', 'dev'), at);
  await show('Package: check, copy updated', packed, 'check');
  await show('Package: install, answer y', packed, '--yes');
  same();
  assert.equal(receipt().folder, first.folder);
  assert.ok(existsSync(hooks) && existsSync(antigravity), 'a provider that never ran in T3 is set up too');
  const trusted = async () => codexHooks(pc, findCodex({ home, env, codexHome: pc.at.codex }).path);
  // One for a finished step, one for a new thread, and the rules with each message and after a compaction.
  const all = ['postToolUse trusted', 'sessionStart trusted', 'sessionStart trusted', 'userPromptSubmit trusted'];
  assert.deepEqual(await trusted(), all);
  await show('Installed: check', cmd, 'check');
  await show('Installed: setup', cmd, 'setup --yes');
  assert.deepEqual((await problems()).problems, []);

  await show('Go back', cmd, 'go-back --yes');
  assert.equal(receipt().selected, first.selected);
  same();
  await show('Installed: check after going back', cmd, 'check');
  await show('Package: install again', packed, '--yes');
  assert.notEqual(receipt().selected, first.selected);
  assert.deepEqual((await problems()).problems, []);
  assert.deepEqual(await trusted(), all);
  await show('Go back before removing', cmd, 'go-back --yes');
  // The user's own edit after the install stays, and what the real Codex wrote for AskerDo goes.
  const config = join(pc.at.codex, 'config.toml'), mine = '\n[mine]\nkept = true\n';
  put(config, readFileSync(config, 'utf8') + mine);
  await show('Remove', cmd, 'remove --yes');
  same();
  assert.equal(receipt().selected, first.selected);
  assert.ok(!existsSync(join(local, 'AskerDo-T3')));
  // Codex writes the whole file with plain line ends.
  const plain = text => text.replaceAll('\r\n', '\n'), left = plain(readFileSync(config, 'utf8'));
  assert.ok(left.startsWith(plain(pc.files[config])) && left.endsWith(mine) && !/hooks\.state|mcp_servers\.askerdo/.test(left), left);
  assert.ok(!existsSync(hooks) && !existsSync(join(home, '.gemini')) && !existsSync(join(home, '.t3/userdata/providers')) && pc.server());

  title('Put the old copy back');
  console.log(await git('switch', 'dev'));
  console.log((await askerdo('board', '--restart')).replace(/https?:\S+/g, '<address>'));
  same();
  assert.equal(await git('rev-parse', 'HEAD'), at);
}

const board = await startBoard({ device: 'lab' });
let failed = false;
try { await placesInside(); await build(board); await rehearse(); }
catch (error) { failed = true; console.error(error); process.exitCode = 1; }
finally {
  try { own?.stopServer(); } catch { /* ended already */ }
  await board.close();
  finish(failed);
}
