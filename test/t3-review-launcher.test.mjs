import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { nightly } from '../integration/t3/ui/hosts.mjs';
import { atOnce, tempDir } from './helpers/sandbox.mjs';

const windows = { skip: process.platform !== 'win32' };
const source = readFileSync(new URL('../integration/t3/lab/review-turn.ps1', import.meta.url), 'utf8');
const link = 't3-thread://v2/local_machine:1/test-thread';
const scope = 'ab'.repeat(32);
const request = 'cd'.repeat(32);
const args = ['-ThreadLink', link, '-ExpectedScope', scope, '-RunId', 'run:1',
  '-MessageId', 'message_test-2', '-RequestHash', request];
const pwsh = (home, script, argv = [], extra = {}) => new Promise(done => {
  const child = spawn('pwsh.exe', [
  '-NoLogo', '-NoProfile', '-NonInteractive', '-File', script, ...argv,
], {
  cwd: home, timeout: 60000, windowsHide: true,
  env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, PATHEXT: process.env.PATHEXT, T3_NIGHTLY: nightly.slice(1),
    HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, TEMP: home, TMP: home,
    REVIEW_NODE: process.execPath, ...extra },
  });
  const said = { status: null, stdout: '', stderr: '' };
  for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', text => { said[name] += text; });
  child.stdin.on('error', () => {}).end('REVIEW\n');
  child.on('error', error => done({ ...said, error })).on('close', status => done({ ...said, status }));
});

