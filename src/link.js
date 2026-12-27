// The three sites a pull request can come from: their addresses, and nothing else.
// The app in ui/ uses this file too, so it may not import anything from Node.

const END = '(?:[/?#].*)?$';
const SITES = {
  'github.com': {
    name: 'GitHub', form: 'https://github.com/OWNER/REPO/pull/NUMBER', at: 'pull',
    url: new RegExp(`^https://github\\.com/([\\w.-]+)/([\\w.-]+)/pull/(\\d+)${END}`),
    code: (sha, path, start, end) => `blob/${sha}/${path}?plain=1#L${start}${end > start ? `-L${end}` : ''}`,
  },
  'gitlab.com': {
    // A GitLab project can sit in groups inside groups: "owner" is all of them.
    name: 'GitLab', form: 'https://gitlab.com/GROUP/PROJECT/-/merge_requests/NUMBER', at: '-/merge_requests',
    url: new RegExp(`^https://gitlab\\.com/([\\w.-]+(?:/[\\w.-]+)*)/([\\w.-]+)/-/merge_requests/(\\d+)${END}`),
    code: (sha, path, start, end) => `-/blob/${sha}/${path}?plain=1#L${start}${end > start ? `-${end}` : ''}`,
  },
  'bitbucket.org': {
    name: 'Bitbucket', form: 'https://bitbucket.org/WORKSPACE/REPO/pull-requests/NUMBER', at: 'pull-requests',
    url: new RegExp(`^https://bitbucket\\.org/([\\w.-]+)/([\\w.-]+)/pull-requests/(\\d+)${END}`),
    code: (sha, path, start, end) => `src/${sha}/${path}#lines-${start}${end > start ? `:${end}` : ''}`,
  },
};

/**
 * @param {string | null | undefined} url
 * @returns {{ host: string, name: string, owner: string, repo: string, number: number, url: string }}
 */
export function parsePrUrl(url) {
  for (const [host, site] of Object.entries(SITES)) {
    const m = site.url.exec(url || '');
    if (m) return { host, name: site.name, owner: m[1], repo: m[2], number: Number(m[3]), url: `https://${host}/${m[1]}/${m[2]}/${site.at}/${m[3]}` };
  }
  throw new Error(`Not a pull request URL: ${url}\nExpected one of:\n${Object.values(SITES).map((s) => `  ${s.form}`).join('\n')}`);
}

/** @param {string} url */
export const isPrUrl = (url) => Object.values(SITES).some((s) => s.url.test(url));

/** @param {string} url */
export const isSiteUrl = (url) => Object.keys(SITES).some((host) => url.startsWith(`https://${host}/`));

/**
 * Address of some lines at one commit of the pull request's repository. null when the change did not come from a site.
 * @param {{ meta: { url?: string }, base: string, head: string }} w
 * @param {string} side
 * @param {string} file
 * @param {number} start
 * @param {number} end
 */
export function codeUrl({ meta, base, head }, side, file, start, end) {
  if (!meta.url) return null;
  const { host, owner, repo } = parsePrUrl(meta.url);
  const path = file.split('/').map(encodeURIComponent).join('/');
  return `https://${host}/${owner}/${repo}/${SITES[/** @type {keyof typeof SITES} */ (host)].code(side === 'before' ? base : head, path, start, end)}`;
}
