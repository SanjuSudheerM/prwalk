// Serves the app for one walkthrough on this machine only, so a person can read and write comments on
// its pull request, and approve it. The sign-in stays in this process or in gh and glab: the page, which shows unreviewed code, never holds it.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { appPage } from './app-page.js';
import { diffLines } from './diff.js';
import { hostOf } from './hosts.js';
import { parsePrUrl } from './link.js';

const PORT = 4747; // the same each time, because the browser keeps read marks per address
const MAX_BODY = 65536; // in characters. GitHub's own limit for one comment; a host with a lower one says so

const spot = (file, side, line) => `${side}:${line}:${file}`;

/** Every line of the walkthrough's diff a comment can sit on, with its number on each side. */
function spotsOf(regions) {
  const spots = new Map();
  for (const r of regions) {
    for (const l of r.diff ? diffLines(r.diff) : []) {
      const at = { before: l.before, after: l.after, oldPath: r.oldPath ?? r.file };
      if (l.kind === 'del') spots.set(spot(r.file, 'LEFT', l.before), at);
      else if (l.after !== null) spots.set(spot(r.file, 'RIGHT', l.after), at);
    }
  }
  return spots;
}

/** The pull request's review threads, each on its line when that line is certain and with `line: null` when not. */
async function readThreads(pr, w, spots) {
  const { head, threads } = await hostOf(pr).threads(pr, w);
  return { head, threads: threads.map((t) => ({ ...t, line: t.line && spots.has(spot(t.file, t.side, t.line)) ? t.line : null })) };
}

async function postComment(pr, w, spots, { file, side, line, body } = {}) {
  if (typeof body !== 'string' || !body.trim()) throw new Error('The comment is empty.');
  if (body.length > MAX_BODY) throw new Error(`The comment is too long. The limit is ${MAX_BODY} characters.`);
  const at = spots.get(spot(file, side, line));
  if (!at) throw new Error('That line is not in this walkthrough.');
  const { id, ...comment } = await hostOf(pr).post(pr, w, at, { file, side, line, body });
  return { id, file, side, line, resolved: false, more: 0, comments: [{ draft: false, ...comment }] };
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > MAX_BODY * 8) throw new Error('The comment is too long.');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * @param text what toJson wrote
 * @param app what readApp returns
 * @returns the running server and the address to open
 */
export async function serve(text, app, port = PORT) {
  let w;
  try { w = JSON.parse(text); } catch { /* reported below */ }
  if (w?.prwalk !== 1 || !Array.isArray(w.regions) || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(w.head)) throw new Error('This is not a walkthrough file. Use the .json file that prwalk --json wrote.');
  if (!w.meta?.url) throw new Error('This walkthrough was built in local mode, so there is no pull request to comment on.');
  const pr = parsePrUrl(w.meta.url), spots = spotsOf(w.regions), page = appPage(app, text, { live: true });
  // Only someone given this address can reach anything: not another site, nor another user of this machine.
  const home = `/${randomBytes(24).toString('hex')}/`;

  const server = http.createServer(async (req, res) => {
    const send = (code, type, body) => res.writeHead(code, {
      'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    }).end(body);
    const json = (code, data) => send(code, 'application/json', JSON.stringify(data));
    const what = `${req.method} ${req.url}`;
    if (what === `GET ${home}`) return send(200, 'text/html; charset=utf-8', page);
    try {
      if (what === `GET ${home}comments`) return json(200, await readThreads(pr, w, spots));
      if (what === `POST ${home}comments`) return json(201, await postComment(pr, w, spots, await readJson(req)));
      if (what === `POST ${home}approve`) { await hostOf(pr).approve(pr, w); return json(201, {}); }
    } catch (e) { return json(502, { error: e.message }); }
    send(404, 'text/plain', 'Not found');
  });
  const listen = (p) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(p, '127.0.0.1', () => { server.off('error', reject); resolve(); }); });
  await listen(port).catch((e) => { if (e.code !== 'EADDRINUSE') throw e; return listen(0); });
  return { server, url: `http://127.0.0.1:${server.address().port}${home}` };
}
