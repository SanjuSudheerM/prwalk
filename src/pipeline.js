// One run, start to finish: two commits in, the page's data out.
import fs from 'node:fs';
import path from 'node:path';
import { git, materialise, readAt } from './acquire.js';
import { buildRegions } from './regions.js';
import { REGIONS_CEILING, compareDocs, describeApp, describeFlow, groupFlows } from './agent.js';
import { buildLedger, checkApp, checkQuote, checkSteps, notDescribed, onChangedLine, possibleReferences } from './verify.js';

const DIFF_FOR_GROUPING = 4000; // characters of one region's diff shown to the agent

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

/**
 * @param src {gitDir, base, head, cacheDir, meta} from acquire
 * @param opts {run, agent: its name, so agents do not reuse each other's saved answers, docs: [{name, text}], maxRegionsBytes, log}
 */
export async function build(src, opts) {
  const runs = path.join(src.cacheDir, 'runs');
  fs.mkdirSync(runs, { recursive: true });
  // Each run has its own directory, so two at once cannot touch each other's files.
  // ponytail: a run that is killed leaves its directory behind; clear old ones at the start if that adds up.
  const workDir = fs.mkdtempSync(path.join(runs, `${src.head.slice(0, 12)}-`));
  try { return await buildIn(workDir, src, opts); } finally {
    // An unusable answer stays: the message about it names the file.
    for (const f of fs.readdirSync(workDir)) if (!f.startsWith('agent-raw-')) fs.rmSync(path.join(workDir, f), { recursive: true, force: true });
    if (!fs.readdirSync(workDir).length) fs.rmdirSync(workDir);
  }
}

