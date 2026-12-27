import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function tmp(prefix = 'prwalk-') {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** A throwaway git repository. commit({path: text | null}) writes or deletes files and commits. */
export function makeRepo() {
  const dir = tmp('prwalk-repo-');
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@example.invalid');
  g('config', 'user.name', 'T');
  g('config', 'commit.gpgsign', 'false'); // the reviewer's own settings may sign every commit
  const commit = (files, msg = 'c') => {
    for (const [f, text] of Object.entries(files)) {
      const p = path.join(dir, f);
      if (text === null) { fs.rmSync(p); continue; }
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, text);
    }
    g('add', '-A');
    g('commit', '-q', '--allow-empty', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  return { dir, g, commit };
}

/**
 * A command that writes down what it was asked and answers from a list.
 * @param answers what to print, by a piece of the arguments; the first that fits wins
 * @returns every call so far: { args, input }
 */
export function fakeBin(t, name, answers) {
  const dir = tmp('prwalk-bin-'), log = path.join(dir, 'log');
  fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env node
const fs = require('node:fs'), args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, input: args.includes('--input') ? fs.readFileSync(0, 'utf8') : '' }) + '\\n');
const hit = Object.entries(${JSON.stringify(answers)}).find(([k]) => args.join(' ').includes(k));
if (hit) process.stdout.write(hit[1]); else { process.stderr.write('404 Not Found'); process.exit(1); }`, { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = `${dir}:${old}`;
  t.after(() => { process.env.PATH = old; });
  return () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
}

/** Answers for api.bitbucket.org; every other address is fetched as usual. @returns the calls, as they come */
export function fakeBitbucket(t, answer) {
  const real = globalThis.fetch, asked = [];
  globalThis.fetch = async (url, init) => {
    if (new URL(url).hostname !== 'api.bitbucket.org') return real(url, init);
    const q = { url: String(url), auth: init.headers.Authorization, body: init.body && JSON.parse(init.body) };
    asked.push(q);
    const got = answer(q.url, q.body);
    return got instanceof Response ? got : Response.json(got);
  };
  t.after(() => { globalThis.fetch = real; });
  return asked;
}
