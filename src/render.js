// The page. Plain HTML with inline styles: no scripts, no network requests.
// Every string that came from the pull request or the agent goes through esc().
import fs from 'node:fs';
import { KINDS, appSvg, flowDot, flowPicker } from './appmap.js';
import { diffLines } from './diff.js';
import { codeUrl as siteUrl, parsePrUrl } from './link.js';
import { MAP_CSS, STATUS, esc, layout, mapKey, mapSvg, stepName } from './map.js';

const ICON = fs.readFileSync(new URL('../assets/brand/prwalk-icon.svg', import.meta.url), 'base64');
const META = /<!--prwalk-meta ([A-Za-z0-9+/=]+)-->/;
const BANNER = /<!--prwalk-banner-->[\s\S]*?<!--\/prwalk-banner-->/;

const CSS = `
body{font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1f2328;max-width:1100px;margin:0 auto;padding:24px}
h1{font-size:22px}h2{font-size:18px;margin-top:36px;border-bottom:1px solid #d0d7de;padding-bottom:6px}h3{font-size:15px;margin:18px 0 6px}
code,pre{font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace}
pre{background:#f6f8fa;border:1px solid #d0d7de;border-radius:6px;padding:8px;overflow:auto;margin:4px 0 0}
.muted{color:#59636e}.note{background:#fff8c5;border:1px solid #d4a72c;border-radius:6px;padding:10px 14px;margin:12px 0}
.warn{background:#ffebe9;border:1px solid #ff8182;border-radius:6px;padding:10px 14px;margin:12px 0}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}.cols>div{min-width:0}@media(max-width:800px){.cols{grid-template-columns:1fr}}
.stmt{margin:8px 0 16px}summary{cursor:pointer;color:#59636e;font-size:13px}
.tag{font-size:12px;border:1px solid #d0d7de;border-radius:10px;padding:0 7px;margin-left:6px;white-space:nowrap}
.flag{border-color:#d4a72c;background:#fff8c5}
.add{background:#e6ffec}.del{background:#ffebe9}.hunk{background:#ddf4ff;color:#59636e}
.file{border:1px solid #d0d7de;border-radius:6px;margin:6px 0;overflow:hidden}
.file>summary{display:flex;align-items:center;gap:8px;background:#f6f8fa;padding:6px 10px;color:#1f2328;list-style:none}.file>summary::-webkit-details-marker{display:none}
.file>summary::before{content:"";flex:none;border:solid #59636e;border-width:0 1.5px 1.5px 0;width:5px;height:5px;transform:rotate(-45deg)}.file[open]>summary::before{transform:rotate(45deg)}
.file[open]>summary{border-bottom:1px solid #d0d7de}.file>summary code{overflow-wrap:anywhere}.file>summary a{margin-left:auto;white-space:nowrap;font-size:12px}
.file pre{border:0;border-radius:0;margin:0;padding:0;background:#fff}.rows{display:block;width:max-content;min-width:100%}
.rows>span{display:block;padding-right:10px;min-height:1.45em}.rows i{display:inline-block;box-sizing:border-box;width:44px;padding-right:10px;text-align:right;color:#59636e;font-style:normal;user-select:none}.rows i::before{content:attr(data-n)}
.plus{color:#1a7f37}.minus{color:#d1242f}
.parts{list-style:none;padding:0}.parts>li{border-left:3px solid #d0d7de;padding:2px 0 2px 12px;margin:12px 0}.parts>li:target{border-color:#d4a72c;background:#fff8c5}
.pick{border:0;padding:0;margin:12px 0;display:flex;flex-wrap:wrap;gap:4px 16px;font-size:13px}.pick legend{padding:0;margin-bottom:4px;color:#59636e}.pick label{display:inline-flex;align-items:center;gap:4px;max-width:320px;cursor:pointer}.pick label span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pick .dot{flex:none}
.dot{vertical-align:-5px;margin-right:4px}.flows{list-style:none;padding:0}.flows li{margin:8px 0}
body{overflow-wrap:anywhere}ul{padding-left:20px}a{color:#0969da}
${MAP_CSS}`;

const lineRange = (start, end) => `${start}${end > start ? '-' + end : ''}`;

/** Address of the lines where the pull request is, already escaped. Empty when the change did not come from there. */
const codeUrl = (m, ...place) => esc(siteUrl(m, ...place) ?? '');

