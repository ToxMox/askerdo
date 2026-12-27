// This package is separate from the board helper and the watched UI.
// Creating it never edits a project hook, Codex config or trust setting.
import { createHash, createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { clientFlags } from '../provider/review-client.mjs';
import { reviewPublicPin } from '../provider/review-channel.mjs';
import { scratch } from './scratch.mjs';

const files = ['review-client.mjs', 'review-reason.mjs'];
const source = file => new URL('../provider/' + file, import.meta.url);
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const error = () => new Error('Missing or changed local review package');
const digest = data => createHash('sha256').update(data).digest('hex');
const receipt = (version, publicPin) => JSON.stringify({ schema: 1, version, publicPin }) + '\n';

function file(path, max = 32768) {
  const info = stat(path);
  if (!info?.isFile() || info.nlink !== 1 || info.size < 1 || info.size > max) throw error();
  return readFileSync(path);
}

function directory(path, create = false) {
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path ||
      (process.platform === 'win32' && (!/^[a-z]:\\/i.test(path) || /[\x00-\x1f<>:"|?*]/.test(path.slice(2)) ||
        path.split('\\').some(part => /[. ]$/.test(part))))) throw error();
  if (!stat(path) && create && dirname(path) !== path) {
    directory(dirname(path), true);
    mkdirSync(path, { mode: 0o700 });
  }
  if (!stat(path)?.isDirectory() || relative(path, realpathSync.native(path)) ||
      (process.platform !== 'win32' && (stat(path).mode & 0o077))) throw error();
}

export function reviewDigest() {
  return digest(JSON.stringify(files.map(name => [name, digest(file(source(name)))])));
}

export function verifyReviewClient(root, version) {
  if (version !== reviewDigest()) throw error();
  directory(root);
  const base = join(root, version);
  const folder = join(base, 'client');
  for (const path of [base,folder,join(folder, 'pending'),join(folder,'requests')]) directory(path);
  if (readdirSync(base).sort().join('/') !== 'client/installed.json/signing.key' ||
      readdirSync(folder).sort().join('/') !== ['pending','requests',...files].sort().join('/')) throw error();
  for (const name of files) if (!file(join(folder, name)).equals(file(source(name)))) throw error();
  const data = file(join(base, 'installed.json'), 256).toString('utf8');
  const { publicPin } = JSON.parse(data);
  if (!/^[A-Za-z0-9_-]{59}$/.test(publicPin) || data !== receipt(version, publicPin)) throw error();
  return { folder, publicPin, version };
}

export function verifyReview(root, version) {
  const { folder, publicPin } = verifyReviewClient(root, version);
  const base = join(root, version);
  const bytes = file(join(base, 'signing.key'), 128);
  const key = createPrivateKey({ key: bytes, format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ed25519' ||
      !bytes.equals(key.export({ format: 'der', type: 'pkcs8' }))) throw error();
  if (publicPin !== reviewPublicPin(key)) throw error();
  // Keep the private key outside both of the restricted client's permissions.
  // The receipt database belongs to the installation across all versions.
  return { folder, key, publicPin, version, database: join(root, 'claims.sqlite') };
}

export function stageReview(root, version) {
  if (version !== reviewDigest() || !isAbsolute(root) || dirname(root) === root) throw error();
  directory(root, true);
  const target = join(root, version);
  if (!stat(target)) scratch(root, stage => {
    const base = join(stage, 'package');
    const folder = join(base, 'client');
    for (const path of [base,folder,join(folder,'pending'),join(folder,'requests')])
      mkdirSync(path, { mode: 0o700 });
    const write = (path, data) => writeFileSync(path, data, { flag: 'wx', mode: 0o600, flush: true });
    const { privateKey } = generateKeyPairSync('ed25519');
    write(join(base, 'signing.key'), privateKey.export({ format: 'der', type: 'pkcs8' }));
    write(join(base, 'installed.json'), receipt(version, reviewPublicPin(privateKey)));
    for (const name of files) write(join(folder, name), file(source(name)));
    if (version !== reviewDigest() || stat(target)) throw error();
    directory(root);
    renameSync(base, target);
  });
  return verifyReview(root, version);
}

export function reviewRoot() {
  const local = process.env.LOCALAPPDATA;
  if (process.platform !== 'win32' || !/^[a-z]:\\Users\\[a-z0-9_][a-z0-9_. -]*\\AppData\\Local$/i.test(local) ||
      process.versions.node.split('.')[0] !== '26') throw error();
  if (/^(public|all users|default|default user)$/i.test(local.split('\\')[2])) throw error();
  return join(local, 'AskerDo-T3-Development', 'finish-reviews');
}

export function reviewedCommand({ folder, publicPin }) {
  // The short alias avoids relying on a shell's handling of a quoted
  // executable at the start of a command. Verify the actual destination.
  const exe = 'C:\\PROGRA~1\\nodejs\\node.exe';
  const full = 'C:\\Program Files\\nodejs\\node.exe';
  if (process.platform !== 'win32' || relative(full, realpathSync.native(exe)) ||
      relative(full, realpathSync.native(process.execPath)) ||
      folder !== join(reviewRoot(), reviewDigest(), 'client') || !/^[A-Za-z0-9_-]{59}$/.test(publicPin)) throw error();
  return reviewRegistration({folder, publicPin});
}

// Reconstruct a prior registration for exact comparison during removal or upgrade.
export function reviewRegistration({ folder, publicPin }) {
  if (!isAbsolute(folder) || !/^[A-Za-z0-9_-]{59}$/.test(publicPin)) throw error();
  const exe = 'C:\\PROGRA~1\\nodejs\\node.exe';
  const args = [...clientFlags(folder),join(folder,'review-client.mjs'),publicPin];
  if (args.some(arg => !/^[a-zA-Z0-9_: .\\/=-]+$/.test(arg))) throw error();
  const command = [exe, ...args.map(arg => arg.includes(' ') ? '"' + arg + '"' : arg)].join(' ');
  return { hooks: { Stop: [{ hooks: [{ type: 'command', command, timeout: 5,
    statusMessage: 'AskerDo finish check' }] }] } };
}

if (import.meta.main) {
  try {
    const [operation, version, ...rest] = process.argv.slice(2);
    if (rest.length) throw error();
    if (operation === 'digest' && !version) console.log(reviewDigest());
    else {
      if (!['prepare','verify'].includes(operation) || version !== reviewDigest()) throw error();
      const result = (operation === 'prepare' ? stageReview : verifyReview)(reviewRoot(), version);
      console.log(JSON.stringify(reviewedCommand(result), null, 2));
    }
  } catch {
    console.error('Cannot prepare the finish review. Check Windows paths, the exact digest and the local Node 26 installation.');
    process.exitCode = 1;
  }
}
