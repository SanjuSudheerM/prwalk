import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { serve } from '../src/serve.js';
import { fakeBin, fakeBitbucket, tmp } from './helpers.js';

const HEAD = 'b'.repeat(40), OLD = 'c'.repeat(40);
const W = {
  prwalk: 1, base: 'a'.repeat(40), head: HEAD, meta: { url: 'https://github.com/acme/shop/pull/7' },
  regions: [{ id: 'r1', file: 'src/pay.ts', diff: '@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three' }],
};
const APP = { js: '', css: '' };

/** A gh that writes down what it was asked and answers from a file. */
function fakeGh(t, answer, fail = false) {
  const dir = tmp('prwalk-gh-'), log = path.join(dir, 'log');
  fs.writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env node
const input = process.argv.includes('--input') ? require('node:fs').readFileSync(0, 'utf8') : '';
require('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), input }));
process.stdout.write(${JSON.stringify(answer)});
if (${fail}) { process.stderr.write('gh: Validation Failed (HTTP 422)'); process.exit(1); }`, { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = `${dir}:${old}`;
  t.after(() => { process.env.PATH = old; });
  return () => (fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : null);
}
async function start(t, url = W.meta.url) {
  const s = await serve(JSON.stringify({ ...W, meta: { url } }), APP, 0);
  t.after(() => { s.server.closeAllConnections(); s.server.close(); });
  return s.url;
}
const post = (url, body) => fetch(`${url}comments`, { method: 'POST', body: JSON.stringify(body) });

test('a comment goes to the walkthrough\'s own pull request, on the commit that was read', async (t) => {
  const asked = fakeGh(t, JSON.stringify({ node_id: 'n1', user: { login: 'sam' }, body: 'Why?', html_url: 'https://github.com/x', created_at: '2026-01-01T00:00:00Z' }));
  const url = await start(t);
  const res = await post(url, { file: 'src/pay.ts', side: 'LEFT', line: 2, body: 'Why?', owner: 'evil', commit_id: OLD });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).comments[0].author, 'sam');
  assert.ok(asked().args.includes('repos/acme/shop/pulls/7/comments'));
  assert.deepEqual(JSON.parse(asked().input), { body: 'Why?', commit_id: HEAD, path: 'src/pay.ts', side: 'LEFT', line: 2 });
});

test('nothing is sent for an empty comment, a line outside the diff, or an address without the secret', async (t) => {
  const asked = fakeGh(t, '{}');
  const url = await start(t), ok = { file: 'src/pay.ts', side: 'RIGHT', line: 2, body: 'x' };
  for (const bad of [{ ...ok, body: ' ' }, { ...ok, line: 9 }, { ...ok, file: 'src/other.ts' }, { ...ok, side: 'LEFT', line: 1 }, null]) assert.equal((await post(url, bad)).status, 502);
  const origin = `${new URL(url).origin}/`;
  assert.equal((await post(origin, ok)).status, 404);
  assert.equal((await fetch(origin)).status, 404);
  assert.equal(asked(), null);
  const page = await (await fetch(url)).text();
  assert.ok(page.includes("connect-src 'self'") && page.includes('data-live'));
});

test('GitHub\'s reason for refusing a comment reaches the reader', async (t) => {
  fakeGh(t, JSON.stringify({ errors: [{ message: 'one pending review per pull request' }] }), true);
  const res = await post(await start(t), { file: 'src/pay.ts', side: 'RIGHT', line: 2, body: 'x' });
  assert.match((await res.json()).error, /Validation Failed.*one pending review/);
});

test('a thread is put on a line only when that line is certain', async (t) => {
  const thread = (id, x, oid = HEAD) => ({ id, path: 'src/pay.ts', isResolved: false, diffSide: 'RIGHT', line: null, originalLine: null, ...x, comments: { totalCount: 1, nodes: [{ author: null, body: id, url: 'u', createdAt: 'd', state: 'SUBMITTED', originalCommit: { oid } }] } });
  const page = (head, nodes) => JSON.stringify({ headRefOid: head, reviewThreads: { nodes } });
  const lines = async (head) => {
    const asked = fakeGh(t, [page(head, [thread('current', { line: 2 }, OLD), thread('outside', { line: 90 }), thread('whole-file', { subjectType: 'FILE', line: 1, originalLine: 1 })]), page(head, [thread('written-here', { originalLine: 3 }), thread('outdated', { originalLine: 3 }, OLD)])].join('\n'));
    const data = await (await fetch(`${await start(t)}comments`)).json();
    assert.match(asked().args.join(' '), /subjectType/);
    assert.equal(data.head, head);
    return Object.fromEntries(data.threads.map((x) => [x.id, x.line]));
  };
  assert.deepEqual(await lines(HEAD), { current: 2, outside: null, 'whole-file': null, 'written-here': 3, outdated: null });
  assert.deepEqual(await lines(OLD), { current: null, outside: null, 'whole-file': null, 'written-here': 3, outdated: null });
});

const MR = 'https://gitlab.com/acme/web/shop/-/merge_requests/7';
const gitlabAt = (x) => ({ position_type: 'text', base_sha: W.base, start_sha: OLD, head_sha: HEAD, old_path: 'src/pay.ts', new_path: 'src/pay.ts', old_line: null, new_line: null, ...x });

test('GitLab: threads sit on a line only when it is for the commit that was read', async (t) => {
  const note = (id, position, x = {}) => ({ id, body: `n${id}`, system: false, author: { username: 'sam' }, created_at: 'd', resolvable: true, resolved: false, position, ...x });
  const talk = (id, ...notes) => JSON.stringify({ id, notes });
  fakeBin(t, 'glab', {
    '/discussions': [
      talk('added', note(1, gitlabAt({ new_line: 2 }), { resolved: true }), note(2, undefined, { resolved: true }), note(3, undefined, { system: true })),
      talk('removed', note(4, gitlabAt({ old_line: 2 }))), talk('other-base', note(5, gitlabAt({ old_line: 2, base_sha: OLD }))),
      talk('older', note(6, gitlabAt({ new_line: 2, head_sha: OLD }))), talk('file', note(7, gitlabAt({ position_type: 'file' }))),
      talk('general', note(8, undefined)),
    ].join('\n'),
    'merge_requests/7': JSON.stringify({ sha: HEAD }),
  });
  const data = await (await fetch(`${await start(t, MR)}comments`)).json();
  assert.equal(data.head, HEAD);
  assert.deepEqual(data.threads.map((x) => [x.id, x.side, x.line]), [['added', 'RIGHT', 2], ['removed', 'LEFT', 2], ['other-base', 'LEFT', null], ['older', 'RIGHT', null], ['file', 'RIGHT', null]]);
  assert.deepEqual(data.threads.map((x) => x.resolved), [true, false, false, false, false]);
  assert.deepEqual(data.threads[0].comments.map((c) => c.url), [`${MR}#note_1`, `${MR}#note_2`]);
});