function codeLink(m, side, file, start, end) {
  const where = `<code>${esc(file)}:${lineRange(start, end)} (${side})</code>`, url = codeUrl(m, side, file, start, end);
  return url ? `<a href="${url}">${where}</a>` : where;
}

/** A file as a code host shows it: a bar with its path that opens and closes the numbered lines under it. */
const fileBox = (m, [side, file, start, end], extra, rows, open) => {
  const url = codeUrl(m, side, file, start, end), where = `${esc(file)}:${lineRange(start, end)}`;
  return `<details class="file"${open ? ' open' : ''}><summary><span><code>${where}</code> <span class="muted">${side}</span>${extra}</span>${url ? `<a href="${url}" aria-label="View on ${parsePrUrl(m.meta.url).name}: ${where} (${side})">View on ${parsePrUrl(m.meta.url).name}</a>` : ''}</summary><pre><span class="rows">${rows}</span></pre></details>`;
};
const num = (n) => `<i${n === null ? '' : ` data-n="${n}"`}></i>`;

const quoteBox = (m, c, open) => fileBox(m, [c.side, c.file, c.start, c.end], '',
  c.quote.split('\n').map((l, i) => `<span>${num(c.start + i)}${esc(l)}</span>`).join(''), open);

function diffBox(m, r, at) {
  const lines = diffLines(r.diff), count = (kind) => lines.filter((l) => l.kind === kind).length;
  return fileBox(m, at, ` <span class="plus">+${count('add')}</span> <span class="minus">-${count('del')}</span>`,
    lines.map((l) => `<span class="${l.kind}">${num(l.before)}${num(l.after)}${esc(l.text)}</span>`).join(''));
}

function regionHtml(m, r, where = 'at', extra = '') {
  const at = r.after ? ['after', r.file, r.after.start, r.after.end] : r.before ? ['before', r.oldPath ?? r.file, r.before.start, r.before.end] : null;
  const name = r.diff && at ? '' : at ? codeLink(m, ...at) : `<code>${esc(r.file)}</code>`; // the box carries the name when there are lines to show
  const from = r.status === 'R' ? ` <span class="muted">renamed from <code>${esc(r.oldPath)}</code></span>` : '';
  const what = { A: 'added file', D: 'deleted file' }[r.status];
  return `<li id="${r.id}-${where}"><span class="muted">${r.id}</span> ${name}${from}`
    + (what ? `<span class="tag">${what}</span>` : '') + (r.label ? `<span class="tag">${esc(r.label)}</span>` : '')
    + (r.symbol ? ` <span class="muted">in <code>${esc(r.symbol)}</code></span>` : '') + extra
    + (r.diff && at ? diffBox(m, r, at) : '') + '</li>';
}

const stmtHtml = (m, s) => `<div class="stmt" id="${s.id}">${esc(s.text)}${quoteBox(m, s, true)}</div>`;
const stmts = (m, list, empty) => (list.length ? list.map((s) => stmtHtml(m, s)).join('') : `<p class="muted">${empty}</p>`);

/** The map, then the same thing in words with the code behind each step. */
function mapHtml(m, f, index) {
  if (f.steps.length < 2 || !f.links.length) return f.steps.length ? '<p class="muted">No map: too few steps of this flow could be read.</p>' : '';
  const byId = new Map(f.steps.map((s) => [s.id, s])), back = new Set(layout(f.steps, f.links).back);
  const cite = (c) => (c ? `${codeLink(m, c.side, c.file, c.start, c.end)} ` : '');
  const next = (l) => `<li>${l.route === 'before' ? 'Before the change: then' : 'Then'} <a href="#${l.to}">${esc(stepName(byId.get(l.to)))}</a>${back.has(l) ? ' again (goes back, not drawn)' : ''}${l.when ? `, when: ${esc(l.when)} ${cite(l.cite)}` : ''}${l.unconfirmed ? ' <span class="tag flag">condition not confirmed</span>' : ''}</li>`;
  const step = (s) => {
    const links = f.links.filter((l) => l.from === s.id);
    return `<li id="${s.id}">${esc(stepName(s))}<span class="tag${['untraced', 'unconfirmed'].includes(s.status) ? ' flag' : ''}">${STATUS[s.status]}</span>`
      + (s.status === 'unconfirmed' ? `<span class="muted">The AI described a step here and cited <code>${esc(s.citedFile)}</code>, but the code it quoted is not there. Read that file.</span>` : '')
      + (links.length ? `<ul>${links.map(next).join('')}</ul>` : '') + [s.before, s.after].filter(Boolean).map((c) => quoteBox(m, c)).join('') + '</li>';
  };
  return `<h3>Map</h3>${mapSvg(f, index)}${mapKey()}
<p class="muted">Each named step quotes code that exists, or is marked "?". Whether a step is new, changed or removed is worked out from that code. The order of the steps is the AI's reading and is not checked.${back.size ? ` ${back.size} link(s) go back to an earlier step and are not drawn; the list below names them.` : ''}</p>
${f.notOnMap.length ? `<p class="note">${f.notOnMap.length} changed region(s) in this flow are not on the map: ${f.notOnMap.map((id) => `<a href="#${id}-${f.id}">${id}</a>`).join(', ')}</p>` : ''}
<details open><summary>The map in words, with the code for each step</summary><ol class="steps">${f.steps.map(step).join('')}</ol></details>`;
}

