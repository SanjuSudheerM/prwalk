import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { acquireLocal, acquirePr } from '../src/acquire.js';
import { agentArgs, codexArgs, cursorArgs, cursorRules, codexModel, runClaude, runCodex, runCursor, strictSchema } from '../src/agent.js';
import { build } from '../src/pipeline.js';
import { readMeta, render, toJson } from '../src/render.js';
import { makeRepo, tmp } from './helpers.js';

const BEFORE = {
  'src/routes.ts': 'import { charge } from "./pay";\nexport function register(app) {\n  app.post("/checkout", (req, res) => res.send(charge(req.body)));\n}\n',
  'src/pay.ts': 'export function charge(order) {\n  return gateway.charge(order.total);\n}\n',
  'src/util.ts': 'export function fmt(a, b) { return a + b; }\n',
  'src/worker.ts': 'import { charge } from "./pay";\nexport const retry = (o) => charge(o);\n',
  'src/orphan.ts': 'export const LIMIT = 10;\n',
  'yarn.lock': 'a@1\n',
};
const AFTER = {
  ...BEFORE,
  'src/pay.ts': 'export function charge(order) {\n  if (order.total <= 0) {\n    throw new Error("<script>alert(1)</script> nothing to charge");\n  }\n  return gateway.charge(order.total);\n}\n',
  'src/util.ts': 'export function fmt(a, b) {\n  return a + b;\n}\n',
  'src/orphan.ts': 'export const LIMIT = 20;\n',
  'yarn.lock': 'a@2\n',
};

const ENTRY = { side: 'after', file: 'src/routes.ts', start: 3, end: 3, quote: 'app.post("/checkout", (req, res) => res.send(charge(req.body)));' };
const GOOD_FLOW = {
  isNew: false,
  before: [{ text: 'Every order was sent to the gateway.', side: 'before', file: 'src/pay.ts', start: 2, end: 2, quote: 'return gateway.charge(order.total);' }],
  after: [{ text: 'An order with no total is refused.', side: 'after', file: 'src/pay.ts', start: 2, end: 3, quote: 'if (order.total <= 0) {\n throw new Error("<script>alert(1)</script> nothing to charge");' }],
  cases: [], callers: [{ text: 'The checkout route calls charge.', ...ENTRY }], couldNotTrace: [],
  steps: [
    { id: 'a', name: 'Checkout asked for', before: { ...ENTRY, side: 'before' }, after: ENTRY },
    { id: 'b', name: 'Check the total', after: { side: 'after', file: 'src/pay.ts', start: 2, end: 2, quote: 'if (order.total <= 0) {' } },
    { id: 'c', name: 'Charge the card', after: { side: 'after', file: 'src/pay.ts', start: 5, end: 5, quote: 'return gateway.charge(order.total);' } },
    { id: 'd', name: 'Refuse <b>it</b>', after: { side: 'after', file: 'src/pay.ts', start: 3, end: 3, quote: 'throw new Error("<script>alert(1)</script> nothing to charge");' } },
    { id: 'e', name: 'Payment gateway' },
  ],
  links: [
    { from: 'a', to: 'c', route: 'before' }, { from: 'a', to: 'b', route: 'after' }, { from: 'c', to: 'e', route: 'both' },
    { from: 'b', to: 'c', route: 'after', when: 'total above zero', cite: { side: 'after', file: 'src/pay.ts', start: 2, end: 2, quote: 'if (order.total <= 0) {' } },
    { from: 'b', to: 'd', route: 'after', when: 'invented condition', cite: { side: 'after', file: 'src/pay.ts', start: 2, end: 2, quote: 'if (order.vip === true) {' } },
  ],
};

const regionsFileIn = (prompt) => prompt.match(/- (\S+regions\.json)/)[1];

function setup({ grouping, flow = () => GOOD_FLOW, docsAnswer, app = { parts: [], connections: [] }, before = BEFORE, after = AFTER }) {
  const r = makeRepo();
  const a = r.commit(before), b = r.commit(after);
  process.env.PRWALK_CACHE = tmp('prwalk-cache-');
  const src = acquireLocal(r.dir, a, b);
  const calls = [];
  const run = async (req) => {
    // A run's files are gone once it ends, so what the agent would see is written down now.
    calls.push({ ...req, cwdFiles: fs.readdirSync(req.cwd), offered: req.dirs.length ? JSON.parse(fs.readFileSync(regionsFileIn(req.prompt), 'utf8')) : [] });
    if (req.schema.required.includes('flows')) return typeof grouping === 'function' ? grouping(req) : grouping;
    if (req.schema.required.includes('isNew')) return flow(req);
    if (req.schema.required.includes('parts')) return app;
    return docsAnswer;
  };
  return { src, run, calls };
}
const idOf = (m, file) => m.regions.find((r) => r.file === file).id;
const groupingFor = (files) => (req) => {
  const regions = JSON.parse(fs.readFileSync(regionsFileIn(req.prompt), 'utf8'));
  return { flows: [{ title: 'Checkout charges the customer', entry: ENTRY, regions: regions.filter((r) => files.includes(r.file)).map((r) => r.id) }], startNotFound: [] };
};

