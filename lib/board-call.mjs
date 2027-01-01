/* The PC side's one way to the board: boardCall(name, input, opts) runs a
   board verb over the transport the board URL names, ASKERDO_BOARD_URL over
   `boardUrl` in the data dir's config.json. memory: and file: run the verbs in
   process, http(s): calls a board server; with no setting it refuses, so nothing
   reaches a real board by default. */
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { lookup as dnsLookup } from 'node:dns/promises';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { Agent as HttpAgent, request as httpRequest } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { noBoardYet } from './launcher.mjs';
import { storeRoot } from './node-helpers.mjs';
import { sharedName } from './project-id.mjs';
import { API, KINDS_DRAWN, KINDS_HEADER, PROTOCOL, PROTOCOL_HEADER, WEB, protocolMessage, protocolWords } from '../server/paths.mjs';

export class BoardCallError extends Error {
  constructor(message, { status, data } = {}) {
    super(message);
    if (status !== undefined) this.status = status;
    if (data) this.data = data;
  }
}

const theirProtocol = (status, data) => (Number(status) === 426 && data && Number.isInteger(data.protocol) && data.protocol !== PROTOCOL ? data.protocol : null);

/* A board's refusal; a board on another protocol is said from this PC's side, since an older
   board's own words name no way to update */
function refusal(status, reply, fallback) {
  const data = reply && reply.data;
  const theirs = theirProtocol(status, data);
  return new BoardCallError(theirs !== null ? protocolMessage(PROTOCOL, theirs) : reply && reply.error ? reply.error : fallback, { status, data });
}

/* The PC's problem when the board refused its protocol, as askerdo status lists one, else null */
export function protocolProblem(e) {
  const theirs = e ? theirProtocol(e.status, e.data) : null;
  if (theirs === null) return null;
  const { side, says, fix, copy } = protocolWords(PROTOCOL, theirs);
  return { key: 'board', side, says, fix, ...(copy ? { copy } : {}), pc: PROTOCOL, board: theirs };
}

import { boardToken, boardUrl } from './board-setting.mjs';
export { boardToken, boardUrl, useSavedOptions } from './board-setting.mjs';

const schemeOf = (url) => ((/^([a-z][a-z0-9+.-]*):/i.exec(url) || [])[1] || '').toLowerCase();
const isHttp = (url) => ['http', 'https'].includes(schemeOf(url));

/* The caller as the verbs read it: the session and its PC, the user's chip, else the
   CLI; strict and inherit are the question verbs' options. */
const ACTOR_KEYS = ['session', 'pc', 'user', 'by', 'now'];
const OPT_KEYS = ['strict', 'inherit', 'now'];
function pick(opts, keys) {
  const a = {};
  for (const k of keys) if (opts && opts[k] !== undefined && opts[k] !== null && opts[k] !== '') a[k] = opts[k];
  return a;
}

/* One database per URL per process, migrated on first open; the server modules
   load only when a local board is named, so a plain CLI run never opens SQLite. */
const boards = new Map();
/* a file: URL never opens the database a board server on this PC keeps, the live
   store's or the named store's, which would write past that server; real paths catch a junction */
const realOr = (p) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
/* the file itself (volume and file index), so a hard link or a UNC spelling names the same one */
const fileId = (p) => { try { const s = statSync(p, { bigint: true }); return s.ino ? s.dev + ':' + s.ino : null; } catch { return null; } };
const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b) || (fileId(a) !== null && fileId(a) === fileId(b));
async function refuseHosted(path, env) {
  const { readHost } = await import('./board-host.mjs');
  const roots = [storeRoot(homedir(), {})];
  try { roots.push(storeRoot(undefined, env)); } catch {}
  const real = realOr(path);
  for (const root of roots) {
    const host = readHost(root);
    if (host && samePath(real, realOr(host.db))) {
      throw new BoardCallError('the board URL ' + path + ' names the database a board server on this PC keeps; reach that board through its server');
    }
  }
}
function localBoard(url, scheme, env = process.env) {
  if (!boards.has(url)) {
    boards.set(url, (async () => {
      const [{ openDb }, { migrate }, { runVerb }] = await Promise.all([
        import('../server/db.mjs'), import('../server/migrate.mjs'), import('../server/verbs/index.mjs'),
      ]);
      const rest = url.slice(scheme.length + 1);
      if (scheme === 'file' && !rest) throw new BoardCallError('the board URL file: names no file');
      const path = scheme === 'memory' ? ':memory:' : rest.startsWith('//') ? fileURLToPath(url) : resolve(rest);
      if (scheme === 'file') await refuseHosted(path, env);
      const db = openDb(path);
      migrate(db);
      return { db, runVerb };
    })());
  }
  return boards.get(url);
}

