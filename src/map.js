// One flow drawn as a transit map: steps are stations, what follows what is track.
// Inline SVG only: no scripts, no network. Layout is worked out here, never by the agent.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const INK = '#1b2340', SUB = '#55607a', GHOST = '#8793a8', YELLOW = '#ffd23f';
export const LINES = ['#1f5fe0', '#c2267e', '#c85a00', '#0b8a5b', '#6b3fd4', '#b3261e', '#00798c', '#6b7300', '#7a4a1e', '#a03bc4'];
const COL = 200, LANE = 140, SPLIT = 80, MERGE = 120, BEND = 14;

export const STATUS = {
  new: 'New', changed: 'Changed', same: 'Code unchanged', removed: 'Removed', 'old-route': 'Old route only',
  untraced: 'Could not trace', unconfirmed: 'Quote not found',
};
export const stepName = (s) => s.name ?? 'Unconfirmed step';

/**
 * Give every step a column and a lane, and every link a lane to travel in.
 * Links that would go backwards (a retry loop) are returned apart: they are written, not drawn.
 */
export function layout(steps, links) {
  const out = new Map(steps.map((s) => [s.id, []]));
  // New route first, so the main line follows it.
  for (const l of [...links].sort((a, b) => (a.route === 'before') - (b.route === 'before'))) out.get(l.from).push(l);

  const state = new Map(), back = new Set(), order = [];
  const visit = (id) => {
    state.set(id, 'open');
    for (const l of out.get(id)) {
      if (state.get(l.to) === 'open') back.add(l); else if (!state.has(l.to)) visit(l.to);
    }
    state.set(id, 'done');
    order.unshift(id);
  };
  for (const s of steps) if (!state.has(s.id)) visit(s.id);

  const col = new Map(steps.map((s) => [s.id, 0]));
  for (const id of order) for (const l of out.get(id)) if (!back.has(l)) col.set(l.to, Math.max(col.get(l.to), col.get(id) + 1));

  const lane = new Map(), taken = new Set(), cell = (la, c) => `${la},${c}`;
  const chainFrom = (id) => {
    const chain = [];
    for (let at = id; at && !lane.has(at) && !chain.includes(at);) {
      chain.push(at);
      at = out.get(at).find((l) => !back.has(l) && !lane.has(l.to))?.to;
    }
    return chain;
  };
  const lanes = [0, ...steps.flatMap((_, i) => [i + 1, -i - 1])];
  const place = (chain, fromCol) => {
    const last = col.get(chain.at(-1));
    const la = lanes.find((x) => { for (let c = fromCol; c <= last; c++) if (taken.has(cell(x, c))) return false; return true; });
    for (let c = fromCol; c <= last; c++) taken.add(cell(la, c));
    for (const id of chain) lane.set(id, la);
  };
  const root = steps[0] && chainFrom(steps[0].id);
  if (root) {
    // Where the old route ran straight past steps that are new, the new steps make the detour.
    const passed = new Set(links.filter((l) => l.route === 'before' && !back.has(l) && root.includes(l.from) && root.includes(l.to))
      .flatMap((l) => root.slice(root.indexOf(l.from) + 1, root.indexOf(l.to))));
    for (const id of root) lane.set(id, passed.has(id) ? -1 : 0);
    for (let c = 0; c <= col.get(root.at(-1)); c++) taken.add(cell(0, c));
    for (const id of passed) taken.add(cell(-1, col.get(id)));
  }
  for (const id of order) {
    for (const l of out.get(id)) if (!back.has(l) && !lane.has(l.to)) place(chainFrom(l.to), col.get(id) + 1);
    if (!lane.has(id)) place(chainFrom(id), col.get(id));
  }

  const stations = new Set(steps.map((s) => cell(lane.get(s.id), col.get(s.id))));
  const tracks = new Map(); // cell -> the step the track passing through it is heading for
  const drawn = links.filter((l) => !back.has(l)).sort((a, b) => (col.get(a.to) - col.get(a.from)) - (col.get(b.to) - col.get(b.from))).map((l) => {
    const c0 = col.get(l.from), c1 = col.get(l.to);
    const free = (t) => { for (let c = c0 + 1; c < c1; c++) { const k = cell(t, c); if (stations.has(k) || (tracks.has(k) && tracks.get(k) !== l.to)) return false; } return true; };
    // One spare lane per link always exists outside every used one.
    const spare = Array.from({ length: steps.length + links.length + 1 }, (_, i) => [i + 1, -i - 1]).flat();
    const via = [lane.get(l.to), lane.get(l.from), ...spare].find(free);
    for (let c = c0 + 1; c < c1; c++) tracks.set(cell(via, c), l.to);
    return { ...l, via };
  });
  return { col, lane, drawn, back: [...back] };
}

export function wrap(text, width, max) {
  const lines = [''];
  for (const w of text.split(/\s+/)) {
    if (lines.at(-1) && lines.at(-1).length + w.length + 1 > width) lines.push('');
    lines[lines.length - 1] += (lines.at(-1) ? ' ' : '') + w;
  }
  const cut = lines.slice(0, max).map((l) => (l.length > width + 2 ? `${l.slice(0, width)}…` : l));
  if (lines.length > max) cut[max - 1] = `${cut[max - 1].replace(/…$/, '')}…`;
  return cut;
}
export const text = (x, y, lines, cls, anchor = 'middle', gap = 15) => `<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${lines.map((l, i) => `<tspan x="${x}" dy="${i ? gap : 0}">${esc(l)}</tspan>`).join('')}</text>`;

