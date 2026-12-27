// What an installed T3 build proves about itself before any grant on the user's profile. No version,
// file hash or signing certificate is pinned here. Evidence only: nothing in the product imports this.
// Usage (Windows, scratch TEMP): node integration/t3/lab/nightly-compat-check.mjs
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';

// Microsoft's per-publisher identity in T3's certificates. It outlives each three-day certificate.
const PUBLISHER = '1.3.6.1.4.1.311.97.849799012.157006516.202799654.730961711';
const NAMES = ['T3 Code (Beta).exe', 'T3 Code (Nightly).exe'];
const run = promisify(execFile);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const system = process.env.SystemRoot;

function reader(path) {
  assert.ok(lstatSync(path).isFile() && realpathSync.native(path).toLowerCase() === path.toLowerCase());
  const fd = openSync(path, 'r'), size = fstatSync(fd).size;
  return { size, close: () => closeSync(fd), at(offset, length) {
    assert.ok(offset >= 0 && length >= 0 && length <= 16 * 1024 * 1024 && offset + length <= size);
    const bytes = Buffer.alloc(length);
    assert.equal(readSync(fd, bytes, 0, length, offset), length);
    return bytes;
  } };
}

// Windows' own PowerShell checks the chain. Only the status and the publisher identities come back.
async function signatures(files, script) {
  const { stdout } = await run(join(system, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 60000,
      env: { SystemRoot: system, windir: system, PATH: join(system, 'System32'), ASKERDO_SIGNED_FILES: files.join('|') } });
  return stdout.trim().split(/\r?\n/);
}
const signed = '$env:ASKERDO_SIGNED_FILES.Split("|") | ForEach-Object { Get-AuthenticodeSignature -LiteralPath $_ } | ForEach-Object { [string]$_.Status';
const statuses = files => signatures(files, signed + ' }');
async function publisher(file) {
  const [status, version, ...uses] = await signatures([file], signed + '; (Get-Item -LiteralPath $_.Path).VersionInfo.FileVersion; $_.SignerCertificate.Extensions | ' +
    'Where-Object { $_.Oid.Value -eq "2.5.29.37" } | ForEach-Object { $_.EnhancedKeyUsages.Value } }');
  return { valid: status === 'Valid', known: uses.includes(PUBLISHER), version };
}

// The archive hashes Electron's packager writes into the executable's signed resources.
function embedded(file) {
  const head = file.at(0, 4096), pe = head.readUInt32LE(0x3c), opt = pe + 24, rva = head.readUInt32LE(opt + 128);
  assert.ok(head.toString('latin1', pe, pe + 4) === 'PE\0\0' && head.readUInt16LE(opt) === 0x20b);
  let base;
  for (let i = 0, s = opt + head.readUInt16LE(pe + 20); i < head.readUInt16LE(pe + 6); i++, s += 40) {
    const at = head.readUInt32LE(s + 12);
    if (rva >= at && rva < at + head.readUInt32LE(s + 16)) base = head.readUInt32LE(s + 20) + rva - at;
  }
  const child = (offset, name) => {
    const d = file.at(base + offset, 16), rows = file.at(base + offset + 16, 8 * (d.readUInt16LE(12) + d.readUInt16LE(14)));
    for (let i = 0; i < rows.length; i += 8) {
      const key = rows.readUInt32LE(i);
      if (name === undefined) return rows.readUInt32LE(i + 4) & 0x7fffffff;
      if (key < 0x80000000) continue;
      const at = base + (key & 0x7fffffff), length = file.at(at, 2).readUInt16LE(0);
      if (file.at(at + 2, length * 2).toString('utf16le') === name) return rows.readUInt32LE(i + 4) & 0x7fffffff;
    }
    throw Error('No embedded archive hashes');
  };
  const leaf = file.at(base + child(child(child(0, 'INTEGRITY'), 'ELECTRONASAR')), 8);
  return JSON.parse(file.at(base + leaf.readUInt32LE(0) - rva, leaf.readUInt32LE(4)).toString('utf8'));
}

function index(file) {
  const length = file.at(0, 16).readUInt32LE(12);
  return { raw: file.at(16, length), body: 8 + file.at(0, 8).readUInt32LE(4) };
}
const bound = (rows, raw) => rows.filter(row => row.file === 'resources\\server.asar').length === 1 &&
  rows.some(row => row.file === 'resources\\server.asar' && row.alg === 'SHA256' && row.value === sha(raw));

// Every packed file against the index, and every unpacked one T3 did not change. T3 signs its native
// libraries after packing, so those no longer match their entry and stand on their own signatures.
function contents(file, { raw, body }, beside) {
  const loose = [], wanted = {};
  let packed = 0, same = 0;
  const visit = (node, path) => {
    for (const [name, entry] of Object.entries(node.files)) {
      const at = path ? path + '/' + name : name;
      if (entry.files) { visit(entry, at); continue; }
      assert.ok(!entry.link && entry.integrity?.algorithm === 'SHA256', 'unhashed entry');
      if (entry.unpacked) {
        const bytes = readFileSync(join(beside, at));
        if (bytes.length !== entry.size || sha(bytes) !== entry.integrity.hash) loose.push(at); else same++;
        continue;
      }
      const { blockSize, blocks } = entry.integrity, parts = [];
      for (let i = 0, o = 0; i < blocks.length; i++, o += blockSize) {
        const part = file.at(body + Number(entry.offset) + o, Math.min(blockSize, entry.size - o));
        assert.equal(sha(part), blocks[i], 'changed file');
        if (at === 'package.json' || at === 'apps/server/dist/bin.mjs') parts.push(part);
      }
      if (parts.length) wanted[at] = Buffer.concat(parts);
      packed++;
    }
  };
  visit(JSON.parse(raw), '');
  return { packed, loose, same, wanted };
}