/* ---- the http(s) transport ------------------------------------------------- */

const agents = { http: new HttpAgent({ keepAlive: true }), https: new HttpsAgent({ keepAlive: true }) };

function target(url, path) {
  const t = new URL(url.replace(/\/+$/, '') + path);
  const https = t.protocol === 'https:';
  return { t, send: https ? httpsRequest : httpRequest, agent: agents[https ? 'https' : 'http'] };
}

/* the board's own refusal (it answered with a status) in its words; '' for a network failure */
export const refusalOf = (e) => (e && Number(e.status) > 0 && e.message ? e.message : '');

const unreachable = (t, e) => new BoardCallError('the board at ' + t.origin + ' is unreachable (' + (e.code || e.message) + ')'
  /* macOS answers so until node has its Local Network permission */
  + (process.platform === 'darwin' && e.code === 'EHOSTUNREACH' ? '. If it is running, turn on node in System Settings, Privacy & Security, Local Network' : ''), { status: 0 });

/* A write that left this PC and got no reply may have run: never sent again. */
const mayHaveRun = (who, e) => Object.assign(new BoardCallError(who + ' dropped the call after it was sent ('
  + (e.code || e.message) + '): it may have run, so it was not sent again; check before trying again', { status: 0 }), { mayHaveRun: true });

/* well under the host's 30 s fetch limit, so a half-open connection frees its callers */
export const REQUEST_TIMEOUT_MS = 10000;

/* One request to a board server: JSON in, the reply's result out, a refusal as a
   BoardCallError carrying the board's own plain message and status. */
/* `step(label, t0)`: told the reply's parse, which runs on the caller's loop */
export function boardRequest(method, path, body, { url = boardUrl(), token = boardToken(), timeoutMs = REQUEST_TIMEOUT_MS, step } = {}) {
  if (!isHttp(url)) return Promise.reject(new BoardCallError('the board URL ' + (url || '(none)') + ' is not a board server'));
  const { t, send, agent } = target(url, path);
  const text = body === undefined ? '' : JSON.stringify(body);
  return new Promise((ok, fail) => {
    /* 'finish' is the whole request handed to the OS: before it, the board cannot have run anything */
    let sent = false;
    const broke = (e) => {
      clearTimeout(timer);
      fail(sent && method !== 'GET' ? mayHaveRun('the board at ' + t.origin, e) : unreachable(t, e));
    };
    const req = send(t, {
      method,
      agent,
      headers: {
        [PROTOCOL_HEADER]: String(PROTOCOL), [KINDS_HEADER]: KINDS_DRAWN, accept: 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(text ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}),
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        clearTimeout(timer);
        let reply;
        const p0 = performance.now();
        try { reply = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { reply = null; }
        if (step) step('parse ' + decodeURIComponent(t.pathname.split('/').pop()), p0);
        if (res.statusCode >= 200 && res.statusCode < 300 && reply) return ok(reply.result ?? null);
        fail(refusal(res.statusCode, reply, 'the board answered ' + res.statusCode));
      });
      res.on('error', broke);
    });
    const timer = setTimeout(() => {
      broke({ code: 'no reply in ' + (timeoutMs >= 1000 ? Math.round(timeoutMs / 1000) + ' s' : timeoutMs + ' ms') });
      req.destroy();
    }, timeoutMs);
    req.on('finish', () => { sent = true; });
    req.on('error', broke);
    req.end(text || undefined);
  });
}

/* ---- the local route ---------------------------------------------- */

const trimUrl = (u) => String(u || '').replace(/\/+$/, '');

/* The PC's local server for this board, from the file it writes while it runs
   (<store>/board/local.json), or null: on a PC every caller goes through it. */
