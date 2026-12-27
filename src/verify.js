// The checks code makes on what the agent wrote: every quote must exist at
// the commit it names, and every region must end up somewhere on the page.
import { git } from './acquire.js';

/** Without indentation and line breaks. Spaces inside a line are part of the code and stay. */
const norm = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join(' ');

/** Lines flattened to one string, remembering which line each piece came from. */
function flatten(lines, firstLine) {
  let flat = '';
  const starts = []; // [offset, lineNumber]
  lines.forEach((l, i) => {
    const t = norm(l);
    if (!t) return;
    if (flat) flat += ' ';
    starts.push([flat.length, firstLine + i]);
    flat += t;
  });
  const lineAt = (off) => { let n = starts[0]?.[1]; for (const [o, ln] of starts) { if (o > off) break; n = ln; } return n; };
  return { flat, lineAt };
}

/**
 * Is the quote really in that file at that commit? Indentation and line breaks
 * may differ. A wrong line range is corrected only when the quote occurs
 * exactly once in the file; otherwise the citation fails.
 * @param text file contents at the cited side, or null when the file is absent
 */
export function checkQuote(text, cite) {
  const q = norm(cite.quote);
  if (text == null || q.length < 8) return null;
  const lines = text.split('\n');
  const s = Math.max(1, cite.start), e = Math.min(lines.length, cite.end);
  if (s <= e) {
    // Report the lines the quote is actually on, so a wide claimed range cannot stand in for them.
    const slice = flatten(lines.slice(s - 1, e), s);
    const hit = slice.flat.indexOf(q);
    if (hit >= 0) return { start: slice.lineAt(hit), end: slice.lineAt(hit + q.length - 1) };
  }
  const { flat, lineAt } = flatten(lines, 1);
  const at = flat.indexOf(q);
  if (at < 0 || flat.indexOf(q, at + 1) >= 0) return null;
  return { start: lineAt(at), end: lineAt(at + q.length - 1) };
}

/**
 * Final placement of every region, decided here and nowhere else.
 * flows: [{id, regionIds}], startNotFound and outside: [{regionIds}]. Unknown ids are reported, not placed.
 * A region claimed more than once goes to a flow first, then outside, then start-not-found.
 */
export function buildLedger(regions, flows, startNotFound, outside = []) {
  const byId = new Map(regions.map((r) => [r.id, r]));
  const placement = new Map(regions.map((r) => [r.id, r.neutral ? { kind: 'neutral' } : r.nonCode ? { kind: 'non-code' } : { kind: 'not-placed' }]));
  const unknown = [];
  const claim = (ids, kind, flowId) => ids.filter((id) => {
    const r = byId.get(id);
    if (!r) { unknown.push(id); return false; }
    if (r.neutral || r.nonCode) return false; // decided by code; the agent cannot move it
    const p = placement.get(id);
    if (kind === 'flow') {
      if (p.kind === 'flow') p.flows.push(flowId); else placement.set(id, { kind: 'flow', flows: [flowId] });
    } else if (p.kind === 'not-placed') placement.set(id, { kind });
    return true;
  });
  for (const f of flows) f.regionIds = [...new Set(claim(f.regionIds, 'flow', f.id))];
  for (const [list, kind] of [[outside, 'outside'], [startNotFound, 'start-not-found']]) {
    for (const s of list) s.regionIds = [...new Set(claim(s.regionIds, kind))].filter((id) => placement.get(id).kind === kind);
  }
  return { placement, unknown };
}

const overlaps = (a, b) => a && b && a.start <= b.end && a.end >= b.start;

/** Regions of a flow that none of its kept statements actually points at. */
export function notDescribed(flowRegions, statements) {
  return flowRegions.filter((r) => !statements.some((s) => (s.side === 'after'
    ? s.file === r.file && overlaps(s, r.after)
    : s.file === (r.oldPath ?? r.file) && overlaps(s, r.before)))).map((r) => r.id);
}

/**
 * Does a checked citation include a line the diff really added or removed? A region also spans the
 * untouched lines between nearby edits, which must not make a step look changed.
 */
export function onChangedLine(regions, c) {
  return regions.some((r) => {
    const range = r[c.side], file = c.side === 'before' ? r.oldPath ?? r.file : r.file;
    if (file !== c.file || !overlaps(c, range)) return false;
    if (!/^@@ /m.test(r.diff ?? '')) return true; // no line detail: the whole region counts
    let b = 0, a = 0;
    for (const l of r.diff.split('\n')) {
      const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l);
      if (h) { b = Number(h[1]); a = Number(h[2]); continue; }
      const n = c.side === 'before' ? b : a;
      if (l[0] === (c.side === 'before' ? '-' : '+') && n >= c.start && n <= c.end) return true;
      if (l[0] === '-' || l[0] === ' ') b++;
      if (l[0] === '+' || l[0] === ' ') a++;
    }
    return false;
  });
}