/** The whole application: the map, how to read it, and the same thing in words. */
function appHtml(m, byId) {
  const { app } = m;
  if (!app) return '';
  if (!app.parts.length) return '<h2 id="application">The application</h2><p class="muted">No map: no part of the application could be confirmed in the code.</p>';
  const order = m.flows.map((f) => f.id), names = new Map(app.parts.map((p) => [p.id, p.name]));
  // Every changed region already has a place further down the page: link there, do not repeat it.
  const home = (id) => {
    const f = m.flows.find((x) => x.regionIds.includes(id)), at = (list) => (list ?? []).findIndex((x) => x.regionIds.includes(id)) + 1;
    return `${id}-${f ? f.id : at(m.outside) ? `o${at(m.outside)}` : at(m.startNotFound) ? `s${at(m.startNotFound)}` : 'at'}`;
  };
  const changes = (ids) => ids.map((id) => `<li><a href="#${home(id)}">${id}</a> <code>${esc(byId.get(id).file)}</code></li>`).join('');
  const cite = (c) => (c ? codeLink(m, c.side, c.file, c.start, c.end) : '');
  const part = (p) => {
    const uses = app.connections.filter((c) => c.from === p.id), n = p.regionIds.length;
    return `<li id="${p.id}"><strong>${esc(p.name)}</strong><span class="tag">${p.status === 'same' ? 'Not changed' : STATUS[p.status]}</span>${p.flowIds.map((id) => ` <a href="#${id}">${flowDot(order.indexOf(id))}</a>`).join('')}
<br><span class="muted">${p.files ? `${p.files} file${p.files === 1 ? '' : 's'} in ${p.paths.map((x) => `<code>${esc(x)}</code>`).join(', ')}` : `No code of its own here. Seen at ${[p.before, p.after].map(cite).filter(Boolean).join(' ')}`}</span>
${uses.length ? `<ul>${uses.map((c) => `<li>Uses <a href="#${c.to}">${esc(names.get(c.to))}</a>${c.status === 'same' ? '' : `<span class="tag">${STATUS[c.status]}</span>`} ${cite(c.after ?? c.before)}</li>`).join('')}</ul>` : ''}${n ? `<details><summary>${n} change${n === 1 ? '' : 's'}</summary><ul>${changes(p.regionIds)}</ul></details>` : ''}</li>`;
  };
  const out = [app.leftOut && `${app.leftOut} part(s)`, app.dropped && `${app.dropped} connection(s)`].filter(Boolean).join(' and ');
  return `<h2 id="application">The application, and where this change sits</h2>
${flowPicker(m.flows)}
${appSvg(app, order)}
${mapKey(true)}
<p class="muted">A coloured line is a flow this change affects; an arrow at both ends means it goes there and comes back. A thin grey line is a connection backed by quoted code. The AI chose the parts and the order of each flow. Which parts changed is worked out by code from the files in each part, leaving out changes to comments, layout, documentation and images. The parts hold ${app.covered} of the repository's ${app.total} files; the others are not on this map.${out ? ` ${out} the AI described were left out because the code did not back them up.` : ''}</p>
${app.elsewhere.length ? `<div class="note" id="app.elsewhere">${app.elsewhere.length} change(s) are in files outside every part on this map:<ul>${changes(app.elsewhere)}</ul></div>` : ''}
<details open><summary>The application in words, with the files and changes in each part</summary>${Object.entries(KINDS).map(([k, label]) => [label, app.parts.filter((p) => p.kind === k)]).filter(([, list]) => list.length).map(([label, list]) => `<h3>${label}</h3><ul class="parts">${list.map(part).join('')}</ul>`).join('')}</details>`;
}