export function localRoute(url = boardUrl(), env = process.env) {
  let root;
  try { root = storeRoot(undefined, env); } catch { return null; }
  try {
    const l = JSON.parse(readFileSync(join(root, 'board', 'local.json'), 'utf8'));
    return l && typeof l.url === 'string' && trimUrl(l.board) === trimUrl(url) ? l : null;
  } catch { return null; }
}

/* The local server's own address, for the tray's alert route (`<base>api/alert`):
   the board URL now names the board's overview, not this PC. */
export function localServerUrl(env = process.env) {
  try {
    const dir = join(storeRoot(undefined, env), 'board');
    const secret = readFileSync(join(dir, 'secret'), 'utf8').trim();
    const port = Number(readFileSync(join(dir, 'port'), 'utf8').trim());
    return /^[0-9a-f]{32}$/.test(secret) && Number.isInteger(port) ? 'http://askerdo.localhost:' + port + '/' + secret + '/' : null;
  } catch { return null; }
}

/* One call to the T3 connector in this PC's local server, board or none; null when no server answers. */
export async function localT3(body, { env = process.env, timeoutMs = 45000 } = {}) {
  let url;
  try { url = JSON.parse(readFileSync(join(storeRoot(undefined, env), 'board', 'local.json'), 'utf8')).url; } catch { return null; }
  let reply;
  try {
    const res = await fetch(url + '/t3', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    /* a server from before the connector has no such route */
    if (res.status === 404) return null;
    reply = await res.json();
  } catch { return null; }
  if (!reply || reply.ok !== true) throw new BoardCallError((reply && reply.error) || 'the local server gave no answer');
  return reply.result;
}

/* `{ result, stale }`; an error marked `local` means nothing reached the local server */
function postLocal(local, name, body) {
  const t = new URL(local.url + '/verbs/' + encodeURIComponent(name));
  const text = JSON.stringify(body);
  return new Promise((ok, fail) => {
    let sent = false;
    /* only a call that never left falls through to the board; one that left may have run */
    const broke = (e) => fail(sent ? mayHaveRun('the local server', e)
      : Object.assign(new BoardCallError('the local server is not running (' + (e.code || e.message) + ')', { status: 0 }), { local: true }));
    const req = httpRequest(t, {
      method: 'POST', agent: agents.http,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let reply;
        try { reply = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { reply = null; }
        if (res.statusCode >= 200 && res.statusCode < 300 && reply) return ok({ result: reply.result ?? null, stale: reply.stale === true });
        fail(new BoardCallError(reply && reply.error ? reply.error : 'the local server answered ' + res.statusCode, { status: res.statusCode, data: reply && reply.data }));
      });
      res.on('error', broke);
    });
    req.on('finish', () => { sent = true; });
    req.on('error', broke);
    req.end(text);
  });
}

export const STALE_NOTE = 'the board is offline: this read came from this PC\'s cache';

/* `opts.env` is the caller's environment when the local server runs a command for it;
   `opts.onStale(note)` hears a read the local server served from its offline cache;
   `opts.onLocal(root)` hears the signed root of a local server that just answered. */
export async function boardCall(name, input, opts = {}) {
  const env = opts.env || process.env;
  const url = boardUrl(env);
  if (!url) throw new BoardCallError('board not configured: ' + noBoardYet(env));
  const scheme = schemeOf(url);
  if (isHttp(url)) {
    const body = { input, ...pick(opts, ['session', 'user', 'by']), opts: pick(opts, OPT_KEYS) };
    /* one hop per PC: the local server talks to the board; a stale file falls through */
    const local = opts.direct ? null : localRoute(url, env);
    if (local) {
      let r;
      try { r = await postLocal(local, name, body); } catch (e) { if (!e.local) throw e; }
      if (r) {
        if (r.stale && typeof opts.onStale === 'function') opts.onStale(STALE_NOTE);
        /* local.json names <root>local: the server answering is the proof it is up */
        if (typeof opts.onLocal === 'function') opts.onLocal(new URL('.', local.url).href);
        return r.result;
      }
    }
    return boardRequest('POST', API + '/verbs/' + encodeURIComponent(name), body, { url, token: boardToken(env), timeoutMs: opts.timeoutMs });
  }
  if (scheme !== 'memory' && scheme !== 'file') {
    throw new BoardCallError('the board URL ' + url + ' names a transport this build cannot reach; use http:, https:, memory: or file:');
  }
  let board;
  try { board = await localBoard(url, scheme, env); } catch (e) { boards.delete(url); throw e; }
  const out = board.runVerb(board.db, name, input, pick(opts, ACTOR_KEYS), pick(opts, OPT_KEYS));
  /* handed back as plain JSON, as a board server would hand it */
  return out === undefined ? undefined : JSON.parse(JSON.stringify(out));
}

