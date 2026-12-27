// One checked replacement in reviewed source text.
import assert from 'node:assert/strict';

export function replaceOnce(text, from, to) {
  assert.equal(text.split(from).length, 2, 'Expected a single reviewed substitution');
  const result = text.replace(from, () => to);
  assert.equal(result.replace(to, () => from), text, 'Unexpected additional changes');
  return result;
}