const timed = async (name, work) => {
  const start = performance.now(), value = await work();
  console.log(name + ' (' + Math.round(performance.now() - start) + ' ms)');
  return value;
};

const scratch = mkdtempSync(join(tmpdir(), 'askerdo-compat-'));
let exe, archive, child;
try {
  const root = join(process.env.LOCALAPPDATA, 'Programs', 't3code');
  const present = NAMES.filter(name => existsSync(join(root, name)));
  assert.equal(present.length, 1);
  const app = join(root, present[0]), packed = join(root, 'resources', 'server.asar');
  exe = reader(app);
  archive = reader(packed);

  const { version: named } = await timed('Signature valid with the T3 publisher identity', async () => {
    const found = await publisher(app);
    assert.ok(found.valid && found.known);
    return found;
  });
  await timed('Another publisher\'s valid signature refused', async () => {
    const other = await publisher(process.execPath);
    assert.ok(other.valid && !other.known);
  });
  const part = index(archive), rows = embedded(exe);
  await timed('Archive index matches the hash inside the signed executable', async () => assert.ok(bound(rows, part.raw)));
  const altered = Buffer.from(part.raw);
  altered[altered.length >> 1] ^= 1;
  assert.ok(!bound(rows, altered) && !bound([...rows, ...rows], part.raw) && !bound([], part.raw));
  console.log('Altered index, repeated row and missing row refused');
  const { packed: count, loose, same, wanted } = await timed('Every packed server file matches the index', async () => contents(archive, part, packed + '.unpacked'));
  await timed('Every other unpacked file has a valid signature', async () =>
    assert.ok(loose.length && (await statuses(loose.map(at => join(packed + '.unpacked', at)))).every(s => s === 'Valid')));
  const { version } = JSON.parse(wanted['package.json']);
  assert.ok(wanted['apps/server/dist/bin.mjs'] && version === named && /^\d+\.\d+\.\d+(-nightly\.\d{8}\.\d+)?$/.test(version));
  console.log('Files: ' + count + ' packed, ' + same + ' unpacked as packed, ' + loose.length + ' unpacked and signed. Archive version ' + version);

  // The session commands on an empty throwaway home, with no server and no access to the real profile.
  const home = join(scratch, 'home'), base = join(home, '.t3');
  mkdirSync(home);
  const env = { SystemRoot: system, windir: system, HOME: home, USERPROFILE: home, TEMP: home, TMP: home,
    APPDATA: join(home, 'local'), LOCALAPPDATA: join(home, 'local'), T3CODE_HOME: base, T3CODE_TELEMETRY_ENABLED: 'false',
    T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: '0', OTEL_SDK_DISABLED: 'true', NO_COLOR: '1', ELECTRON_RUN_AS_NODE: '1',
    PATH: join(system, 'System32') };
  const bin = join(packed, 'apps/server/dist/bin.mjs'), options = { cwd: home, env, windowsHide: true };
  const cli = async (action, ...args) => (await run(app, [bin, 'auth', 'session', action, '--base-dir', base, ...args],
    { ...options, timeout: 60000 })).stdout;
  const label = 'AskerDo contract check', scopes = ['orchestration:read'];
  await timed('Session commands behave as expected on an empty home', async () => {
    const asked = Date.now();
    const grant = JSON.parse(await cli('issue', '--ttl', '15m', '--scope', scopes[0], '--label', label, '--json'));
    assert.ok(grant.method === 'bearer-access-token' && /^[!-~]{1,8192}$/.test(grant.token) && /^[a-zA-Z0-9_:-]+$/.test(grant.sessionId));
    assert.deepEqual(grant.scopes, scopes);
    const ends = Date.parse(grant.expiresAt);
    assert.ok(ends > asked && ends <= Date.now() + 900000);
    const [row, ...more] = JSON.parse(await cli('list', '--json')).filter(r => r.client?.label === label);
    assert.ok(!more.length && row.sessionId === grant.sessionId && row.method === grant.method && row.expiresAt === grant.expiresAt);
    assert.deepEqual(row.scopes, scopes);
    await cli('revoke', grant.sessionId);
    assert.ok(!JSON.parse(await cli('list', '--json')).some(r => r.client?.label === label));
  });

  // The same build's server on that home and a free loopback port: its record, descriptor and protocol.
  await timed('Private server record, descriptor and protocol agree', async () => {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = String(probe.address().port);
    await new Promise(done => probe.close(done));
    child = spawn(app, [bin, 'serve', '--base-dir', base, '--host', '127.0.0.1', '--port', port, '--no-browser'],
      { ...options, stdio: 'ignore' });
    const path = join(base, 'userdata/server-runtime.json');
    for (const end = Date.now() + 60000; !existsSync(path); await pause(200)) assert.ok(child.exitCode === null && Date.now() < end);
    const record = JSON.parse(readFileSync(path, 'utf8'));
    assert.ok(record.version === 1 && record.pid === child.pid && record.origin === 'http://127.0.0.1:' + port &&
      record.serverVersion === version);
    const reply = await (await fetch(record.origin + '/.well-known/t3/environment',
      { redirect: 'error', signal: AbortSignal.timeout(10000) })).json();
    assert.ok(reply.serverVersion === version && reply.orchestrationProtocolVersion === 2);
  });
} finally {
  exe?.close();
  archive?.close();
  if (child?.pid && child.exitCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