/* A single-use login link for the web views: the tray or the CLI opens it, and
   the phone gets one the same way. */
export const boardLoginLink = (next = '/', o) => boardRequest('POST', API + '/login-link', { next }, o);

/* A board answers a login link as http on the host it was called at; the link goes on the
   address this PC called instead, its scheme (a TLS proxy) and any path a proxy adds kept */
export function loginUrl(base, answered) {
  try {
    const a = new URL(answered);
    return trimUrl(base) + a.pathname + a.search + a.hash;
  } catch { return String(answered || ''); }
}

/* this PC's own names, and the any-address a board listens on: no phone opens them */
const loopName = (name) => /(^|\.)localhost$/.test(name) || ['::1', '::', '0.0.0.0'].includes(name) || /^127\./.test(name) || /^::ffff:(7f|127\.)/.test(name);
/* this PC's private IPv4s, 192.168 first; a virtual adapter's (VMs, WSL, Docker, VPNs) no phone shares */
const PRIVATE = [/^192\.168\./, /^10\./, /^172\.(1[6-9]|2\d|3[01])\./];
const VIRTUAL = /vethernet|wsl|hyper-v|vmware|vmnet|virtualbox|vbox|docker|^br-|^veth|virbr|zerotier|loopback|^tun|^tap|^utun/i;
const privateV4 = (a) => (a.family === 'IPv4' || a.family === 4) && !a.internal && PRIVATE.some((re) => re.test(String(a.address)));

/* The adapters that face the network: every physical one, and when none of those has a private
   address, the vEthernet adapter holding the default route, where a Hyper-V external switch puts
   the PC's LAN address (WSL's, Docker's and the Default Switch's never hold that route). */
function lanSide(nets, route) {
  const physical = Object.entries(nets || {}).some(([name, list]) => !VIRTUAL.test(name) && (list || []).some(privateV4));
  let via;
  return (name, list) => {
    if (!VIRTUAL.test(name)) return true;
    if (physical || !/vethernet/i.test(name)) return false;
    if (via === undefined) via = route() || null;
    return (list || []).some((a) => a.address === via);
  };
}

/* The local IPv4 of the lowest-metric default route, from route.exe: its numeric rows read the
   same in every locale. Null off Windows or when the read fails. */
export function defaultRouteAddress(platform = process.platform) {
  if (platform !== 'win32') return null;
  const root = process.env.SystemRoot;
  const r = spawnSync(root ? join(root, 'System32', 'route.exe') : 'route.exe', ['print', '-4', '0.0.0.0'], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
  let best = null;
  for (const m of String(r.stdout || '').matchAll(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+\S+\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d+)\s*$/gm)) {
    if (!best || Number(m[2]) < best.metric) best = { address: m[1], metric: Number(m[2]) };
  }
  return best ? best.address : null;
}

export function lanAddresses(nets = networkInterfaces(), route = defaultRouteAddress) {
  return lanOf(nets, lanSide(nets, route));
}

function lanOf(nets, lan) {
  const out = [];
  for (const [name, list] of Object.entries(nets || {})) {
    if (!lan(name, list)) continue;
    for (const a of list || []) {
      if (privateV4(a)) out.push({ address: a.address, rank: PRIVATE.findIndex((re) => re.test(String(a.address))) });
    }
  }
  return out.sort((a, b) => a.rank - b.rank).map((a) => a.address);
}

const ipNum = (ip) => {
  const p = String(ip).split('.');
  return p.length === 4 && p.every((n) => /^\d{1,3}$/.test(n) && n < 256) ? p.reduce((v, n) => v * 256 + Number(n), 0) | 0 : null;
};
/* an address on a virtual adapter's subnet here (a VM's NAT, a VPN): a phone reaches none */
function onVirtual(ip, nets, lan) {
  const n = ipNum(ip);
  return n !== null && Object.entries(nets || {}).some(([name, list]) => !lan(name, list) && (list || []).some((a) => {
    const at = ipNum(a.address), m = ipNum(a.netmask || '255.255.255.255');
    return at !== null && m !== null && (n & m) === (at & m);
  }));
}

