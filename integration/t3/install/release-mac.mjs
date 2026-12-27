// On a Mac, for whoever makes packages: the app around the install script, and the signatures and Apple's check that make
// it a file for other people (docs/t3/packaging.md). The names of a certificate and of a sign-in come from the caller.
import { spawnSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { TRAY_MAC } from '../../../lib/tray.mjs';
import { signature } from './codesign.mjs';
import { headOf } from './files.mjs';

export const APP = 'Install AskerDo for T3.app';
const ID = 'com.toxmox.askerdo', CONNECTOR = ID + '.t3', icons = join(import.meta.dirname, '../../../assets/icons');

function tool(command, args, fail) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(fail + ' ' + (result.error?.message ?? (result.stderr || result.stdout).trim().slice(-1500)));
  return result.stdout;
}

// The values docs/t3/mac.md names. A version there holds digits and periods only.
export function infoPlist(version) {
  const number = /^\d+(\.\d+){0,2}/.exec(version)?.[0];
  if (!number) throw new Error('A Mac app cannot have the version ' + version + '.');
  const rows = { CFBundleIdentifier: ID, CFBundleName: 'AskerDo', CFBundleExecutable: TRAY_MAC, CFBundleIconFile: 'app.icns', CFBundlePackageType: 'APPL', CFBundleShortVersionString: number,
    CFBundleVersion: number, LSMinimumSystemVersion: '13.0', LSUIElement: true, NSHighResolutionCapable: true, NSPrincipalClass: 'NSApplication' };
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">', '<plist version="1.0">', '<dict>',
    ...Object.entries(rows).map(([key, value]) => '\t<key>' + key + '</key>\n\t' + (value === true ? '<true/>' : '<string>' + value + '</string>')), '</dict>', '</plist>', ''].join('\n');
}

// An icon file is a list of pictures, each behind its size's name and its length.
export function icon() {
  const parts = [['ic07', 'app-128.png'], ['ic08', 'app-256.png']].map(([name, file]) => {
    const bytes = readFileSync(join(icons, file)), head = Buffer.alloc(8, name, 'latin1');
    head.writeUInt32BE(bytes.length + 8, 4);
    return Buffer.concat([head, bytes]);
  }), all = Buffer.concat(parts), head = Buffer.alloc(8, 'icns', 'latin1');
  head.writeUInt32BE(all.length + 8, 4);
  return Buffer.concat([head, all]);
}

// Hardened Runtime and no entitlement. Apple's check also wants its own time in the signature, which needs a connection.
export function signApple(file, id, identity) {
  tool('/usr/bin/codesign', ['--force', '--sign', identity ?? '-', '--options', 'runtime', ...identity ? ['--timestamp'] : [], '--identifier', id, file], 'codesign could not sign ' + basename(file) + '.');
}
export const signConnector = (file, identity) => signApple(file, CONNECTOR, identity);
export const signMenuBar = (file, identity) => signApple(file, ID, identity);

