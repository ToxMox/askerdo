import assert from 'node:assert/strict';
import test from 'node:test';
import { guideInput } from '../integration/t3/lab/style-guide.mjs';
import { isAskerDoStyleRecord } from '../integration/t3/ui/styleRecord.ts';

test('the reply style header requires the entire native Guide shape, not the visible label alone', () => {
  const record = guideInput().context.records[0];
  assert.ok(isAskerDoStyleRecord(record));
  for (const change of [
    { sectionId: 'review-guide:other' }, { sectionTitle: 'File comment' },
    { filePath: 'other/AskerDo' }, { text: 'Look at the review.' }, { diff: '+change' },
    { startIndex: 1 }, { endIndex: 1 }, { fenceLanguage: 'md' }, { pullRequest: {} },
  ]) assert.equal(isAskerDoStyleRecord({ ...record, ...change }), false);
});
