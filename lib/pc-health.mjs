/* what is wrong with AskerDo on this PC, in one pass: the store, the config and
   board join, the board, this PC's local server and tray, and a copy an update replaced.
   Never throws; each check is bounded by a short wait, and each problem carries its fix. */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { boardHealth, boardRequest, boardToken, boardUrl, deviceName } from './board-call.mjs';
import { agentFault } from './board-agent.mjs';
import { accountHome, boardIdentity, isLiveRoot, probe } from './board-ensure.mjs';
import { aimRef } from './branch-aim.mjs';
import { hostedHere } from './board-host.mjs';
import { checkoutCli, claudeCarries, deadLauncher, sharedCli } from './launcher.mjs';
import { MOVED_FILE, boardNeeds, dataDir, envSeam, loadConfig, oldDirEdits, pcDir, pluginRoot, pluginVersion, replacedCopy, sandboxHome, settingsFault, shippedCommits, storeRoot } from './node-helpers.mjs';
import { commitWords, versionWords } from './mod-core.mjs';
import { CARRIER_FILE } from './mod-scripts.mjs';
import { pluginUpdates } from './plugin-updates.mjs';
import { trayExePath } from './tray.mjs';
import { pausedDestinations } from './destinations.mjs';
import { keptBoard } from './board-notify.mjs';
import { keptBoardFile } from './notify-keys.mjs';
import { API, PROTOCOL, protocolWords } from '../server/paths.mjs';
import { wordsFor } from '../integration/t3/system-words.mjs';

const WAIT_MS = 2000;
const sys = wordsFor(process.platform);
const isHttp = (u) => /^https?:/i.test(String(u || ''));

/* The places a failure paused: the board's, as it last told this PC, or this PC's own while it sends by itself. */
function pausedPlaces(root, url) {
  if (!root) return [];
  const kept = url ? keptBoard(keptBoardFile(root), url) : null;
  return kept && kept.places ? kept.failing || [] : pausedDestinations(root);
}

/* 'ok', 'denied' (the board does not know this token) or 'unreachable' */
async function tokenCheck(url, token, timeoutMs) {
  try {
    await boardRequest('GET', API + '/timings', undefined, { url, token, timeoutMs });
    return 'ok';
  } catch (e) {
    return e && e.status === 401 ? 'denied' : e && e.status > 0 ? 'ok' : 'unreachable';
  }
}

const safe = (f, fallback) => { try { return f(); } catch { return fallback; } };

/* settings a plugin remove can still delete, or a save an older session made
   where this copy no longer reads; null when neither. `alone` is the fix with no Claude here. */
function settingsPlace(env, words = sys) {
  const data = dataDir(env);
  const pc = pcDir(env);
  if (data && pc && data !== pc) {
    return { says: 'this ' + words.pc + "'s settings are still in the plugin data folder " + data + ', which a plugin remove deletes', fix: 'start a new session: its start moves them to ' + pc + '; if this stays, read sync.log in ' + data,
      alone: 'copy everything in ' + data + ' into ' + pc + ', config.json last, then run askerdo status again' };
  }
  const e = oldDirEdits(env);
  if (e) return { says: 'a session on an older AskerDo saved ' + e.keys.join(', ') + ' in ' + e.from + ', where this copy does not read', fix: 'start a new session: its start takes them into ' + pc,
    alone: 'choose those settings again on this ' + words.pc + ', then delete ' + join(pc, MOVED_FILE) };
  return null;
}

/* the mod's mark of a session whose main prompt had no carrier section, or null */
function promptMark(env) {
  const dir = dataDir(env);
  if (!dir) return null;
  try {
    const m = JSON.parse(readFileSync(join(dir, CARRIER_FILE), 'utf8'));
    return m && typeof m === 'object' ? m : null;
  } catch { return null; }
}

const seenIn = (m) => [m.session ? 'session ' + m.session : '', stampOf(m.at)].filter(Boolean).join(', ');

/* the mod's mark that its prompt hooks did not run, as status and the doctor say it */
export function promptOffWords(m, words = sys) {
  const seen = seenIn(m);
  return "AskerDo's prompt hooks do not run on this " + words.pc + (seen ? ' (first seen in ' + seen + ')' : '')
    + ": where an organization manages Claude Code (managed settings, or a Team or Enterprise login), Claude Code's built-in guard keeps a user-installed mod's prompt hooks from running."
    + ' AskerDo\'s rules and sections ride each session\'s prompts as notes instead of its system prompt; the band, the pane, the askerdo CLI and the output style work as usual.'
    + ' Only an administrator can change it, by installing AskerDo as the organization\'s own plugin in managed settings.';
}

