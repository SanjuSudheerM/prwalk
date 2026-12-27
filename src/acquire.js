// Gets the two commits to compare and writes their files to disk, without
// ever checking anything out: pull request content is untrusted, so no git
// filter, hook, submodule or symlink from it is allowed to act.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hostOf } from './hosts.js';
import { parsePrUrl } from './link.js';

const SAFE = ['--literal-pathspecs', '-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false', '-c', 'core.symlinks=false'];
const env = () => ({ ...process.env, GIT_LFS_SKIP_SMUDGE: '1', GIT_TERMINAL_PROMPT: '0' });
const BIG = 1024 * 1024 * 1024;

export function git(gitDir, args, opts = {}) {
  return execFileSync('git', [...SAFE, '-C', gitDir, ...args], { env: env(), maxBuffer: BIG, encoding: 'utf8', ...opts });
}

/** Contents of a file at a commit, straight from the object store. null when absent. */
export function readAt(gitDir, sha, file) {
  return readBlob(gitDir, sha, file)?.toString('utf8') ?? null;
}

/** The same, as raw bytes. */
export function readBlob(gitDir, sha, file) {
  const r = spawnSync('git', [...SAFE, '-C', gitDir, 'cat-file', 'blob', `${sha}:${file}`], { env: env(), maxBuffer: BIG });
  return r.status === 0 ? r.stdout : null;
}

export const cacheRoot = () => process.env.PRWALK_CACHE || path.join(os.homedir(), '.cache', 'prwalk');

/** Where the tool keeps its own bare clone of a repository. */
export const repoDir = ({ host, owner, repo }) => path.join(cacheRoot(), `${host === 'github.com' ? '' : `${host}__`}${encodeURIComponent(owner)}__${repo}`, 'repo.git');

export async function acquirePr(url) {
  const pr = parsePrUrl(url), { owner, repo, number } = pr;
  const info = await hostOf(pr).view(pr);
  const gitDir = repoDir(pr);
  const dir = path.dirname(gitDir);
  if (!fs.existsSync(gitDir)) {
    fs.mkdirSync(dir, { recursive: true });
    // ponytail: full bare clone; switch to a partial clone if repository size hurts.
    if (pr.host === 'github.com') execFileSync('gh', ['repo', 'clone', `${owner}/${repo}`, gitDir, '--', '--bare', '--quiet'], { encoding: 'utf8', maxBuffer: BIG });
    else git(dir, ['init', '--quiet', '--bare', gitDir]); // fetchPr brings only the commits it needs
  }
  fetchPr(pr, gitDir, info);
  const head = git(gitDir, ['rev-parse', `refs/prwalk/${number}/head`]).trim();
  // The base the host recorded for the pull request, not the branch tip: once the pull request is
  // merged the branch tip contains the head, and the comparison would be empty.
  const base = git(gitDir, ['merge-base', info.base, head]).trim();
  if (base === head) throw new Error('The pull request has no changes compared with its base.');
  return {
    gitDir, base, head, cacheDir: dir,
    meta: { url: pr.url, owner, repo, number, title: info.title, description: info.description || '', reportedHead: info.head },
  };
}

/** Bring a pull request's commits into the tool's own clone. @param info what the host's view returns; only head is needed to compare commits */
export function fetchPr(pr, gitDir, info) {
  const { remote, config, spec } = hostOf(pr).source(pr, info), to = `refs/prwalk/${pr.number}`;
  const specs = [`+${spec}:${to}/head`];
  if (info.base) specs.push(`+${info.base}:${to}/base`);
  git(gitDir, [...config, 'fetch', '--quiet', '--no-tags', remote, ...specs]);
}

/** Local mode: any repository on disk and two commits. Only reads from it. */
export function acquireLocal(repoPath, baseRef, headRef) {
  let gitDir = path.resolve(repoPath);
  // From a folder inside the repository git would name and list files relative to that folder.
  try { gitDir = git(gitDir, ['rev-parse', '--show-toplevel'], { stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r?\n$/, ''); } catch { /* a bare repository has no top folder */ }
  const rev = (r) => git(gitDir, ['rev-parse', '--verify', '--end-of-options', `${r}^{commit}`]).trim();
  const head = rev(headRef);
  const base = git(gitDir, ['merge-base', rev(baseRef), head]).trim();
  const name = path.basename(gitDir).replace(/[^\w.-]/g, '_');
  return { gitDir, base, head, cacheDir: path.join(cacheRoot(), `local__${name}`), meta: { title: `${name}: ${baseRef}..${headRef}`, description: '' } };
}

/**
 * Write every file of a commit under destDir by reading blobs directly.
 * Symlinks become plain files holding the link target; submodules are skipped.
 */
export function materialise(gitDir, sha, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  const root = fs.realpathSync(destDir);
  const entries = git(gitDir, ['ls-tree', '-r', '-z', sha]).split('\0').filter(Boolean).map((e) => {
    const tab = e.indexOf('\t');
    const [, type, oid] = e.slice(0, tab).split(' ');
    return { type, oid, file: e.slice(tab + 1) };
  }).filter((e) => e.type === 'blob');
  if (!entries.length) return;
  const out = spawnSync('git', [...SAFE, '-C', gitDir, 'cat-file', '--batch'], {
    env: env(), maxBuffer: 8 * BIG, input: entries.map((e) => e.oid).join('\n') + '\n',
  });
  if (out.status !== 0) throw new Error(`git cat-file failed: ${out.stderr}`);
  let at = 0;
  for (const e of entries) {
    const nl = out.stdout.indexOf(10, at);
    const size = Number(out.stdout.subarray(at, nl).toString().split(' ')[2]);
    const target = path.resolve(root, e.file);
    if (!target.startsWith(root + path.sep)) throw new Error(`Path escapes the tree: ${e.file}`);
    // On a case-insensitive disk two paths can collide; the first one wins. These trees are
    // only for the agent to read: every check the tool makes reads git objects instead.
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, out.stdout.subarray(nl + 1, nl + 1 + size), { flag: 'wx' });
    } catch (err) { if (!['EEXIST', 'ENOTDIR', 'EISDIR'].includes(err.code)) throw err; }
    at = nl + 1 + size + 1;
  }
}
