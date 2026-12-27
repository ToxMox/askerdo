// One on-demand context reading for a paired owner. Pure by design: no
// reminder claim, poll or board call, and no field beyond those named here.
import { wholePercent } from '../../lib/mod-core.mjs';

// The same cutoff as the owner reader's usage check.
const lifetime = 120_000;
const providers = { codex:'codex', antigravity:'antigravity', claudeAgent:'claude' };
const mark = n => Number.isSafeInteger(n) && n >= 1 && n <= 99;

function marks(meter) {
  const { on, window, wrap, strategy } = meter ?? {};
  if (typeof on !== 'boolean' || !mark(window) || !mark(wrap) || window >= wrap ||
      !['checkpoint', 'handoff'].includes(strategy)) return;
  return { on, strategy, unit:'percent', window, wrap };
}

function tokens(usage) {
  const { used, max } = usage ?? {};
  if (![used, max].every(Number.isSafeInteger) || used < 0 || max <= 0 || used > max) return;
  return { unit:'tokens', used, max, percent:wholePercent({ tokens:used, window:max }) };
}

// snapshot is the owner reset read. It omits depth for anything it could not
// verify, so a missing reading never says which check failed.
export function depthStatus(provider, snapshot, meter, now = Date.now()) {
  const name = providers[provider];
  if (!name) throw new Error('Unknown provider');
  const policy = marks(meter);
  const status = (state, usage) => ({ audience:'depth', provider:name, state, ...(usage && { usage }), ...(policy && { policy }) });
  if (name === 'claude') return status('unsupported');
  const { usedTokens, maxTokens, updatedAt } = snapshot?.depth ?? {};
  const usage = tokens({ used:usedTokens, max:maxTokens });
  if (!usage || !Number.isSafeInteger(updatedAt) || updatedAt > now) return status('missing');
  if (now - updatedAt >= lifetime || updatedAt <= (snapshot.compactedAt ?? 0)) return status('stale');
  return status('current', usage);
}

// Rebuild a helper's reply field by field. An earlier helper may answer with
// something else, which must never pass for a reading.
export function checkedDepth(value) {
  const { audience, provider, state, usage:rawUsage, policy:rawPolicy } = value ?? {};
  if (audience !== 'depth' || !Object.values(providers).includes(provider) ||
      !['current', 'missing', 'stale', 'unsupported'].includes(state)) return;
  const usage = state === 'current' ? tokens(rawUsage) : undefined;
  const policy = marks(rawPolicy);
  if ((state === 'current' && !usage) || (rawPolicy !== undefined && !policy)) return;
  return { audience, provider, state, ...(usage && { usage }), ...(policy && { policy }) };
}

export function depthText({ provider, state, usage, policy }) {
  const count = n => n.toLocaleString('en-US');
  const reading = {
    current:() => 'Context ' + count(usage.used) + ' of ' + count(usage.max) + ' tokens (' + usage.percent + '%)',
    missing:() => 'No current usage reading. The provider has not reported one for this turn, or it predates the last compaction or the two-minute limit.',
    stale:() => 'The last usage reading is out of date. Try again after the next model step.',
    unsupported:() => 'The AskerDo connector cannot read context usage for this provider.',
  }[state]();
  const first = policy?.strategy === 'checkpoint' ? 'record progress' : 'plan the handoff';
  const second = policy?.strategy === 'checkpoint' ? 'refresh the checkpoint' : 'write the handoff';
  return ['Provider ' + provider, reading, policy
    ? 'Reminders ' + (policy.on ? 'on' : 'off') + ', strategy ' + policy.strategy + '. Marks at ' + policy.window + '% (' + first +
      ') and ' + policy.wrap + '% (' + second + ') of the context window.'
    : 'The shared reminder marks could not be read.'].join('\n');
}