test('GitLab: a comment names the version that was read, and both numbers of an unchanged line', async (t) => {
  const version = (head) => JSON.stringify({ head_commit_sha: head, base_commit_sha: W.base, start_commit_sha: OLD });
  const asked = fakeBin(t, 'glab', { '/versions': [version('d'.repeat(40)), version(HEAD)].join('\n'), '/discussions': JSON.stringify({ id: 'd1', notes: [{ id: 9, body: 'x', author: { username: 'sam' }, created_at: 'd' }] }) });
  const url = await start(t, MR);
  for (const [side, line, want] of [['RIGHT', 1, { old_line: 1, new_line: 1 }], ['RIGHT', 2, { new_line: 2 }], ['LEFT', 2, { old_line: 2 }]]) {
    const res = await post(url, { file: 'src/pay.ts', side, line, body: 'x' }), sent = asked().at(-1);
    assert.equal(res.status, 201);
    assert.equal((await res.json()).comments[0].url, `${MR}#note_9`);
    assert.ok(sent.args.includes('projects/acme%2Fweb%2Fshop/merge_requests/7/discussions'));
    const { old_line, new_line, ...rest } = gitlabAt();
    assert.deepEqual(JSON.parse(sent.input), { body: 'x', position: { ...rest, ...want } });
  }
});

test('GitLab: nothing is posted when the version that was read is gone', async (t) => {
  const asked = fakeBin(t, 'glab', { '/versions': JSON.stringify({ head_commit_sha: OLD, base_commit_sha: W.base }) });
  const res = await post(await start(t, MR), { file: 'src/pay.ts', side: 'RIGHT', line: 2, body: 'x' });
  assert.match((await res.json()).error, /Build it again/);
  assert.equal(asked().length, 1);
});