function flowHtml(m, f, byId, shared, index) {
  const regions = f.regionIds.map((id) => regionHtml(m, byId.get(id), f.id,
    (shared.get(id) > 1 ? '<span class="tag">shared with another flow</span>' : '')
    + (f.notDescribed.includes(id) ? '<span class="tag flag">not described</span>' : ''))).join('');
  return `<h2 id="${f.id}">${flowDot(index)} ${esc(f.title)}</h2>
<p class="muted">Starts at ${codeLink(m, f.entry.side, f.entry.file, f.entry.start, f.entry.end)}</p>
${mapHtml(m, f, index)}
<div class="cols"><div><h3>Before</h3>${f.isNew && !f.before.length ? '<p>Did not exist.</p>' : stmts(m, f.before, 'No checked statement.')}</div>
<div><h3>After</h3>${stmts(m, f.after, 'No checked statement.')}</div></div>
<h3>Cases handled</h3>${stmts(m, f.cases, 'None stated.')}
<h3>Callers found</h3>${stmts(m, f.callers, 'None found by reading.')}
<p class="muted">This is what was found, not a complete list.</p>
${f.possibleRefs.length ? `<h3>Possible references, not confirmed</h3><p class="muted">Other places that mention a changed name. Each is a name match only.</p><ul>${f.possibleRefs.map((p) => `<li><code>${esc(p.name)}</code>: ${p.notSearched ? 'not searched (unusual name)' : `${p.total} match${p.total === 1 ? '' : 'es'}`}${p.total > p.hits.length ? `, first ${p.hits.length} shown` : ''}<ul>${p.hits.map((h) => `<li>${codeLink(m, 'after', h.file, h.line, h.line)} <code>${esc(h.text.slice(0, 160))}</code></li>`).join('')}</ul></li>`).join('')}</ul>` : ''}
${f.couldNotTrace.length ? `<h3>Could not trace</h3><ul>${f.couldNotTrace.map((c) => `<li>${esc(c.what)} <span class="muted">Where to look: ${esc(c.whereToLook)}</span></li>`).join('')}</ul>` : ''}
<h3>Changed regions in this flow</h3><ul>${regions}</ul>`;
}

