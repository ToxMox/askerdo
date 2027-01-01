// Read the deployment on disk. No T3 session, board, launch or repair.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { distribution, parseRelease, release } from './store.mjs';
import { installing, readReceipt } from './live.mjs';
import { watchedPins } from './support-release.mjs';
import { checkInstalledNative } from './native.mjs';
import { newerNightly } from '../ui/localVersion.ts';
import { hookHealth, hookLocations } from '../global-hooks.mjs';
import { finishSetup } from '../project-hooks.mjs';
import { launcherStatus } from '../setup-cli.mjs';
import { sandboxHome } from '../../../lib/node-helpers.mjs';
import { panelHome, programFiles } from '../../../lib/places.mjs';
import { packageCommand } from '../hook-node.mjs';
import { wordsFor } from '../system-words.mjs';

const its = wordsFor(process.platform);
const stat = path => lstatSync(path, { throwIfNoEntry: false });
function local(path) {
  if (!isAbsolute(path) || relative(path, realpathSync.native(path))) throw new Error('Invalid location');
  return path;
}
function json(path) {
  const info = stat(local(path));
  if (!info.isFile() || info.size > 65536) throw new Error('Invalid file');
  return JSON.parse(readFileSync(path, 'utf8'));
}

// The finish check runs only on a turn the user selects, so a PC without it lacks nothing.
function finishCheck(user, project, client) {
  if (user === 'current') return { says:' It checks only a turn you select.' };
  if (['absent','unverified'].includes(user) || project !== 'absent') return { says:'' };
  return { says:'', fix:(client.step ? client.step + ' Then preview ' : 'Preview ') +
    'node bin/askerdo.mjs hooks update codex-stop and review its trust separately.' };
}

