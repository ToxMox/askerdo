/* The scheduled task document, over the pure module. Nothing here
 * registers, runs or deletes a task and nothing here can: the module has no fs,
 * no child_process and no environment read. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TASK_DESCRIPTION, TASK_NAME, actionMatches, parseAction, taskXml } from '../lib/board-task.mjs';
import { dataDir, pluginRoot } from '../lib/node-helpers.mjs';
import { hostStart, hostedHere, notifyKeyEnv, prepareHost } from '../lib/board-host.mjs';
import { dailyBackup, moveCopy } from '../lib/board-backup.mjs';
import { tempDir } from './helpers/sandbox.mjs';
import { TRAY_EXE } from '../lib/tray.mjs';
import { dropBoardServer } from '../lib/board-ensure.mjs';
import { agentFile, agentNode, writeAgent } from '../lib/board-agent.mjs';

const SID = 'S-1-5-21-1111111111-2222222222-3333333333-1001';
const EXE = 'C:\\cache\\askerdo\\assets\\askerdo-tray.exe';
const ROOT = 'C:\\store\\askerdo';

const doc = (over = {}) => taskXml({ sid: SID, command: EXE, args: ['--serve', '--root', ROOT], ...over });

test('every setting the Intent names is in the XML', () => {
  const xml = doc();
  for (const [tag, value] of [
    ['MultipleInstancesPolicy', 'IgnoreNew'],
    ['ExecutionTimeLimit', 'PT0S'],
    ['Priority', '4'],
    ['StartWhenAvailable', 'true'],
    ['DisallowStartIfOnBatteries', 'false'],
    ['StopIfGoingOnBatteries', 'false'],
    ['RunOnlyIfNetworkAvailable', 'false'],
    ['AllowStartOnDemand', 'true'],
    ['LogonType', 'InteractiveToken'],
    ['RunLevel', 'LeastPrivilege'],
    ['Enabled', 'true'],
    ['Hidden', 'false'],
    ['RunOnlyIfIdle', 'false'],
    ['WakeToRun', 'false'],
    ['AllowHardTerminate', 'true'],
  ]) {
    assert.ok(xml.includes('<' + tag + '>' + value + '</' + tag + '>'), tag + ' is ' + value);
  }
  /* the logon trigger, carrying the SID it was handed and nothing else, and
     the principal carrying the same one */
  assert.match(xml, new RegExp('<LogonTrigger>\\s*<Enabled>true</Enabled>\\s*<UserId>' + SID + '</UserId>'));
  assert.match(xml, new RegExp('<Principal id="Author">\\s*<UserId>' + SID + '</UserId>'));
  /* the action, and the working directory that is written but never compared */
  assert.ok(xml.includes('<Command>' + EXE + '</Command>'));
  assert.ok(xml.includes('<WorkingDirectory>C:\\</WorkingDirectory>'));
  /* the undo rides in the description a person reads in the UI */
  assert.ok(TASK_DESCRIPTION.includes('schtasks /delete /tn'));
  assert.ok(TASK_DESCRIPTION.includes(TASK_NAME));
  /* and the document is well formed enough to round trip through parseAction */
  assert.deepEqual(parseAction(xml), { command: EXE, args: ['--serve', '--root', ROOT] });
});

test('the compare is case-insensitive on path form and difference-sensitive everywhere else', () => {
  const wanted = { command: EXE, args: ['--serve', '--root', ROOT] };
  const current = parseAction(doc());
  assert.equal(actionMatches(wanted, current), true);
  /* a path is case-insensitive on Windows, and a case-only difference is not a
     stale action: reading it as one would re-register at every session start */
  assert.equal(actionMatches(wanted, parseAction(taskXml({
    sid: SID, command: EXE.toUpperCase(), args: ['--SERVE', '--ROOT', ROOT.toUpperCase()],
  }))), true);
  /* a changed checkout, a changed root, a changed flag, a dropped flag */
  const stale = (over) => actionMatches(wanted, parseAction(taskXml({ sid: SID, command: EXE, ...over })));
  assert.equal(stale({ command: 'C:\\cache\\askerdo-0.5.27\\assets\\' + TRAY_EXE,
    args: ['--serve', '--root', ROOT] }), false, 'an older checkout is stale');
  assert.equal(stale({ args: ['--serve', '--root', 'C:\\other\\askerdo'] }), false, 'another root is stale');
  assert.equal(stale({ args: ['--open', '--root', ROOT] }), false, 'another flag is stale');
  assert.equal(stale({ args: ['--serve'] }), false, 'a dropped root is stale');
  assert.equal(stale({ args: ['--serve', '--root', ROOT, '--log', 'C:\\t.log'] }), false, 'an added flag is stale');
  /* a missing or unparseable read-back is stale, never current */
  assert.equal(actionMatches(wanted, null), false);
  assert.equal(actionMatches(wanted, parseAction('ERROR: cannot find the file')), false);
  /* the working directory is written and NOT compared: it is not what makes an
     action stale, and comparing it only adds a way to churn */
  assert.equal(actionMatches(wanted, parseAction(taskXml({
    sid: SID, command: EXE, args: wanted.args, workDir: 'D:\\somewhere else',
  }))), true);
  /* and neither is the trigger, whose UserId comes back normalized to
     DOMAIN\user while the principal's stays the SID (measured) */
  assert.equal(actionMatches(wanted, parseAction(doc({ sid: 'MACHINE\\user' }))), true);
});