/* the words when this PC's mark says the prompt hooks are off, else '' */
export function promptOffNote(env = process.env) {
  const m = promptMark(env);
  return m && m.off ? promptOffWords(m) : '';
}

const FETCH_MS = 3000;

/* Resolves on the fetch's exit or the wait, whichever first: a credential helper or a
   remote helper left running must never hold status. */
function fetchBounded(dir, ms) {
  return new Promise((done) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
    if (!env.GIT_SSH_COMMAND) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
    let child;
    try {
      child = spawn('git', ['-C', dir, 'fetch', '--quiet', '--no-tags', '--no-recurse-submodules'], { stdio: 'ignore', windowsHide: true, env });
    } catch { done(false); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch {} done(false); }, ms);
    timer.unref();
    child.on('error', () => { clearTimeout(timer); done(false); });
    child.on('exit', (code) => { clearTimeout(timer); done(code === 0); });
  });
}

/* how far a git checkout install lags its remote branch (lib/branch-aim.mjs) after a
   short fetch, or null: a released install (no .git), no remote branch, or none behind.
   A failed fetch still reports the lag the last fetch learned, marked stale. */
export async function checkoutBehind(dir = pluginRoot, { ms = FETCH_MS } = {}) {
  if (!dir || !existsSync(join(dir, '.git'))) return null;
  const git = (args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, timeout: 2000 });
  const head = git(['symbolic-ref', '-q', 'HEAD']);
  if (head.status !== 0 || !git(['remote']).stdout.trim()) return null;
  const fetched = await fetchBounded(dir, ms);
  const aim = aimRef(dir);
  if (!aim) return null;
  const [ahead, behind] = git(['rev-list', '--left-right', '--count', 'HEAD...' + aim.ref]).stdout.trim().split(/\s+/).map(Number);
  return behind > 0 ? { behind, ahead: ahead || 0, upstream: aim.ref, remote: aim.remote, branch: aim.branch, dir, stale: !fetched } : null;
}

/* The newest dated copy of the board this PC hosts, or null. */
async function newestCopy(root, config) {
  const { listCopies } = await import('./board-backup.mjs');
  return (await listCopies(root, config)).find((c) => c.kind === 'dated') || null;
}

const stampOf = (ms) => {
  const d = new Date(Number(ms));
  const p = (n) => String(n).padStart(2, '0');
  return Number.isNaN(d.getTime()) ? '' : d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
};

/* Real seams by default; a test hands in fakes. Returns { ok, checks, problems }, each
   check { key, ok, says } and each problem { key, says, fix, command?, copy? }, `command` being
   the askerdo verb that fixes it here, `copy` a command to run elsewhere. */