async function buildIn(workDir, src, { run, agent = 'claude', docs = [], maxRegionsBytes = REGIONS_CEILING, fresh = false, log = () => {} }) {
  const { gitDir, base, head } = src;
  const ctx = { workDir, beforeDir: path.join(workDir, 'before'), afterDir: path.join(workDir, 'after'), regionsFile: path.join(workDir, 'regions', 'regions.json'), agentCwd: path.join(workDir, 'agent'),
    answersDir: path.join(src.cacheDir, 'answers'), fresh, commits: agent === 'claude' ? [base, head] : [base, head, agent], reused: 0 };
  fs.mkdirSync(path.dirname(ctx.regionsFile), { recursive: true });
  fs.mkdirSync(ctx.agentCwd, { recursive: true });

  log('Writing the before and after trees');
  materialise(gitDir, base, ctx.beforeDir);
  materialise(gitDir, head, ctx.afterDir);
  const regions = buildRegions({ gitDir, base, head });
  const byId = new Map(regions.map((r) => [r.id, r]));
  const open = regions.filter((r) => !r.neutral && !r.nonCode);
  log(`${regions.length} changed regions: ${regions.filter((r) => r.neutral).length} proven to change no behaviour, ${regions.filter((r) => r.nonCode).length} in documentation or image files`);

  const read = (side, file) => readAt(gitDir, side === 'before' ? base : head, file);
  // A kept statement shows the file's own lines, not the agent's retelling of them.
  const verify = (c) => {
    const text = read(c.side, c.file), at = checkQuote(text, c);
    return at && { ...c, ...at, quote: text.split('\n').slice(at.start - 1, at.end).join('\n') };
  };
  const notes = [];
  let flows = [], startNotFound = [], outside = [];

  if (open.length) {
    // The agent reads the code itself in the two trees, so a long diff (a whole new file, say) is
    // shortened in the file it groups from. The page and every check still use the full diff.
    const short = (diff) => {
      if (diff.length <= DIFF_FOR_GROUPING) return diff;
      const cut = diff.lastIndexOf('\n', DIFF_FOR_GROUPING);
      return `${diff.slice(0, cut)}\n... ${diff.slice(cut).split('\n').length - 1} more diff line(s) not shown here. Read the file in the before or after tree at the line ranges given.`;
    };
    const json = JSON.stringify(open.map(({ neutral, nonCode, ...r }) => ({ ...r, diff: short(r.diff) })), null, 1);
    ctx.commits.push(json); // a saved answer is only good for the same regions
    if (Buffer.byteLength(json) > maxRegionsBytes) {
      throw new Error(`This change is too large for one grouping pass (${Buffer.byteLength(json)} bytes of regions, limit ${maxRegionsBytes}). Nothing was left out. Re-run with --max-regions-bytes to raise the limit.`);
    }
    fs.writeFileSync(ctx.regionsFile, json);
    log('Grouping regions into flows');
    const g = await groupFlows(run, ctx);
    for (const f of g.flows) {
      const entry = verify(f.entry);
      if (entry) flows.push({ id: `f${flows.length + 1}`, title: f.title, entry, regionIds: f.regions });
      else startNotFound.push({ regionIds: f.regions, whereToLook: `The entry point named for "${f.title}" could not be confirmed in ${f.entry.file}. Start from these regions and find what calls them.` });
    }
    outside = (g.outside ?? []).map((o) => ({ title: o.title, why: o.why, regionIds: o.regions }));
    startNotFound.push(...g.startNotFound.map((s) => ({ regionIds: s.regions, whereToLook: s.whereToLook })));
  }

  const ledger = buildLedger(regions, flows, startNotFound, outside);
  if (ledger.unknown.length) notes.push(`The agent named ${ledger.unknown.length} region id(s) that do not exist; they were ignored: ${[...new Set(ledger.unknown)].join(', ')}`);
  flows = flows.filter((f) => f.regionIds.length);
  startNotFound = startNotFound.filter((s) => s.regionIds.length);
  outside = outside.filter((o) => o.regionIds.length);

  const checks = {
    verify, touches: (x) => onChangedLine(open, x),
    otherText: (side, file) => {
      const moved = regions.find((r) => (side === 'after' ? r.file : r.oldPath) === file && r.oldPath);
      return side === 'after' ? read('before', moved?.oldPath ?? file) : read('after', moved?.file ?? file);
    },
  };
  let removed = 0, unchanged = 0;
  log(`Describing ${flows.length} flow(s)${open.length ? ' and the application around them' : ''}`);
  // Asked at the same time as the flows. Without it the page still stands, and says what is missing.
  const appAnswer = open.length ? describeApp(run, ctx).catch((err) => { notes.push(`The map of the whole application could not be made: ${err.message}`); return null; }) : null;
  await pool(flows, 4, async (f) => {
    let d;
    try { d = await describeFlow(run, ctx, f); } catch (err) {
      // One flow failing must not throw away the others; the page says which one and why.
      notes.push(`The flow "${f.title}" could not be described: ${err.message}`);
      d = { isNew: false, before: [], after: [], cases: [], callers: [], couldNotTrace: [{ what: `This flow was not described: ${err.message}`, whereToLook: 'the changed regions listed below' }], steps: [], links: [] };
    }
    const keep = (kind, list, side) => {
      const ok = [];
      for (const s of list) {
        const v = (!side || s.side === side) && verify(s);
        if (v) ok.push({ ...v, id: `${f.id}.${kind}${ok.length + 1}` }); else removed++;
      }
      return ok;
    };
    // A step quoted identically on both sides, outside every changed region, did not change:
    // it is not a before/after difference. Inside a changed region it stays (a moved line, say).
    const own = f.regionIds.map((id) => byId.get(id));
    const touches = (x) => own.some((r) => {
      const range = r[x.side], file = x.side === 'before' ? r.oldPath ?? r.file : r.file;
      return range && file === x.file && x.start <= range.end && x.end >= range.start;
    });
    const key = (x) => `${x.file}\n${x.quote}`;
    const b = keep('b', d.before, 'before'), a = keep('a', d.after, 'after');
    const inBefore = new Set(b.map(key)), inAfter = new Set(a.map(key));
    f.before = b.filter((x) => touches(x) || !inAfter.has(key(x)));
    f.after = a.filter((x) => touches(x) || !inBefore.has(key(x)));
    unchanged += b.length - f.before.length;
    f.cases = keep('c', d.cases);
    f.callers = keep('k', d.callers);
    f.couldNotTrace = d.couldNotTrace;
    f.notDescribed = notDescribed(own, [...f.before, ...f.after, ...f.cases]);
    const map = checkSteps(d, { flowId: f.id, ...checks });
    f.steps = map.steps;
    f.links = map.links;
    // "Did not exist" is a claim about the old code, so the agent's word is not enough: the entry point must be new too.
    const [entry] = checkSteps({ steps: [{ id: 'entry', name: '', after: f.entry }], links: [] }, { flowId: f.id, ...checks }).steps;
    f.isNew = d.isNew && entry.status === 'new' && !d.before.length && !d.steps.some((s) => s.before);
    removed += map.failed;
    if (map.unknown) notes.push(`${map.unknown} link(s) on the map of "${f.title}" named a step that was not listed and were left out.`);
    f.notOnMap = notDescribed(own, f.steps.flatMap((s) => [s.before, s.after]).filter(Boolean));
    f.possibleRefs = possibleReferences(gitDir, head, own, f.callers);
  });

  if (unchanged) notes.push(`${unchanged} step(s) the agent listed under both Before and After were left out because the code is identical on both sides and outside every changed region.`);
  const appRaw = await appAnswer;
  const filesAt = (sha) => git(gitDir, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', sha]).split('\0').filter(Boolean);
  const app = appRaw && checkApp(appRaw, { files: { before: filesAt(base), after: filesAt(head) }, regions: open, flows, ...checks });
  if (app) removed += app.failed;
  let docsResult = null;
  if (docs.length) {
    const statements = flows.flatMap((f) => [...f.after, ...f.cases].map((s) => ({ id: s.id, text: s.text, flowId: f.id, flowTitle: f.title })));
    log('Comparing with the supplied documents');
    const ids = statements.length ? new Set(await compareDocs(run, ctx, docs, statements)) : new Set();
    docsResult = { names: docs.map((d) => d.name), notMentioned: statements.filter((s) => ids.has(s.id)) };
  }

  const placed = (kind) => regions.filter((r) => ledger.placement.get(r.id).kind === kind).map((r) => r.id);
  if (ctx.reused) log(`Reused ${ctx.reused} saved answer(s) from an earlier run on these commits. Pass --fresh to ask the agent again.`);
  return {
    meta: src.meta, base, head, builtAt: new Date().toISOString(),
    regions, app, flows, outside, startNotFound, notPlaced: placed('not-placed'), neutral: placed('neutral'), nonCode: placed('non-code'),
    removedStatements: removed, notes, docs: docsResult,
  };
}