test('every region ends up in a flow, the neutral group, or not placed', async () => {
  const { src, run, calls } = setup({ grouping: groupingFor(['src/pay.ts']) });
  const m = await build(src, { run });
  assert.equal(m.regions.length, 4);
  assert.deepEqual(m.flows.map((f) => f.regionIds), [[idOf(m, 'src/pay.ts')]]);
  assert.deepEqual(m.neutral, [idOf(m, 'src/util.ts')]);
  assert.deepEqual(m.notPlaced.sort(), [idOf(m, 'src/orphan.ts'), idOf(m, 'yarn.lock')].sort());
  assert.equal(new Set([...m.flows.flatMap((f) => f.regionIds), ...m.neutral, ...m.notPlaced, ...m.startNotFound.flatMap((s) => s.regionIds)]).size, m.regions.length);
  // The neutral region is never offered to the agent.
  const offered = calls[0].offered.map((r) => r.file);
  assert.ok(offered.includes('src/pay.ts') && !offered.includes('src/util.ts'));
});

test('the agent is started with nothing it could act with', async () => {
  const { src, run, calls } = setup({ grouping: groupingFor(['src/pay.ts']) });
  await build(src, { run });
  for (const c of calls) {
    assert.ok(!c.dirs.includes(c.cwd) && c.cwdFiles.length === 0, 'working directory is empty and is not a tree');
    const args = agentArgs(c);
    for (const flag of ['--restricted', '--strict-mcp-config']) assert.ok(args.includes(flag));
    assert.deepEqual(args.slice(args.indexOf('--permission-prompts'), args.indexOf('--permission-prompts') + 2), ['--permission-prompts', 'none']);
    assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob');
    assert.ok(!args.includes('--bare'));
  }
});

test('unknown region ids are ignored and reported; a region can sit in two flows', async () => {
  const { src, run } = setup({ grouping: (req) => {
    const g = groupingFor(['src/pay.ts'])(req);
    g.flows.push({ title: 'Worker retries a charge', entry: { side: 'after', file: 'src/worker.ts', start: 2, end: 2, quote: 'export const retry = (o) => charge(o);' }, regions: [...g.flows[0].regions, 'r999'] });
    return g;
  } });
  const m = await build(src, { run });
  assert.equal(m.flows.length, 2);
  assert.deepEqual(m.flows[0].regionIds, m.flows[1].regionIds);
  assert.match(m.notes.join(' '), /r999/);
  assert.match(render(m), /shared with another flow/);
});

test('a flow whose entry point cannot be quoted becomes "flow start not found"', async () => {
  const { src, run } = setup({ grouping: (req) => {
    const g = groupingFor(['src/pay.ts'])(req);
    g.flows[0].entry = { ...ENTRY, quote: 'app.post("/invented", handler);' };
    return g;
  } });
  const m = await build(src, { run });
  assert.equal(m.flows.length, 0);
  assert.deepEqual(m.startNotFound.map((s) => s.regionIds), [[idOf(m, 'src/pay.ts')]]);
  assert.ok(m.startNotFound[0].whereToLook.includes('could not be confirmed'));
  const html = render(m);
  assert.ok(html.includes('Flow start not found'));
  assert.ok(html.includes('No flows were identified'));
});

test('an answer of the wrong shape stops the run and is saved', async () => {
  const { src, run } = setup({ grouping: { flows: 'nope' } });
  await assert.rejects(build(src, { run }), (e) => e.message.includes('did not have the expected shape') && fs.existsSync(e.message.split('saved to ')[1]));
});

test('a regions file over the ceiling stops before any agent call', async () => {
  const { src, run, calls } = setup({ grouping: groupingFor([]) });
  await assert.rejects(build(src, { run, maxRegionsBytes: 10 }), (e) => e.message.includes('too large for one grouping pass'));
  assert.equal(calls.length, 0);
});

test('statements are kept only when their quote is on the stated side', async () => {
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']), flow: () => ({
    ...GOOD_FLOW, steps: [], links: [],
    before: [...GOOD_FLOW.before, { text: 'Refused empty orders already.', side: 'before', file: 'src/pay.ts', start: 2, end: 2, quote: 'if (order.total <= 0) {' }],
    after: [...GOOD_FLOW.after, { text: 'Sends a receipt.', side: 'after', file: 'src/pay.ts', start: 1, end: 6, quote: 'mailer.sendReceipt(order);' }],
    couldNotTrace: [{ what: 'What gateway.charge does', whereToLook: 'the gateway client configuration' }],
  }) });
  const m = await build(src, { run });
  const f = m.flows[0];
  assert.deepEqual([f.before.length, f.after.length, m.removedStatements], [1, 1, 2]);
  assert.deepEqual([f.after[0].start, f.after[0].end], [2, 3]);
  assert.deepEqual(f.notDescribed, []);
  assert.deepEqual(f.couldNotTrace, [{ what: 'What gateway.charge does', whereToLook: 'the gateway client configuration' }]);
  // Name matches the agent did not cite. The cited route line and the function's own definition are left out.
  assert.deepEqual(f.possibleRefs.map((p) => p.name), ['charge']);
  const hits = f.possibleRefs[0].hits.map((h) => `${h.file}:${h.line}`);
  assert.ok(hits.includes('src/worker.ts:2') && hits.includes('src/routes.ts:1'));
  assert.ok(!hits.includes('src/routes.ts:3') && !hits.includes('src/pay.ts:1'));
  const html = render(m);
  assert.ok(html.includes('2 statement(s) were removed'));
  assert.ok(html.includes('Could not trace'));
});

test('a flow is called new only when the code agrees', async () => {
  const steps = GOOD_FLOW.steps.map(({ before, ...s }) => s);
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']), flow: () => ({ ...GOOD_FLOW, isNew: true, before: [], steps }) });
  assert.equal((await build(src, { run })).flows[0].isNew, false, 'its entry point was there before');
});

