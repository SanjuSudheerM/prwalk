import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffLines } from '../src/diff.js';

test('diff lines carry the line number of each side, across hunks', () => {
  const rows = diffLines('@@ -3,3 +3,3 @@ fn\n a\n-b\n+B\n\\ No newline at end of file\n@@ -20 +21,2 @@\n x\n+--y');
  assert.deepEqual(rows.map((r) => [r.kind, r.before, r.after]), [
    ['hunk', null, null], ['same', 3, 3], ['del', 4, null], ['add', null, 4], ['hunk', null, null],
    ['hunk', null, null], ['same', 20, 21], ['add', null, 22],
  ]);
});