const BB = 'https://bitbucket.org/acme/shop/pull-requests/7', short = (h) => h.slice(0, 12);
function bitbucketToken(t, value) {
  const was = process.env.BITBUCKET_TOKEN;
  if (value) process.env.BITBUCKET_TOKEN = value; else delete process.env.BITBUCKET_TOKEN;
  t.after(() => { if (was === undefined) delete process.env.BITBUCKET_TOKEN; else process.env.BITBUCKET_TOKEN = was; });
}
const bbComment = (id, x = {}) => ({ id, content: { raw: `c${id}` }, user: { nickname: 'sam' }, created_on: 'd', deleted: false, pending: false, ...x, links: { html: { href: `${BB}/_/diff#comment-${id}` }, ...x.links } });

test('Bitbucket: replies join their thread, on a line only when it is for the commit that was read', async (t) => {
  bitbucketToken(t, 'secret');
  const on = (inline, sha = HEAD) => ({ inline: { from: null, to: null, path: 'src/pay.ts', ...inline }, links: { code: { href: `https://api.bitbucket.org/2.0/repositories/acme/shop/diff/acme/shop:${short(sha)}..${short(OLD)}?path=src%2Fpay.ts` } } });
  const next = 'https://api.bitbucket.org/2.0/repositories/acme/shop/pullrequests/7/comments?page=2';
  const asked = fakeBitbucket(t, (at) => (at === next ? { values: [bbComment(3, { parent: { id: 2 } }), bbComment(5, on({ to: 2 }, OLD)), bbComment(6, { ...on({ to: 2 }), deleted: true }), bbComment(7)] }
    : at.includes('/comments') ? { values: [bbComment(1, { ...on({ to: 2 }), resolution: {} }), bbComment(2, { parent: { id: 1 } }), bbComment(4, on({ from: 2 }))], next }
      : { source: { commit: { hash: short(HEAD) } } }));
  const data = await (await fetch(`${await start(t, BB)}comments`)).json();
  assert.equal(data.head, HEAD);
  assert.deepEqual(data.threads.map((x) => [x.id, x.side, x.line, x.resolved, x.comments.map((c) => c.body).join()]), [['1', 'RIGHT', 2, true, 'c1,c2,c3'], ['4', 'LEFT', 2, false, 'c4'], ['5', 'RIGHT', null, false, 'c5']]);
  assert.ok(asked.every((q) => q.auth === 'Bearer secret'));
});

test('Bitbucket: the token is never sent to another address', async (t) => {
  bitbucketToken(t, 'secret');
  const asked = fakeBitbucket(t, (at) => (at.includes('/comments') ? { values: [], next: 'https://evil.example/2.0/x' } : { source: { commit: { hash: short(HEAD) } } }));
  const res = await fetch(`${await start(t, BB)}comments`);
  assert.match((await res.json()).error, /outside its own API/);
  assert.equal(asked.length, 2);
});

test('Bitbucket: a comment is posted only while the commit that was read is the newest', async (t) => {
  bitbucketToken(t, 'secret');
  let head = HEAD;
  const asked = fakeBitbucket(t, (_, body) => (body ? bbComment(8) : { source: { commit: { hash: short(head) } } }));
  const url = await start(t, BB), at = { file: 'src/pay.ts', body: 'x', line: 2 };
  assert.equal((await post(url, { ...at, side: 'RIGHT' })).status, 201);
  assert.deepEqual(asked.at(-1).body, { content: { raw: 'x' }, inline: { path: 'src/pay.ts', to: 2 } });
  assert.equal((await post(url, { ...at, side: 'LEFT' })).status, 201);
  assert.deepEqual(asked.at(-1).body.inline, { path: 'src/pay.ts', from: 2 });
  head = OLD;
  const sent = asked.filter((q) => q.body).length, res = await post(url, { ...at, side: 'RIGHT' });
  assert.match((await res.json()).error, /newer commits/);
  assert.equal(asked.filter((q) => q.body).length, sent);
});