/**
 * The flow's map, with every citation checked and every step judged by code.
 * A step whose quotes all fail stays, without its name, so the route is not silently joined up around it.
 * @param verify returns the checked citation or null
 * @param touches does a checked citation include a line the pull request changed, in any flow?
 * @param otherText (side, file) the same file's text on the opposite side, or null
 */
export function checkSteps({ steps, links }, { flowId, verify, touches, otherText }) {
  let failed = 0;
  const check = (c, side) => { if (!c) return null; const v = c.side === side ? verify(c) : null; if (!v) failed++; return v; };
  // Any spacing will do here: code that was only spaced differently is not new.
  const loose = (s) => s.replace(/\s+/g, ' ').trim();
  const has = (t, quote) => t != null && loose(t).includes(loose(quote));
  const ids = new Map();
  const kept = [];
  for (const s of steps) {
    if (ids.has(s.id)) continue;
    const id = `${flowId}.s${kept.length + 1}`;
    ids.set(s.id, id);
    const before = check(s.before, 'before'), after = check(s.after, 'after');
    let status;
    if (!before && !after) status = s.before || s.after ? 'unconfirmed' : 'untraced';
    else if (before && after) status = touches(before) || touches(after) ? 'changed' : 'same'; // the two quotes may be of different lines
    // Cited on one side only. "New" and "removed" are claims about the other side, so look there first.
    else if (after) status = s.before ? 'changed' : !touches(after) ? 'same' : has(otherText('after', after.file), after.quote) ? 'changed' : 'new';
    else status = s.after ? 'changed' : has(otherText('before', before.file), before.quote) ? 'old-route' : 'removed';
    kept.push({ id, name: status === 'unconfirmed' ? null : s.name, status, before, after, citedFile: (s.after ?? s.before)?.file ?? null });
  }
  const joined = new Map();
  let unknown = 0;
  for (const l of links) {
    const from = ids.get(l.from), to = ids.get(l.to);
    if (!from || !to) { unknown++; continue; }
    // A condition is a statement about the code too: without its quote it is not shown.
    const cite = l.when ? check(l.cite ?? {}, l.route === 'before' ? 'before' : 'after') : null;
    const link = { from, to, route: l.route, when: cite ? l.when : null, cite, unconfirmed: Boolean(l.when && !cite) };
    const key = `${from} ${to}`, old = joined.get(key);
    if (!old) { joined.set(key, link); continue; }
    // The same two steps joined on both routes is one track; the new route's condition labels it.
    const now = old.route === 'before' ? link : old;
    joined.set(key, { ...now, route: old.route === link.route ? old.route : 'both' });
  }
  return { steps: kept, links: [...joined.values()], failed, unknown };
}

/**
 * The map of the whole application. The agent names the parts and says which files each one holds;
 * which changes, flows and files belong to a part is worked out here.
 * @param files {before, after}: every file path on each side
 * @param regions the changed regions the agent was shown
 * @param flows described flows, with checked steps and links
 * @param checks verify, touches and otherText, as for checkSteps
 */
