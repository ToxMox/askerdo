// A popup can identify its local T3 owner without sharing a thread id
// with the board, a remote notification service or another computer.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isOwner } from './t3-owner.mjs';

export function questionTargetKey(address, session) {
  if (typeof address !== 'string' || !isOwner(session)) return;
  const url = URL.parse(address);
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) return;
  return createHash('sha256').update(JSON.stringify([url.origin, url.pathname.replace(/\/+$/, ''), session])).digest('hex');
}

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_:-]{1,1024}$/.test(id);

// Plain text for the local tray only. Never use this label to find a chat.
export function popupTitle(value) {
  if (typeof value !== 'string') return '';
  const line = value.replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, ' ').trim();
  const chars = Array.from(line);
  return chars.length <= 120 ? line : chars.slice(0,119).join('') + '\u2026';
}

export async function questionTarget(directory, address, session, question, forPopup = false) {
  try {
    const key = questionTargetKey(address, session);
    if (!key || !isAbsolute(directory) || !/^Q[1-9][0-9]{0,8}$/.test(question)) return;
    const file = join(directory, 'desktop', key + '.target');
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 512) return;
    const { port, token, expiresAt } = JSON.parse(readFileSync(file, 'utf8'));
    if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof token !== 'string' ||
        !/^[a-f0-9]{64}$/.test(token) || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return;
    const response = await fetch('http://127.0.0.1:' + port + '/target', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(1200),
      headers:{ Authorization:'Bearer ' + token, 'X-AskerDo-Work':key, 'X-AskerDo-Question':question,
        ...(forPopup && {'X-AskerDo-Popup':'1'}), Connection:'close' },
    });
    if (!response.ok) return;
    const { environmentId, threadId, provider, title } = await response.json();
    const label = forPopup && popupTitle(title);
    if (validId(environmentId) && validId(threadId) && ['codex','claude','antigravity'].includes(provider) &&
        expiresAt > Date.now()) return { environmentId, threadId, provider, ...(label && {title:label}) };
  } catch { /* An unavailable owner leaves the ordinary board alert alone. */ }
}