test('a new flow shows "did not exist"; a region no statement points at is marked', async () => {
  const route = 'app.post("/refund", (req, res) => res.send(charge(req.body)));';
  const entry = { side: 'after', file: 'src/refund.ts', start: 2, end: 2, quote: route };
  const { src, run } = setup({
    after: { ...AFTER, 'src/refund.ts': `export function refunds(app) {\n  ${route}\n}\n` },
    grouping: (req) => { const g = groupingFor(['src/pay.ts', 'src/orphan.ts'])(req); g.flows[0].entry = entry; return g; },
    flow: () => ({ ...GOOD_FLOW, isNew: true, before: [], steps: [{ id: 'a', name: 'Refund asked for', after: entry }], links: [] }),
  });
  const m = await build(src, { run });
  assert.deepEqual(m.flows[0].notDescribed, [idOf(m, 'src/orphan.ts')]);
  const html = render(m);
  assert.ok(html.includes('Did not exist.'));
  assert.ok(html.includes('not described'));
});

test('the page escapes source text, links to the commit, and carries no verdict or script', async () => {
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']) });
  const m = await build(src, { run });
  const local = render(m);
  assert.ok(!local.includes('<script'));
  const ownIcon = /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+">/;
  assert.ok(ownIcon.test(local), 'the icon is inside the page');
  assert.ok(!/<(link|img|iframe)\b|@import|url\(/i.test(local.replace(ownIcon, '')), 'loads nothing');
  assert.ok(local.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!local.includes('href="http'), 'local mode has no outside links');
  assert.ok(!local.includes('In the code, not in the documents'));
  assert.ok(!/<h[23][^>]*>\s*<\/h[23]>/.test(local));
  assert.ok(!/\b(approve|LGTM|looks good|should be merged)\b/i.test(local));
  for (const r of m.regions) assert.equal(local.split(`id="${r.id}-`).length - 1, 1, `${r.id} appears once`);

  const gh = render({ ...m, meta: { owner: 'acme', repo: 'shop', number: 7, url: 'https://github.com/acme/shop/pull/7', title: 'T' } });
  assert.ok(gh.includes(`https://github.com/acme/shop/blob/${m.head}/src/pay.ts?plain=1#L2-L3`));
  assert.ok(gh.includes(`https://github.com/acme/shop/blob/${m.base}/src/pay.ts?plain=1#L2"`));
  assert.deepEqual([...gh.matchAll(/(?:href|src)="(https?:[^"]+)"/g)].filter((x) => !x[1].startsWith('https://github.com/acme/shop/')), []);
});

test('code is shown as a file box: which lines, their numbers, and a link of its own', async () => {
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']) });
  const m = await build(src, { run });
  const boxes = (html) => html.match(/<details class="file"[\s\S]*?<\/details>/g);
  const r = m.regions.find((x) => x.file === 'src/pay.ts'), s = m.flows[0].after[0];
  const range = ({ start, end }) => `${start}${end > start ? `-${end}` : ''}`;

  const local = render(m);
  const quote = boxes(local.slice(local.indexOf(`id="${s.id}"`)))[0], diff = boxes(local.slice(local.indexOf(`id="${r.id}-`)))[0];
  assert.ok(quote.startsWith('<details class="file" open>') && quote.includes(`${s.file}:${range(s)}</code>`) && quote.includes(`data-n="${s.start}"`));
  assert.ok(diff.startsWith('<details class="file">') && diff.includes(`src/pay.ts:${range(r.after)}</code>`) && diff.includes('class="add"'));
  assert.ok(!local.includes('View on GitHub'), 'no link without a repository');

  const gh = boxes(render({ ...m, meta: { url: 'https://github.com/acme/shop/pull/7' } }));
  for (const box of gh) {
    const [, where, side] = /<code>([^<]+)<\/code> <span class="muted">(\w+)</.exec(box);
    assert.ok(box.includes(`aria-label="View on GitHub: ${where} (${side})"`), where);
  }
});

test('documents: only known statement ids are listed, and the call gets no tools', async () => {
  const { src, run, calls } = setup({ grouping: groupingFor(['src/pay.ts']), docsAnswer: { notMentioned: ['f1.a1', 'f9.a9'] } });
  const m = await build(src, { run, docs: [{ name: 'lld.md', text: 'Checkout charges the card.' }] });
  assert.deepEqual(m.docs.notMentioned.map((s) => s.id), ['f1.a1']);
  const docsCall = calls.at(-1);
  assert.deepEqual([docsCall.tools, docsCall.dirs], ['', []]);
  assert.ok(docsCall.prompt.includes('Checkout charges the card.'));
  const html = render(m);
  assert.ok(html.includes('In the code, not in the documents'));
  assert.ok(html.includes('<a href="#f1.a1">'));
});

const BIN = fileURLToPath(new URL('../bin/prwalk.js', import.meta.url));
const script = (dir, name, body) => fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env node\n${body}`, { mode: 0o755 });

test('a kept statement shows the lines of the file, not the wording the agent gave', async () => {
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']) });
  const m = await build(src, { run });
  assert.equal(m.flows[0].after[0].quote, '  if (order.total <= 0) {\n    throw new Error("<script>alert(1)</script> nothing to charge");');
});

test('one flow that cannot be described does not lose the others', async () => {
  let n = 0;
  const { src, run } = setup({
    grouping: (req) => {
      const g = groupingFor(['src/pay.ts'])(req);
      g.flows.push({ title: 'Worker retries a charge', entry: { side: 'after', file: 'src/worker.ts', start: 2, end: 2, quote: 'export const retry = (o) => charge(o);' }, regions: g.flows[0].regions });
      return g;
    },
    flow: () => { if (n++ === 0) throw new Error('agent timed out'); return GOOD_FLOW; },
  });
  const m = await build(src, { run });
  assert.equal(m.flows.length, 2);
  assert.equal(m.flows.filter((f) => f.after.length).length, 1);
  assert.ok(m.notes.some((x) => x.includes('agent timed out')));
  assert.ok(render(m).includes('This flow was not described'));
});

test('regions the agent could not tie to an entry point are listed and counted once', async () => {
  const { src, run } = setup({ grouping: (req) => {
    const g = groupingFor(['src/pay.ts'])(req);
    const orphan = JSON.parse(fs.readFileSync(regionsFileIn(req.prompt), 'utf8')).find((r) => r.file === 'src/orphan.ts').id;
    g.startNotFound = [{ regions: [orphan], whereToLook: 'who reads LIMIT' }, { regions: [orphan], whereToLook: 'again' }];
    return g;
  } });
  const m = await build(src, { run });
  const html = render(m);
  assert.ok(html.includes('who reads LIMIT'));
  assert.ok(!m.notPlaced.includes(idOf(m, 'src/orphan.ts')));
  const [, inFlows, outside, noStart, notPlaced, neutral] = html.match(/(\d+) in flows, (\d+) outside any flow, (\d+) with no flow start found, (\d+) not placed, (\d+) with no behavioural effect/).map(Number);
  assert.equal(inFlows + outside + noStart + notPlaced + neutral, m.regions.length);
  const ids = html.match(/ id="[^"]+"/g);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate anchors');
});

test('a change the agent says is on no path gets its own titled group, and a flow still wins', async () => {
  const { src, run } = setup({ grouping: (req) => {
    const g = groupingFor(['src/pay.ts'])(req);
    const orphan = JSON.parse(fs.readFileSync(regionsFileIn(req.prompt), 'utf8')).find((r) => r.file === 'src/orphan.ts').id;
    g.outside = [{ title: 'Limit constant <moved>', why: 'Nothing runs it', regions: [orphan, ...g.flows[0].regions, 'r999'] }];
    g.startNotFound = [{ regions: [orphan], whereToLook: 'zzz-dropped' }];
    return g;
  } });
  const m = await build(src, { run });
  const html = render(m);
  const orphan = idOf(m, 'src/orphan.ts');
  assert.deepEqual(m.outside.map((o) => o.regionIds), [[orphan]]);
  assert.deepEqual(m.startNotFound, []);
  assert.ok(html.includes('Limit constant &lt;moved&gt;') && html.includes('Nothing runs it') && !html.includes('zzz-dropped'));
  const [, inFlows, outside, noStart, notPlaced, neutral] = html.match(/(\d+) in flows, (\d+) outside any flow, (\d+) with no flow start found, (\d+) not placed, (\d+) with no behavioural effect/).map(Number);
  assert.equal(outside, 1);
  assert.equal(inFlows + outside + noStart + notPlaced + neutral, m.regions.length);
  const ids = html.match(/ id="[^"]+"/g);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate anchors');
});

test('bad options stop the command before any work', () => {
  const run = (...args) => spawnSync(process.execPath, [BIN, '--local', '.', '--base', 'x', '--head', 'y', ...args], { encoding: 'utf8' });
  assert.match(run('--max-regions-bytes', '600k').stderr, /whole number of bytes/);
  assert.match(run('--doc', '/nonexistent/lld.md').stderr, /Document not found/);
  assert.equal(run('--doc', '/nonexistent/lld.md').status, 1);
  assert.match(run('--agent', 'toString').stderr, /must be one of: claude, codex, cursor/);
  assert.match(run('--agent', 'cursor').stderr, /add --allow-unrestricted-reads/);
  assert.match(run('--agent', 'cursor', '--allow-unrestricted-reads', '--doc', '/nonexistent/lld.md').stderr, /Document not found/, 'the flag lets it go on');
});

test('the real agent runner reports why a call failed', async () => {
  const bin = tmp('prwalk-fake-');
  script(bin, 'claude', `
const mode = process.env.FAKE_CLAUDE;
process.stdin.resume(); process.stdin.on('end', () => {
  if (mode === 'ok') console.log(JSON.stringify({ is_error: false, structured_output: { fine: true } }));
  else if (mode === 'refused') { console.log(JSON.stringify({ is_error: true, subtype: 'error_max_turns' })); process.exitCode = 1; }
  else if (mode === 'signed-out') { console.log(JSON.stringify({ is_error: true, subtype: 'success', result: 'Not logged in. Please run /login' })); process.exitCode = 1; }
  else if (mode === 'prose') console.log('I could not do that');
  else { console.error('not signed in'); process.exitCode = 1; }
});`);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  const call = (mode) => { process.env.FAKE_CLAUDE = mode; return runClaude({ prompt: 'p', schema: { type: 'object' }, dirs: [], tools: 'Read', cwd: tmp('prwalk-cwd-') }); };
  try {
    assert.deepEqual(await call('ok'), { fine: true });
    await assert.rejects(call('refused'), (e) => e.message.includes('error_max_turns') && e.raw.includes('is_error'));
    await assert.rejects(call('signed-out'), /is Claude Code signed in\?\): Not logged in. Please run \/login/);
    await assert.rejects(call('prose'), (e) => e.message.includes('not JSON') && e.raw.includes('could not'));
    await assert.rejects(call('crash'), (e) => e.message.includes('not signed in'));
  } finally { process.env.PATH = oldPath; delete process.env.FAKE_CLAUDE; }
});

test('Codex is limited to the named directories, with no network and none of the user\'s settings', () => {
  const args = codexArgs({ dirs: ['/t/before', '/t/a "b"'], cwd: '/t/agent', schemaFile: 's', outFile: 'o' });
  for (const flag of ['--strict-config', '--ignore-user-config', '--ignore-rules']) assert.ok(args.includes(flag));
  assert.ok(args.includes('permissions.prwalk.filesystem={":minimal"="read","/t/before"="read","/t/a \\"b\\""="read"}'));
  for (const s of ['default_permissions="prwalk"', 'permissions.prwalk.network.enabled=false', 'approval_policy="never"', 'web_search="disabled"']) assert.ok(args.includes(s));
  assert.ok(!args.includes('--sandbox') && !args.includes('--add-dir'), 'either would replace or widen the limits');
});

test('only the model is kept from the user\'s Codex settings', () => {
  const home = tmp('prwalk-codex-home-');
  assert.equal(codexModel(home), undefined);
  fs.writeFileSync(path.join(home, 'config.toml'), 'model_provider = "x"\nmodel = "mine" # chosen\n[profiles.p]\nmodel = "other"\n');
  assert.equal(codexModel(home), 'mine');
  fs.writeFileSync(path.join(home, 'config.toml'), '[profiles.p]\nmodel = "other"\n');
  assert.equal(codexModel(home), undefined);
});

test('Cursor never opens the analysed code as a workspace, and has shell, writes, web and MCP denied', () => {
  const args = cursorArgs({ cwd: '/t/agent' });
  assert.equal(args[args.indexOf('--mode') + 1], 'ask');
  assert.equal(args[args.indexOf('--workspace') + 1], '/t/agent');
  assert.ok(!args.includes('--add-dir') && !args.includes('--force'));
  const { allow, deny } = cursorRules(['/t/before']).permissions;
  assert.deepEqual(allow, ['Read(/t/before/**)']);
  for (const tool of ['Shell', 'Write', 'WebFetch', 'Mcp']) assert.ok(deny.some((r) => r.startsWith(`${tool}(`)));
  assert.ok(deny.includes(`Read(${path.join(os.homedir(), '.ssh')}/**)`) && !deny.includes('Read(**)'));
  assert.ok(cursorRules([], '').permissions.deny.includes('Read(**)'), 'a call that needs no files may read none');
});

test('a schema for Codex requires every property and lets the optional ones be null', () => {
  const s = strictSchema({ type: 'object', properties: { id: { type: 'string' }, side: { enum: ['a'] }, list: { type: 'array', items: { type: 'object', properties: { x: { type: 'string' } }, required: [] } } }, required: ['id', 'side'] });
  assert.deepEqual(s.required, ['id', 'side', 'list']);
  assert.equal(s.additionalProperties, false);
  assert.deepEqual(s.properties.side, { type: 'string', enum: ['a'] });
  const [list, none] = s.properties.list.anyOf;
  assert.deepEqual([none, list.items.required, list.items.additionalProperties], [{ type: 'null' }, ['x'], false]);
});

test('the Codex and Cursor runners return the answer or report why a call failed', async () => {
  const bin = tmp('prwalk-fake-');
  script(bin, 'codex', `
const fs = require('node:fs'), a = process.argv, mode = process.env.FAKE_AGENT;
process.stdin.resume(); process.stdin.on('end', () => {
  JSON.parse(fs.readFileSync(a[a.indexOf('--output-schema') + 1], 'utf8'));
  if (mode === 'crash') { console.error('not signed in'); process.exitCode = 1; }
  else fs.writeFileSync(a[a.indexOf('-o') + 1], mode === 'ok' ? '{"fine":true,"gone":null}' : 'I could not do that');
});`);
  script(bin, 'cursor-agent', `
const fs = require('node:fs'), mode = process.env.FAKE_AGENT; let text = '';
process.stdin.on('data', (d) => { text += d; }); process.stdin.on('end', () => {
  if (!fs.existsSync('.cursor/cli.json') || !text.includes('JSON schema')) throw new Error('no rules or no schema');
  if (mode === 'crash') { console.error('not signed in'); process.exitCode = 1; }
  else console.log(JSON.stringify({ type: 'result', is_error: false, result: mode === 'ok' ? 'Here:\\n\`\`\`json\\n{"fine":true}\\n\`\`\`' : 'I could not do that' }));
});`);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    for (const run of [runCodex, runCursor]) {
      const call = (mode) => { process.env.FAKE_AGENT = mode; return run({ prompt: 'p', schema: { type: 'object' }, dirs: [], cwd: path.join(tmp('prwalk-cwd-'), 'agent') }); };
      assert.deepEqual(await call('ok'), { fine: true });
      await assert.rejects(call('prose'), (e) => e.message.includes('JSON') && e.raw.includes('could not'));
      await assert.rejects(call('crash'), (e) => e.message.includes('not signed in'));
    }
  } finally { process.env.PATH = oldPath; delete process.env.FAKE_AGENT; }
});

test('the data file holds the whole model, without the pull request description', async () => {
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']) });
  src.meta.description = 'private words';
  const m = await build(src, { run }), data = JSON.parse(toJson(m));
  assert.equal(data.prwalk, 1);
  assert.deepEqual([data.head, data.regions.length, data.flows[0].steps.length], [m.head, m.regions.length, m.flows[0].steps.length]);
  assert.equal(data.meta.title, m.meta.title);
  assert.ok(!('description' in data.meta));
});

test('--json writes the data file beside the page', () => {
  const r = makeRepo(), out = tmp('prwalk-out-');
  const a = r.commit({ 'README.md': 'one\n' }), b = r.commit({ 'README.md': 'two\n' }); // documentation only: no AI call
  const page = path.join(out, 'p.html'), json = path.join(out, 'new', 'p.json');
  const done = spawnSync(process.execPath, [BIN, '--local', r.dir, '--base', a, '--head', b, '-o', page, '--json', json], { env: { ...process.env, PRWALK_CACHE: tmp('prwalk-cache-') }, encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  assert.ok(fs.existsSync(page));
  assert.equal(JSON.parse(fs.readFileSync(json, 'utf8')).head, b);
});

test('the agent that reads the code is given no sign-in to a code host', async (t) => {
  const names = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN', 'OAUTH_TOKEN', 'BITBUCKET_TOKEN'];
  const bin = tmp('prwalk-fake-'), seen = path.join(bin, 'seen'), was = { ...process.env };
  script(bin, 'claude', `require('node:fs').writeFileSync(${JSON.stringify(seen)}, Object.keys(process.env).join());`);
  Object.assign(process.env, { PATH: `${bin}:${was.PATH}`, PRWALK_TEST_KEPT: '1', GLAB_CONFIG_DIR: '/elsewhere/glab', GH_CONFIG_DIR: 'relative/gh', XDG_CONFIG_HOME: '/xdg' }, Object.fromEntries(names.map((n) => [n, 'secret'])));
  t.after(() => { for (const n of ['PATH', 'PRWALK_TEST_KEPT', 'GLAB_CONFIG_DIR', 'GH_CONFIG_DIR', 'XDG_CONFIG_HOME', ...names]) if (was[n] === undefined) delete process.env[n]; else process.env[n] = was[n]; });
  await runClaude({ prompt: 'x', schema: {}, dirs: [], cwd: bin }).catch(() => {}); // it answers nothing, which is an error of its own
  const got = fs.readFileSync(seen, 'utf8').split(',');
  assert.deepEqual(names.filter((n) => got.includes(n)), []);
  assert.ok(got.includes('PRWALK_TEST_KEPT'), 'the rest of the environment is passed on');
  const { deny } = cursorRules(['/t/before']).permissions;
  for (const dir of ['/elsewhere/glab', path.resolve('relative/gh'), '/xdg/gh', '/xdg/glab-cli', '/xdg/gcloud', path.join(os.homedir(), '.config/glab-cli'), path.join(os.homedir(), 'Library/Application Support/glab-cli')]) assert.ok(deny.includes(`Read(${dir}/**)`), dir);
});

test('pull request mode uses its own clone, and --check marks a page once the pull request moves', async () => {
  const origin = makeRepo();
  const a = origin.commit(BEFORE), b = origin.commit(AFTER);
  origin.g('update-ref', 'refs/pull/7/head', b);
  origin.g('branch', '-f', 'base7', b); // already merged: the base branch now contains the head
  const bin = tmp('prwalk-fake-'), cache = tmp('prwalk-cache-');
  script(bin, 'gh', `
const { execFileSync } = require('node:child_process');
const a = process.argv.slice(2);
if (a[0] === 'pr') console.log(JSON.stringify({ headRefOid: execFileSync('git', ['-C', process.env.FAKE_ORIGIN, 'rev-parse', 'refs/pull/7/head'], { encoding: 'utf8' }).trim(), baseRefOid: process.env.FAKE_BASE, baseRefName: 'base7', title: 'Refuse empty orders', body: 'desc' }));
else if (a[0] === 'repo') execFileSync('git', ['clone', '--bare', '--quiet', process.env.FAKE_ORIGIN, a[3]]);
else process.exit(2);`);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_ORIGIN: origin.dir, FAKE_BASE: a, PRWALK_CACHE: cache };
  const url = 'https://github.com/acme/shop/pull/7';

  const oldPath = process.env.PATH;
  Object.assign(process.env, { PATH: env.PATH, FAKE_ORIGIN: origin.dir, FAKE_BASE: a, PRWALK_CACHE: cache });
  const page = path.join(tmp('prwalk-out-'), 'pr-7.walkthrough.html');
  try {
    const src = await acquirePr(url);
    assert.deepEqual([src.base, src.head, src.meta.title, src.meta.number], [a, b, 'Refuse empty orders', 7]);
    assert.ok(src.gitDir.startsWith(cache));
    const run = async (req) => (req.schema.required.includes('flows') ? groupingFor(['src/pay.ts'])(req) : GOOD_FLOW);
    fs.writeFileSync(page, render(await build(src, { run })));
  } finally { process.env.PATH = oldPath; delete process.env.FAKE_ORIGIN; delete process.env.FAKE_BASE; }
  assert.equal(readMeta(fs.readFileSync(page, 'utf8')).head, b);
  assert.ok(fs.readFileSync(page, 'utf8').includes(`https://github.com/acme/shop/blob/${b}/src/pay.ts?plain=1#L2-L3`));

  const check = () => spawnSync(process.execPath, [BIN, '--check', page], { env, encoding: 'utf8' });
  assert.match(check().stderr, /The page is current/);
  assert.ok(!fs.readFileSync(page, 'utf8').includes('Out of date'));

  const c = origin.commit({ ...AFTER, 'src/orphan.ts': 'export const LIMIT = 30;\n' });
  origin.g('update-ref', 'refs/pull/7/head', c);
  assert.match(check().stderr, /newer commits; 1 file/);
  const stale = fs.readFileSync(page, 'utf8');
  assert.ok(stale.includes('Out of date') && stale.includes(c) && stale.includes('src/orphan.ts'));
});

test('a step that is the same on both sides is not shown as a before/after difference', async () => {
  const same = { text: 'The route calls charge.', file: 'src/routes.ts', start: 3, end: 3, quote: 'app.post("/checkout", (req, res) => res.send(charge(req.body)));' };
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']), flow: () => ({
    ...GOOD_FLOW, before: [{ ...same, side: 'before' }, ...GOOD_FLOW.before], after: [{ ...same, side: 'after' }, ...GOOD_FLOW.after],
  }) });
  const m = await build(src, { run });
  const f = m.flows[0];
  assert.deepEqual([f.before.map((s) => s.file), f.after.map((s) => s.file)], [['src/pay.ts'], ['src/pay.ts']]);
  assert.ok(m.notes.some((n) => n.startsWith('1 step(s)')));
});

test('the same text on both sides is kept when it sits inside a changed region', async () => {
  // Two statements swap places: each line reads the same on both sides, yet both are changed lines.
  const moved = { text: 'The order is validated.', file: 'src/pay.ts', quote: 'validate(order);' };
  const { src, run } = setup({
    before: { ...BEFORE, 'src/pay.ts': 'export function charge(order) {\n  validate(order);\n  gateway.charge(order.total);\n}\n' },
    after: { ...BEFORE, 'src/pay.ts': 'export function charge(order) {\n  gateway.charge(order.total);\n  validate(order);\n}\n' },
    grouping: groupingFor(['src/pay.ts']),
    flow: () => ({ ...GOOD_FLOW, before: [{ ...moved, side: 'before', start: 2, end: 2 }], after: [{ ...moved, side: 'after', start: 3, end: 3 }] }),
  });
  const f = (await build(src, { run })).flows[0];
  assert.deepEqual([f.before.length, f.after.length], [1, 1]);
});

test('a second run on the same commits reuses the saved answers and gives the same page', async () => {
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']) });
  let calls = 0;
  const counted = (req) => { calls++; return run(req); };
  const first = await build(src, { run: counted });
  const asked = calls;
  const second = await build(src, { run: counted });
  assert.ok(asked > 0);
  assert.equal(calls, asked, 'no new agent calls');
  assert.deepEqual(second.flows, first.flows);
  await build(src, { run: counted, fresh: true });
  assert.equal(calls, asked * 2, '--fresh asks again');
  const changed = async (req) => { const a = await run(req); return a.after ? { ...a, after: a.after.map((s) => ({ ...s, text: 'Said anew.' })) } : a; };
  await build(src, { run: changed, fresh: true });
  const after = await build(src, { run: counted });
  assert.equal(calls, asked * 2, 'the answers --fresh got are saved');
  assert.equal(after.flows[0].after[0].text, 'Said anew.');
  await build(src, { run: counted, agent: 'codex' });
  assert.equal(calls, asked * 3, 'another agent does not get these answers');
});

test('two runs on the same commits do not touch each other\'s files, and leave none behind', { timeout: 30_000 }, async () => {
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']) });
  const seen = new Set();
  let both; const met = new Promise((r) => { both = r; });
  const slow = async (req) => {
    const file = regionsFileIn(req.prompt);
    seen.add(file);
    if (seen.size === 2) both();
    await met; // both runs have written their files
    assert.ok(fs.existsSync(file) && req.dirs.every((d) => fs.existsSync(d)));
    return run(req);
  };
  const [one, two] = await Promise.all([build(src, { run: slow, fresh: true }), build(src, { run: slow, fresh: true })]);
  assert.deepEqual(one.flows, two.flows);
  assert.deepEqual(fs.readdirSync(path.join(src.cacheDir, 'runs')), []);
});

test('documentation and images get their own section and are never sent to the agent', async () => {
  let shown;
  const png = (n) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, n]);
  const { src, run } = setup({
    before: { ...BEFORE, 'docs/guide.mdx': 'Old words.\n', 'docs/shot.png': png(1) },
    after: { ...AFTER, 'docs/guide.mdx': 'New words.\n', 'docs/shot.png': png(2) },
    grouping: (req) => { shown = fs.readFileSync(regionsFileIn(req.prompt), 'utf8'); return groupingFor(['src/pay.ts', 'docs/guide.mdx'])(req); },
  });
  const m = await build(src, { run });
  assert.ok(!shown.includes('docs/'));
  assert.deepEqual(m.nonCode.sort(), [idOf(m, 'docs/guide.mdx'), idOf(m, 'docs/shot.png')].sort());
  assert.ok(!m.flows.some((f) => f.regionIds.includes(idOf(m, 'docs/guide.mdx'))), 'the agent cannot move it into a flow');
  const html = render(m);
  assert.ok(html.includes('Documentation and images') && html.includes('2 in documentation or image files'));
});

test('a long diff is shortened for the agent but kept whole on the page', async () => {
  let shown;
  const big = Array.from({ length: 400 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
  const { src, run } = setup({
    after: { ...AFTER, 'src/big.ts': big },
    grouping: (req) => { shown = JSON.parse(fs.readFileSync(regionsFileIn(req.prompt), 'utf8')); return groupingFor(['src/pay.ts'])(req); },
  });
  const m = await build(src, { run });
  const seen = shown.find((r) => r.file === 'src/big.ts').diff;
  assert.ok(seen.length < 4200 && /more diff line\(s\) not shown/.test(seen));
  assert.ok(m.regions.find((r) => r.file === 'src/big.ts').diff.includes('v399'));
});

test('the page draws the flow as a map whose steps are judged by code', async () => {
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts', 'src/orphan.ts']) });
  const m = await build(src, { run });
  const f = m.flows[0];
  // "Charge the card" was cited on the after side only, but that line was already there: not new.
  assert.deepEqual(f.steps.map((s) => s.status), ['same', 'new', 'same', 'new', 'untraced']);
  assert.deepEqual(f.links.map((l) => l.when), [null, null, null, 'total above zero', null]);
  assert.equal(m.removedStatements, 1);
  assert.deepEqual(f.notOnMap, [idOf(m, 'src/orphan.ts')]);
  const html = render(m);
  assert.ok(html.includes('<svg') && html.includes('href="#f1.s2"') && html.includes('id="f1.s2"'));
  assert.ok(html.includes('Refuse &lt;b&gt;it&lt;/b&gt;') && !html.includes('<b>it</b>') && !html.includes('<script'));
  assert.ok(!html.includes('invented condition') && html.includes('condition not confirmed'));
  assert.ok(html.includes(`href="#${f.notOnMap[0]}-f1"`) && html.includes(`id="${f.notOnMap[0]}-f1"`));
  const ids = html.match(/ id="[^"]+"/g);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate anchors');
});

test('the application map: code decides what changed, what is on it, and what has no evidence', async () => {
  const cite = (side, file, line, quote) => ({ side, file, start: line, end: line, quote });
  const call = 'return gateway.charge(order.total);';
  const app = {
    parts: [
      { id: 'web', name: 'Checkout <page>', kind: 'start', paths: ['./src/routes.ts'] },
      { id: 'pay', name: 'Payments', kind: 'work', paths: ['src/pay.ts', 'src/made-up'] },
      { id: 'rest', name: 'Everything else', kind: 'work', paths: ['src/worker.ts/', '.', ''] },
      { id: 'gate', name: 'Card gateway', kind: 'outside', paths: [], before: cite('before', 'src/pay.ts', 2, call), after: cite('after', 'src/pay.ts', 5, call) },
      { id: 'ghost', name: 'Invented service', kind: 'outside', paths: ['no/such/dir'], after: cite('after', 'src/pay.ts', 1, 'fraud.check(order.total)') },
    ],
    connections: [
      { from: 'web', to: 'pay', before: { ...ENTRY, side: 'before' }, after: ENTRY },
      { from: 'pay', to: 'gate', before: cite('before', 'src/pay.ts', 2, call) }, // the code is still there after the change
      { from: 'rest', to: 'pay', after: cite('after', 'src/orphan.ts', 1, 'export const LIMIT = 20;') }, // real code, but in neither part
      { from: 'web', to: 'gate', after: cite('after', 'src/routes.ts', 3, 'app.post("/invented", x)') },
      { from: 'web', to: 'ghost', after: ENTRY },
    ],
  };
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']), app });
  const m = await build(src, { run });
  assert.deepEqual(m.app.parts.map((p) => [p.name, p.status, p.files]), [['Checkout <page>', 'same', 1], ['Payments', 'changed', 1], ['Everything else', 'same', 1], ['Card gateway', 'same', 0]]);
  assert.deepEqual(m.app.parts[1].paths, ['src/pay.ts'], 'a path that does not exist is not shown');
  assert.deepEqual(m.app.connections.map((c) => [c.from, c.to]), [['app.p1', 'app.p2'], ['app.p2', 'app.p4']]);
  assert.deepEqual(m.app.connections.map((c) => c.status), ['same', 'same']);
  assert.deepEqual([m.app.leftOut, m.app.dropped], [1, 3]);
  assert.deepEqual(m.app.elsewhere.sort(), [idOf(m, 'src/orphan.ts'), idOf(m, 'yarn.lock')].sort(), 'a change outside every part is still named');
  assert.deepEqual(m.app.parts.map((p) => p.flowIds), [['f1'], ['f1'], [], []]);
  assert.deepEqual(m.app.routes, [{ flowId: 'f1', hops: [{ from: 'app.p1', to: 'app.p2', oldOnly: false }] }]);
  const html = render(m);
  assert.ok(html.includes('Checkout &lt;page&gt;') && !html.includes('Checkout <page>') && !html.includes('Invented service'));
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((x) => x[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, to] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(to), `link to #${to} goes somewhere`);
});

test('the page still stands when the application map cannot be made', async () => {
  const { src, run } = setup({ grouping: groupingFor(['src/pay.ts']), app: { parts: 'nope' } });
  const m = await build(src, { run });
  assert.equal(m.app, null);
  assert.match(m.notes.join(' '), /map of the whole application could not be made/);
  assert.match(render(m), /Checkout charges the customer/);
});