export function checkApp({ parts, connections }, { files, regions, flows, ...checks }) {
  const uniq = [...new Map(parts.map((p) => [p.id, p])).values()];
  const claims = uniq.flatMap((p, i) => p.paths.map((x) => ({ i, path: x.replace(/^\.\//, '').replace(/\/+$/, '') })))
    .filter((c) => c.path && c.path !== '.').sort((a, b) => b.path.length - a.path.length);
  const ownerOf = (file) => claims.find((c) => file === c.path || file.startsWith(`${c.path}/`))?.i ?? -1;
  const count = (side) => files[side].reduce((n, f) => { const i = ownerOf(f); if (i >= 0) n[i]++; return n; }, uniq.map(() => 0));
  const before = count('before'), after = count('after');
  const fileOf = (r) => (r.after || r.status !== 'D' ? r.file : r.oldPath ?? r.file);
  const inPart = (i) => regions.filter((r) => ownerOf(fileOf(r)) === i);

  // Parts with no code here, and every connection, rest on a quote. They are judged exactly as steps are.
  const judged = checkSteps({
    steps: [...uniq.map((p, i) => ({ id: `p${i}`, name: p.name, ...(before[i] || after[i] ? {} : { before: p.before, after: p.after }) })),
      ...connections.map((l, i) => ({ id: `c${i}`, name: '', before: l.before, after: l.after }))],
    links: [],
  }, { flowId: 'app', ...checks });
  // Cited only as it was before, and the same code is still there: nothing about it changed.
  for (const j of judged.steps) if (j.status === 'old-route') j.status = 'same';
  const shown = new Map(); // index in uniq -> part on the map
  uniq.forEach((p, i) => {
    const j = judged.steps[i], own = inPart(i), hasFiles = before[i] || after[i];
    if (!hasFiles && !j.before && !j.after) return;
    const status = !hasFiles ? j.status : !after[i] ? 'removed' : !before[i] && !own.some((r) => r.oldPath && r.oldPath !== r.file) ? 'new' : own.length ? 'changed' : 'same';
    shown.set(i, { id: `app.p${shown.size + 1}`, name: p.name, kind: p.kind, status, files: after[i] || before[i], before: j.before, after: j.after,
      paths: [...new Set(claims.filter((c) => c.i === i && [...files.after, ...files.before].some((f) => f === c.path || f.startsWith(`${c.path}/`))).map((c) => c.path))], regionIds: own.map((r) => r.id), flowIds: [] });
  });

  const index = new Map(uniq.map((p, i) => [p.id, i]));
  const joined = new Map();
  let dropped = 0;
  connections.forEach((l, i) => {
    const a = index.get(l.from), b = index.get(l.to), j = judged.steps[uniq.length + i], c = j.after ?? j.before;
    if (a === b && a !== undefined) return;
    // The quote must be in the code of one of the two parts, or it says nothing about them.
    const at = c && ownerOf(c.file), hasCode = shown.get(a)?.files || shown.get(b)?.files;
    if (!shown.has(a) || !shown.has(b) || !c || (hasCode && at !== a && at !== b)) { dropped++; return; }
    const key = `${a} ${b}`;
    if (!joined.has(key)) joined.set(key, { from: shown.get(a).id, to: shown.get(b).id, status: j.status, before: j.before, after: j.after });
  });

  const partOf = (file) => shown.get(ownerOf(file));
  const routes = flows.map((f) => {
    const at = new Map(f.steps.map((s) => [s.id, partOf((s.after ?? s.before)?.file ?? '')]));
    const through = new Set([...at.values(), ...regions.filter((r) => f.regionIds.includes(r.id)).map((r) => partOf(fileOf(r)))].filter(Boolean));
    for (const p of through) p.flowIds.push(f.id);
    const hops = new Map();
    for (const l of f.links) {
      const a = at.get(l.from), b = at.get(l.to);
      if (!a || !b || a === b) continue;
      const key = `${a.id} ${b.id}`, old = hops.get(key);
      hops.set(key, { from: a.id, to: b.id, oldOnly: l.route === 'before' && (old?.oldOnly ?? true) });
    }
    return { flowId: f.id, hops: [...hops.values()] };
  });
  return {
    parts: [...shown.values()], connections: [...joined.values()], routes,
    elsewhere: inPart(-1).map((r) => r.id),
    covered: after.reduce((a, b) => a + b, 0), total: files.after.length,
    leftOut: uniq.length - shown.size, dropped, failed: judged.failed,
  };
}

/**
 * Places in the after tree that mention a changed symbol by name and that the
 * agent did not cite as a caller. A name match, not a confirmed reference.
 */
export function possibleReferences(gitDir, head, flowRegions, callers, cap = 10) {
  // A name that is not a plain identifier is reported as not searched, never silently dropped.
  const names = [...new Set(flowRegions.map((r) => r.symbol).filter((n) => n && n.length >= 3))];
  return names.map((name) => {
    if (!/^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(name)) return { name, total: 0, hits: [], notSearched: true };
    let out = '';
    try { out = git(gitDir, ['grep', '-I', '-z', '-n', '-w', '-F', '-e', name, head, '--'], { stdio: ['ignore', 'pipe', 'ignore'] }); } catch (err) { if (err.status !== 1) throw err; /* exit 1 means no match */ }
    const definesName = new RegExp(`(?:function|def|class|const|let|var)\\s+${name.replace(/[$]/g, '\\$')}(?![\\p{ID_Continue}$])`, 'u');
    const hits = out.split('\n').filter(Boolean).map((l) => {
      const [where, line, text] = l.split('\0');
      return { file: where.slice(head.length + 1), line: Number(line), text: (text ?? '').trim() };
    }).filter((h) => !definesName.test(h.text)
      && !flowRegions.some((x) => x.file === h.file && overlaps({ start: h.line, end: h.line }, x.after))
      && !callers.some((c) => c.side === 'after' && c.file === h.file && overlaps({ start: h.line, end: h.line }, c)));
    return { name, total: hits.length, hits: hits.slice(0, cap) };
  }).filter((x) => x.total || x.notSearched);
}
