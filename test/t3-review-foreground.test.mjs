import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { foregroundReview } from '../integration/t3/provider/review-host.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const fake = '{"token":"SYNTHETIC_ONLY"}\n';
const framed = fake + '\0';
const lost = [
  input => input.end(),
  input => input.destroy(),
  input => input.destroy(new Error('SYNTHETIC_ONLY')),
  input => input.write('x'),
  input => input.write('\0'),
];

test('a malformed or abandoned frame cannot start a review or echo its contents', async () => {
  for (const send of [
    input => input.end(),
    input => input.end(fake),
    input => input.destroy(),
    input => input.destroy(new Error('SYNTHETIC_ONLY')),
    input => input.write('\0'),
    input => { input.write('\0'); input.destroy(new Error('SYNTHETIC_ONLY')); },
    input => input.write(framed + 'x'),
    input => input.write(framed + '\0'),
    input => input.write(Buffer.from([0xff, 0])),
    input => input.write('x'.repeat(16385)),
    input => { input.write('x'.repeat(16384)); input.write('x\0'); },
    input => input.end(framed),
    input => { input.write(framed); input.write('x'); },
  ]) {
    const input = new PassThrough();
    const result = foregroundReview(input, assert.fail, assert.fail);
    send(input);
    await assert.rejects(result, { message: 'Cannot verify the selected request' });
    assert.ok(input.destroyed);
  }
});

test('the exact byte bound accepts split UTF-8 with a separate terminator and retires the reader', async () => {
  const input = new PassThrough();
  const body = Buffer.from('x'.repeat(16382) + '\u00e9');
  let active, armed = false;
  const result = foregroundReview(input, (raw, signal) => {
    assert.equal(raw, body.toString());
    active = signal;
    return { done: Promise.resolve('expired') };
  }, () => { armed = true; });
  input.write(body.subarray(0, -1));
  input.write(body.subarray(-1));
  input.write('\0');
  assert.equal(await result, 'expired');
  assert.ok(armed && active.aborted && input.destroyed);
});

test('loss during arming aborts the selection and closes even a late handle without advertising it', async () => {
  for (const interrupt of lost) {
    const input = new PassThrough();
    const started = Promise.withResolvers();
    const finished = Promise.withResolvers();
    const result = foregroundReview(input, async (raw, signal) => {
      assert.equal(raw, fake);
      started.resolve();
      await once(signal, 'abort');
      return { close: () => finished.resolve('cancelled'), done: finished.promise };
    }, assert.fail);
    input.write(framed);
    await started.promise;
    interrupt(input);
    assert.equal(await result, 'cancelled');
  }
});

test('once ready, EOF, close, error or even one more byte withdraws the active review', async () => {
  for (const interrupt of lost) {
    const input = new PassThrough();
    const armed = Promise.withResolvers();
    const result = foregroundReview(input, (raw, signal) => ({
      done: once(signal, 'abort').then(() => 'cancelled'),
    }), armed.resolve);
    input.write(framed);
    await armed.promise;
    interrupt(input);
    assert.equal(await result, 'cancelled');
  }
});

// Run just the real process pair and framing functions. No discovery,
// confirmation, desktop, credentials, network, review package or hook.
const launcher = readFileSync(new URL('../integration/t3/lab/review-turn.ps1', import.meta.url), 'utf8');
const host = new URL('../integration/t3/provider/review-host.mjs', import.meta.url).href;
const pair = ['New-AskerDoReviewProcess', 'Close-AskerDoReviewProcess', 'Send-AskerDoReviewSession',
  'Invoke-AskerDoReviewPair'].map(name => {
  const block = launcher.match(new RegExp('^function ' + name + '\\([^]*?^\\}', 'm'));
  assert.ok(block, name);
  return block[0];
}).join('\n');

async function killed(t) {
  const home = tempDir('askerdo-t3-');
  const script = join(home, 'pair.ps1');
  const receipt = join(home, 'exited');
  writeFileSync(script, `$ErrorActionPreference = 'Stop'
${pair}
function New-AskerDoReviewHost {
    $info = New-AskerDoReviewProcess $env:REVIEW_NODE @('worker.mjs') $env:USERPROFILE
    $info.CreateNoWindow = $true
    return $info
}
function New-AskerDoReviewIssuer {
    $info = New-AskerDoReviewProcess $env:REVIEW_NODE @('issuer.mjs') $env:USERPROFILE
    $info.CreateNoWindow = $true
    return $info
}
try { Invoke-AskerDoReviewPair @{} @{ Minutes = '15' } } catch { exit 1 }
`);
  writeFileSync(join(home, 'issuer.mjs'), `
process.stdout.write(${JSON.stringify(fake)});
`);
  writeFileSync(join(home, 'worker.mjs'), `
import { renameSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { foregroundReview } from ${JSON.stringify(host)};
let state = 'rejected';
process.on('exit', () => {
  writeFileSync('exiting', state);
  renameSync('exiting', 'exited');
});
setTimeout(() => { state = 'watchdog'; process.exit(9); }, 60000).unref();
try {
  state = await foregroundReview(process.stdin, (raw, signal) => {
    state = 'opened';
    if (raw !== ${JSON.stringify(fake)}) throw new Error();
    return { done: once(signal, 'abort').then(() => 'cancelled') };
  }, () => console.log('armed'));
} catch { process.exitCode = 1; }
`);
  const child = spawn('pwsh.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', script], {
    cwd: home, windowsHide: true, timeout: 60000,
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, PATHEXT: process.env.PATHEXT,
      HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, TEMP: home, TMP: home,
      REVIEW_NODE: process.execPath },
  });
  t.after(() => { if (child.exitCode === null && !child.killed) child.kill(); });
  let output = '', error = '';
  child.stdout.on('data', chunk => {
    output += chunk;
    if (output.includes('Keep this terminal open.')) child.kill();
  });
  child.stderr.on('data', chunk => { error += chunk; });
  const [, signal] = await once(child, 'close');
  assert.equal(error, '');
  assert.doesNotMatch(output, /SYNTHETIC_ONLY/);
  assert.match(output, /Keep this terminal open/);
  assert.equal(signal, 'SIGTERM');
  const limit = Date.now() + 30000;
  while (!existsSync(receipt) && Date.now() < limit) await pause(20);
  assert.ok(existsSync(receipt), 'Worker did not exit promptly');
  return readFileSync(receipt, 'utf8');
}

const windows = { skip: process.platform !== 'win32' };
test('killing only the hidden PowerShell controller withdraws the ready worker', windows, async t => {
  assert.equal(await killed(t), 'cancelled');
});
