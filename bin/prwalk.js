#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { acquireLocal, acquirePr, fetchPr, git, repoDir } from '../src/acquire.js';
import { AGENTS } from '../src/agent.js';
import { appPage, readApp } from '../src/app-page.js';
import { hostOf } from '../src/hosts.js';
import { parsePrUrl } from '../src/link.js';
import { build } from '../src/pipeline.js';
import { readMeta, render, stamp, toJson } from '../src/render.js';
import { serve } from '../src/serve.js';

const USAGE = `prwalk: turn a pull request into a walkthrough page you read locally.

  prwalk <pull-request-url> [options]      github.com, gitlab.com or bitbucket.org
  prwalk --local <repo> --base <commit> --head <commit> [options]
  prwalk --check <page.html>
  prwalk --serve <file.json>

Options
  --doc <file>             A design document to compare the code against (repeatable)
  --with-description       Also treat the pull request description as a document
  -o, --out <file>         Where to write the page (default: ./pr-<number>.walkthrough.html)
  --json <file>            Also save the walkthrough's data, to open in the app in ui/
  --app <file>             Also save the app with this walkthrough inside, as one page to open in a browser
  --max-regions-bytes <n>  Raise the size limit for one grouping pass
  --agent <name>           Which coding agent reads the code: claude (default), codex or cursor
  --allow-unrestricted-reads  Needed for --agent cursor, which cannot be kept from reading your other files
  --fresh                  Ask the AI again instead of reusing its saved answers for these commits
  --check <page.html>      Mark an existing page if the pull request has newer commits (no AI call)
  --serve <file.json>      Open a saved --json file in the app, to read and write the pull request's comments and approve it (no AI call)
`;

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      local: { type: 'string' }, base: { type: 'string' }, head: { type: 'string' },
      doc: { type: 'string', multiple: true }, 'with-description': { type: 'boolean' },
      out: { type: 'string', short: 'o' }, json: { type: 'string' }, app: { type: 'string' }, 'max-regions-bytes': { type: 'string' },
      check: { type: 'string' }, serve: { type: 'string' }, fresh: { type: 'boolean' }, agent: { type: 'string', default: 'claude' }, 'allow-unrestricted-reads': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (v.help || (!v.check && !v.serve && !v.local && positionals.length !== 1)) { process.stdout.write(USAGE); return v.help ? 0 : 2; }
  if (v.check) return check(v.check);
  if (v.serve) {
    const { url } = await serve(fs.readFileSync(v.serve, 'utf8'), readApp());
    process.stderr.write(`prwalk: Open this address. Keep it to yourself: anyone on this machine who has it can comment and approve as you.\n${url}\nPress Ctrl+C to stop.\n`);
    return 0;
  }

  if (!Object.hasOwn(AGENTS, v.agent)) throw new Error(`--agent must be one of: ${Object.keys(AGENTS).join(', ')}`);
  if (v.agent === 'cursor' && !v['allow-unrestricted-reads']) {
    throw new Error('Cursor cannot be kept from reading files outside the code under review. Hidden instructions in that code could make it open your private files and send them to its AI service. Use --agent claude or codex, or, for code you trust, add --allow-unrestricted-reads.');
  }
  // Read documents first so a wrong path stops the run before any agent call.
  const docs = (v.doc ?? []).map((f) => {
    if (!fs.existsSync(f)) throw new Error(`Document not found: ${f}`);
    return { name: path.basename(f), text: fs.readFileSync(f, 'utf8') };
  });
  const maxRegionsBytes = v['max-regions-bytes'] === undefined ? undefined : Number(v['max-regions-bytes']);
  if (maxRegionsBytes !== undefined && !(Number.isInteger(maxRegionsBytes) && maxRegionsBytes > 0)) throw new Error('--max-regions-bytes needs a whole number of bytes, for example 1200000');
  // Fail on a bad output path now, not after the agent calls.
  for (const file of [v.out, v.json, v.app].filter(Boolean)) { const dir = path.dirname(path.resolve(file)); fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); }
  const app = v.app && readApp();
  const log = (s) => process.stderr.write(`prwalk: ${s}\n`);
  let src;
  if (v.local) {
    if (!v.base || !v.head) throw new Error('--local needs --base and --head');
    src = acquireLocal(v.local, v.base, v.head);
  } else {
    log('Fetching the pull request');
    src = await acquirePr(positionals[0]);
    if (src.meta.reportedHead !== src.head) log(`Note: ${parsePrUrl(src.meta.url).name} reports head ${src.meta.reportedHead}; building from the fetched commit ${src.head}`);
    if (v['with-description'] && src.meta.description.trim()) docs.push({ name: 'pull request description', text: src.meta.description });
  }
  const model = await build(src, { run: AGENTS[v.agent], agent: v.agent, docs, log, maxRegionsBytes, fresh: v.fresh });
  const out = v.out ?? (src.meta.number ? `pr-${src.meta.number}.walkthrough.html` : 'local.walkthrough.html');
  fs.writeFileSync(out, render(model));
  log(`Wrote ${path.resolve(out)}`);
  if (v.json) {
    fs.writeFileSync(v.json, toJson(model));
    log(`Wrote ${path.resolve(v.json)}`);
  }
  if (app) {
    fs.writeFileSync(v.app, appPage(app, toJson(model)));
    log(`Wrote ${path.resolve(v.app)}`);
  }
  return 0;
}

async function check(file) {
  const html = fs.readFileSync(file, 'utf8');
  const meta = readMeta(html);
  if (!meta) throw new Error(`${file} is not a walkthrough page.`);
  if (!meta.url) throw new Error('This page was built in local mode, so there is no pull request to check it against.');
  const pr = parsePrUrl(meta.url);
  const { head: currentHead } = await hostOf(pr).view(pr);
  let files = [];
  if (currentHead !== meta.head) {
    const gitDir = repoDir(pr);
    if (!fs.existsSync(gitDir)) throw new Error('The pull request has newer commits, but this machine has no copy of the repository to list what changed. Build the page again.');
    fetchPr(pr, gitDir, { head: currentHead });
    files = git(gitDir, ['diff', '--name-only', '-z', '--end-of-options', meta.head, currentHead, '--']).split('\0').filter(Boolean);
  }
  fs.writeFileSync(file, stamp(html, { currentHead, files, checkedAt: new Date().toISOString() }));
  process.stderr.write(currentHead === meta.head ? 'prwalk: The page is current.\n' : `prwalk: The pull request has newer commits; ${files.length} file(s) changed. The page now says so.\n`);
  return 0;
}

main().then((code) => { process.exitCode = code; }, (e) => { process.stderr.write(`prwalk: ${e.message}\n`); process.exitCode = 1; });
