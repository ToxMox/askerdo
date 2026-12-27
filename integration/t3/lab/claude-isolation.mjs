// These scripted endpoints never need real project instructions. A temporary
// directory may itself live below the user's home on Windows.
import assert from 'node:assert/strict';
import { lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// Enforce isolation before a provider, plugin or loopback listener starts.
// A disabled instruction switch and the endpoint canary are extra checks.
// The lab never reads personal instruction files to determine their content.
export function checkAncestors(parent, profile, inspect) {
  assert.ok(isAbsolute(parent) && isAbsolute(profile), 'Use absolute lab and profile folders');
  const fromProfile = relative(profile, parent);
  assert.ok(isAbsolute(fromProfile) || fromProfile === '..' || fromProfile.startsWith('..' + sep),
    'Choose a scratch folder outside the user profile for Claude tests');
  for (let dir = parent; ; dir = dirname(dir)) {
    const current = inspect(dir);
    assert.ok(current?.isDirectory() && !current.isSymbolicLink(), 'Unexpected lab ancestor');
    for (const name of ['.claude', 'CLAUDE.md', 'CLAUDE.local.md', '.git']) {
      if (inspect(join(dir, name))) throw new Error('Claude lab requires an instruction-free parent tree');
    }
    if (dir === dirname(dir)) break;
  }
  return parent;
}

export function checkedClaudeParent(parent) {
  const full = realpathSync.native(parent);
  assert.equal(relative(resolve(parent), full), '', 'Refusing redirected Claude scratch parent');
  const profile = realpathSync.native(process.env.USERPROFILE);
  return checkAncestors(full, profile, path => lstatSync(path, { throwIfNoEntry: false }));
}

export const disableParentInstructions = Object.freeze({ CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' });
const canary = 'ASKERDO_PARENT_INSTRUCTIONS_MUST_BE_ABSENT';

export function forbidParentInstructions(home) {
  assert.match(basename(home), /^askerdo-(?:(?:claude-(?:adapter|window|notice)|saved)-[a-zA-Z0-9]+|packaged-[a-zA-Z0-9]{6})$/);
  writeFileSync(join(home, 'CLAUDE.md'), canary + '\n', { flag: 'wx' });
}

// Return only a verdict. Diagnostics must never contain real environment
// values or excerpts of arbitrary request text, even if this check fails.
export function privateClaudeRequest(body, home, profile) {
  const normalize = value => value.replace(/\\+/g, '/').toLowerCase();
  if (!body || !home || !profile || normalize(home) === normalize(profile)) return false;
  const allowed = normalize(home).replace(/\/+$/, '');
  const forbidden = normalize(profile).replace(/\/+$/, '');
  if (!allowed || !forbidden) return false;
  const text = normalize(JSON.stringify(body));
  if (text.includes(canary.toLowerCase()) || text.includes(allowed + '/..')) return false;
  const escaped = allowed.replace(/[.*+?^${}|[\]\\]/g, '\\$&');
  return !text.replace(new RegExp(escaped + '(?=$|[/\\s\\x22\\x27\\x60),])', 'g'), '').includes(forbidden);
}