// Exercise the real validators, without loading the machine discovery code
// or calling any app. These checks are run in one private PowerShell process.
const validators = String.raw`
function Assert-Rejected([scriptblock] $Action) {
    try { $null = & $Action } catch { return }
    throw 'An invalid review input was accepted.'
}
$link = 't3-thread://v2/local_machine:1/test-thread'
$hash = 'ab' * 32
$inputSet = @($link, $hash, 'run:1', 'message_test-2', ('cd' * 32), '15')
$selection = New-AskerDoReviewSelection @inputSet
if ($selection.Environment -cne 'local_machine:1') { throw 'Wrong environment' }
foreach ($stage in 'selection','desktop','package','confirm','grant','arming','active','PRIVATE_ERROR') {
    $hint = Get-AskerDoReviewGuidance $stage
    if ($hint.Length -lt 40 -or $hint -match 'PRIVATE_|t3-thread|127\.0\.0\.1|:\\') { throw 'Unsafe guidance.' }
    if ($stage -in 'grant','arming','active' -and $hint -match 'No read access') { throw 'False grant claim.' }
}
$derived = $inputSet.Clone()
$derived[0] = 't3-thread://v2/local_machine:1/thread:project:one'
$derived[2] = 'run:thread:thread%3Aproject%3Aone:ordinal:1'
$actual = New-AskerDoReviewSelection @derived
if ($actual.Run -cne $derived[2] -or $actual.Environment -cne 'local_machine:1') { throw 'Bad stock run ID' }
foreach ($run in @('run:thread:thread%3Aproject%3Aother:ordinal:1', 'run:thread:thread%3Aproject%3Aone:ordinal:0', 'bad%3Aid')) {
    $derived[2] = $run
    Assert-Rejected { New-AskerDoReviewSelection @derived }
}
foreach ($i in 0..5) {
    $invalid = @('', ' ', $null, 'first;second', ($inputSet[$i] + [char]10), ($inputSet[$i] + ' '))
    if ($i -eq 0) { $invalid += @($link + '/extra', 't3-thread://v2/local_machine:1/', 'https://local/1', ($link + ('x' * 1024))) }
    if ($i -eq 1 -or $i -eq 4) { $invalid += @($hash.ToUpperInvariant(), $hash.Substring(1), 'z' * 64) }
    if ($i -eq 2 -or $i -eq 3) { $invalid += @('--flag', ':a', 'a/b', 'hello world', ('x' * 1025)) }
    if ($i -eq 5) { $invalid += @('15.0', '15m', '+15', '015', '0', '-1', '30', '90', '481', '4800') }
    foreach ($value in $invalid) {
        $bad = $inputSet.Clone()
        $bad[$i] = $value
        Assert-Rejected { New-AskerDoReviewSelection @bad }
    }
}
$base = Join-Path $env:USERPROFILE '.t3'
$runtime = '{"version":1,"serverVersion":"0.1.16","startedAt":"2026-01-01T00:00:00Z","pid":42,"host":"127.0.0.1","port":3210,"origin":"http://127.0.0.1:3210"}' | ConvertFrom-Json -AsHashtable
$target = Resolve-AskerDoReviewTarget $runtime $base
$v6 = $runtime.Clone()
$v6.host = '::1'
$v6.origin = 'http://[::1]:3210'
if ((Resolve-AskerDoReviewTarget $v6 $base).Address -cne '::1') { throw 'IPv6 refused' }
foreach ($patch in @(
    @{ pid = '42' }, @{ pid = 0L }, @{ port = 3211L }, @{ port = '3210' }, @{ devUrl = '' },
    @{ serverVersion = '0.1.17' }, @{ host = 'localhost' }, @{ version = 2L },
    @{ startedAt = $null }, @{ startedAt = 'unexpected' }, @{ startedAt = $true },
    @{ origin = 'http://0.0.0.0:3210' }, @{ origin = 'http://127.0.0.1:3210/other' },
    @{ origin = 'http://127.0.0.1:3210@other.invalid' }, @{ origin = 'https://127.0.0.1:3210' }
)) {
    $changed = $runtime.Clone()
    foreach ($key in $patch.Keys) { $changed[$key] = $patch[$key] }
    Assert-Rejected { Resolve-AskerDoReviewTarget $changed $base }
}
foreach ($key in @('T3CODE_HOME', 'T3CODE_HOST', 'T3CODE_PORT', 'VITE_DEV_SERVER_URL')) {
    [Environment]::SetEnvironmentVariable($key, 'different')
    Assert-Rejected { Resolve-AskerDoReviewTarget $runtime $base }
    [Environment]::SetEnvironmentVariable($key, $null)
}
$listener = @{ OwningProcess = 42; LocalAddress = '127.0.0.1'; LocalPort = 3210 }
$app = 'C:\t3\T3 Code (Beta).exe'
Assert-AskerDoReviewOwner $target $app $app '0.1.16' @($listener)
Assert-Rejected { Assert-AskerDoReviewOwner $target $app 'other' '0.1.16' @($listener) }
Assert-Rejected { Assert-AskerDoReviewOwner $target $app $app '0.1.17' @($listener) }
Assert-Rejected { Assert-AskerDoReviewOwner $target $app $app '0.1.16' @($listener, $listener) }
foreach ($key in $listener.Keys) {
    $bad = $listener.Clone()
    $bad[$key] = 0
    Assert-Rejected { Assert-AskerDoReviewOwner $target $app $app '0.1.16' @($bad) }
}
# Network access adds one recorded wildcard listener of the same process. Requests stay on loopback.
$openRuntime = $runtime + @{}
$openRuntime.host = '0.0.0.0'
$open = Resolve-AskerDoReviewTarget $openRuntime $base
if ($open.Origin -cne 'http://127.0.0.1:3210' -or $open.Address -cne '127.0.0.1') { throw 'Requests left loopback.' }
$any = @{ OwningProcess = 42; LocalAddress = '0.0.0.0'; LocalPort = 3210 }
Assert-AskerDoReviewOwner $open $app $app '0.1.16' @($listener, $any)
Assert-AskerDoReviewOwner $open $app $app '0.1.16' @($any, $listener)
Assert-Rejected { Assert-AskerDoReviewOwner $target $app $app '0.1.16' @($listener, $any) }
foreach ($rows in @(
    @(, $listener), @(, $any), @($listener, $listener), @($any, $any), @($listener, $any, $any), @($listener, $any, $listener),
    @($listener, ($any + @{} | ForEach-Object { $_.OwningProcess = 7; $_ })),
    @(($listener + @{} | ForEach-Object { $_.OwningProcess = 7; $_ }), $any),
    @($listener, ($any + @{} | ForEach-Object { $_.LocalPort = 9; $_ })),
    @($listener, ($any + @{} | ForEach-Object { $_.LocalAddress = '::'; $_ })),
    @($listener, ($any + @{} | ForEach-Object { $_.LocalAddress = '10.0.0.1'; $_ })),
    @($listener, $any, ($any + @{} | ForEach-Object { $_.LocalAddress = '::'; $_ }))
)) { Assert-Rejected { Assert-AskerDoReviewOwner $open $app $app '0.1.16' $rows } }
foreach ($patch in @(@{ host = '::' }, @{ host = '0.0.0.0 ' }, @{ host = @('0.0.0.0') }, @{ host = '10.0.0.1' },
    @{ origin = 'http://0.0.0.0:3210' }, @{ origin = 'http://[::1]:3210' })) {
    $modified = $openRuntime + @{}
    foreach ($key in $patch.Keys) { $modified[$key] = $patch[$key] }
    Assert-Rejected { Resolve-AskerDoReviewTarget $modified $base }
}
$env:T3CODE_HOST = '0.0.0.0'
Assert-Rejected { Resolve-AskerDoReviewTarget $openRuntime $base }
$env:T3CODE_HOST = $null
$descriptor = @{ environmentId = 'local_machine:1'; serverVersion = '0.1.16'; orchestrationProtocolVersion = 2L }
Assert-AskerDoReviewDescriptor $selection $target $descriptor
foreach ($key in $descriptor.Keys) {
    $bad = $descriptor.Clone()
    $bad[$key] = 'other'
    Assert-Rejected { Assert-AskerDoReviewDescriptor $selection $target $bad }
}
# The current Nightly passes only as its own runtime, executable, file version and descriptor.
$nightlyVersion = $env:T3_NIGHTLY
$nightlyRuntime = $runtime.Clone()
$nightlyRuntime.serverVersion = $nightlyVersion
$nightly = Resolve-AskerDoReviewTarget $nightlyRuntime $base
$nightlyApp = 'C:\t3\T3 Code (Nightly).exe'
$nightlyDescriptor = $descriptor.Clone()
$nightlyDescriptor.serverVersion = $nightlyVersion
Assert-AskerDoReviewOwner $nightly $nightlyApp $nightlyApp $nightlyVersion @($listener)
Assert-AskerDoReviewDescriptor $selection $nightly $nightlyDescriptor
Assert-Rejected { Assert-AskerDoReviewOwner $nightly $app $app $nightlyVersion @($listener) }
Assert-Rejected { Assert-AskerDoReviewOwner $nightly $nightlyApp $nightlyApp '0.1.16' @($listener) }
Assert-Rejected { Assert-AskerDoReviewOwner $target $nightlyApp $nightlyApp '0.1.16' @($listener) }
Assert-Rejected { Assert-AskerDoReviewDescriptor $selection $nightly $descriptor }
Assert-Rejected { Assert-AskerDoReviewDescriptor $selection $target $nightlyDescriptor }
foreach ($version in @('0.1.18', '0.1.18-nightly.20261219.6478', '0.1.18-nightly.20261221.6574', '0.1.18-nightly.20261222.6600', ($nightlyVersion + '1'), (' ' + $nightlyVersion), $nightlyVersion.ToUpperInvariant(), '')) {
    $other = $runtime.Clone()
    $other.serverVersion = $version
    Assert-Rejected { Resolve-AskerDoReviewTarget $other $base }
    Assert-Rejected { Assert-AskerDoReviewOwner $nightly $nightlyApp $nightlyApp $version @($listener) }
    $bad = $descriptor.Clone()
    $bad.serverVersion = $version
    Assert-Rejected { Assert-AskerDoReviewDescriptor $selection $nightly $bad }
}
$null = Get-AskerDoReviewFile (Join-Path $env:USERPROFILE 'plain')
Assert-Rejected { Get-AskerDoReviewFile (Join-Path $env:USERPROFILE 'linked') }
Assert-Rejected { Get-AskerDoReviewFile (Join-Path $env:USERPROFILE 'redirected/file') }
if (Confirm-AskerDoReview $selection) { throw 'Redirected input authorized a session' }
Write-Output 'Validated'
`;
const context = String.raw`function Get-AskerDoReviewContext($Selection) {
    $dir = $env:USERPROFILE
    $path = Join-Path $dir 'events'
    $stamp = if ($env:REVIEW_MODE -eq 'changed' -and (Test-Path -LiteralPath $path)) { 'other' } else { 'first' }
    [IO.File]::AppendAllText($path, 'context ')
    $env:ASKERDO_BOARD_TOKEN = 'not for children'
    $env:NODE_OPTIONS = '--unknown-option'
    $env:T3CODE_TOKEN = 'private'
    return @{ Base = $dir; App = $env:REVIEW_NODE; Archive = $dir; Origin = 'http://127.0.0.1:3210'
        Node = $env:REVIEW_NODE; Entry = (Join-Path $dir 'consumer.mjs'); Stamp = $stamp; Started = 42 }
}`;
const approval = String.raw`function Confirm-AskerDoReview($Selection) {
    [IO.File]::AppendAllText((Join-Path $env:USERPROFILE 'events'), 'confirm ')
    return $env:REVIEW_MODE -ne 'decline'
}`;
const common = String.raw`import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
const home = process.env.USERPROFILE;
const { mode, minutes, selection } = JSON.parse(readFileSync(join(home, 'fixture.json')));
const record = name => appendFileSync(join(home, 'events'), name + ' ');
const args = process.argv.slice(2);
const fake = JSON.stringify({ token: 'PRIVATE_SYNTHETIC_VALUE' });
assert.ok(!Object.keys(process.env).some(key => /^(?:ASKERDO_|NODE_|T3CODE_TOKEN|REVIEW_)/.test(key)));
assert.equal(process.cwd(), home);
process.stderr.write('PRIVATE_SYNTHETIC_DIAGNOSTIC');
`;
const issuer = String.raw`assert.equal(process.env.ELECTRON_RUN_AS_NODE, '1');
assert.equal(process.env.T3CODE_HOME, home);
assert.deepEqual(args, ['auth', 'session', 'issue', '--base-dir', home, '--scope', 'orchestration:read',
  '--ttl', minutes + 'm', '--label', 'AskerDo turn review', '--json']);
assert.equal(readFileSync(0, 'utf8'), '');
record('issued');
process.stdout.write(fake);
if (mode === 'issuer-failed') process.exitCode = 7;
`;
const consumer = String.raw`assert.equal(process.env.T3CODE_HOME, undefined);
assert.equal(process.env.ELECTRON_RUN_AS_NODE, undefined);
const checking = args.at(-1) === '--check';
assert.deepEqual(args, ['--url', 'http://127.0.0.1:3210', '--thread', selection.link, '--scope', selection.scope,
  '--run', 'run:1', '--message', 'message_test-2', '--request', selection.request, '--minutes', minutes,
  ...(checking ? ['--check'] : [])]);
if (checking) {
  assert.equal(readFileSync(0, 'utf8'), '');
  record('checked');
  if (mode === 'probe-failed') process.exitCode = 1;
  console.log(mode === 'untrusted' ? fake : 'ready');
} else {
  // Wait for the explicit frame delimiter. The launcher owns the pipe
  // until the review ends, so waiting for EOF would deadlock this probe.
  const data = Buffer.alloc(Buffer.byteLength(fake) + 1);
  for (let offset = 0; offset < data.length;) {
    const n = readSync(0, data, offset, data.length - offset);
    assert.ok(n > 0);
    offset += n;
  }
  assert.equal(data.toString(), fake + '\0');
  record('piped');
  if (mode === 'stale') process.exitCode = 1;
  else if (mode === 'unexpected') console.log(fake);
  else {
    console.log('armed');
    console.log(mode);
  }
}
`;