/* the board this PC hosts runs from the plugin folder of the local server
   that starts it, and its database lives under the store root, which an update keeps */
test('the hosted board starts from the current plugin folder with its database outside it, never on a database moved away', async () => {
  const root = tempDir('askerdo-store-');
  /* board here after a move sets the moved database aside */
  mkdirSync(join(root, 'board-host'));
  for (const n of ['moved.json', 'askerdo.db']) writeFileSync(join(root, 'board-host', n), '{}');
  const host = await prepareHost(root);
  assert.ok(!existsSync(host.db) && !existsSync(join(root, 'board-host', 'moved.json')), 'a fresh database');
  assert.equal(readdirSync(join(root, 'board-host', 'moved')).length, 1);
  const s = hostStart(root);
  assert.equal(s.args[0], join(pluginRoot, 'server', 'cli.mjs'));
  const db = s.args[s.args.indexOf('--db') + 1];
  assert.ok(db.startsWith(root) && !db.startsWith(pluginRoot), db);
  assert.equal(s.args[s.args.indexOf('--port') + 1], String(host.port));
  assert.equal(s.args[s.args.indexOf('--host') + 1], '127.0.0.1');
  assert.equal(s.args[s.args.indexOf('--settings') + 1], join(dataDir(), 'config.json'), 'the boardBackups setting reaches the running board');
  /* the port is kept once chosen */
  assert.equal((await prepareHost(root)).port, host.port);
  /* the unlocking key is made once, outside the folder the board's data is in, and kept */
  const key = notifyKeyEnv(root).ASKERDO_NOTIFY_KEY_FILE;
  const made = readFileSync(key, 'utf8');
  assert.equal(Buffer.from(made.trim(), 'base64').length, 32);
  assert.ok(!key.startsWith(host.dir), key);
  assert.equal(readFileSync(notifyKeyEnv(root).ASKERDO_NOTIFY_KEY_FILE, 'utf8'), made);
  /* it answers 127.0.0.1 alone, so join-code and the tray's Add a PC refuse for it */
  assert.ok(hostedHere(root, host.url) && hostedHere(root, 'http://localhost:' + host.port + '/'));
  assert.ok(!hostedHere(root, 'http://nas:' + host.port) && !hostedHere(tempDir('askerdo-store-'), host.url));
});

/* the first session start of each day copies the hosted board, once;
   port 1 answers nothing, so the copy is made from the file as with the board down */
