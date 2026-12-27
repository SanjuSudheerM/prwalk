import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { acquireLocal, acquirePr, fetchPr, git, materialise, readAt, repoDir } from '../src/acquire.js';
import { hostOf } from '../src/hosts.js';
import { codeUrl, parsePrUrl } from '../src/link.js';
import { buildRegions } from '../src/regions.js';
import { fakeBin, fakeBitbucket, makeRepo, tmp } from './helpers.js';

test('local mode yields trees matching each commit', () => {
  const r = makeRepo();
  const a = r.commit({ 'a.txt': 'one\n', 'dir/b.txt': 'b\n' });
  const b = r.commit({ 'a.txt': 'two\n', 'dir/b.txt': null });
  const got = acquireLocal(r.dir, a, b);
  assert.equal(got.base, a);
  assert.equal(got.head, b);
  const before = tmp(), after = tmp();
  materialise(got.gitDir, got.base, before);
  materialise(got.gitDir, got.head, after);
  assert.equal(fs.readFileSync(path.join(before, 'a.txt'), 'utf8'), 'one\n');
  assert.equal(fs.readFileSync(path.join(after, 'a.txt'), 'utf8'), 'two\n');
  assert.ok(fs.existsSync(path.join(before, 'dir/b.txt')));
  assert.ok(!fs.existsSync(path.join(after, 'dir/b.txt')));
  assert.equal(readAt(got.gitDir, b, 'a.txt'), 'two\n');
  assert.equal(readAt(got.gitDir, b, 'dir/b.txt'), null);
});

test('a folder inside the repository, and a bare repository, give the whole change', () => {
  const r = makeRepo();
  const a = r.commit({ 'a.txt': 'one\n', 'dir/b.txt': 'b\n' }), b = r.commit({ 'a.txt': 'two\n', 'dir/b.txt': 'c\n' });
  const bare = path.join(tmp(), 'bare.git');
  r.g('clone', '-q', '--bare', r.dir, bare);
  for (const from of [path.join(r.dir, 'dir'), bare]) {
    const got = acquireLocal(from, a, b), regions = buildRegions(got), out = tmp();
    assert.deepEqual(regions.map((x) => x.file).sort(), ['a.txt', 'dir/b.txt']);
    assert.ok(regions.every((x) => x.diff.includes('@@')), from);
    materialise(got.gitDir, got.head, out);
    assert.equal(fs.readFileSync(path.join(out, 'dir/b.txt'), 'utf8'), 'c\n');
  }
});

test('"before" is the merge base, not the tip of a base branch that moved on', () => {
  const r = makeRepo();
  const fork = r.commit({ 'a.txt': '1\n' });
  r.g('checkout', '-q', '-b', 'feature');
  const head = r.commit({ 'f.txt': 'f\n' });
  r.g('checkout', '-q', 'main');
  r.commit({ 'later.txt': 'x\n' });
  assert.equal(acquireLocal(r.dir, 'main', head).base, fork);
});

test('a pull request is known by its address on each site, and anything else is refused with the expected forms', () => {
  const pr = (url) => { const { host, owner, repo, number, url: plain } = parsePrUrl(url); return [host, owner, repo, number, plain]; };
  assert.deepEqual(pr('https://github.com/acme/app/pull/42'), ['github.com', 'acme', 'app', 42, 'https://github.com/acme/app/pull/42']);
  for (const tab of ['/files', '/commits/abc123', '/files#diff-1', '/?w=1']) assert.equal(pr(`https://github.com/acme/app/pull/42${tab}`)[4], 'https://github.com/acme/app/pull/42');
  assert.throws(() => parsePrUrl('https://github.com/acme/app/pull/42x'), /Not a pull request URL/);
  assert.deepEqual(pr('https://gitlab.com/acme/web/app/-/merge_requests/42/diffs?tab=1#x'), ['gitlab.com', 'acme/web', 'app', 42, 'https://gitlab.com/acme/web/app/-/merge_requests/42']);
  assert.deepEqual(pr('https://bitbucket.org/acme/app/pull-requests/42/a-title/diff'), ['bitbucket.org', 'acme', 'app', 42, 'https://bitbucket.org/acme/app/pull-requests/42']);
  assert.throws(() => parsePrUrl('https://example.com/x/y/pull/1'), /OWNER\/REPO\/pull\/NUMBER[^]*merge_requests\/NUMBER[^]*pull-requests\/NUMBER/);
  for (const bad of ['https://gitlab.com.evil.com/a/b/-/merge_requests/1', 'https://gitlab.com/b/-/merge_requests/1', 'https://bitbucket.org/a/b/pull-requests/1x', 'http://bitbucket.org/a/b/pull-requests/1', undefined]) assert.throws(() => parsePrUrl(bad), /Not a pull request URL/, bad);
});

