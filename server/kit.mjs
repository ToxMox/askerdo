/* The board kit: a folder a Docker host with no Claude Code builds and runs.
   It reads only server/ and the compose.yaml beside it, so it runs from the plugin folder. */
import { chownSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newNotifyKey } from './notify-key.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/* A zone the image's Node knows; the PC running the kit lends its own when none is named. */
function zoneOf(tz) {
  const z = String(tz || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC').trim();
  try { new Intl.DateTimeFormat('en', { timeZone: z }); } catch {
    throw new Error('the time zone ' + JSON.stringify(z) + ' is not one Node knows: name it as Area/City, for example Europe/Berlin');
  }
  return z;
}

function swap(text, from, to, what) {
  if (!from.test(text)) throw new Error('compose.yaml no longer has the ' + what + ' line the kit rewrites');
  return text.replace(from, to);
}

/* .env beside compose.yaml, which compose reads by itself; a kit without it still starts */
const KEY_SETTING = 'ASKERDO_NOTIFY_KEY: ${ASKERDO_NOTIFY_KEY:-}';

/* The repo's compose file with the kit's port and zone written in, the unlocking key read from .env,
   and host folders beside it in place of the named volumes, so a restore there is a plain copy. */
export function kitCompose(text, { port, tz }) {
  let t = swap(text, /^# Port and zone:.*\n/m, '', 'port and zone comment');
  t = swap(t, /^(\s+- )"[^"]+:[^"]+"$/m, '$1"' + port + ':' + port + '"', 'port');
  t = swap(t, /^(\s+ASKERDO_PORT: )"[^"]+"$/m, '$1"' + port + '"', 'ASKERDO_PORT');
  t = swap(t, /^(\s+TZ: ).*$/m, '$1' + tz, 'TZ');
  t = swap(t, /^(\s+- )askerdo-data:\/data$/m, '$1./data:/data', 'data volume');
  t = swap(t, /^(\s+- )askerdo-backups:\/backups$/m, '$1./backups:/backups', 'backups volume');
  t = swap(t, /^(\s+)#[^\n]*\n\s+ASKERDO_NOTIFY_KEY_FILE: .*$/m, "$1# the key that opens the board's saved notification keys, kept in .env\n$1" + KEY_SETTING.replace(/\$/g, '$$$$'), 'unlocking key');
  t = swap(t, /^\s+#[^\n]*\n\s+command: .*\n/m, '', 'command');
  t = swap(t, /^\s+- askerdo-key:\/key\n/m, '', 'key volume');
  return swap(t, /\n(#[^\n]*\n)*volumes:\n[\s\S]*$/, '', 'top-level volumes');
}

const readme = ({ port, tz }) => `AskerDo board kit

This folder builds and runs the AskerDo board on a Docker host with the compose
plugin; the host needs no Claude Code. In this folder, run:

  docker compose up -d --build

The board listens on port ${port}, in the time zone ${tz}. While no PC is on it, its
start prints a setup code to its log:

  docker compose logs board

On the first PC, run /askerdo:configure and give it the board address,
http://<this host>:${port}, and that code. It works until the first PC joins; a
restart replaces it, and while no PC has joined,
docker exec askerdo node /app/server/cli.mjs setup-code prints a fresh one. Every
later PC joins with a code from a PC already on the board.

A PC without Claude joins from its own AskerDo checkout instead, not on this host:

  node bin/askerdo.mjs join http://<this host>:${port} <code>

The first PC can add --seed, which puts its saved reply options on the empty board.

The database lives in data/ and the backups in backups/, beside this file. Keep the
folder on a local disk of the host, never a network share or a FUSE path such as
Unraid's /mnt/user. A restore is a plain copy into data/ while the board is stopped.
The file .env holds the key that opens the notification keys saved on the board: copy it
with the folder (its name starts with a dot, so some tools hide it) and never share it.

To update, replace server/ with the new release's, then run in this folder:

  docker compose build
  docker run --rm -v "\${PWD}:/kit" askerdo-board node /app/server/cli.mjs kit /kit --update
  docker compose up -d

The second line adds what an older kit lacks and changes none of your settings.

On an Unraid host, run chown -R 99:100 data backups in this folder after the first
start, so the appdata share can edit them (Docker creates them owned by root).
`;

/* writeKit(dir, { port, tz }): refuses a folder that holds anything. */
export function writeKit(dir, { port = 17480, tz, root = ROOT } = {}) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('--port takes a port number, 1 to 65535: ' + port);
  const zone = zoneOf(tz);
  const out = resolve(String(dir || ''));
  if (!dir) throw new Error('kit needs a folder to write into');
  if (existsSync(out) && readdirSync(out).length) throw new Error(out + ' is not empty: name a new or empty folder for the kit, or add --update for a kit that is there');
  const compose = kitCompose(readFileSync(join(root, 'compose.yaml'), 'utf8'), { port: p, tz: zone });
  mkdirSync(out, { recursive: true });
  cpSync(join(root, 'server'), join(out, 'server'), { recursive: true });
  writeFileSync(join(out, 'compose.yaml'), compose);
  /* the build reads server/ alone; the board's own folders stay out of each rebuild */
  writeFileSync(join(out, '.dockerignore'), '*\n!server\n');
  writeFileSync(join(out, '.env'), 'ASKERDO_NOTIFY_KEY=' + newNotifyKey() + '\n', { mode: 0o600 });
  writeFileSync(join(out, 'README.txt'), readme({ port: p, tz: zone }));
  return { dir: out, port: p, tz: zone, zoneNamed: Boolean(tz) };
}

/* The .env text with a key in it; a key that is there stays */
function envWithKey(text) {
  if (/^[ \t]*(?:export[ \t]+)?ASKERDO_NOTIFY_KEY[ \t]*=[ \t]*["']?[^\s#"']/m.test(text)) return text;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return text + (text && !text.endsWith('\n') ? eol : '') + 'ASKERDO_NOTIFY_KEY=' + newNotifyKey() + eol;
}

/* compose.yaml with the unlocking key's line after the port's, in the list or map form the file uses;
   null when it has no such place, unchanged when it names a key already */
function composeWithKey(text) {
  if (/^[ \t]*(?:-[ \t]*)?["']?ASKERDO_NOTIFY_KEY(?:_FILE)?["']?[ \t]*[:=]/m.test(text)) return text;
  const at = /^([ \t]+)(-[ \t]*["']?)?ASKERDO_PORT[ \t]*[:=][^\r\n]*(\r?\n)/m.exec(text);
  if (!at) return null;
  const line = at[1] + (at[2] ? '- ' + KEY_SETTING.replace(': ', '=') : KEY_SETTING) + at[3];
  const end = at.index + at[0].length;
  return text.slice(0, end) + line + text.slice(end);
}

/* A kit that is there: this release's server/ and an unlocking key when it has none. Its port, zone,
   folders and every other line stay. `key` is false when compose.yaml has no place for the line. */
export function updateKit(dir, { root = ROOT } = {}) {
  const out = resolve(String(dir || ''));
  const compose = join(out, 'compose.yaml');
  const env = join(out, '.env');
  if (!dir || !existsSync(compose) || !existsSync(join(out, 'server', 'Dockerfile'))) throw new Error(out + ' is not a board kit: it has no compose.yaml with server/ beside it');
  const from = join(root, 'server');
  /* the image has no compose.yaml: run from one, the kit's server/ may be newer than the image's, so it stays */
  if (existsSync(join(root, 'compose.yaml')) && resolve(from) !== join(out, 'server')) {
    rmSync(join(out, 'server'), { recursive: true, force: true });
    cpSync(from, join(out, 'server'), { recursive: true });
  }
  const had = readFileSync(compose, 'utf8');
  const next = composeWithKey(had);
  /* a line of the user's own naming a key elsewhere needs none in .env */
  if (next !== null && next.includes('${ASKERDO_NOTIFY_KEY')) {
    const made = !existsSync(env);
    const was = made ? '' : readFileSync(env, 'utf8');
    const now = envWithKey(was);
    if (now !== was) writeFileSync(env, now, { mode: 0o600 });
    /* a container's root made it in the host's folder, whose owner runs compose */
    if (made && process.getuid && process.getuid() === 0) { const { uid, gid } = statSync(out); chownSync(env, uid, gid); }
  }
  if (next !== null && next !== had) writeFileSync(compose, next);
  return { dir: out, key: next !== null, line: KEY_SETTING };
}
