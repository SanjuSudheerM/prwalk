import test from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, appSvg, flowPicker, route } from '../src/appmap.js';

test('no line crosses a card and no two lines lie on each other, on 400 random applications', () => {
  let seed = 11;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  for (let k = 0; k < 400; k++) {
    const parts = Array.from({ length: 1 + rnd(16) }, (_, i) => ({ id: `p${i}`, kind: Object.keys(KINDS)[rnd(4)] }));
    const pairs = new Map();
    for (let i = 0; i < rnd(26); i++) { const a = rnd(parts.length), b = rnd(parts.length); if (a !== b) pairs.set(`${a} ${b}`, { from: `p${a}`, to: `p${b}` }); }
    const r = route(parts, [...pairs.values()]);
    const cards = parts.map((p) => ({ x: r.cardX(r.col.get(p.id)), y: 64 + r.row.get(p.id) * 116 }));
    assert.equal(new Set(cards.map((c) => `${c.x},${c.y}`)).size, parts.length, 'each part has its own place');
    const segs = r.paths.flatMap(({ points }, i) => points.slice(1).map((q, j) => ({ i, a: points[j], b: q })));
    for (const s of segs) {
      const [x1, x2] = [s.a[0], s.b[0]].sort((a, b) => a - b), [y1, y2] = [s.a[1], s.b[1]].sort((a, b) => a - b);
      assert.ok(x1 >= 0 && x2 <= r.width && y1 >= 0, 'inside the picture');
      for (const c of cards) assert.ok(x2 <= c.x || x1 >= c.x + 178 || y2 <= c.y || y1 >= c.y + 76, `line through a card, case ${k}`);
    }
    for (const s of segs) for (const t of segs) {
      if (s.i >= t.i) continue;
      const over = (d) => Math.min(Math.max(s.a[d], s.b[d]), Math.max(t.a[d], t.b[d])) - Math.max(Math.min(s.a[d], s.b[d]), Math.min(t.a[d], t.b[d]));
      for (const d of [0, 1]) if (s.a[1 - d] === s.b[1 - d] && s.a[1 - d] === t.a[1 - d] && t.a[1 - d] === t.b[1 - d]) assert.ok(over(d) <= 0, `two lines on top of each other, case ${k}`);
    }
  }
});

test('flows keep their number, and a change outside every part is drawn', () => {
  const part = (id, kind, status, flowIds) => ({ id, name: id, kind, status, flowIds, regionIds: status === 'same' ? [] : ['r1'] });
  const svg = appSvg({ parts: [part('a', 'start', 'same', ['f2']), part('b', 'work', 'changed', ['f1', 'f2'])], connections: [], elsewhere: ['r9'], routes: [{ flowId: 'f1', hops: [] }, { flowId: 'f2', hops: [{ from: 'a', to: 'b', oldOnly: false }] }] }, ['f1', 'f2']);
  assert.match(svg, /stroke="#c2267e" stroke-width="5"/, 'flow 2 is drawn in the second colour');
  assert.match(svg, /1 change in files outside these parts/);
  assert.ok(!/NaN|undefined/.test(svg));
});

test('there and back is one line; ten flows get ten colours and can be shown one at a time', () => {
  const part = (id, kind) => ({ id, name: id, kind, status: 'same', flowIds: [], regionIds: [] }), ids = Array.from({ length: 10 }, (_, i) => `f${i + 1}`);
  const draw = (routes) => appSvg({ parts: [part('a', 'start'), part('b', 'work')], connections: [], elsewhere: [], routes }, ids);
  const hop = (from, to) => ({ from, to, oldOnly: false });
  assert.equal(draw([{ flowId: 'f3', hops: [hop('a', 'b'), hop('b', 'a')] }]).match(/class="ln n3"/g).length, 1);
  const colours = ids.map((flowId) => draw([{ flowId, hops: [hop('a', 'b')] }]).match(/stroke="(#[0-9a-f]{6})" stroke-width="5"/)[1]);
  assert.equal(new Set(colours).size, 10);
  // Four flows on one stretch share a line, which must still light up for each of them.
  assert.match(draw(ids.slice(0, 4).map((flowId, i) => ({ flowId, hops: [i % 2 ? hop('b', 'a') : hop('a', 'b')] }))), /class="ln n1 n2 n3 n4"/);
  const picker = flowPicker([{ title: 'One <b>' }, { title: 'Two' }]);
  assert.ok(picker.includes('One &lt;b&gt;') && picker.includes('id="show-2"') && !picker.includes('<script'));
  assert.equal(flowPicker([{ title: 'Only' }]), '');
});