// Replace discovery and confirmation in a disposable copy only. All argument
// construction, preflight, grant piping and status handling remain unchanged.
function simulated(home, confirm) {
  const substitute = (text, name, body) => {
    const block = new RegExp('^function ' + name + '\\([^]*?^\\}', 'm');
    assert.ok(block.test(text));
    return text.replace(block, () => body);
  };
  let copy = substitute(source, 'Get-AskerDoReviewContext', context);
  if (confirm) copy = substitute(copy, 'Confirm-AskerDoReview', approval);
  assert.doesNotMatch(copy, /Get-NetTCPConnection|HttpClient|Programs\/t3code|GetFolderPath\(/);
  const script = join(home, 'test.ps1');
  writeFileSync(script, copy);
  return script;
}

test('review selection, runtime, listener and file checks reject ambiguous or redirected inputs', windows, async t => {
  const home = tempDir('askerdo-t3-', t);
  const script = join(home, 'validate.ps1');
  const isolated = readFileSync(simulated(home, false), 'utf8');
  const split = isolated.indexOf('\ntry {');
  assert.ok(split > 0 && isolated.slice(split).includes('if (!$IsWindows)'));
  writeFileSync(script, isolated.slice(0, split) + validators);
  writeFileSync(join(home, 'plain'), 'fixture');
  writeFileSync(join(home, 'linked'), 'fixture');
  linkSync(join(home, 'linked'), join(home, 'alias'));
  mkdirSync(join(home, 'source'));
  writeFileSync(join(home, 'source/file'), 'fixture');
  symlinkSync(join(home, 'source'), join(home, 'redirected'), 'junction');
  const result = await pwsh(home, script);
  if (result.error?.code === 'ENOENT') return t.skip('PowerShell 7 unavailable');
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'Validated');
});

