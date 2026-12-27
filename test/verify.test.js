import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLedger, checkQuote } from '../src/verify.js';

const FILE = 'def charge(order):\n    if order.total <= 0:\n        raise ValueError("nothing to charge")\n    gateway.charge(order.total)\n\n\ndef refund(order):\n    gateway.charge(order.total)\n';
const cite = (start, end, quote) => ({ side: 'after', file: 'pay.py', start, end, quote });

test('a quote at its stated lines is kept as stated', () => {
  assert.deepEqual(checkQuote(FILE, cite(2, 3, 'if order.total <= 0:\n    raise ValueError("nothing to charge")')), { start: 2, end: 3 });
});

test('indentation and line wrapping differences are tolerated', () => {
  assert.deepEqual(checkQuote(FILE, cite(1, 8, 'raise ValueError("nothing to charge")')), { start: 3, end: 3 }, 'a wide range narrows to the quote');
  assert.deepEqual(checkQuote(FILE, cite(2, 3, 'if order.total <= 0: raise ValueError("nothing to charge")')), { start: 2, end: 3 });
  assert.deepEqual(checkQuote('a\r\n\tif (x) {\r\n\t\tgo();\r\n', cite(2, 3, 'if (x) {\n  go();')), { start: 2, end: 3 });
});

test('spaces inside a line are part of the code, so a quote that changes them is refused', () => {
  const file = 'const role = "super  admin";\n';
  assert.equal(checkQuote(file, cite(1, 1, 'const role = "super admin";')), null);
  assert.deepEqual(checkQuote(file, cite(1, 1, 'const role = "super  admin";')), { start: 1, end: 1 });
});

test('a wrong line range is corrected when the quote occurs once', () => {
  assert.deepEqual(checkQuote(FILE, cite(40, 41, 'raise ValueError("nothing to charge")')), { start: 3, end: 3 });
});

test('a wrong line range with a quote that occurs twice is refused, not guessed', () => {
  assert.equal(checkQuote(FILE, cite(1, 1, 'gateway.charge(order.total)')), null);
  assert.deepEqual(checkQuote(FILE, cite(8, 8, 'gateway.charge(order.total)')), { start: 8, end: 8 });
});

test('text that is not in the file, a missing file, and a trivial quote are refused', () => {
  assert.equal(checkQuote(FILE, cite(1, 8, 'gateway.refund(order.total)')), null);
  assert.equal(checkQuote(null, cite(1, 1, 'def charge(order):')), null);
  assert.equal(checkQuote(FILE, cite(1, 8, '):')), null);
});

test('the agent cannot move a region that code proved neutral', () => {
  assert.equal(buildLedger([{ id: 'r1', neutral: true }], [{ id: 'f1', regionIds: ['r1'] }], []).placement.get('r1').kind, 'neutral');
});