export function t3Health(env, project) {
  const checks = [], problems = [];
  // A PC set up from the package repairs itself with the same file. A checkout names its own steps.
  const files = programFiles(env), packed = packageCommand(files) && 'Run the AskerDo for T3 package file again. It repairs this and keeps your settings.';
  const report = { scope: 'T3 installation', checks, problems, ok: true, expected: release };
  const place = files && panelHome(files);
  // With no frontend here, no version is expected and none can mismatch.
  const installed = Boolean(place && stat(place));
  if (!installed) report.expected = null;
  // The watched build identifies the panel version, not the running server's compatibility.
  try {
    report.expected = readReceipt(json(join(local(place), 'installed.json'))).release;
  } catch {}
  function check(key, says, fix, note = false, problem = says) {
    checks.push({ key, says, ok: !fix, ...(note && { note }) });
    if (fix) {
      // Said both ways: rows read says, and a list of problems reads problem.
      problems.push({ key, says, problem, fix });
      report.ok = false;
    }
  }
  try {
    const path = join(env.USERPROFILE || env.HOME, '.t3', 'userdata', 'server-runtime.json');
    if (!stat(path)) check('T3', 'No runtime record.' + (installed ? ' Expected ' + report.expected + '.' : ''), null, true);
    else {
      const { serverVersion } = json(path);
      const runtime = /^\d/.test(serverVersion) && parseRelease(serverVersion);
      if (!runtime) throw new Error('Unknown T3 version');
      report.runtime = runtime.release;
      report.channel = runtime.channel;
      const expected = report.expected;
      const wanted = expected && parseRelease(expected).channel;
      if (!expected) check('T3', 'Last recorded ' + runtime.release + '. ' + (runtime.verified ? 'This checkout can build a frontend for it.' :
        'This checkout has no frontend build checked against it.'), null, true);
      else if (runtime.release === expected) check('T3', 'Last recorded ' + runtime.release + ', expected ' + expected + '.');
      else if (newerNightly(expected.slice(1),serverVersion))
        check('T3', 'Last recorded ' + runtime.release + '. Panel built for ' + expected +
          '. The AskerDo connector checks compatibility when a thread connects.', null, true);
      else if (runtime.channel !== wanted) check('T3', 'T3 runs ' + runtime.channel + ' ' + runtime.release +
        ' but the AskerDo frontend is built for ' + wanted + ' ' + expected + '.', runtime.verified
        ? 'Install the AskerDo build for ' + runtime.release + ', or use the stock frontend.'
        : 'No AskerDo build is verified for ' + runtime.release + '. Use the stock frontend until one is.');
      else check('T3', 'Last recorded ' + runtime.release + ', expected ' + expected + '.', runtime.verified
        ? 'Install the AskerDo build for ' + runtime.release + ', or use the stock frontend.'
        : 'Use the stock frontend until an AskerDo build matches this T3 version.');
    }
  } catch {
    check('T3', 'Cannot read the runtime version.', 'Open T3 with the default local profile and check again.');
  }
  // Setup writes the launcher and hooks to a sandbox home when one is set.
  const sandbox = sandboxHome(env);
  const home = sandbox ? sandbox.home : env.USERPROFILE || env.HOME;
  if (home) {
    report.launcher = launcherStatus(home, env);
    if (report.launcher === 'stale') check('CLI', 'The shared launcher points to an AskerDo copy that is gone or was left by a removed plugin.',
      packed || 'Run node bin/askerdo.mjs setup --install from this checkout.');
    else check('CLI', report.launcher === 'current' ? 'The shared launcher points to this checkout.' :
      report.launcher === 'absent' ? 'Shared launcher absent. Preview setup with node bin/askerdo.mjs setup from this checkout.' :
      'Shared launcher different or unreadable. Use node bin/askerdo.mjs from this checkout.', null, report.launcher !== 'current');
    try {
      const locations = hookLocations(home,sandbox ? {} : env);
      const {user,local} = hookHealth(locations,project);
      report.hooks = local;
      report.userHooks = user;
      check('Claude user plugin', user.claude === 'user-plugin' ? 'Enabled at user scope. No second registration needed.' :
        'User plugin status: ' + user.claude + '.', user.claude === 'check-duplicate' &&
        'Inspect the existing Claude plugin and settings registrations before making changes.', user.claude !== 'user-plugin');
      for (const [provider,name] of [['codex','Codex'],['codex-stop','Optional Codex finish'],['antigravity','Antigravity'],['antigravity-t3','T3 Antigravity'],
          ['codex-start','Codex thread start'],['codex-prompt','Codex rules'],['codex-compact','Codex rules after a compaction'],['antigravity-start','T3 Antigravity thread start']]) {
        const global = user[provider], legacy = local[provider === 'antigravity-t3' ? 'antigravity' : provider] ?? 'absent';
        const status = global === 'absent' ? legacy : global;
        const key = name + ' hooks';
        const finish = provider === 'codex-stop' && finishCheck(global,legacy,finishSetup(locations.reviewDirectory));
        const summary = 'User: ' + global + '. Project: ' + legacy + '.' +
          (finish ? finish.says : '') +
          (provider === 'antigravity-t3' && global === 'current' ? ' Use another system model for background text.' : '');
        if (global !== 'absent' && legacy !== 'absent')
          check(key,summary,'Check for duplicate delivery. Verify the user hook before retiring the project copy.',false,
            name + ': AskerDo\'s hook is there twice, for you and in this project.');
        else if (status === 'absent') check(key,summary,null,true);
        else if (status === 'current') check(key,summary + ' Provider trust and delivery require separate checks.');
        else check(key,summary,finish.fix ?? (packed || 'Run askerdo t3 setup, review the change, then repeat it with the approval it prints.'),false,
          name + ': ' + (status === 'outdated' ? 'AskerDo\'s hook is out of date.' : status === 'damaged' ? 'AskerDo\'s hook is incomplete.' : 'AskerDo cannot tell whether its hook is right.'));
      }
    } catch {
      check('Provider hooks','Could not verify hook locations.','Check the selected provider directories.');
    }
  }
  // The panel keeps what this finds for a while, so an installation that still runs is no fault.
  const lock = () => {
    const path = join(root, '.installing');
    if (!stat(path)) return null;
    try { return installing(path) ? 'running' : 'interrupted'; } catch { return 'interrupted'; }
  };
  let root;
  if (!installed) {
    check('Frontend', place ? 'AskerDo for T3 is not installed on this ' + its.pc + '.' : 'No local application folder to check. The watched frontend is for Windows and Mac only.',
      place ? packed || 'Run the AskerDo for T3 package file (docs/t3/install.md), or build it from this checkout with docs/t3/packaging.md. Then check again.' : 'Run this check on the PC that runs T3.');
    return report;
  }
  try {
    root = local(place);
    const receipt = readReceipt(json(join(root, 'installed.json')));
    const target = local(join(root, receipt.folder));
    if (distribution(target, undefined, undefined, null, receipt.release) !== receipt.digest)
      throw new Error('Installation mismatch');
    report.selected = receipt.selected;
    report.release = receipt.release;
    check('Frontend', 'Watched files match the install receipt for ' + report.selected + ' (' + receipt.release + ').');
    report.pins = watchedPins(target);
    // A killed installer leaves its lock, which refuses every later install.
    const state = lock();
    if (state === 'running') check('Installer', 'An installation is running.', null, true);
    else if (state) check('Installer', 'An installation was interrupted. The watched files match their receipt.', packed || 'Remove the leftover .installing folder in ' + root + '.');
  } catch {
    const state = root && !report.selected && lock();
    if (state === 'running') check('Frontend', 'An installation is running.', null, true);
    else if (state) check('Frontend', 'An installation was interrupted.', packed || 'Remove the leftover .installing folder and restore the matching saved frontend.');
    else check(report.selected ? 'AskerDo connector' : 'Frontend', report.selected
      ? 'Cannot tell which AskerDo connector this panel needs.' : 'Watched folder incomplete or different from its receipt.',
    packed || 'Check the selected development folder and restore the matching saved frontend if needed.');
    return report;
  }
  for (const [kind, pin] of Object.entries(report.pins)) {
    try {
      const store = join(root, 'native');
      if (kind === 'finish' && !stat(join(store, pin)))
        check(kind, 'The optional finish check is not installed. Expected ' + pin + '.', null, true);
      else {
        checkInstalledNative(store, kind, pin);
        check(kind, 'The AskerDo connector matches the panel and its local receipt. ' + pin);
      }
    } catch {
      check(kind, 'The AskerDo connector is missing or does not match ' + pin + '.',
        packed || 'Restore the reviewed ' + kind + ' part of the AskerDo connector for this panel.');
    }
  }
  return report;
}