test('Bitbucket: a missing token and a refusal are explained', async (t) => {
  bitbucketToken(t);
  fakeBitbucket(t, () => Response.json({ error: { message: 'You may not have access' } }, { status: 404 }));
  const url = await start(t, BB);
  assert.match((await (await fetch(`${url}comments`)).json()).error, /HTTP 404.*You may not have access.*Set BITBUCKET_TOKEN/);
  assert.match((await (await post(url, { file: 'src/pay.ts', side: 'RIGHT', line: 2, body: 'x' })).json()).error, /^Set BITBUCKET_TOKEN/);
});

test('a local walkthrough or another file cannot be served', async () => {
  await assert.rejects(serve(JSON.stringify({ ...W, meta: {} }), APP, 0), /local mode/);
  await assert.rejects(serve('<html>', APP, 0), /not a walkthrough file/);
});

const approve = async (url) => { const res = await fetch(`${url}approve`, { method: 'POST' }); return { status: res.status, ...await res.json() }; };

test('GitHub: only the commit that was read is approved, and nothing once there are newer ones', async (t) => {
  let asked = fakeBin(t, 'gh', { '/reviews': '{}', 'pulls/7': JSON.stringify({ head: { sha: HEAD } }) });
  const url = await start(t);
  assert.equal((await approve(url)).status, 201);
  assert.ok(asked().at(-1).args.includes('repos/acme/shop/pulls/7/reviews'));
  assert.deepEqual(JSON.parse(asked().at(-1).input), { event: 'APPROVE', commit_id: HEAD });
  asked = fakeBin(t, 'gh', { '/reviews': '{}', 'pulls/7': JSON.stringify({ head: { sha: OLD } }) });
  const late = await approve(url);
  assert.equal(late.status, 502);
  assert.match(late.error, /Build it again/);
  assert.equal(asked().length, 1);
});

test('GitLab: the commit that was read is sent, so GitLab can refuse a newer one', async (t) => {
  const asked = fakeBin(t, 'glab', { '/approve': '{}' });
  assert.equal((await approve(await start(t, MR))).status, 201);
  assert.ok(asked()[0].args.includes('projects/acme%2Fweb%2Fshop/merge_requests/7/approve'));
  assert.deepEqual(JSON.parse(asked()[0].input), { sha: HEAD });
});

test('GitLab: a conflict is explained, and another refusal is passed on as it is', async (t) => {
  const url = await start(t, MR), dir = tmp('prwalk-glab-'), old = process.env.PATH;
  t.after(() => { process.env.PATH = old; });
  process.env.PATH = `${dir}:${old}`;
  const refuse = (why) => fs.writeFileSync(path.join(dir, 'glab'), `#!/bin/sh\necho "glab: ${why}" >&2\nexit 1\n`, { mode: 0o755 });
  refuse('SHA does not match HEAD (HTTP 409)');
  assert.match((await approve(url)).error, /Build it again.*HTTP 409/);
  refuse('401 Unauthorized (HTTP 401)');
  assert.equal((await approve(url)).error, 'glab: 401 Unauthorized (HTTP 401)');
});

test('Bitbucket: approves only the newest commit, and names the scope a refused token lacks', async (t) => {
  bitbucketToken(t, 'secret');
  let head = HEAD, refuse = false;
  const asked = fakeBitbucket(t, (at) => (!at.endsWith('/approve') ? { source: { commit: { hash: short(head) } } } : refuse ? Response.json({ error: { message: 'No' } }, { status: 403 }) : { approved: true }));
  const url = await start(t, BB), sent = () => asked.filter((q) => q.url.endsWith('/pullrequests/7/approve') && q.body).length;
  assert.equal((await approve(url)).status, 201);
  assert.equal(sent(), 1);
  refuse = true;
  assert.match((await approve(url)).error, /HTTP 403.*write:pullrequest:bitbucket/);
  head = OLD;
  assert.match((await approve(url)).error, /Build it again/);
  assert.equal(sent(), 2);
  delete process.env.BITBUCKET_TOKEN;
  assert.match((await approve(url)).error, /^Set BITBUCKET_TOKEN/);
});

test('nothing is approved without the secret address, or by only opening it', async (t) => {
  const asked = fakeBin(t, 'gh', {});
  const url = await start(t);
  assert.equal((await fetch(`${new URL(url).origin}/approve`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${url}approve`)).status, 404);
  assert.equal(asked().length, 0);
});