test('the hosted board gets one copy a day, at the first session start of that day', async () => {
  const root = tempDir('askerdo-store-');
  const dir = join(root, 'board-host');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ port: 1, db: join(dir, 'askerdo.db') }));
  const { openDb } = await import('../server/db.mjs');
  const { migrate } = await import('../server/migrate.mjs');
  const db = openDb(join(dir, 'askerdo.db'));
  migrate(db);
  db.close();
  const at = (d, h) => ({ now: new Date(2026, 10, d, h), log: () => {} });
  const runs = [await dailyBackup(root, at(3, 8)), await dailyBackup(root, at(3, 17)), await dailyBackup(root, at(4, 8))];
  assert.deepEqual(runs.map((r) => Boolean(r.made)), [true, false, true], JSON.stringify(runs));
  assert.equal(readdirSync(join(dir, 'backups')).filter((n) => n.endsWith('.db')).length, 2);
  /* a move's copy that day leaves the day's dated copy as it was */
  const dated = join(dir, 'backups', 'askerdo-2026-11-04.db');
  const was = statSync(dated).mtimeMs;
  const moved = await moveCopy(root, 'http://nas:17480', { now: new Date(2026, 10, 4, 9) });
  assert.ok(existsSync(moved.file) && moved.file !== dated && Number.isInteger(moved.seq));
  assert.equal(statSync(dated).mtimeMs, was);

  /* a Docker board configure set up here is backed up in its container the same way */
  const pc = tempDir('askerdo-store-');
  const calls = [];
  const logs = [];
  let answer = { code: 0, out: JSON.stringify({ file: '/backups/askerdo-2026-11-03.db' }), err: '' };
  const docker = async (args) => { calls.push(args); return answer; };
  const day = (d, h) => ({ cfg: { boardContainer: 'askerdo' }, now: new Date(2026, 10, d, h), log: (l) => logs.push(l), docker });
  assert.ok((await dailyBackup(pc, day(3, 8))).container.made);
  await dailyBackup(pc, day(3, 17));
  assert.equal(calls.length, 1, 'once a day');
  assert.deepEqual(calls[0].slice(0, 2), ['exec', 'askerdo']);
  assert.ok(calls[0].includes('backup'));
  answer = { code: 'ENOENT', out: '', err: 'spawn docker ENOENT' };
  const away = await dailyBackup(pc, day(4, 8));
  assert.ok(away.container.skipped && !away.container.failed, JSON.stringify(away));
  assert.equal(logs.length, 2, 'the skip is one log line');
  await dailyBackup(pc, day(4, 17));
  assert.equal(calls.length, 2, 'a skipped day is not tried again');
});

test('removing a copy deletes its own sign-in task and never the one another copy registered', { skip: process.platform !== 'win32' }, async (t) => {
  const home = tempDir('askerdo-store-', t), root = join(home, '.claude', 'askerdo'), mine = join(home, 'package');
  mkdirSync(root, { recursive: true });
  const drop = async (command, task) => {
    const asked = [], told = [];
    const run = (args) => { asked.push(args[0]); return { code: 0, stdout: doc({ command }), stderr: '' }; };
    const r = await dropBoardServer(root, (path) => path.startsWith(mine), { task, run, home: () => home, account: () => home, unregister: (exe) => told.push(exe) });
    return { removed: r.task, asked, told };
  };
  const own = join(mine, TRAY_EXE);
  assert.deepEqual(await drop(own, true), { removed: true, asked: ['/query', '/delete'], told: [own] });
  assert.deepEqual(await drop(EXE, true), { removed: false, asked: ['/query'], told: [] });
  assert.deepEqual(await drop(own, false), { removed: false, asked: [], told: [] });
});

test('on a Mac, removing a copy unloads and deletes its own login item and never another copy\'s', async (t) => {
  const home = tempDir('askerdo-store-', t), root = join(home, '.claude', 'askerdo');
  mkdirSync(root, { recursive: true });
  assert.ok(writeAgent(root, { home, node: process.execPath }).changed);
  let up = true;
  const asked = [];
  const launchctl = ([verb, target]) => {
    asked.push(verb + ' ' + target);
    if (verb === 'bootout') up = false;
    return { code: up ? 0 : 113, stdout: '', stderr: '' };
  };
  const drop = (mine) => dropBoardServer(root, mine, { task: true, platform: 'darwin', launchctl, uid: () => 501, home: () => home, account: () => home });
  assert.equal((await drop(() => false)).task, false);
  assert.ok(existsSync(agentFile(home)) && !asked.length);
  assert.equal((await drop((dir) => join(dir) === join(pluginRoot))).task, true);
  assert.ok(!existsSync(agentFile(home)) && asked.includes('bootout gui/501/com.toxmox.askerdo.board'));
});

test('a login item runs Homebrew\'s Node by the link an upgrade keeps', (t) => {
  const at = '/opt/homebrew/Cellar/node/26.1.0/bin/node';
  const brew = tempDir('askerdo-store-', t).split('\\').join('/');
  mkdirSync(join(brew, 'Cellar/node/26.1.0/bin'), { recursive: true });
  const own = brew + '/Cellar/node/26.1.0/bin/node';
  writeFileSync(own, '');
  const real = (p) => { if ([at, own, brew + '/opt/node/bin/node'].includes(p)) return own; throw new Error('ENOENT'); };
  assert.equal(agentNode({ exe: at, path: '', real }), brew + '/opt/node/bin/node');
  /* another runtime's own program is never the server's Node */
  assert.equal(agentNode({ exe: '/Applications/T3 Code.app/T3', path: '/usr/bin:' + '/opt/homebrew/bin', real: (p) => (p === '/opt/homebrew/bin/node' ? own : real(p)) }), brew + '/opt/node/bin/node');
});