/* The board's address a phone on the same network opens, or null: phones resolve no bare PC
   name (NetBIOS, LLMNR), so a bare name goes by an IPv4 it resolves to here that the board
   answers on, else (and a loopback one) by this PC's LAN IPv4s; a dotted name or an IP stays. */
export async function phoneUrl(url, { nets = networkInterfaces(), lookup = dnsLookup, answers = (u) => boardHealth(u, 1500), route = defaultRouteAddress } = {}) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const name = u.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!loopName(name) && /[.:]/.test(name)) return trimUrl(url);
  const lan = lanSide(nets, route);
  let named = [];
  if (!loopName(name)) {
    const rank = (ip) => { const i = PRIVATE.findIndex((re) => re.test(ip)); return i < 0 ? PRIVATE.length : i; };
    named = (await Promise.resolve(lookup(name, { family: 4, all: true })).then((r) => [].concat(r || []), () => []))
      .map((a) => String((a && a.address) || ''))
      .filter((ip) => ipNum(ip) !== null && !loopName(ip) && !/^169\.254\./.test(ip) && !onVirtual(ip, nets, lan))
      .sort((a, b) => rank(a) - rank(b));
  }
  for (const ip of new Set([...named, ...lanOf(nets, lan)])) {
    u.hostname = ip;
    if (await answers(trimUrl(u.href))) return trimUrl(u.href);
  }
  return null;
}

/* a single-use join code for a new PC, { code, expires, device? }; a
   `device` given is the only name the code takes. */
export const boardJoinCode = (device, o) => boardRequest('POST', API + '/join-code', device ? { device } : {}, o);

/* The address another PC joins at: a board this PC reaches on loopback (a Docker board here)
   is published beyond it, so another PC goes by the LAN address the phone link picks, and by
   this PC's name only when the board answers on none. */
export async function reachableUrl(url, { host = hostname(), ...pick } = {}) {
  let u;
  try { u = new URL(url); } catch { return trimUrl(url); }
  if (!loopName(u.hostname.replace(/^\[|\]$/g, '').toLowerCase())) return trimUrl(url);
  const lan = await phoneUrl(url, pick);
  if (lan || !host) return lan || trimUrl(url);
  u.hostname = host;
  return trimUrl(u.href);
}

/* The line a new PC can run with a minted code, the CLI's join-code and the tray's Add a PC
   page both print it: a fresh PC has no launcher, only the marketplace clone the install made. */
const joinArgs = (url, { code, device } = {}) => ' join ' + trimUrl(url) + ' ' + code + (device ? ' --device ' + device : '');
export const joinLine = (url, minted) => 'node "$HOME/.claude/plugins/marketplaces/askerdo/bin/askerdo.mjs"' + joinArgs(url, minted);
/* A plain join takes the hostname, a second device for a PC that had another name, so each place that mints a code says this. */
export const COMING_BACK = 'a PC that was on this board before keeps its name with a code minted for it: '
  + 'node "$HOME/.claude/askerdo/cli.mjs" join-code --device <board name>, the name listed under This PC on the board\'s Settings page, and the same --device on the join';
/* The same join on a PC without Claude, run from its AskerDo checkout. */
export const checkoutJoinLine = (url, minted) => 'node bin/askerdo.mjs' + joinArgs(url, minted);

/* A new PC's way onto the board: the code stands in for a token, so none is sent.
   Returns { device, token }. */
export const boardJoin = (url, code, device) => boardRequest('POST', API + '/join', { code, device }, { url, token: '' });

/* A hostname as a device name: the board takes letters, digits, dot, dash or underscore. */
export const deviceName = (raw) => String(raw || '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64) || 'pc';

/* The event stream. `after` is the saved cursor (omit it and a snapshot comes
   first); onEvent(name, data, id) gets activity, snapshot and ping, and the
   caller keeps the cursor (the local board saves it on disk). Returns { close }. */
/* the board's /health ({ ok, protocol, seq, version }), or null when it does not answer in time */
export function boardHealth(url = boardUrl(), timeoutMs = 3000) {
  if (!isHttp(url)) return Promise.resolve(null);
  const { t, send, agent } = target(url, '/health');
  return new Promise((done) => {
    const req = send(t, { agent, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { try { done(res.statusCode === 200 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null); } catch { done(null); } });
      res.on('error', () => done(null));
    });
    req.on('timeout', () => { req.destroy(); done(null); });
    req.on('error', () => done(null));
    req.end();
  });
}