export async function pcHealth({
  env = process.env, platform = process.platform, timeoutMs = WAIT_MS,
  root = safe(() => storeRoot(undefined, env), ''), config = safe(() => loadConfig(env), null),
  saved = safe(() => settingsFault(env), null),
  version = safe(() => envSeam('BOARD_VERSION', env) || pluginVersion(), ''), replaced = replacedCopy(),
  device = deviceName(hostname()), health = boardHealth, token = tokenCheck, ping = probe,
  identity = boardIdentity, exists = existsSync, trayExe = () => trayExePath(platform), place = () => settingsPlace(env, wordsFor(platform)), updates = () => pluginUpdates({ env }),
  carrier = () => promptMark(env), shipped = () => shippedCommits(), needs = () => boardNeeds(), checkout = () => checkoutBehind(),
  paused = (url) => pausedPlaces(root, url), claude = () => claudeCarries(env), dead = (file) => deadLauncher(file, env),
  hosted = (url) => hostedHere(root, url), backup = () => newestCopy(root, config), checkBackup = false,
  login = () => (isLiveRoot(root, homedir, accountHome) ? agentFault(accountHome()) : null),
} = {}) {
  /* the fetch runs beside the board checks */
  const lag = Promise.resolve().then(checkout).catch(() => null);
  const checks = [];
  const problems = [];
  const words = wordsFor(platform);
  const here = 'this ' + words.pc;
  /* without Claude no session start repairs this PC and no askerdo command is on the path */
  const alone = !safe(claude, true);
  const cli = checkoutCli;
  const pass = (key, says) => checks.push({ key, ok: true, says });
  /* side: 'pc' when a board problem's fix is on this PC, so the status row names that */
  const fail = (key, says, fix, command, copy, side) => {
    if (alone) fix = fix.replace(/\brun askerdo /g, () => 'run ' + cli + ' ');
    checks.push({ key, ok: false, says });
    problems.push({ key, says, fix, ...(command ? { command } : {}), ...(copy ? { copy } : {}), ...(side ? { side } : {}) });
  };
  const onward = alone ? 'run askerdo status again' : 'start a new session';
  /* last, since nothing here fixes it: the mod's blocks reach a recorded prompt only at its start */
  const done = async () => {
    const b = await lag;
    if (b) {
      /* a dev checkout updates through live-update, which stops this PC's server and tray first;
         it moves the main checkout, never a linked worktree (its .git is a file) */
      const live = existsSync(join(b.dir, 'scripts', 'live-update.mjs')) && safe(() => statSync(join(b.dir, '.git')).isDirectory(), false);
      const step = live ? 'node "' + join(b.dir, 'scripts', 'live-update.mjs') + '"' : 'git -C "' + b.dir + '" pull --ff-only ' + b.remote + ' ' + b.branch;
      const says = 'this AskerDo copy is a git checkout ' + b.behind + ' commit' + (b.behind === 1 ? '' : 's') + ' behind ' + b.upstream
        + (b.ahead ? ' and ' + b.ahead + ' ahead of it' : '') + (b.stale ? ' (as the last fetch knew: the fetch just now did not finish)' : '');
      if (b.ahead) fail('checkout', says, 'its own commits stop a fast-forward: merge ' + b.upstream + ' into ' + b.dir + ' by hand, then ' + onward);
      else fail('checkout', says, 'run ' + step + ', then ' + onward, '', step);
    }
    /* a mark left by a Claude that is gone says nothing about this PC now */
    const m = alone ? null : safe(carrier, null);
    /* no fix is the user's, so a note, not a problem the band keeps drawing */
    if (m && m.off) checks.push({ key: 'prompt', ok: true, note: true, says: promptOffWords(m, words) });
    else if (m) {
      const seen = [m.session ? 'session ' + m.session : '', stampOf(m.at)].filter(Boolean).join(', ');
      fail('prompt', "the engine's prompt has no context_management section" + (seen ? ' (first seen in ' + seen + ')' : '') + ', so rule changes reach open sessions only at their next start',
        'start a new session to pick up a rule change; this clears once a session\'s prompt carries the section again (an AskerDo update that follows the engine)');
    }
    return { ok: !problems.length, checks, problems };
  };

  /* first: an old copy explains every other line it would print */
  if (replaced && alone) fail('copy', 'this command runs AskerDo ' + (version || 'of an unknown version') + ' from a copy Claude Code replaced or removed',
    'run node bin/askerdo.mjs setup --install from an AskerDo checkout, which repoints the launcher');
  else if (replaced) fail('copy', 'this session runs AskerDo ' + (version || 'of an unknown version') + ', a copy a plugin update replaced', 'start a new session, which runs the installed version');
  else pass('copy', 'AskerDo ' + (version || 'of an unknown version') + ' is the installed copy');

  const url = safe(() => boardUrl(env), '');
  const broken = saved && ['damaged', 'unreadable'].includes(saved.fault) ? saved : null;
  /* an array or a wrong board field still merges into the defaults, which are not this PC's choices */
  if (broken) config = null;
  /* a PC on neither a board nor the hub queue keeps no store, and a session start makes none before setup */
  const usesStore = config ? config.queue === 'hub' || !!url : !!url;
  let gone = usesStore && root ? safe(() => dead(join(root, 'cli.mjs')), null) : null;
  /* a launcher running a copy that is still there is the copy problem above */
  if (replaced && gone && exists(gone)) gone = null;
  const relaunch = (words) => (alone ? 'run ' + cli + ' setup --install' : words);
  if (!usesStore) pass('store', broken ? 'not checked until the saved settings can be read' : config ? 'not used (queue ' + config.queue + ')' : 'not made until AskerDo is set up on ' + here);
  else if (!root || !exists(root)) fail('store', 'the AskerDo store folder ' + (root || '(none)') + ' does not exist', relaunch('start a new session: its start makes the store and its launcher'));
  else if (!exists(join(root, 'cli.mjs'))) fail('store', 'the store folder ' + root + ' has no launcher (cli.mjs)', relaunch('start a new session: its start writes the launcher'));
  else if (gone) fail('store', 'the launcher in ' + root + ' points at an AskerDo copy that ' + (exists(gone) ? 'a removed plugin left behind' : 'is gone') + ' (' + gone + ')', relaunch('start a new session: its start writes the launcher'));
  else pass('store', 'the store is at ' + root);

  const mint = sharedCli + ' join-code';
  /* the settings hold no board name, and a code for the wrong one adds a device or replaces another PC's */
  const joinCode = mint + ' --device <board name>';
  const whichName = '. <board name> is the name ' + here + ' joined under, listed under This PC on the board\'s Settings page, in the same upper and lower case. It is ' + device
    + ' only if no other was picked, and a wrong name adds a second device or cuts off the PC that has it';
  const getCode = 'on a PC on the board run ' + joinCode;
  /* for a PC that still holds a token, which configure's join skips */
  const rejoinHere = getCode + ', then run ' + (alone ? cli : sharedCli) + ' join <board address> <code> --device <board name> here' + whichName;
  const rejoin = alone ? rejoinHere : getCode + ', then run /askerdo:configure here and join with that code and name' + whichName;
  const hub = !config || config.queue === 'hub';
  /* the T3 package needs no other setup, and its user may never have been on a board */
  const newHere = alone && !cli.startsWith('node ') && 'for a board on ' + here + ' alone run ' + cli + ' board here. To join one that another ' + words.other + ' is on, choose Add a PC in the ' + words.icon + ' there, then here run '
    + cli + ' join <board address> <code>. If ' + here + ' was on a board before, ' + rejoin;
  /* a fresh install and a lost config look the same, so setup leads and the rejoin follows */
  if (broken && broken.fault === 'unreadable') fail('config', 'the saved settings at ' + broken.file + ' could not be read', 'check that file\'s permissions and that no other program holds it, then run askerdo status again');
  else if (broken) fail('config', 'the saved settings at ' + broken.file + ' are damaged, so AskerDo ignores them', 'repair that file, or move it aside, then ' + rejoin, '', joinCode);
  else if (!url && hub && newHere) fail('config', here + ' is on no AskerDo board yet. The board keeps your questions, tracks and decisions', newHere, '', joinCode);
  else if (!config && !url) fail('config', 'AskerDo has no saved settings on ' + here + ' (no config.json in ' + (safe(() => dataDir(env), '') || 'its data folder') + '), so it is not on a board', alone
    ? 'run ' + cli + ' setup --install, then run ' + cli + ' join <board address> <code> here: a new board prints its setup code at its start, and a PC on the board prints one with ' + mint
      + '. With no board yet, or to bring back one ' + here + ' kept itself, run ' + cli + ' board here. If ' + here + ' was on a board kept elsewhere, ' + rejoin
    : 'run /askerdo:configure here to set it up. If ' + here + ' was on a board before, ' + rejoin, '', joinCode);
  else if (!url && hub) fail('config', 'the settings name no board, so ' + here + ' left the board', rejoin, '', joinCode);
  else if (!url) pass('config', 'not on a board (queue ' + config.queue + ')');
  else pass('config', 'the board is ' + url);
  const stray = config ? safe(place, null) : null;
  if (stray) fail('settings', stray.says, (alone && stray.alone) || stray.fix);
  /* either answer is fine, so this is never a problem */
  const u = safe(updates, null);
  if (u && u.on !== null) pass('updates', "the Claude app's auto-update for AskerDo is " + (u.on ? 'on' : 'off: askerdo settings set pluginUpdates on turns it on'));
  /* a destination its service refused sends nothing until it is edited or its Test passes */
  for (const d of safe(() => paused(url), [])) {
    fail('destinations', 'notifications to ' + d.name + ' (' + d.kind + ' ' + d.id + ') are paused by a failure: ' + d.reason,
      'fix it on the notifications page and press its Test, or run askerdo notify test ' + d.id + ' once the service takes it', 'notify test ' + d.id);
  }

  if (isHttp(url)) {
    const [h, t] = await Promise.all([
      Promise.resolve(health(url, timeoutMs)).catch(() => null),
      Promise.resolve(token(url, safe(() => boardToken(env), ''), timeoutMs)).catch(() => 'unreachable'),
    ]);
    const own = safe(() => hosted(url), false);
    if (!h && own) fail('board', 'the board ' + here + ' hosts at ' + url + ' does not answer', 'run askerdo board, which starts it', 'board');
    else if (!h) fail('board', 'the board at ' + url + ' does not answer', 'check the PC or container the board runs on is up and reachable from here, then run askerdo status again');
    else if (Number.isInteger(h.protocol) && h.protocol !== PROTOCOL) {
      /* the board refuses every call: which side updates; a board this PC runs updates with its local server */
      const w = protocolWords(PROTOCOL, h.protocol);
      if (w.side === 'board' && own) fail('board', w.says, 'run askerdo board --restart, which starts it from ' + (alone ? 'this checkout' : 'the installed plugin'), 'board --restart');
      else if (w.side === 'pc' && alone) {
        const pull = 'git -C "' + pluginRoot + '" pull --ff-only';
        fail('board', w.says, 'run ' + pull + ', then run askerdo board', '', pull, w.side);
      } else fail('board', w.says, w.fix, '', w.copy, w.side);
    } else if (t === 'denied') fail('board', 'the board at ' + url + ' does not know ' + here + '\'s token, so the join is gone', rejoinHere, '', joinCode);
    else {
      const behind = versionWords(version, h.version, needs()).behind;
      /* a board on an older shipped commit is an update that did not take */
      const c = commitWords(h.commit, safe(shipped, []));
      if (behind) fail('board', behind, 'update AskerDo where the board runs');
      else if (c.behind) fail('board', c.behind, 'run the board server update again with the commit last shipped, then check askerdo board names it');
      else pass('board', 'the board answers' + (typeof h.version === 'string' ? ' and runs ' + h.version : '') + ', ' + c.commit);
    }
    /* Installing Claude does not mean a session started today. Keep the extra
       folder read out of the plugin's background health poll. */
    if (h && own && (alone || checkBackup)) {
      const last = await Promise.resolve().then(backup).catch(() => null);
      const fresh = last && last.day === stampOf(Date.now()).slice(0, 10);
      if (fresh) pass('backup', 'the board was copied today to ' + last.file);
      else checks.push({ key: 'backup', ok: true, note: true, says: (last ? 'the latest dated copy found on ' + here + ' is from ' + last.day : 'no dated board copy found on ' + here)
        + '. This ' + words.pc + '\'s local server makes one each day. To make one now, run ' + cli + ' backup' });
    }
  } else if (url) pass('board', 'the board runs in process (' + url.split(':')[0] + ':)');

  /* the local server and the tray serve the board; with none there is nothing to check */
  if (!url) return done();
  let ident = null;
  try { ident = identity(root); } catch {}
  if (!ident) {
    fail('server', here + '\'s local server has never started here (the store holds no board identity)', 'run askerdo board', 'board');
    return done();
  }
  const p = await Promise.resolve(ping(ident.port, ident.secret)).catch(() => ({ listening: false, mine: false }));
  if (!p.listening) fail('server', here + '\'s local server is not running (nothing on port ' + ident.port + ')', 'run askerdo board', 'board');
  else if (p.busy) fail('server', 'the local server is busy (it did not answer within the wait on port ' + ident.port + ')', 'run askerdo status again; if it stays busy, run askerdo board --restart', 'board --restart');
  else if (!p.mine) fail('server', 'another program holds port ' + ident.port + ', where ' + here + '\'s local server belongs', 'stop the program on port ' + ident.port + ', then run askerdo board');
  else if (!replaced && p.version !== version) {
    fail('server', here + '\'s local server runs ' + (p.version ? 'AskerDo ' + p.version : 'an older AskerDo') + ' and this plugin is ' + version, 'run askerdo board --restart', 'board --restart');
  } else if (!replaced && p.code === 'held') {
    fail('server', here + '\'s local server stays on its old code' + (stampOf(Date.parse(p.heldSince)) ? ' since ' + stampOf(Date.parse(p.heldSince)) : '') + ' and keeps serving: ' + (p.held || 'its new code does not load'),
      'fix what it names (or finish the merge); the server moves to the new code by itself once that code loads');
  } else if (!replaced && p.code === 'stale') {
    fail('server', here + '\'s local server runs code its copy has since replaced (CLI calls run in their callers until it restarts)', 'run askerdo board --restart', 'board --restart');
  } else pass('server', 'the local server answers on port ' + ident.port + (p.version ? ' and runs ' + p.version : ''));

  /* a start without the agent serves until the next login and no longer, so it is said here */
  if (platform === 'darwin' && p.mine && !replaced) {
    const why = safe(login, null);
    if (why) fail('login', 'the local server does not start when you log in: ' + why, 'run askerdo board --restart, which writes it again', 'board --restart');
    else if (why === '') pass('login', 'a login item starts the local server when you log in');
  }

  /* the tray reports on the ping (Windows, and a Mac whose copy has the program); an older server says nothing, which is no problem */
  const mac = platform === 'darwin';
  const tray = mac ? 'menu bar app' : 'tray';
  if ((platform === 'win32' || (mac && exists(trayExe()))) && p.mine) {
    /* a server under the sandbox seam runs no tray (lib/tray.mjs), so its down is no problem */
    if (safe(() => sandboxHome(env), null)) pass('tray', 'no ' + tray + ' runs under the sandbox seam');
    else if (p.tray === 'closed') fail('tray', 'the ' + tray + ' was exited, so alerts and the mark are not shown', 'run askerdo board, which brings the ' + tray + ' back', 'board');
    /* a server cannot start an exe its copy lacks */
    else if (p.tray === 'down' && !exists(trayExe())) fail('tray', 'the tray program is missing from this AskerDo copy (' + trayExe() + ')', alone ? 'restore that file in the AskerDo checkout, then run askerdo board' : 'update AskerDo (claude plugin update askerdo@askerdo) and start a new session');
    else if (p.tray === 'down') fail('tray', 'the ' + tray + ' is not running', 'run askerdo board, which starts it', 'board');
    else if (p.tray === 'up') pass('tray', 'the ' + tray + ' is up');
    else if (p.tray === 'off') pass('tray', 'the ' + tray + ' is switched off in the notification settings');
  }
  return done();
}

