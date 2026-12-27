// The whole application on one map: parts in fixed columns, the pull request's flows running through.
// Inline SVG only, like the flow maps. Every line runs in the gaps between cards, never behind one.
import { GHOST, INK, LINES, STATUS, SUB, YELLOW, esc, station, text, wrap } from './map.js';

export const KINDS = { start: 'Where it starts', work: 'What does the work', data: 'Where data is kept', outside: 'Outside services' };
const CARD = 178, TALL = 76, ROW = 116, TOP = 64, TRACK = 9, PORT = 10;

/** Which column and row each part gets. Rows follow the neighbours, so lines stay short. */
function place(parts, lines) {
  const kinds = Object.keys(KINDS).filter((k) => parts.some((p) => p.kind === k));
  const cols = kinds.map((k) => parts.filter((p) => p.kind === k));
  const row = new Map(cols.flatMap((c) => c.map((p, i) => [p.id, i])));
  for (let pass = 0; pass < 6; pass++) {
    for (const c of pass % 2 ? [...cols].reverse() : cols) {
      const pull = new Map(c.map((p) => {
        const near = lines.flatMap((l) => (l.from === p.id ? [row.get(l.to)] : l.to === p.id ? [row.get(l.from)] : []));
        return [p.id, near.length ? near.reduce((a, b) => a + b, 0) / near.length : row.get(p.id)];
      }));
      c.sort((a, b) => pull.get(a.id) - pull.get(b.id) || row.get(a.id) - row.get(b.id)).forEach((p, i) => row.set(p.id, i));
    }
  }
  return { kinds, cols, col: new Map(cols.flatMap((c, i) => c.map((p) => [p.id, i]))), row };
}

/** Give each {lo, hi} stretch the first track where it touches nothing already there. */
function tracks(items) {
  const used = [];
  for (const it of [...items].sort((a, b) => a.lo - b.lo || a.hi - b.hi)) {
    let t = used.findIndex((u) => u.every((o) => o.hi + 6 < it.lo || it.hi + 6 < o.lo));
    if (t < 0) t = used.push([]) - 1;
    used[t].push(it);
    it.t = t;
  }
  return used.length;
}

/** Work out the path of every line. Returns points only; nothing here knows about colour. */
export function route(parts, lines) {
  const at = place(parts, lines), { col, row, cols } = at;
  const runs = lines.map((l) => {
    const a = col.get(l.from), b = col.get(l.to), ra = row.get(l.from), rb = row.get(l.to);
    const g1 = b >= a ? a + 1 : a, g2 = b > a ? b : b + 1; // the gaps it leaves into and arrives from
    return { l, out: b >= a ? 'right' : 'left', into: b > a ? 'left' : 'right', g1, g2, ra, rb, gap: g1 === g2 ? null : ra < rb ? rb : rb + 1 };
  });
  // Ports: where on a card's side each line touches, in the order of where it is heading.
  const sides = new Map();
  for (const r of runs) for (const end of ['from', 'to']) {
    const key = `${r.l[end]} ${end === 'from' ? r.out : r.into}`;
    sides.set(key, [...(sides.get(key) ?? []), { r, end, far: end === 'from' ? r.rb : r.ra }]);
  }
  const alone = (r) => r.gap === null && r.ra === r.rb && sides.get(`${r.l.from} ${r.out}`).length === 1 && sides.get(`${r.l.to} ${r.into}`).length === 1;
  for (const [key, list] of sides) {
    const step = Math.min(PORT, (TALL - 16) / Math.max(1, list.length - 1));
    // Left sides sit a little lower, so a line leaving one card does not lie on one entering the card across from it.
    const nudge = key.endsWith(' left') && !alone(list[0].r) ? 4 : 0;
    list.sort((x, y) => x.far - y.far).forEach((p, i) => { p.r[p.end] = TOP + row.get(p.r.l[p.end]) * ROW + TALL / 2 + (i - (list.length - 1) / 2) * step + nudge; });
  }
  // A sidestep of a few pixels looks like a mistake: run straight across where the arriving side has room.
  for (const r of runs) {
    if (r.gap !== null || r.from === r.to || Math.abs(r.from - r.to) > 12) continue;
    const others = sides.get(`${r.l.to} ${r.into}`).filter((p) => p.r !== r).map((p) => p.r[p.end]);
    if (others.every((y) => Math.abs(y - r.from) >= 6 && (y < r.from) === (y < r.to))) r.to = r.from;
  }
  const between = (x, y) => ({ lo: Math.min(x, y), hi: Math.max(x, y) });
  const corridor = (gap) => TOP + gap * ROW - (ROW - TALL) / 2; // the space above row `gap`
  const gutters = Array.from({ length: cols.length + 1 }, () => []), rows = new Map();
  for (const r of runs) {
    if (r.gap === null) { gutters[r.g1].push(r.v1 = between(r.from, r.to)); continue; }
    gutters[r.g1].push(r.v1 = between(r.from, corridor(r.gap)));
    gutters[r.g2].push(r.v2 = between(corridor(r.gap), r.to));
    rows.set(r.gap, [...(rows.get(r.gap) ?? []), r.h = between(r.g1 * 1000, r.g2 * 1000)]);
  }
  const wide = gutters.map((g, i) => (g.length ? 40 + tracks(g) * TRACK : i === 0 || i === cols.length ? 12 : 40));
  const deep = new Map([...rows].map(([k, v]) => [k, tracks(v)]));
  const left = []; // x of each gutter's left edge
  let width = 0;
  wide.forEach((w, i) => { left.push(width); width += w + (i < cols.length ? CARD : 0); });
  const cardX = (c) => left[c] + wide[c];
  const vx = (g, v) => left[g] + 24 + v.t * TRACK;
  const hy = (r) => { const n = deep.get(r.gap); return corridor(r.gap) + (r.h.t - (n - 1) / 2) * Math.min(TRACK, (ROW - TALL - 14) / Math.max(1, n - 1)); };
  const edge = (id, side) => cardX(col.get(id)) + (side === 'right' ? CARD : 0);
  return {
    ...at, cardX, width, rows: Math.max(...cols.map((c) => c.length)),
    paths: runs.map((r) => {
      const x1 = vx(r.g1, r.v1), points = [[edge(r.l.from, r.out), r.from], [x1, r.from]];
      if (r.gap === null) points.push([x1, r.to]);
      else { const y = hy(r), x2 = vx(r.g2, r.v2); points.push([x1, y], [x2, y], [x2, r.to]); }
      return { line: r.l, into: r.into, points: [...points, [edge(r.l.to, r.into), r.to]] };
    }),
  };
}