test('a link to code has the form each site reads', () => {
  const link = (url, end) => codeUrl({ meta: { url }, base: 'B', head: 'H' }, 'after', 'a dir/x.ts', 2, end);
  assert.equal(link('https://github.com/acme/app/pull/1', 3), 'https://github.com/acme/app/blob/H/a%20dir/x.ts?plain=1#L2-L3');
  assert.equal(link('https://gitlab.com/acme/web/app/-/merge_requests/1', 3), 'https://gitlab.com/acme/web/app/-/blob/H/a%20dir/x.ts?plain=1#L2-3');
  assert.equal(link('https://bitbucket.org/acme/app/pull-requests/1', 3), 'https://bitbucket.org/acme/app/src/H/a%20dir/x.ts#lines-2:3');
  assert.equal(link('https://bitbucket.org/acme/app/pull-requests/1', 2), 'https://bitbucket.org/acme/app/src/H/a%20dir/x.ts#lines-2');
  assert.equal(codeUrl({ meta: {}, base: 'B', head: 'H' }, 'after', 'x', 1, 1), null);
});

/** A repository with a merged, deleted branch, which git finds in place of the site's address. */
function hosted(t, address) {
  const r = makeRepo();
  const base = r.commit({ 'a.txt': '1\n' }), head = r.commit({ 'a.txt': '2\n' });
  r.g('config', 'uploadpack.allowAnySHA1InWant', 'true');
  const conf = path.join(tmp(), 'gitconfig'), was = { ...process.env };
  fs.writeFileSync(conf, `[url "${r.dir}"]\n\tinsteadOf = ${address}\n`);
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: conf, PRWALK_CACHE: tmp() });
  t.after(() => { for (const k of ['GIT_CONFIG_GLOBAL', 'PRWALK_CACHE', 'BITBUCKET_TOKEN']) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; });
  return { r, base, head };
}

test('a GitLab merge request is fetched into its own clone', async (t) => {
  const { r, base, head } = hosted(t, 'https://gitlab.com/acme/web/app.git');
  r.g('update-ref', 'refs/merge-requests/7/head', head);
  const asked = fakeBin(t, 'glab', { 'merge_requests/7': JSON.stringify({ sha: head, diff_refs: { base_sha: base, head_sha: head }, title: 'T', description: null }) });
  const got = await acquirePr('https://gitlab.com/acme/web/app/-/merge_requests/7/diffs');
  assert.deepEqual([got.base, got.head, got.meta.url, got.meta.description], [base, head, 'https://gitlab.com/acme/web/app/-/merge_requests/7', '']);
  assert.ok(asked()[0].args.includes('projects/acme%2Fweb%2Fapp/merge_requests/7'));
  assert.notEqual(got.gitDir, repoDir(parsePrUrl('https://github.com/acme/app/pull/7')));
});

test('a Bitbucket pull request is fetched by commit, and later commits can be compared', async (t) => {
  const { r, base, head } = hosted(t, 'https://bitbucket.org/acme/app.git');
  process.env.BITBUCKET_TOKEN = 'secret';
  const full = (h) => ({ hash: h });
  const asked = fakeBitbucket(t, (at) => (at.endsWith('/pullrequests/7') ? { title: 'T', description: 'D', source: { commit: full(head.slice(0, 12)) }, destination: { commit: full(base.slice(0, 12)) } } : full(at.includes(head.slice(0, 12)) ? head : base)));
  const got = await acquirePr('https://bitbucket.org/acme/app/pull-requests/7');
  assert.deepEqual([got.base, got.head, got.meta.description], [base, head, 'D']);
  assert.ok(asked.every((q) => q.auth === 'Bearer secret'));
  const next = r.commit({ 'a.txt': '3\n' });
  fetchPr(parsePrUrl(got.meta.url), got.gitDir, { head: next });
  assert.equal(git(got.gitDir, ['diff', '--name-only', head, next]).trim(), 'a.txt');
  assert.ok(!fs.readFileSync(path.join(got.gitDir, 'config'), 'utf8').includes('secret'));
});

