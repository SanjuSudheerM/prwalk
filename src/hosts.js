// What prwalk asks GitHub, GitLab and Bitbucket for. Each host answers the same five questions:
//   view(pr)      the pull request: { head, base, title, description }
//   source(pr, v) where git fetches it from: { remote, config, spec }
//   threads(pr, w)                its comments on code, and its newest commit
//   post(pr, w, spot, comment)    write one comment on a line
//   approve(pr, w)                approve it, only while the commit that was read is the newest
// Sign-ins stay on this side: in gh, in glab, or in BITBUCKET_TOKEN. Nothing here is given to a page or an agent.
import { execFile } from 'node:child_process';

const UNSURE = 'It may have gone through: look at the pull request before trying again.';
const MOVED = 'The pull request has changed since this walkthrough was built. Build it again to approve what is there now.';
const SLOW = 30_000;

/** Runs `gh` or `glab`. Never blocks, and turns a failure into a sentence for the reader. */
function cli(bin, name, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { encoding: 'utf8', maxBuffer: 1 << 28, timeout: SLOW }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      if (err.code === 'ENOENT') return reject(new Error(`${name} CLI (${bin}) is not installed.`));
      if (err.killed) return reject(new Error(`${name} did not answer in 30 seconds.${input ? ` ${UNSURE}` : ''}`));
      let detail = '';
      try { detail = (JSON.parse(stdout).errors ?? []).map((e) => e.message ?? e).filter((m) => typeof m === 'string').join('. '); } catch { /* not JSON: stderr says enough */ }
      reject(new Error([stderr.trim() || err.message, detail].filter(Boolean).join(' ')));
    });
    child.stdin.on('error', () => {}); // it stopped before reading; the callback above reports why
    child.stdin.end(input);
  });
}

const THREADS = `query($owner: String!, $repo: String!, $number: Int!, $endCursor: String) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
    headRefOid
    reviewThreads(first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes { id path isResolved diffSide subjectType line originalLine
        comments(first: 100) { totalCount nodes { author { login } body url createdAt state originalCommit { oid } } } }
    }
  } }
}`;
const ghApi = (args, input) => cli('gh', 'GitHub', ['api', '--hostname', 'github.com', ...args], input);

const github = {
  async view({ url }) {
    const v = JSON.parse(await cli('gh', 'GitHub', ['pr', 'view', url, '--json', 'headRefOid,baseRefOid,title,body']));
    return { head: v.headRefOid, base: v.baseRefOid, title: v.title, description: v.body };
  },
  // The clone may be over HTTPS: then git asks gh for the sign-in, and nothing else (the empty helper drops the others).
  source: ({ number }) => ({ remote: 'origin', config: ['', '!gh auth git-credential'].flatMap((h) => ['-c', `credential.https://github.com.helper=${h}`]), spec: `refs/pull/${number}/head` }),
  async threads({ owner, repo, number }, w) {
    // One line of JSON per page of threads.
    const out = await ghApi(['graphql', '--paginate', '-f', `query=${THREADS}`, '-f', `owner=${owner}`, '-f', `repo=${repo}`, '-F', `number=${number}`, '--jq', '.data.repository.pullRequest | tojson']);
    const pages = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const head = pages[0].headRefOid;
    const threads = pages.flatMap((p) => p.reviewThreads.nodes).map((t) => ({
      id: t.id, file: t.path, side: t.diffSide, resolved: t.isResolved, more: t.comments.totalCount - t.comments.nodes.length,
      // GitHub's `line` is for the newest commit, `originalLine` for the commit the comment was written on.
      // A comment on the whole file says line 1 in both.
      line: t.subjectType === 'FILE' ? null : head === w.head && t.line ? t.line : t.comments.nodes[0]?.originalCommit?.oid === w.head ? t.originalLine : null,
      comments: t.comments.nodes.map((c) => ({ author: c.author?.login ?? 'ghost', body: c.body, url: c.url, at: c.createdAt, draft: c.state === 'PENDING' })),
    }));
    return { head, threads };
  },
  async post({ owner, repo, number }, w, _spot, { file, side, line, body }) {
    const c = JSON.parse(await ghApi(['--method', 'POST', `repos/${owner}/${repo}/pulls/${number}/comments`, '--input', '-'], JSON.stringify({ body, commit_id: w.head, path: file, side, line })));
    return { id: c.node_id, author: c.user?.login ?? 'you', body: c.body, url: c.html_url, at: c.created_at };
  },
  async approve({ owner, repo, number }, w) {
    const at = `repos/${owner}/${repo}/pulls/${number}`;
    // GitHub would take an approval of an older commit, and may count it for the newer ones.
    if (JSON.parse(await ghApi([at])).head.sha !== w.head) throw new Error(MOVED);
    await ghApi(['--method', 'POST', `${at}/reviews`, '--input', '-'], JSON.stringify({ event: 'APPROVE', commit_id: w.head }));
  },
};