/** Straight runs with rounded corners. */
function pathOf(points) {
  const p = points.filter(([x, y], i) => !i || x !== points[i - 1][0] || y !== points[i - 1][1]);
  const len = (u, v) => Math.abs(u[0] - v[0]) + Math.abs(u[1] - v[1]);
  let d = `M${p[0]}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [a, b, c] = [p[i - 1], p[i], p[i + 1]], r = Math.min(8, len(a, b) / 2, len(b, c) / 2);
    const toward = (v) => [b[0] + Math.sign(v[0] - b[0]) * r, b[1] + Math.sign(v[1] - b[1]) * r];
    d += `L${toward(a)}Q${b} ${toward(c)}`;
  }
  return `${d}L${p.at(-1)}`;
}

const flowColor = (i) => LINES[i % LINES.length];
/** The numbered dot that stands for a flow everywhere on the page. */
export const flowDot = (i) => `<svg class="dot" width="22" height="22" viewBox="0 0 22 22" role="img" aria-label="Flow ${i + 1}"><circle cx="11" cy="11" r="11" fill="${flowColor(i)}"/><text x="11" y="15.5" text-anchor="middle" fill="#fff" font-size="12" font-weight="700">${i + 1}</text></svg>`;

/** There and back between the same two parts is one line with an arrow at each end. */
function fold(lines) {
  const out = new Map();
  for (const l of lines) {
    const kind = l.quiet ? `quiet ${l.status}` : `${l.flow} ${l.oldOnly}`, back = out.get(`${l.to} ${l.from} ${kind}`);
    if (back) back.both = true; else out.set(`${l.from} ${l.to} ${kind}`, { ...l });
  }
  return [...out.values()];
}

/** Pick one flow and the others fade. Plain radio buttons and CSS: the page has no scripts. */
export function flowPicker(flows) {
  if (flows.length < 2) return '';
  const css = flows.map((_, i) => `.pick:has(#show-${i + 1}:checked)~.map .ln:not(.n${i + 1}){opacity:.07}.pick:has(#show-${i + 1}:checked)~.map .pt:not(.n${i + 1}){opacity:.35}`).join('');
  return `<style>${css}</style><fieldset class="pick"><legend>Show on the map</legend><label><input type="radio" name="show" id="show-0" checked> All flows</label>${flows.map((f, i) => `<label title="${esc(f.title)}"><input type="radio" name="show" id="show-${i + 1}"> ${flowDot(i)}<span>${esc(f.title)}</span></label>`).join('')}</fieldset>`;
}

/** @param app what checkApp returns; flowIds in page order, which fixes each flow's number and colour */
export function appSvg(app, flowIds) {
  const pair = (l) => `${l.from} ${l.to}`, busy = new Map();
  for (const l of fold(app.routes.flatMap((r) => r.hops.map((h) => ({ ...h, flow: flowIds.indexOf(r.flowId) }))))) {
    const key = [l.from, l.to].sort().join(' ');
    busy.set(key, [...(busy.get(key) ?? []), { ...l, flows: [l.flow] }]);
  }
  const travelled = new Set(app.routes.flatMap((r) => r.hops.map(pair)));
  // ponytail: past three flows on one stretch the lines merge into one dark line; the numbers on the cards still tell them apart.
  const lines = [...busy.values()].flatMap((hops) => (hops.length > 3 ? [{ ...hops[0], flow: null, flows: hops.map((h) => h.flow), oldOnly: hops.every((h) => h.oldOnly), both: hops.some((h) => h.both || h.from !== hops[0].from) }] : hops))
    .concat(fold(app.connections.filter((c) => !travelled.has(pair(c))).map((c) => ({ ...c, quiet: true }))));
  const r = route(app.parts, lines), W = Math.max(r.width, 380), H = TOP + r.rows * ROW - (ROW - TALL) + 34;
  const gone = (status) => status === 'removed' || status === 'old-route';

  const bands = r.kinds.map((k, i) => `<rect x="${r.cardX(i) - 9}" y="6" width="${CARD + 18}" height="${H - 12}" rx="10" fill="#f3f5f9"/>${text(r.cardX(i) + CARD / 2, 32, [KINDS[k]], 'mh')}`);
  const drawn = [...r.paths].sort((a, b) => Boolean(b.line.quiet) - Boolean(a.line.quiet)).map(({ line: l, points, into }) => {
    const old = l.quiet ? gone(l.status) : l.oldOnly;
    const color = old ? GHOST : l.quiet ? (l.status === 'new' ? INK : '#a9b3c4') : l.flow === null ? INK : flowColor(l.flow);
    const [x, y] = points.at(-1), s = into === 'left' ? -1 : 1, size = l.quiet ? 6 : 10;
    const [x0, y0] = points[0], s0 = Math.sign(points[1][0] - x0), start = l.both ? [x0 + s0 * size, y0] : points[0];
    const head = (px, py, side) => `<path d="M${px} ${py}l${side * size} ${-size * 0.65}v${size * 1.3}z" fill="${color}"/>`;
    const d = pathOf([start, ...points.slice(1, -1), [x + s * size, y]]);
    // A pale edge, so a line passing over another reads as a crossing and not a junction.
    return `<g class="ln ${(l.flows ?? []).map((n) => `n${n + 1}`).join(' ')}">${l.flows ? `<title>${esc(`Flow ${l.flows.map((n) => n + 1).join(', ')}`)}</title>` : ''}<path d="${d}" fill="none" stroke="#fff" stroke-width="${l.quiet ? 5 : 8.5}"/><path d="${d}" fill="none" stroke="${color}" stroke-width="${l.quiet ? 1.75 : 5}"${old ? ` stroke-linecap="round" stroke-dasharray="${l.quiet ? '2 5' : '1 9'}"` : ''}/>${head(x, y, s)}${l.both ? head(x0, y0, s0) : ''}</g>`;
  });
  const cards = app.parts.map((p) => {
    const x = r.cardX(r.col.get(p.id)), y = TOP + r.row.get(p.id) * ROW, same = p.status === 'same', name = wrap(p.name, 17, 2), n = p.regionIds.length;
    const note = same ? 'Not changed' : [p.status === 'changed' && n ? null : STATUS[p.status], n && `${n} change${n === 1 ? '' : 's'}`].filter(Boolean).join(', ');
    const through = p.flowIds.map((id) => flowIds.indexOf(id)), shown = through.slice(0, 6), dotX = (i) => x + CARD - 16 - (shown.length - 1 - i) * 21;
    const dots = shown.map((f, i) => `<circle cx="${dotX(i)}" cy="${y + TALL}" r="9.5" fill="${flowColor(f)}" stroke="#fff" stroke-width="2"/>${text(dotX(i), y + TALL + 4, [f + 1], 'md')}`).join('')
      + (through.length > shown.length ? text(dotX(0) - 14, y + TALL - 6, [`+${through.length - shown.length}`], 'ms', 'end') : '');
    return `<a class="pt ${through.map((f) => `n${f + 1}`).join(' ')}" href="#${p.id}"><title>${esc(`${p.name}. ${note}`)}</title><rect x="${x}" y="${y}" width="${CARD}" height="${TALL}" rx="8" fill="#fff" stroke="${same ? '#c3cbd8' : gone(p.status) ? GHOST : INK}" stroke-width="${same ? 1 : 2.5}"${gone(p.status) ? ' stroke-dasharray="5 4"' : ''}/>${station(x + 23, y + TALL / 2, p.status)}${text(x + 46, y + (name.length > 1 ? 24 : 34), name, same ? 'mn mu' : 'mn', 'start')}${text(x + 46, y + (name.length > 1 ? 58 : 52), [note], 'ms', 'start')}${dots}</a>`;
  });
  const e = app.elsewhere.length;
  const other = e ? `<a href="#app.elsewhere"><rect x="${r.cardX(0) - 9}" y="${H + 6}" width="${Math.max(340, r.cardX(r.kinds.length - 1) + CARD + 18 - r.cardX(0))}" height="46" rx="8" fill="#fff8d6" stroke="${YELLOW}" stroke-width="2"/>${station(r.cardX(0) + 14, H + 29, 'untraced')}${text(r.cardX(0) + 38, H + 34, [`${e} change${e === 1 ? '' : 's'} in files outside these parts`], 'mn', 'start')}</a>` : '';
  return `<div class="map"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H + (e ? 60 : 0)}" style="width:100%;height:auto;min-width:${Math.round(W * 0.75)}px;max-width:${Math.round(W * 1.1)}px;margin:0 auto" role="group" aria-label="Map of the whole application">${bands.join('')}${drawn.join('')}${cards.join('')}${other}</svg></div>`;
}