export function boardEvents({ after, onEvent, onError, onOpen, onClose, url = boardUrl(), token = boardToken() } = {}) {
  if (!isHttp(url)) throw new BoardCallError('the board URL ' + (url || '(none)') + ' is not a board server');
  const { t, send } = target(url, API + '/events' + (after !== undefined && after !== null ? '?after=' + Number(after) : ''));
  const err = (e) => { if (onError) onError(e); };
  const req = send(t, {
    headers: { [PROTOCOL_HEADER]: String(PROTOCOL), [KINDS_HEADER]: KINDS_DRAWN, accept: 'text/event-stream', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  }, (res) => {
    res.setEncoding('utf8');
    let buf = '';
    if (res.statusCode !== 200) {
      res.on('data', (s) => { buf += s; });
      res.on('end', () => {
        let reply = null;
        try { reply = JSON.parse(buf); } catch {}
        err(refusal(res.statusCode, reply, 'the board answered ' + res.statusCode));
      });
      return;
    }
    /* onOpen and onClose let a caller keep its own connection state */
    if (onOpen) onOpen();
    if (onClose) res.on('close', () => onClose());
    res.on('data', (s) => {
      buf += s;
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        let name = 'message';
        let id;
        let data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event: ')) name = line.slice(7);
          else if (line.startsWith('id: ')) id = Number(line.slice(4));
          else if (line.startsWith('data: ')) data += line.slice(6);
        }
        if (!data || !onEvent) continue;
        try { onEvent(name, JSON.parse(data), id); } catch (e) { err(e); }
      }
    });
    res.on('error', err);
  });
  req.on('error', (e) => err(unreachable(t, e)));
  req.end();
  return { close: () => req.destroy() };
}

/* ---- board page URLs -------------------------------------------------------- */

/* `env` is the caller's when the local server runs a command for it */
export const webBase = (env = process.env) => { const u = boardUrl(env); return isHttp(u) ? u.replace(/\/+$/, '') : ''; };

/* A board page by kind, as boardUrl(root, kind, id) mints them: q, w and
   r are a record page by label, ws a workstream, needs-you the open set, root the
   overview. Null when the board is not a server (memory:, file:, none). */
export function pageUrl(kind, id, env) {
  const base = webBase(env);
  if (!base) return null;
  if (kind === 'root') return base + WEB.root();
  if (kind === 'q' || kind === 'w' || kind === 'r') return base + WEB.record(id);
  if (kind === 'ws') return base + WEB.workstream(id);
  if (kind === 'needs-you') return base + WEB.needsYou(id);
  throw new BoardCallError('unknown board page kind: ' + kind);
}

/* a record's page through a local server's signed root, whose /r/<key> mints a login link */
export const signedPage = (root, label) => String(root).replace(/\/+$/, '') + WEB.record(label);

/* The open set (one project's, by its shared name as register writes it, when a folder is given) and the overview. */
export const openSetUrl = ({ project } = {}, env) => pageUrl('needs-you', project ? sharedName(resolve(String(project))) : '', env);
export const localSetUrl = (env) => pageUrl('root', '', env);

/* ---- a board server for tests ------------------------------------------------ */

/* startBoard({ db }): an API server on 127.0.0.1 over `db` (a fresh in-memory
   board when none is given), its clock settable per request. Returns its URL, a
   device token, the database and close(). */
export async function startBoard({ db, device = 'test', port = 0, ...rest } = {}) {
  const [{ createApi, newToken }, { openDb }, { migrate }] = await Promise.all([
    import('../server/api.mjs'), import('../server/db.mjs'), import('../server/migrate.mjs'),
  ]);
  if (!db) { db = openDb(':memory:'); migrate(db); }
  const api = createApi({ db, clock: true, ...rest });
  const { port: p } = await api.listen(port, '127.0.0.1');
  const { token } = newToken(db, device);
  return { url: 'http://127.0.0.1:' + p, token, db, api, close: () => api.close() };
}