// Apple's own words for a Developer ID Application certificate (TN3127).
const DEVELOPER_ID = '=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] and certificate leaf[field.1.2.840.113635.100.6.1.13]';
// The team that signed all of these with a Developer ID, the hardened runtime and Apple's time. Throws at anything else.
export function developerOf(files) {
  const teams = files.map(file => {
    const name = basename(file), found = signature(file), said = spawnSync('/usr/bin/codesign', ['--display', '--verbose=2', file], { encoding: 'utf8' }).stderr ?? '';
    if (!found.valid || spawnSync('/usr/bin/codesign', ['--verify', '--strict', '-R', DEVELOPER_ID, file]).status !== 0) throw new Error(name + ' is not signed with a Developer ID Application certificate.');
    if (!/^CodeDirectory .*flags=\S*\(.*\bruntime\b/m.test(said)) throw new Error(name + ' was signed without the hardened runtime.');
    if (!/^Timestamp=/m.test(said)) throw new Error(name + ' has no time from Apple in its signature.');
    return { team: found.who[0], by: found.by };
  });
  if (new Set(teams.map(one => one.team)).size !== 1) throw new Error('The programs were not all signed by the same team.');
  return teams[0];
}

// The app: the menu bar program, which opens the script beside it in Terminal (tray/src/mac/install.rs).
export function makeApp(work, { program, script, version, identity }) {
  const app = join(work, APP), inside = join(app, 'Contents');
  rmSync(app, { recursive: true, force: true });
  for (const folder of ['MacOS', 'Resources']) mkdirSync(join(inside, folder), { recursive: true });
  copyFileSync(program, join(inside, 'MacOS', TRAY_MAC));
  chmodSync(join(inside, 'MacOS', TRAY_MAC), 0o755);
  copyFileSync(script, join(inside, 'Resources', basename(script)));
  writeFileSync(join(inside, 'Resources/app.icns'), icon());
  writeFileSync(join(inside, 'Info.plist'), infoPlist(version));
  tool('/usr/bin/plutil', ['-lint', join(inside, 'Info.plist')], 'The app\'s Info.plist is not valid.');
  signApple(app, ID, identity);
  return app;
}

export function zipApp(app, to) {
  rmSync(to, { force: true });
  tool('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, to], 'The app could not be packed.');
  return to;
}

// Apple's check of the app. Its answer is read, since the exit code of a refusal is not documented. The ticket goes on the app.
export function notarize(app, work, profile, say) {
  const zip = zipApp(app, join(work, 'to-apple.zip')), xcrun = (...args) => spawnSync('/usr/bin/xcrun', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  say('Sending the app to Apple\'s check and waiting for its answer');
  const sent = xcrun('notarytool', 'submit', zip, '--keychain-profile', profile, '--wait', '--output-format', 'json');
  const answer = (() => { try { return JSON.parse(sent.stdout); } catch { return {}; } })();
  if (answer.status !== 'Accepted') throw new Error('Apple did not accept the app: ' + (answer.status ?? (sent.error?.message ?? (sent.stderr || sent.stdout).trim().slice(-1500))) + '.' +
    (answer.id ? '\n' + xcrun('notarytool', 'log', answer.id, '--keychain-profile', profile).stdout : ''));
  rmSync(zip, { force: true });
  tool('/usr/bin/xcrun', ['stapler', 'staple', app], 'Apple\'s ticket could not be put on the app.');
}

// What keeps a finished .zip from being given to other people, read from the file itself.
export function macFaults(file) {
  const work = mkdtempSync(join(realpathSync.native(tmpdir()), 'askerdo-check-'));
  try {
    tool('/usr/bin/ditto', ['-x', '-k', file, work], 'The file could not be unpacked.');
    const app = join(work, APP), inside = join(app, 'Contents/Resources'), script = join(inside, readdirSync(inside).find(name => name.endsWith('.command')) ?? 'none');
    const size = statSync(script).size, open = openSync(script, 'r'), head = Buffer.alloc(4096);
    let facts;
    try {
      facts = headOf(head.toString('latin1', 0, readSync(open, head, 0, 4096, 0)));
      if (!facts || facts.size >= size) throw new Error('The script in the app is not a whole package.');
      const payload = Buffer.alloc(facts.size);
      readSync(open, payload, 0, facts.size, size - facts.size);
      writeFileSync(join(work, 'payload.tar.gz'), payload);
    } finally { closeSync(open); }
    tool('/usr/bin/tar', ['-xzf', join(work, 'payload.tar.gz'), '-C', work, './manifest.json', './native', './app/assets/' + TRAY_MAC], 'The package in the app could not be unpacked.');
    const { native } = JSON.parse(readFileSync(join(work, 'manifest.json'), 'utf8'));
    developerOf([app, join(work, 'app/assets', TRAY_MAC), ...Object.values(native).map(({ digest }) => join(work, 'native', digest, 'AskerDoT3'))]);
    tool('/usr/bin/xcrun', ['stapler', 'validate', app], 'Apple\'s ticket is not on the app.');
    tool('/usr/sbin/spctl', ['-a', '-t', 'exec', '-vv', app], 'macOS would not open the app on another Mac.');
    return [];
  } catch (error) { return [error.message]; } finally { rmSync(work, { recursive: true, force: true }); }
}
