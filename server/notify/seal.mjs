/* A key on its way to the board: many boards speak plain http, so the PC seals what was typed with the
   board's X25519 public key and a pair made for that one use. A PC imports this; nothing here keeps a key. */
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';

const MARK = 's1';
const SEALED_MAX = 32768;
/* a raw X25519 key in the two wrappings node reads */
const PRIVATE_HEAD = Buffer.from('302e020100300506032b656e04220420', 'hex');
const PUBLIC_HEAD = Buffer.from('302a300506032b656e032100', 'hex');

export class SealError extends Error {}

const b64 = (b) => Buffer.from(b).toString('base64url');
const rawPublic = (key) => key.export({ type: 'spki', format: 'der' }).subarray(PUBLIC_HEAD.length);

function publicOf(raw) {
  const b = Buffer.from(String(raw || ''), 'base64url');
  if (b.length !== 32) throw new SealError("that is not a board's public key");
  return createPublicKey({ key: Buffer.concat([PUBLIC_HEAD, b]), type: 'spki', format: 'der' });
}

/* The board's pair from 32 bytes made of its unlocking key: { publicKey, privateKey }. */
export function pairFrom(seed) {
  const privateKey = createPrivateKey({ key: Buffer.concat([PRIVATE_HEAD, seed]), type: 'pkcs8', format: 'der' });
  return { privateKey, publicKey: b64(rawPublic(createPublicKey(privateKey))) };
}

/* A short name for a public key, which a PC keeps and shows when it changes. */
export const fingerprint = (publicKey) => createHash('sha256').update(Buffer.from(String(publicKey), 'base64url')).digest('hex').slice(0, 16)
  .match(/.{4}/g).join(' ');

/* The kind and the field are bound in, so a sealed value cannot be handed in as another field. */
const aad = (kind, field) => Buffer.from('askerdo notify key ' + kind + '.' + field, 'utf8');
const wireKey = (shared, mine, theirs) => Buffer.from(hkdfSync('sha256', shared, Buffer.concat([mine, theirs]), 'askerdo notify seal', 32));

/* One key, sealed for the board: an opaque line. A webhook's headers go in as their object. */
export function seal(publicKey, kind, field, value) {
  const board = publicOf(publicKey);
  const once = generateKeyPairSync('x25519');
  const mine = rawPublic(once.publicKey);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', wireKey(diffieHellman({ privateKey: once.privateKey, publicKey: board }), mine, rawPublic(board)), iv);
  c.setAAD(aad(kind, field));
  const data = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return [MARK, b64(mine), b64(iv), b64(c.getAuthTag()), b64(data)].join('.');
}

/* The value back with the board's pair; the refusal never repeats what was handed in. */
export function unseal(pair, kind, field, sealed) {
  const parts = typeof sealed === 'string' && sealed.length <= SEALED_MAX ? sealed.split('.') : [];
  if (parts.length !== 5 || parts[0] !== MARK) throw new SealError(field + ' must be sealed for this board: add keys from one of your PCs');
  try {
    const [mine, iv, tag, data] = parts.slice(1).map((p) => Buffer.from(p, 'base64url'));
    const shared = diffieHellman({ privateKey: pair.privateKey, publicKey: publicOf(parts[1]) });
    const d = createDecipheriv('aes-256-gcm', wireKey(shared, mine, Buffer.from(pair.publicKey, 'base64url')), iv, { authTagLength: 16 });
    d.setAAD(aad(kind, field));
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString('utf8'));
  } catch {
    throw new SealError(field + ' was sealed for another board or another field: enter it again');
  }
}
