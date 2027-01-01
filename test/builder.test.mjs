/* Golden-fixture tests: for identical inputs lib/builder.js must reproduce each
 * fixture byte for byte, inside the output-style frontmatter. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOutputStyle, buildChatPreferences, buildPaletteMarkdown, buildModSection, buildSurfaceSection } from '../lib/builder.js';
import { threadToolsFor, toolsFor } from '../lib/board-tools.mjs';
import { forT3, t3Contract, t3Portable, unusedSwaps } from '../lib/t3-text.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fix = (name) => readFileSync(join(here, 'fixtures', name), 'utf8');

const base = {
  weather: true, forecast: true, tasks: true, docs: true, fold: true,
  decision: true, diff: true, emdash: true, visual: true, interactive: true,
  ids: true,
  queue: 'text',
  dlg: 'blockers',
};
const cases = {
  'defaults': { ...base },
  'weather-off': { ...base, weather: false },
  'forecast-off': { ...base, forecast: false },
  'docs-off': { ...base, docs: false, dlg: 'free' },
  'dlg-ban': { ...base, dlg: 'ban', tasks: false },
  'ids-off': { ...base, ids: false },
};
const customRules = [
  'Ship notes. When a change lands, name the branch and say whether CI is green.',
  'Never guess at pricing or quotas: look the number up and cite the line you read it from.',
];
const styleCases = {
  ...cases,
  'custom-rules': { ...base, custom: customRules },
  'queue-off': { ...base, queue: 'off' },
  'queue-hub': { ...base, queue: 'hub' },
};

/* The output style is the only carrier the plugin installs, so its whole file
 * (frontmatter, generated-file stamp, contract body) is what gets pinned. */
for (const [key, cfg] of Object.entries(styleCases)) {
  test('output style fidelity: ' + key, () => {
    assert.equal(buildOutputStyle(cfg), fix(key + '.output-style.md'));
  });
}

for (const [key, cfg] of Object.entries(cases)) {
  test('chat preferences fidelity: ' + key, () => {
    assert.equal(buildChatPreferences(cfg), fix(key + '.chat-prefs.txt'));
  });
}

test('custom rules are never rewritten to satisfy the em-dash ban', () => {
  const kept = 'Keep my dashes \u2014 they are mine \u2013 all of them.';
  const out = buildOutputStyle({ ...base, custom: [kept + '   \n'] });
  assert.ok(out.includes('. ' + kept + '\n'));
});

test('palette fidelity', () => {
  assert.equal(buildPaletteMarkdown(), fix('palette.md'));
});

