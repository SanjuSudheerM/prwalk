import test from 'node:test';
import assert from 'node:assert/strict';
import { layout, mapSvg } from '../src/map.js';
import { checkQuote, checkSteps, onChangedLine } from '../src/verify.js';

const S = (...ids) => ids.map((id) => ({ id, name: id, status: 'same' }));
const L = (from, to, route = 'both', when = null) => ({ from, to, route, when });

/** Every drawn track must miss every station it does not stop at. */
function assertClear(steps, links) {
  const { col, lane, drawn, back } = layout(steps, links);
  const at = new Map(steps.map((s) => [`${lane.get(s.id)},${col.get(s.id)}`, s.id]));
  assert.equal(at.size, steps.length, 'one station per place');
  assert.equal(drawn.length + back.length, links.length, 'no link lost');
  for (const l of drawn) {
    assert.ok(col.get(l.to) > col.get(l.from), 'track runs forward');
    for (let c = col.get(l.from) + 1; c < col.get(l.to); c++) assert.ok(!at.has(`${l.via},${c}`), `${l.from}-${l.to} runs through ${at.get(`${l.via},${c}`)}`);
  }
}

test('new steps detour off the old route, which stays straight', () => {
  const steps = S('cart', 'hold', 'charge', 'order');
  const links = [L('cart', 'hold', 'after'), L('hold', 'charge', 'after'), L('cart', 'charge', 'before'), L('charge', 'order')];
  const { lane, drawn } = layout(steps, links);
  assert.deepEqual([...lane.values()], [0, -1, 0, 0]);
  assert.equal(drawn.find((l) => l.route === 'before').via, 0);
  assertClear(steps, links);
});

test('a retry loop is reported as going back, not drawn, and a self link does not hang', () => {
  const steps = S('a', 'b', 'c');
  const { back, drawn } = layout(steps, [L('a', 'b'), L('b', 'c'), L('c', 'a'), L('b', 'b')]);
  assert.deepEqual(back.map((l) => `${l.from}${l.to}`).sort(), ['bb', 'ca']);
  assert.equal(drawn.length, 2);
});

test('no track runs through another station, on 500 random flows', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let i = 0; i < 500; i++) {
    const steps = S(...Array.from({ length: 1 + rnd(12) }, (_, k) => `s${k}`)), seen = new Set(), links = [];
    for (let k = rnd(18); k > 0; k--) {
      const a = steps[rnd(steps.length)].id, b = steps[rnd(steps.length)].id;
      if (!seen.has(a + b)) { seen.add(a + b); links.push(L(a, b, ['before', 'after', 'both'][rnd(3)], rnd(2) ? 'some condition' : null)); }
    }
    assertClear(steps, links);
    const svg = mapSvg({ title: 't', steps, links });
    assert.ok(!/NaN|undefined|Infinity/.test(svg));
  }
});

const OLD = 'start(order);\nif (!ok) throw new PaymentError();\nfinish(order);\nlogOldThing();\n';
const NEW = 'start(order);\nholdStock(order);\nfinish(order, true);\nlogOldThing();\n';
const judge = (steps, links = []) => checkSteps({ steps, links }, {
  flowId: 'f1',
  verify: (c) => { const at = checkQuote(c.side === 'before' ? OLD : NEW, c); return at && { ...c, ...at }; },
  touches: (c) => (c.side === 'before' ? [2, 3] : [2, 3]).includes(c.start),
  otherText: (side) => (side === 'after' ? OLD : NEW),
});
const cite = (side, line) => ({ side, file: 'a.ts', start: line, end: line, quote: (side === 'before' ? OLD : NEW).split('\n')[line - 1] });

test('code decides what is new, changed, removed or the same', () => {
  const { steps, failed } = judge([
    { id: '1', name: 'Start', before: cite('before', 1), after: cite('after', 1) },
    { id: '2', name: 'Hold', after: cite('after', 2) },
    { id: '3', name: 'Finish', before: cite('before', 3), after: cite('after', 3) },
    { id: '4', name: 'Error', before: cite('before', 2) },
    { id: '5', name: 'Log', before: cite('before', 4) },
    { id: '6', name: 'Log cited as if new', after: cite('after', 4) },
    { id: '7', name: 'Email' },
    { id: '8', name: 'Cited at different unchanged lines', before: cite('before', 1), after: cite('after', 4) },
  ]);
  assert.deepEqual(steps.map((s) => s.status), ['same', 'new', 'changed', 'removed', 'old-route', 'same', 'untraced', 'same']);
  assert.equal(failed, 0);
});

test('a step with no real quote stays as an unnamed gap; a missing one-side quote never reads as new', () => {
  const bad = { side: 'after', file: 'a.ts', start: 1, end: 1, quote: 'sendMoneyAway(order);' };
  const { steps, links, failed, unknown } = judge(
    [{ id: '1', name: 'Start', after: cite('after', 1) }, { id: '2', name: 'Send money away', after: bad }, { id: '3', name: 'Hold', before: { ...bad, side: 'before' }, after: cite('after', 2) }],
    [{ from: '1', to: '2', route: 'after' }, { from: '2', to: '3', route: 'after' }, { from: '3', to: 'nope', route: 'after' }],
  );
  assert.deepEqual(steps.map((s) => [s.name, s.status]), [['Start', 'same'], [null, 'unconfirmed'], ['Hold', 'changed']]);
  assert.deepEqual([links.length, failed, unknown], [2, 2, 1]);
});

test('the same two steps joined on both routes make one track with the new condition', () => {
  const steps = [{ id: '1', name: 'Start', after: cite('after', 1) }, { id: '2', name: 'Finish', after: cite('after', 3) }];
  const { links } = judge(steps, [
    { from: '1', to: '2', route: 'before', when: 'old rule', cite: cite('before', 2) }, { from: '1', to: '2', route: 'after', when: 'new rule', cite: cite('after', 2) }]);
  assert.deepEqual(links.map((l) => [l.route, l.when]), [['both', 'new rule']]);
});

test('an untouched line between two edits of one region does not count as changed', () => {
  const r = { file: 'a.ts', before: { start: 5, end: 7 }, after: { start: 5, end: 8 }, diff: '@@ -4,4 +4,5 @@\n top\n-old\n+new\n+added\n kept\n-gone\n+last' };
  const on = (side, start, end = start) => onChangedLine([r], { side, file: 'a.ts', start, end });
  assert.deepEqual([5, 6, 7].map((n) => on('before', n)), [true, false, true]);
  assert.deepEqual([5, 6, 7, 8].map((n) => on('after', n)), [true, true, false, true]);
  assert.ok(on('after', 7, 8));
  assert.ok(!onChangedLine([r], { side: 'after', file: 'b.ts', start: 5, end: 5 }));
  assert.ok(onChangedLine([{ ...r, diff: '' }], { side: 'after', file: 'a.ts', start: 7, end: 7 }), 'no line detail: whole region counts');
});
