import test from 'node:test';
import assert from 'node:assert/strict';
import { readMeta, render, stamp } from '../src/render.js';

const page = () => render({
  meta: { owner: 'acme', repo: 'shop', number: 7, url: 'https://github.com/acme/shop/pull/7', title: 'T' },
  base: 'b'.repeat(40), head: 'a'.repeat(40), builtAt: '2026-01-01T00:00:00Z',
  regions: [], flows: [], startNotFound: [], notPlaced: [], neutral: [], nonCode: [], removedStatements: 0, notes: [], docs: null,
});

test('a page records the commit it was built from', () => {
  assert.equal(readMeta(page()).head, 'a'.repeat(40));
  assert.ok(page().includes(`Built from commit <code>${'a'.repeat(40)}`));
});

test('newer commits add a banner naming the commit and the files changed since', () => {
  const out = stamp(page(), { currentHead: 'c'.repeat(40), files: ['src/pay.ts', '<x>.ts'], checkedAt: 'now' });
  assert.ok(out.includes('Out of date'));
  assert.ok(out.includes('c'.repeat(40)) && out.includes('src/pay.ts') && out.includes('&lt;x&gt;.ts'));
  // Checking again replaces the banner instead of stacking a second one.
  assert.equal(stamp(out, { currentHead: 'd'.repeat(40), files: [], checkedAt: 'later' }).split('Out of date').length, 2);
});

test('a current page only gains the time it was checked', () => {
  const out = stamp(page(), { currentHead: 'a'.repeat(40), files: [], checkedAt: 'now' });
  assert.ok(!out.includes('Out of date'));
  assert.ok(out.includes('Checked now: the pull request is still at this commit'));
});

test('a file that is not a walkthrough page is refused', () => {
  assert.equal(readMeta('<html></html>'), null);
  const forged = Buffer.from(JSON.stringify({ url: 'https://github.com/a/b/pull/1', head: '--output=/tmp/x' })).toString('base64');
  assert.equal(readMeta(`<!--prwalk-meta ${forged}-->`), null);
  assert.throws(() => stamp('<html></html>', { currentHead: 'x', files: [], checkedAt: 'now' }), { message: 'This file is not a walkthrough page.' });
});