test('docsPath override rewrites both capability-doc references; the per-surface sections carry the rules', () => {
  const c = buildOutputStyle({ ...base, docsPath: '/plug/docs/' });
  assert.ok(c.includes('`/plug/docs/desktop-capabilities.md`'));
  assert.ok(c.includes('`/plug/docs/tui-capabilities.md`'));
  /* the docs are evidence, never reading; both sections ride whole, desktop first */
  const bare = { ...base, docs: false };
  assert.ok(!buildOutputStyle(bare).includes('capabilities.md'));
  for (const [s, cfg] of [[c, base], [buildOutputStyle(bare), bare]]) {
    assert.doesNotMatch(s, /read `[^`]*tui-capabilities\.md`/);
    const d = s.indexOf(buildSurfaceSection(cfg, 'desktop')), t = s.indexOf(buildSurfaceSection(cfg, 'terminal'));
    assert.ok(d > 0 && t > d);
  }
  assert.ok(c.includes('`/plug/docs/question-file.md`'));
  assert.ok(!c.includes('`docs/desktop-capabilities.md`'));
  const h = buildOutputStyle({ ...base, queue: 'hub', docsPath: '/plug/docs/' });
  assert.ok(h.includes('`/plug/docs/question-hub.md`'));
  assert.ok(h.includes('`/plug/docs/work-system.md`'));
  assert.ok(!h.includes('`docs/work-system.md`'));
});

test('legacy queue values coerce: widgets and true to text, false and unknown to off', () => {
  const text = buildOutputStyle({ ...base, queue: 'text' });
  const off = buildOutputStyle({ ...base, queue: 'off' });
  assert.ok(text.includes('Answering is typed'), 'the comparison target really is text mode');
  assert.ok(!off.includes('The question queue.'), 'the comparison target really is off mode');
  assert.equal(buildOutputStyle({ ...base, queue: 'widgets' }), text);
  assert.equal(buildOutputStyle({ ...base, queue: true }), text);
  assert.equal(buildOutputStyle({ ...base, queue: false }), off);
  assert.equal(buildOutputStyle({ ...base, queue: 'anything-else' }), off);
});

test('no em or en dashes in any output', () => {
  for (const cfg of Object.values(styleCases)) {
    assert.doesNotMatch(buildOutputStyle(cfg), /[\u2013\u2014]/);
  }
  for (const cfg of Object.values(cases)) {
    assert.doesNotMatch(buildChatPreferences(cfg), /[\u2013\u2014]/);
  }
});

/* the mod's own section, pinned like the style; the cases are the
   style cases that change it (queue mode, forecast, the toggles it names). */
const modCases = {
  'queue-hub': { ...base, queue: 'hub' },
  'defaults': { ...base },
  'forecast-off': { ...base, forecast: false, queue: 'hub' },
  'ids-off': { ...base, ids: false, emdash: false, queue: 'hub' },
};
for (const [key, cfg] of Object.entries(modCases)) {
  test('mod section fidelity: ' + key, () => {
    assert.equal(buildModSection(cfg), fix(key + '.mod-section.md'));
  });
}

test('the mod section carries the ask tool in hub mode only, and names its checks by the toggles (no hand, no codes)', () => {
  const hub = buildModSection(modCases['queue-hub']);
  assert.ok(hub.includes('`ask` tool'));
  /* every surface writes the whole question; on the desktop the mod hides it under the card */
  const side = (s) => buildSurfaceSection(modCases['queue-hub'], s, true);
  assert.ok(!hub.includes('the decision table'));
  assert.ok(side('desktop').includes('the mod hides it under the card') && side('desktop').includes('the answers with their tokens'));
  /* the ask tool takes a kind and names that kind's fields, never the free gist or crux */
  const asking = hub.match(/\*\*Asking\.\*\*[^\n]*/)[0];
  assert.deepEqual(toolsFor('the user').find((t) => t.name === 'ask').inputSchema.properties.kind.enum, ['look', 'choice', 'go', 'todo', 'general']);
  assert.ok(!/\b(gist|crux|getsYou|whyPick)\b/.test(asking));
  assert.ok(side('terminal').includes('the mod hides nothing'));
  /* T3's texts are the builder's with what T3 lacks swapped out: each swap still finds its source, and
     none of what is left names the Claude app's screen, its tools or a command T3 does not run */
  const style = buildOutputStyle(modCases['queue-hub']).split('\n### On the desktop app')[0];
  assert.deepEqual(unusedSwaps(style), []);
  assert.doesNotMatch(forT3(style), /names line|Needs-you band|Browser pane|desktop|visualize|AskUserQuestion|\/askerdo |squat boxes/);
  /* every T3 thread is told of one place to ask, and never of a tool the plugin does not have */
  const t3 = t3Contract(modCases['queue-hub']);
  const named = new Set(['delegate_task', ...toolsFor('the user').map((t) => t.name)]);
  for (const text of [t3.thread, t3Portable()]) {
    assert.match(text, /\*\*One place to ask\.\*\* Every question goes through `ask`/);
    assert.doesNotMatch(text, /askerdo_(?:task|propose|record|handoff|place)\b/);
    for (const [, tool] of text.matchAll(/with (?:the )?`([a-z]+_[a-z_]+)`/g)) assert.ok(named.has(tool), tool);
  }
  /* in T3 a conversation is a thread, and what a thread starts is an agent */
  for (const text of [t3.thread, t3.worker, t3Portable(), forT3(style), JSON.stringify(threadToolsFor('the user'))]) assert.doesNotMatch(text, /\b(?:this session|(?:this|T3) chat|worker|companion|helper)\b/i);
  /* a handoff close hands the user the resume command alone in a copy block, and a close without it is flagged */
  assert.ok(hub.includes('`/askerdo resume TR-n` alone in a fenced copy block') && hub.includes("without the resume command's copy block"));
  assert.ok(hub.includes('writes no names line and no remark that none are open'));
  /* the app hides the band whenever the next-step box has height */
  assert.ok(hub.includes('next-step box carries the recap alone, never a question or a button'));
  /* the reply after a delivery opens with a receipt line, in hub mode only */
  assert.ok(hub.includes('in a receipt') && !buildModSection(modCases.defaults).includes('in a receipt'));
  /* nothing a session reads before the mod's first depth note names a depth */
  assert.ok(!hub.includes('percent') && !buildOutputStyle(base).includes('percent'));
  assert.ok(hub.includes('`/askerdo handoff`') && hub.includes('the shelf'));
  assert.ok(hub.includes('em and en dashes') && hub.includes('a footer state that disagrees with line 1'));
  assert.ok(!hub.includes('a raised hand with nothing owed') && !hub.includes('bare IDs'));
  /* the held track is free, ready-now work first among its ready work; last or off it asks with four presses */
  assert.ok(hub.includes('first among that track\'s ready work') && !hub.includes('last resort'));
  /* the confirmed statement is carried, the words stay in the record */
  assert.ok(toolsFor('the user').find((t) => t.name === 'decide').description.includes('(confirmed)'));
  /* a ruling is meant to last; a one-off instruction is carried out or noted on its task */
  const rulings = hub.match(/\*\*Rulings are recorded[^\n]*/)[0];
  assert.ok(rulings.includes('beyond the moment') && rulings.includes('this day or one step') && rulings.includes('not recorded'));
  assert.ok(rulings.includes('`note` on that task') && rulings.includes('ends when the task does'));
  assert.ok(!buildModSection(modCases.defaults).includes('`ask` tool'));
  const off = buildModSection(modCases['ids-off']);
  assert.ok(!off.includes('em and en dashes'));
  const plain = buildModSection(modCases['forecast-off']);
  assert.ok(!plain.includes('a footer state') && !plain.includes('\u{1F64B}'));
  for (const cfg of Object.values(modCases)) assert.doesNotMatch(buildModSection(cfg), /[\u2013\u2014]/);
});
