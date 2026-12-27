/* The one authority on an answer token. Pure module, pure
 * tests: no store, no sandbox, no fs. What is pinned here is the whole rule,
 * so every renderer and the store can reach it instead of restating it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesToken } from '../lib/answer-token.mjs';

test('the matcher takes the composed token, the bare letter and the stored type, case folded', () => {
  /* the three forms `answer --pick` accepts, on a record with a letter type */
  assert.equal(matchesToken('Q106', 'b', '106b'), true);
  assert.equal(matchesToken('Q106', 'b', 'b'), true);
  assert.equal(matchesToken('Q106', 'b', ' 106b '), true);
  /* letter case is folded on both halves, and only letter case */
  assert.equal(matchesToken('Q106', 'b', '106B'), true);
  assert.equal(matchesToken('Q106', 'b', 'B'), true);
  /* a legacy record answers to its stored type, and to nothing new */
  assert.equal(matchesToken('Q106', '1a', '1a'), true);
  assert.equal(matchesToken('Q106', '1a', '1A'), true);
  assert.equal(matchesToken('Q106', '1a', '106a'), false);
  assert.equal(matchesToken('Q106', '1a', 'a'), false);
  /* the wrong question's token is not this option, however right the letter */
  assert.equal(matchesToken('Q106', 'b', '105b'), false);
  assert.equal(matchesToken('Q106', 'b', '1b'), false);
  /* another option's letter is never this one */
  assert.equal(matchesToken('Q106', 'b', 'a'), false);
  assert.equal(matchesToken('Q106', 'b', '106a'), false);
  /* nothing typed and nothing stored match nothing */
  assert.equal(matchesToken('Q106', 'b', ''), false);
  assert.equal(matchesToken('Q106', '', '106b'), false);
  assert.equal(matchesToken('Q106', '', ''), false);
});