/* The same report from the package's own copy, as someone new reads it: a short line for what works, each problem
   with its fix, and the package's check for T3. status --t3 and --json keep every detail. */
export function plainHealth(r, command) {
  const works = { copy: (says) => says.replace(' is the installed copy', ' is installed'), board: () => 'The board answers', server: () => 'AskerDo\'s local server runs',
    tray: (says) => says, backup: () => 'The board was copied today', codex: (says) => says };
  const lines = ['AskerDo on this ' + sys.pc];
  const say = (word, text) => lines.push('  ' + word.padEnd(9) + text[0].toUpperCase() + text.slice(1));
  const inT3 = (c) => c.key.startsWith('T3');
  for (const c of r.checks.filter((x) => !inT3(x))) {
    if (c.note) say('note', c.says);
    else if (!c.ok) {
      say('problem', c.says);
      const p = r.problems.find((x) => x.key === c.key && x.says === c.says);
      if (p) (p.fix[0].toUpperCase() + p.fix.slice(1)).split(/(?<=\.) (?=[A-Z<])/).forEach((step) => lines.push(' '.repeat(11) + step));
    } else if (works[c.key]) say('ok', works[c.key](c.says));
  }
  const broken = r.problems.filter(inT3).length;
  if (broken) say('problem', 'something AskerDo put in T3 needs a repair. The check below names it, and ' + checkoutCli + ' status --t3 lists every part');
  lines.push('', r.ok ? 'Nothing here needs fixing.' : r.problems.length - broken > 1 ? 'Fix the first problem first.' : 'Then run this again.',
    'For T3, the panel and your threads on this ' + sys.pc + ', run this in ' + sys.shell + ':', (process.platform === 'darwin' ? '  "' : '  & "') + command + '" check');
  return lines.join('\n');
}

/* One line per check, the problem's fix under it. */
export function healthText(r) {
  const lines = [];
  for (const c of r.checks) {
    lines.push((c.note ? 'NOTE    ' : c.ok ? 'ok      ' : 'PROBLEM ') + c.key + ': ' + c.says);
    const p = !c.ok && r.problems.find((x) => x.key === c.key && x.says === c.says);
    if (p) lines.push('        fix: ' + p.fix);
  }
  lines.push(r.ok && r.scope ? r.scope + ' checks passed' + (r.checks.some(c => c.note) ? ' with notes' : '') :
    r.ok ? 'nothing is wrong with AskerDo on this ' + sys.pc + (r.checks.some((c) => c.note) ? ' that it can fix' : '') : r.problems.length + ' problem' + (r.problems.length === 1 ? '' : 's') + ': the first fix listed comes first');
  return lines.join('\n');
}