const glab = ({ owner, repo, number }, rest, args = [], input) =>
  cli('glab', 'GitLab', ['api', '--hostname', 'gitlab.com', ...args, `projects/${encodeURIComponent(`${owner}/${repo}`)}/merge_requests/${number}${rest}`], input);
/** Every page of a list, one JSON object per line. */
const glabAll = async (pr, rest) => (await glab(pr, `${rest}?per_page=100`, ['--paginate', '--output', 'ndjson'])).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const gitlabComment = (pr, n) => ({ author: n.author?.username ?? 'ghost', body: n.body, url: `${pr.url}#note_${n.id}`, at: n.created_at, draft: false });

const gitlab = {
  async view(pr) {
    const v = JSON.parse(await glab(pr, ''));
    if (!v.diff_refs?.base_sha) throw new Error('GitLab has no changes to show for this merge request yet.');
    return { head: v.diff_refs.head_sha, base: v.diff_refs.base_sha, title: v.title, description: v.description };
  },
  source: ({ owner, repo, number }) => ({
    remote: `https://gitlab.com/${owner}/${repo}.git`,
    // The empty helper first: it keeps git from also saving the sign-in in the user's own store.
    config: ['-c', 'credential.helper=', '-c', 'credential.https://gitlab.com.helper=!glab auth git-credential'],
    spec: `refs/merge-requests/${number}/head`,
  }),
  async threads(pr, w) {
    const [mr, talks] = await Promise.all([glab(pr, ''), glabAll(pr, '/discussions')]);
    const threads = talks.filter((d) => d.notes[0]?.position).map((d) => {
      const at = d.notes[0].position, notes = d.notes.filter((n) => !n.system);
      const side = at.new_line || !at.old_line ? 'RIGHT' : 'LEFT', settle = notes.filter((n) => n.resolvable);
      // The position names the commits its line numbers are for.
      const sure = at.position_type === 'text' && at.head_sha === w.head && (side === 'RIGHT' || at.base_sha === w.base);
      return {
        id: d.id, file: at.new_path ?? at.old_path, side, more: 0, line: sure ? at.new_line ?? at.old_line : null,
        resolved: settle.length > 0 && settle.every((n) => n.resolved), comments: notes.map((n) => gitlabComment(pr, n)),
      };
    });
    return { head: JSON.parse(mr).sha, threads };
  },
  async post(pr, w, spot, { file, body }) {
    const v = (await glabAll(pr, '/versions')).find((x) => x.head_commit_sha === w.head && x.base_commit_sha === w.base);
    if (!v) throw new Error('GitLab no longer has the version of the merge request this walkthrough was built from. Build it again to comment.');
    // GitLab wants both numbers for an unchanged line, and one for an added or removed line.
    const position = {
      position_type: 'text', base_sha: v.base_commit_sha, start_sha: v.start_commit_sha, head_sha: v.head_commit_sha, old_path: spot.oldPath, new_path: file,
      ...(spot.before && { old_line: spot.before }), ...(spot.after && { new_line: spot.after }),
    };
    const d = JSON.parse(await glab(pr, '/discussions', ['--method', 'POST', '--input', '-'], JSON.stringify({ body, position })));
    return { id: d.id, ...gitlabComment(pr, d.notes[0]) };
  },
  async approve(pr, w) {
    // GitLab itself refuses, with 409, when this is not the newest commit.
    await glab(pr, '/approve', ['--method', 'POST', '--header', 'Content-Type: application/json', '--input', '-'], JSON.stringify({ sha: w.head }))
      .catch((e) => { throw /\b409\b/.test(e.message) ? new Error(`${MOVED} ${e.message}`) : e; });
  },
};

const BITBUCKET = 'https://api.bitbucket.org/2.0/';
const TOKEN_HELP = 'Set BITBUCKET_TOKEN to a Bitbucket API token that can read repositories and pull requests.';

/** @param at an address under the API, or the full one Bitbucket gives for the next page */
async function bitbucketApi(at, body) {
  const url = new URL(at, BITBUCKET), token = process.env.BITBUCKET_TOKEN;
  if (!url.href.startsWith(BITBUCKET)) throw new Error('Bitbucket named an address outside its own API.'); // the token goes nowhere else
  let res, text;
  try {
    res = await fetch(url, {
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(SLOW), body: body && JSON.stringify(body),
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
    });
    text = await res.text();
  } catch (e) {
    throw new Error(`${e.name === 'TimeoutError' ? 'Bitbucket did not answer in 30 seconds.' : 'Bitbucket could not be reached.'}${body ? ` ${UNSURE}` : ''}`);
  }
  let data;
  try { data = JSON.parse(text); } catch { /* reported below */ }
  if (res.ok && data) return data;
  if (res.ok) throw new Error(`Bitbucket's answer could not be read.${body ? ` ${UNSURE}` : ''}`);
  const why = data?.error?.message ?? 'It gave no reason.';
  // Bitbucket says "not found" for a private repository it will not show.
  throw new Error(`Bitbucket refused (HTTP ${res.status}). ${why}${[401, 403, 404].includes(res.status) ? ` ${token ? 'Check that BITBUCKET_TOKEN has not expired and can read this repository and its pull requests.' : TOKEN_HELP}` : ''}`);
}
const bitbucketRepo = ({ owner, repo }) => `repositories/${owner}/${repo}`;
const bitbucketPr = (pr) => `${bitbucketRepo(pr)}/pullrequests/${pr.number}`;
/** Whether the commit that was read is still the newest one. */
const bitbucketCurrent = async (pr, w) => {
  const head = (await bitbucketApi(bitbucketPr(pr))).source?.commit?.hash;
  return Boolean(head) && w.head.startsWith(head);
};
const bitbucketComment = (c) => ({ author: c.user?.nickname ?? c.user?.display_name ?? 'ghost', body: c.content?.raw ?? '', url: c.links.html.href, at: c.created_on, draft: Boolean(c.pending) });

