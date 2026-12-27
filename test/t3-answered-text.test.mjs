import assert from 'node:assert/strict';
import test from 'node:test';
import { choice } from '../integration/t3/lab/sample.mjs';
import { answeredText } from '../integration/t3/ui/answeredText.ts';

// How a reply tells a choice: the ask, why, then the table.
const tellingMarkdown = ({ ask, because, options, pick, blocking }) => '**' + ask + '**\n\n' + (blocking ? 'Blocking. ' : 'Optional. ') + because +
  '\n\n|type|option|consequence|\n|-|-|-|\n' + options.map(o => '|' + o.type + '|' + o.option + (o.type === pick ? ' (recommended)' : '') + '|' + o.then + '|').join('\n');

const season = {
  requestId: 'weather', name: 'Weather', ask: 'Which season?', blocking: true,
  because: 'Pick a season and add a word.', pick: null,
  options: [{ type: 'a', option: 'Spring', then: 'Use spring.' }, { type: 'b', option: 'Winter', then: 'Use winter.' }],
};
const lead = 'Here is the test question.\n\n**Weather · 🔀 Choice** (blocks the weather test)\n\n';
const block = '**Which season?**\n\nThere\'s no recommended option. Pick a season and add a word.\n\n' +
  '|type|option|✅ you get|⚠️ the catch|\n|-|-|-|-|\n|a|Spring|Use spring.||\n|b|Winter|Use winter.||';
const guidance = '\n\nType 1a or 1b, with a word of your own.';
const live = lead + block + guidance;

function split(text, p) {
  const parts = answeredText(text, p);
  if (parts) assert.equal(parts.before + parts.question + parts.after, text);
  return parts;
}

test('the canonical telling and the live shape split verbatim, surrounding text kept', () => {
  const canonical = tellingMarkdown(choice);
  assert.deepEqual(split(canonical, choice), { before: '', question: canonical, after: '' });
  assert.deepEqual(split('Prefix.\n\n' + canonical + '\n', choice), { before: 'Prefix.\n\n', question: canonical, after: '\n' });
  assert.deepEqual(split(live, season), { before: lead, question: block, after: guidance });
  // The pick may carry its literal marker; an omitted marker is also the plain label.
  const marked = block.replace('|a|Spring|', '|a|Spring (recommended)|').replace('There\'s no recommended option. ', 'Blocking. ');
  assert.equal(split(lead + marked, { ...season, pick: 'a' }).question, marked);
});

test('a bare question and complete table without a reason still require one exact saved choice', () => {
  const table = '|type|option|consequence|\n|-|-|-|\n|a|Spring|Use spring.|\n|b|Winter|Use winter.|';
  const question = 'Which season?\n\n' + table;
  const before = 'A valid sample.\n\n**Weather** · Choose one.\n\n';
  const text = before + question + guidance;
  assert.deepEqual(split(text, season), { before, question, after: guidance });
  for (const wrong of [text.replace('season?', 'season? Extra text.'),
    text.replace(table, 'Different advice.\n\n' + table), text.replace('Use winter.', 'Use snow.'),
    text.replace('winter.|', 'winter.|\n|c|Summer|Extra|'), text + '\n\n**Which season?**',
    text + '\n\n' + table, text.replace('Which season?', '> Which season?'),
    text.replace('Which season?', '```md\nWhich season?'), text.replace('Winter', 'Spring')])
    assert.equal(split(wrong, season), undefined);
});

test('altered, incomplete, ambiguous or wrapped blocks are refused', () => {
  const refused = {
    'changed advice': live.replace('Use spring.', 'Use spring!'),
    'changed label': live.replace('|b|Winter|', '|b|Summer|'),
    'missing row': live.replace('\n|b|Winter|Use winter.||', ''),
    'extra row': live.replace(guidance, '\n|c|Autumn|Use autumn.||'),
    'line joins table': lead + block + '\nTrailing text',
    'unrelated catch text': live.replace('|Use winter.||', '|Use winter.|Cold|'),
    'extra column': live.replace('|⚠️ the catch|', '|⚠️ the catch|note|'),
    'recommended on a non-pick': live.replace('|b|Winter|', '|b|Winter (recommended)|'),
    'no-pick lead with a pick': null,
    'duplicate block': live + '\n\n' + block,
    'inside a fence': lead + '```md\n' + block + '\n```',
    'inside a quote': lead + block.split('\n').map(line => '> ' + line).join('\n'),
    'inside markup': lead + '<details>\n\n' + block + '\n\n</details>',
    'glued to a paragraph': 'Prefix.\n' + block,
  };
  for (const [name, text] of Object.entries(refused)) {
    const p = text === null ? { ...season, pick: 'a' } : season;
    assert.equal(split(text ?? live, p), undefined, name);
  }
  assert.equal(split(live, { ...season, review: { kind: 'general', steps: [] } }), undefined, 'rich kind');
});