export function station(x, y, status) {
  const mark = (d, c) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`;
  if (status === 'new') return `<circle cx="${x}" cy="${y}" r="13" fill="${INK}"/>${mark(`M${x - 5} ${y}H${x + 5}M${x} ${y - 5}V${y + 5}`, '#fff')}`;
  if (status === 'changed') return `<circle cx="${x}" cy="${y}" r="11" fill="#fff" stroke="${INK}" stroke-width="5"/>`;
  if (status === 'same') return `<circle cx="${x}" cy="${y}" r="7" fill="#fff" stroke="${INK}" stroke-width="3"/>`;
  if (status === 'removed' || status === 'old-route') return `<circle cx="${x}" cy="${y}" r="11" fill="#fff" stroke="${GHOST}" stroke-width="4"/>${mark(`M${x - 4} ${y - 4}L${x + 4} ${y + 4}M${x + 4} ${y - 4}L${x - 4} ${y + 4}`, GHOST)}`;
  return `<circle cx="${x}" cy="${y}" r="13" fill="${YELLOW}" stroke="${INK}" stroke-width="3"/><text x="${x}" y="${y + 6}" class="mq" text-anchor="middle">?</text>`;
}

export const MAP_CSS = `
.map{background:#fff;border:1px solid #d0d7de;border-radius:6px;overflow-x:auto;margin:12px 0 8px}.map svg{display:block}
.map text{font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif}.map .mn{font-size:13.5px;font-weight:600;fill:${INK}}.map .ms{font-size:12px;fill:${SUB}}
.map .mc{font-size:12px;font-weight:600;stroke:#fff;stroke-width:4px;paint-order:stroke}.map .mq{font-size:17px;font-weight:700;fill:${INK}}
.map .mh{font-size:13px;font-weight:600;fill:${SUB}}.map .md{font-size:11px;font-weight:700;fill:#fff}.map .mu{font-weight:500;fill:${SUB}}
.map a:hover .mn,.map a:focus .mn{text-decoration:underline}
.key{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:13px;color:${SUB};margin:0 0 12px}.key svg{vertical-align:-7px;margin-right:6px}
.steps{padding-left:26px}.steps li{margin:8px 0}.steps li:target{background:#fff8c5}
`;

const track = (d, route, color) => (route === 'before'
  ? `<path d="${d}" fill="none" stroke="${GHOST}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 12"/>`
  : `<path d="${d}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`);

/** @param f a flow with steps and links as checkSteps leaves them; index picks the line colour */
export function mapSvg(f, index = 0) {
  const { steps, links } = f;
  const { col, lane, drawn } = layout(steps, links);
  const used = [...lane.values(), ...drawn.map((l) => l.via)];
  const top = Math.min(...used), color = LINES[index % LINES.length];
  const X = (c) => 90 + c * COL, Y = (la) => 60 + (la - top) * LANE;
  const W = 180 + Math.max(...col.values()) * COL, H = Y(Math.max(...used)) + 95;

  const tracks = [], labels = [];
  // Old route underneath, so the new one is never hidden by it.
  for (const l of [...drawn].sort((a, b) => (b.route === 'before') - (a.route === 'before'))) {
    const c0 = col.get(l.from), c1 = col.get(l.to), x1 = X(c1);
    let y = Y(lane.get(l.from)), d = `M${X(c0)} ${y}`;
    const shift = (x, la) => {
      const to = Y(la);
      if (to === y) return;
      const s = Math.sign(to - y);
      d += `H${x - BEND}L${x} ${y + s * BEND}V${to - s * BEND}L${x + BEND} ${to}`;
      y = to;
    };
    shift(X(c0) + SPLIT, l.via);
    shift(X(c1 - 1) + (c1 - c0 === 1 ? SPLIT : MERGE), lane.get(l.to));
    tracks.push(track(`${d}H${x1}`, l.route, color));
    if (l.when) {
      const lines = wrap(l.when, 16, 2);
      labels.push(`<g><title>${esc(l.when)}</title>${text(X(c0) + SPLIT + 12, Y(l.via) - 11 - (lines.length - 1) * 14, lines, 'mc', 'start', 14).replace('class="mc"', `class="mc" fill="${l.route === 'before' ? SUB : color}"`)}</g>`);
    }
  }
  const stops = steps.map((s) => {
    const x = X(col.get(s.id)), y = Y(lane.get(s.id)), lines = wrap(stepName(s), 18, 3);
    return `<a href="#${s.id}"><title>${esc(`${stepName(s)}. ${STATUS[s.status]}`)}</title>${station(x, y, s.status)}${text(x, y + 32, lines, 'mn')}${text(x, y + 32 + lines.length * 15, [STATUS[s.status]], 'ms')}</a>`;
  });
  return `<div class="map"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;min-width:${Math.round(W * 0.7)}px;max-width:${W}px" role="group" aria-label="${esc(`Map of the flow: ${f.title}`)}">${tracks.join('')}${labels.join('')}${stops.join('')}</svg></div>`;
}

/** What the marks mean. Shown under each map so a map can be read on its own. */
export function mapKey(app = false) {
  const mark = (status) => `<svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">${station(15, 15, status)}</svg>`;
  const words = app ? [['new', 'New'], ['changed', 'Changed'], ['same', 'Not changed'], ['removed', 'Removed']]
    : [['new', 'New'], ['changed', 'Changed'], ['same', 'Quoted code unchanged'], ['removed', 'On the old route only'], ['untraced', 'Look yourself']];
  return `<div class="key">${words.map(([s, t]) => `<span>${mark(s)}${t}</span>`).join('')}<span><svg width="50" height="30" viewBox="0 0 50 30" aria-hidden="true">${track('M5 15H45', 'before')}</svg>Old route</span></div>`;
}
