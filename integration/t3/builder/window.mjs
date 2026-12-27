// A finished window as the builder offers it and a PC takes it: two files with flat names, so any web folder can hold them.
// The builder signs what it says about the window with its own key, and a PC takes only what that key signed (docs/t3/builder.md).
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';

const NIGHTLY = /^\d+\.\d+\.\d+-nightly\.\d{8}\.\d+$/, COMMIT = /^[a-f0-9]{40}$/, SHA = /^[a-f0-9]{64}$/;
export const ADDRESS = /^(https?:\/\/[^\s#]+)#([A-Za-z0-9_-]{43})$/;
// Where a PC looks that has no builder of its own: the files of one release, and the key they are signed with.
export const WINDOWS = 'https://github.com/ToxMox/askerdo/releases/download/t3-windows#I4PqSP8Y1ppL1dxGOXhYSGBZZMMA1oFBPb229f6SXPk';
export const nightly = name => { const t3 = String(name).replace(/^v/, ''); return NIGHTLY.test(t3) ? t3 : null; };

export function windowName(commit, t3) {
  if (!COMMIT.test(commit) || !NIGHTLY.test(t3)) throw new Error('No window is named for ' + commit + ' and ' + t3 + '.');
  return 'window-' + commit.slice(0, 12) + '-' + t3;
}

export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

export const newKey = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
export const publicOf = pem => createPublicKey(createPrivateKey(pem)).export({ format: 'jwk' }).x;
// The words that were signed travel as they are, since the same facts can be written in more than one way.
export function signed(facts, pem) {
  const said = JSON.stringify({ format: 1, ...facts });
  return JSON.stringify({ said, signature: sign(null, Buffer.from(said), createPrivateKey(pem)).toString('base64url') });
}

// What the builder says about the window for one AskerDo and one T3. Throws at anything that key did not sign.
export function readSigned(text, key, { commit, t3 }) {
  const { said, signature } = JSON.parse(text);
  const from = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key }, format: 'jwk' });
  if (typeof said !== 'string' || typeof signature !== 'string' || !verify(null, Buffer.from(said), from, Buffer.from(signature, 'base64url')))
    throw new Error('It is not signed with the key set on this PC.');
  const facts = JSON.parse(said);
  if (facts.format !== 1 || facts.commit !== commit || facts.t3 !== t3 || facts.entry?.release !== 'v' + t3) throw new Error('It is for another AskerDo or T3.');
  if (!SHA.test(facts.selected) || !SHA.test(facts.sha256) || !Number.isSafeInteger(facts.size)) throw new Error('What it says about itself is incomplete.');
  return facts;
}