test('git signs in to GitHub the way gh does, not with whatever else is set up', (t) => {
  fakeBin(t, 'gh', { 'auth git-credential get': 'username=me\npassword=from-gh\n' });
  const pr = parsePrUrl('https://github.com/acme/app/pull/7'), { config } = hostOf(pr).source(pr, {});
  const other = ['-c', 'credential.helper=!f() { echo username=x; echo password=other; }; f'];
  const got = execFileSync('git', [...other, ...config, 'credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  assert.match(got, /password=from-gh/);
});

test('a tree that names a folder ".." cannot write outside its own directory', () => {
  const r = makeRepo();
  const write = (type, input) => execFileSync('git', ['-C', r.dir, 'hash-object', '-w', '-t', type, '--literally', '--stdin'], { input, encoding: 'utf8' }).trim();
  const entry = (mode, name, id) => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(id, 'hex')]);
  const inner = write('tree', entry('100644', 'escaped.txt', write('blob', 'x')));
  const commit = r.g('commit-tree', write('tree', entry('40000', '..', inner)), '-m', 'x');
  const parent = tmp();
  assert.throws(() => materialise(r.dir, commit, path.join(parent, 'tree')), /Path escapes the tree/);
  assert.ok(!fs.existsSync(path.join(parent, 'escaped.txt')));
});

test('the source repository is left exactly as it was', () => {
  const r = makeRepo();
  const a = r.commit({ 'a.txt': '1\n' });
  const b = r.commit({ 'a.txt': '2\n' });
  fs.writeFileSync(path.join(r.dir, 'wip.txt'), 'mine');
  const state = () => [r.g('status', '--porcelain'), r.g('branch', '--show-current'), r.g('rev-parse', 'HEAD'), r.g('worktree', 'list')].join('|');
  const was = state();
  const got = acquireLocal(r.dir, a, b);
  materialise(got.gitDir, got.head, tmp());
  assert.equal(state(), was);
});

test('a symlink out of the tree is written as a plain file holding its target', () => {
  const r = makeRepo();
  fs.symlinkSync('/etc/hosts', path.join(r.dir, 'link'));
  const a = r.commit({ 'a.txt': '1\n' });
  const out = tmp();
  materialise(r.dir, a, out);
  assert.ok(fs.lstatSync(path.join(out, 'link')).isFile());
  assert.equal(fs.readFileSync(path.join(out, 'link'), 'utf8'), '/etc/hosts');
});

test('a filter named in .gitattributes never runs', () => {
  const r = makeRepo();
  const marker = path.join(tmp(), 'ran');
  r.g('config', 'filter.evil.smudge', `sh -c 'touch ${marker}; cat'`);
  const a = r.commit({ '.gitattributes': '*.txt filter=evil\n', 'a.txt': 'x\n' });
  materialise(r.dir, a, tmp());
  assert.ok(!fs.existsSync(marker));
});

test('awkward file names survive every step', () => {
  const r = makeRepo();
  const a = r.commit({ 'ok.txt': '1\n' });
  const b = r.commit({ '-rf $(touch pwned);.txt': 'hi\n' });
  const out = tmp();
  const got = acquireLocal(r.dir, a, b);
  materialise(got.gitDir, got.head, out);
  assert.equal(fs.readFileSync(path.join(out, '-rf $(touch pwned);.txt'), 'utf8'), 'hi\n');
  assert.equal(readAt(got.gitDir, b, '-rf $(touch pwned);.txt'), 'hi\n');
  assert.ok(!fs.existsSync('pwned'));
});