async function exercise(t, mode, minutes, flags = []) {
  const home = tempDir('askerdo-t3-', t);
  const script = simulated(home, mode !== 'redirected');
  mkdirSync(join(home, 'apps/server/dist'), { recursive: true });
  writeFileSync(join(home, 'apps/server/dist/bin.mjs'), common + issuer);
  writeFileSync(join(home, 'consumer.mjs'), common + consumer);
  writeFileSync(join(home, 'fixture.json'), JSON.stringify({
    mode, minutes: minutes ?? '15', selection: { link, scope, request },
  }));
  const result = await pwsh(home, script, [...args, ...(minutes ? ['-Minutes', minutes] : []), ...flags],
    { REVIEW_MODE: mode });
  if (result.error?.code === 'ENOENT') return null;
  assert.ifError(result.error);
  const events = join(home, 'events');
  const log = existsSync(events) ? readFileSync(events, 'utf8').trim() : '';
  assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_|127\.0\.0\.1|t3-thread|message_test/);
  assert.equal(result.stderr, '');
  return { log, code: result.status, text: result.stdout.trim() };
}

test('preflight cannot request a session and a missing grant never arms the selected turn', windows, async t => {
  await atOnce([
    ['check', 0, 'context checked'], ['untrusted', 1, 'context checked'], 
    ['decline', 0, 'context checked confirm'], ['redirected', 0, 'context checked'],
    ['changed', 1, 'context checked confirm context'], ['invalid', 1, ''],
    ['issuer-failed', 1, 'context checked confirm context issued'],
    ['unexpected', 1, 'context checked confirm context issued piped'],
  ], async ([mode, code, log]) => {
    const result = await exercise(t, mode, mode === 'invalid' ? '30' : undefined, mode === 'check' ? ['-CheckOnly'] : []);
    if (!result) return t.skip('PowerShell 7 unavailable');
    assert.equal(result.log, log, mode);
    assert.equal(result.code, code, mode);
    if (mode === 'check') assert.match(result.text, /No T3 read session requested\.[\s\S]+trusted Stop hook.+foreground review host/);
    else assert.equal(result.text, '', mode);
  });
});

test('only the selected duration crosses the private pipe and only fixed statuses reach the console', windows, async t => {
  await atOnce([
    ['used', '15', 'Delivery and continuation depend on Codex.'],
    ['spent', '240', 'The one-time review was used. AskerDo could not confirm it sent a reminder. Check the original turn.'],
  ], async ([mode, minutes, text]) => {
    const result = await exercise(t, mode, minutes);
    if (!result) return t.skip('PowerShell 7 unavailable');
    assert.equal(result.log, 'context checked confirm context issued piped');
    assert.equal(result.code, 0, mode);
    assert.match(result.text, /^One review is ready for this request\. Keep this terminal open\. Press Ctrl\+C to cancel\./);
    assert.ok(result.text.endsWith(text));
    if (mode === 'spent') assert.doesNotMatch(result.text, /reminder was issued/i);
  });
});