const bitbucket = {
  async view(pr) {
    const v = await bitbucketApi(bitbucketPr(pr));
    if (!v.source?.commit || !v.destination?.commit) throw new Error('Bitbucket no longer has the commits of this pull request.');
    // The pull request gives short hashes; git fetches only whole ones.
    const [head, base] = await Promise.all([v.source, v.destination].map(async (x) => (await bitbucketApi(`${bitbucketRepo(pr)}/commit/${x.commit.hash}`)).hash));
    return { head, base, title: v.title, description: v.description };
  },
  // Bitbucket keeps no ref for a pull request, and its branch may be gone or in a fork, but it serves the commits by hash.
  source: ({ owner, repo }, { head }) => ({
    remote: `https://bitbucket.org/${owner}/${repo}.git`, spec: head,
    // The token is read by the shell git starts, so it never appears in a list of running commands.
    // Without one, git uses whatever sign-in the user already has.
    config: process.env.BITBUCKET_TOKEN ? ['-c', 'credential.helper=', '-c', 'credential.https://bitbucket.org.helper=!f() { test "$1" = get && echo username=x-token-auth && echo "password=$BITBUCKET_TOKEN"; }; f'] : [],
  }),
  async threads(pr, w) {
    const all = [];
    const newest = bitbucketApi(bitbucketPr(pr));
    newest.catch(() => {}); // reported where it is awaited, below
    for (let next = `${bitbucketPr(pr)}/comments?pagelen=100`; next;) { const page = await bitbucketApi(next); all.push(...page.values); next = page.next; }
    const head = (await newest).source?.commit?.hash ?? '';
    const byId = new Map(all.map((c) => [c.id, c]));
    // Replies name the comment they answer, which may itself be a reply.
    const rootOf = (c) => { const up = byId.get(c.parent?.id); return up && up !== c ? rootOf(up) : c; };
    const threads = Map.groupBy(all, rootOf).entries().filter(([root]) => root.inline).map(([root, comments]) => {
      const { from, to, path } = root.inline, side = to || !from ? 'RIGHT' : 'LEFT';
      // The only place a comment names the commit its line is for: ".../diff/owner/repo:<commit>..<destination>?path=".
      const on = /:([0-9a-f]{7,})\.\.[0-9a-f]+(?:\?|$)/.exec(root.links.code?.href ?? '')?.[1];
      return {
        id: String(root.id), file: path, side, resolved: Boolean(root.resolution), more: 0, line: on && w.head.startsWith(on) ? to ?? from : null,
        comments: comments.filter((c) => !c.deleted).sort((a, b) => a.id - b.id).map(bitbucketComment),
      };
    }).filter((t) => t.comments.length).toArray();
    return { head: head && w.head.startsWith(head) ? w.head : head, threads };
  },
  async post(pr, w, _spot, { file, side, line, body }) {
    if (!process.env.BITBUCKET_TOKEN) throw new Error(TOKEN_HELP);
    // Bitbucket puts a comment on the newest commit and takes no other, so the line could be a different one there.
    if (!await bitbucketCurrent(pr, w)) throw new Error('The pull request has newer commits, and Bitbucket takes comments only on the newest one. Build the walkthrough again to comment.');
    const c = await bitbucketApi(`${bitbucketPr(pr)}/comments`, { content: { raw: body }, inline: { path: file, [side === 'LEFT' ? 'from' : 'to']: line } });
    return { id: String(c.id), ...bitbucketComment(c) };
  },
  async approve(pr, w) {
    const scope = 'Approving needs a token with the scope write:pullrequest:bitbucket.';
    if (!process.env.BITBUCKET_TOKEN) throw new Error(`${TOKEN_HELP} ${scope}`);
    if (!await bitbucketCurrent(pr, w)) throw new Error(MOVED);
    await bitbucketApi(`${bitbucketPr(pr)}/approve`, {}).catch((e) => { throw /HTTP 40[13]/.test(e.message) ? new Error(`${e.message} ${scope}`) : e; });
  },
};

const HOSTS = { 'github.com': github, 'gitlab.com': gitlab, 'bitbucket.org': bitbucket };
/** @param pr what parsePrUrl returns */
export const hostOf = (pr) => HOSTS[pr.host];