/** @param m the model built by pipeline.build */
export function render(m) {
  const byId = new Map(m.regions.map((r) => [r.id, r]));
  const shared = new Map();
  for (const f of m.flows) for (const id of f.regionIds) shared.set(id, (shared.get(id) ?? 0) + 1);
  const meta = Buffer.from(JSON.stringify({ url: m.meta.url ?? null, number: m.meta.number ?? null, head: m.head, base: m.base })).toString('base64');
  const listOf = (ids, where) => `<ul>${ids.map((id) => regionHtml(m, byId.get(id), where)).join('')}</ul>`;
  const labelled = m.notPlaced.filter((id) => byId.get(id).label), plain = m.notPlaced.filter((id) => !byId.get(id).label);
  const title = m.meta.title ? esc(m.meta.title) : 'Change walkthrough';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Walkthrough: ${title}</title><link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${ICON}"><style>${CSS}</style></head><body>
<!--prwalk-meta ${meta}-->
<h1>${title}</h1>
<p class="muted">${m.meta.url ? `<a href="${esc(m.meta.url)}">${esc(m.meta.url)}</a><br>` : ''}Built from commit <code>${m.head}</code> compared with <code>${m.base}</code> on ${esc(m.builtAt)}.</p>
<!--prwalk-banner--><!--/prwalk-banner-->
<div class="note">This page explains what the change does. It makes no judgement about whether to accept it. Each statement was written by an AI agent and is kept only if the code it quotes exists at the stated place. That check shows the code is there. It does not show the statement reads the code correctly, so read the quoted code for anything that matters.${m.removedStatements ? ` ${m.removedStatements} statement(s) were removed because their quoted code could not be found.` : ''}</div>
${m.notes.map((n) => `<div class="note">${esc(n)}</div>`).join('')}
${appHtml(m, byId)}
<h2 id="flows">Flows that changed</h2>
${m.flows.length ? `<ol class="flows">${m.flows.map((f, i) => `<li>${flowDot(i)} <a href="#${f.id}">${esc(f.title)}</a> <span class="muted">${f.regionIds.length} region(s)${f.notDescribed.length ? `, ${f.notDescribed.length} not described` : ''}</span></li>`).join('')}</ol>` : '<p class="muted">No flows were identified.</p>'}
<p class="muted">${m.regions.length} changed region(s) in total: ${new Set(m.flows.flatMap((f) => f.regionIds)).size} in flows, ${new Set((m.outside ?? []).flatMap((o) => o.regionIds)).size} outside any flow, ${new Set(m.startNotFound.flatMap((s) => s.regionIds)).size} with no flow start found, ${m.notPlaced.length} not placed, ${m.neutral.length} with no behavioural effect, ${m.nonCode.length} in documentation or image files.</p>
${m.startNotFound.length ? `<h2 id="start-not-found">Flow start not found</h2><p>These changes could not be tied to an entry point. Read them directly.</p>${m.startNotFound.map((s, i) => `<p><strong>Where to look:</strong> ${esc(s.whereToLook)}</p>${listOf(s.regionIds, `s${i + 1}`)}`).join('')}` : ''}
${m.notPlaced.length ? `<h2 id="not-placed">Not placed</h2><p>These changes are in no flow and were not shown to be harmless. Read them directly.</p>${plain.length ? listOf(plain) : ''}${labelled.length ? `<h3>Renamed, binary, or data files, and files whose path or header says generated. Not analysed</h3>${listOf(labelled)}` : ''}` : ''}
${m.docs ? `<h2 id="docs">In the code, not in the documents</h2><p class="muted">Compared with: ${m.docs.names.map(esc).join(', ')}</p>${m.docs.notMentioned.length ? `<ul>${m.docs.notMentioned.map((s) => `<li>${esc(s.text)} <a href="#${s.id}">${esc(s.flowTitle)}</a></li>`).join('')}</ul>` : '<p>Every checked statement is mentioned in the documents.</p>'}` : ''}
${m.flows.map((f, i) => flowHtml(m, f, byId, shared, i)).join('\n')}
${m.outside?.length ? `<h2 id="outside">Changes outside any flow</h2><p>Code changes the agent grouped as being on no single path through the running system, such as a moved helper, tests, or tooling. The titles and reasons are the agent's and are not checked. Read the changes directly.</p>${m.outside.map((o, i) => `<h3>${esc(o.title)}</h3><p class="muted">${esc(o.why)}</p>${listOf(o.regionIds, `o${i + 1}`)}`).join('')}` : ''}
${m.nonCode.length ? `<h2 id="non-code">Documentation and images</h2><p>Placed here by file type and not analysed. They belong to no flow; read them directly.</p>${listOf(m.nonCode)}` : ''}
${m.neutral.length ? `<h2 id="neutral">No behavioural effect</h2><p>Identical apart from comments and layout.</p>${listOf(m.neutral)}` : ''}
</body></html>
`;
}

/** The same model as data, for the app in ui/. Raise the number when a change to the model would break it. */
export const toJson = ({ meta: { description, ...meta }, ...m }) => JSON.stringify({ prwalk: 1, meta, ...m });

/** What a page records about its own build, or null when the file is not a walkthrough page. */
export function readMeta(html) {
  const m = META.exec(html);
  if (!m) return null;
  try {
    const meta = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
    // A page is just a file someone could have edited: its commit id is used in a git command later.
    return /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(meta?.head) ? meta : null;
  } catch { return null; }
}

/** Rewrite the page's banner to say whether the pull request has moved on since the build. */
export function stamp(html, { currentHead, files, checkedAt }) {
  const meta = readMeta(html);
  if (!meta) throw new Error('This file is not a walkthrough page.');
  const body = currentHead === meta.head
    ? `<p class="muted">Checked ${esc(checkedAt)}: the pull request is still at this commit.</p>`
    : `<div class="warn"><strong>Out of date.</strong> The pull request is now at <code>${esc(currentHead)}</code> (checked ${esc(checkedAt)}). Files changed since this page was built:<ul>${files.map((f) => `<li><code>${esc(f)}</code></li>`).join('')}</ul></div>`;
  return html.replace(BANNER, () => `<!--prwalk-banner-->${body}<!--/prwalk-banner-->`);
}
