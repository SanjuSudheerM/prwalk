// Turns the difference between two commits into numbered regions. Code, not
// a model, decides here which regions provably change no behaviour.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { git, readBlob } from './acquire.js';

const PYHELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pyhelper.py');
const TS_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const PY_EXT = /\.py$/;

// Files never proven neutral: their effect is real but not visible in a token comparison.
const DATA_PATH = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Pipfile\.lock|uv\.lock|[^/]+\.lock|[^/]+\.snap|[^/]+\.min\.(js|css)|[^/]+_pb2(_grpc)?\.py|[^/]+\.generated\.[^/]+)$|(^|\/)(migrations|__snapshots__|__generated__)\//;
// Prose and pictures: no code flow runs through them, so they are listed on their own and never sent to the agent.
// Narrow on purpose: other binaries can run, other .txt files are read by tools (requirements.txt).
const DOC_PATH = /\.(md|mdx|markdown|rst|adoc)$|(^|\/)(README|LICENSE|NOTICE|CHANGELOG|AUTHORS)\.txt$/i;
const IMAGE_PATH = /\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i;
// Files that instruct coding agents or CI are behaviour, whatever their extension.
const INSTRUCTIONS = /(^|\/)(CLAUDE|AGENTS|GEMINI|SKILL)(\.[\w-]+)*\.md$|(^|\/)(\.[^/]+|commands|agents|skills|rules|prompts)\//i;

/** Strict UTF-8 text with character references decoded, so checks see what a viewer would. Null if unreadable. */
const decoded = (bytes) => {
  if (bytes == null) return null;
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
  if (s.includes('\0')) return null;
  return s.replace(/&#(x[0-9a-f]{1,6}|\d{1,7});/gi, (_, n) => { try { return String.fromCodePoint(n[0] === 'x' || n[0] === 'X' ? parseInt(n.slice(1), 16) : Number(n)); } catch { return '&#'; } });
};

// An SVG is a picture only when nothing in the whole file can run or pull in other content.
// Links and url() may point only inside the same file (#id); no <style>, no CSS escapes.
const SVG_ACTIVE = /<script|<foreignObject|<!ENTITY|<\?xml-stylesheet|\bon\w+\s*=|javascript:|@import|\\|image-set\(|\bimage\(|\bsrc\(|url\(\s*(?!["']?#)|href\s*=\s*(?!["']?#)/i;
// Fails closed: only drawing elements that cannot run or animate. Anything else, a prefixed tag included, makes the file code.
const SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'title', 'desc', 'defs',
  'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'symbol', 'use', 'marker', 'filter',
  'feGaussianBlur', 'feOffset', 'feMerge', 'feMergeNode', 'feFlood', 'feComposite', 'feColorMatrix', 'feBlend', 'feDropShadow', 'feMorphology', 'feComponentTransfer', 'feFuncA', 'feFuncR', 'feFuncG', 'feFuncB']);
const inertSvg = (bytes) => {
  const s = decoded(bytes);
  if (s == null || /<!DOCTYPE|<!ENTITY|&#|<!\[CDATA\[/i.test(s)) return false;
  if (/<\?xml[^>]*encoding\s*=\s*["'](?!utf-8["'])/i.test(s)) return false;
  if (SVG_ACTIVE.test(s)) return false;
  return [...s.matchAll(/<\/?([^\s/>!?]+)/g)].every((m) => SVG_TAGS.has(m[1]));
};

// An MDX page is documentation only when the whole file, on both sides, is prose plus markup:
// no import or export, no {expression}, and no tag or attribute that can run or embed content.
const MDX_HTML = new Set(['a', 'b', 'i', 'u', 'em', 'strong', 'code', 'pre', 'kbd', 'sup', 'sub', 'br', 'hr', 'p', 'span', 'div', 'img', 'video', 'source', 'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const MDX_ACTIVE = /[{}]|^\s*(import|export)\b|\bon\w+\s*=|javascript:|data:|dangerously|srcdoc|&#/im;
// Fails closed: only these presentational components; any other tag makes the page code.
const MDX_COMPONENTS = new Set(['Tabs', 'Tab', 'Card', 'CardGroup', 'Note', 'Tip', 'Warning', 'Info', 'Check', 'Steps', 'Step', 'Accordion', 'AccordionGroup', 'Frame']);
const inertMdx = (bytes) => {
  const s = decoded(bytes);
  // Named references other than the plain ones could spell a scheme (javascript&colon;).
  if (s == null || MDX_ACTIVE.test(s) || /&(?!(amp|lt|gt|quot|apos|nbsp);)[a-z][a-z0-9]*;/i.test(s)) return false;
  // A scheme split by spaces, control characters or backslashes still runs in some readers.
  if (/\\:/.test(s) || /(java|vb)script:|data:/i.test(s.replace(/[\s\x00-\x20\\\u0085\u00a0\u2028\u2029]/g, ''))) return false;
  // Every link target, in an attribute or a markdown link, must be a plain http(s), mailto, relative or #fragment address.
  const targets = [...s.matchAll(/\b(?:href|src|action|formaction|poster|to|url)\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/gi), ...s.matchAll(/\]\(\s*(<[^>\n]*>|[^)\s]*)/g), ...s.matchAll(/\[(?:\\.|[^\]\\])+\]:\s*(<[^>\n]*>|\S*)/g)];
  for (const [, v] of targets) {
    const u = v.replace(/^["'<]|["'>]$/g, '');
    if (/[\x00-\x20\\]/.test(u) || (u && !/^(https?:\/\/|mailto:|#|\/(?!\/)|\.{1,2}\/|[\w-]+(?:[./#?]|$))/i.test(u))) return false;
  }
  // Every '<' must open or close an allowed tag; anything else (a bare '<', a comment, an odd space) makes the page code.
  return [...s.matchAll(/<\/?([^\s/>]*)/g)].every(([, t]) => MDX_HTML.has(t) || MDX_COMPONENTS.has(t));
};
const inert = (file, bytes) => (/\.svg$/i.test(file) ? inertSvg(bytes) : /\.mdx$/i.test(file) ? inertMdx(bytes) : true);
const nonCode = (file, r, inertOk) => !INSTRUCTIONS.test(file) && inertOk
  && (/\.svg$/i.test(file) || (r.label === 'binary file' ? IMAGE_PATH.test(file) : DOC_PATH.test(file)));
const plainFile = (modes) => modes.every((m) => m === '100644' || m === '000000') && !(modes[0] !== modes[1] && !modes.includes('000000'));
const GENERATED_HEADER = /@generated|do not edit|auto-?generated|generated by/i;

// ponytail: a keyword list, not a parser of every tool's pragma syntax. A changed
// line that mentions any of these keeps its region out of the neutral group.
const DIRECTIVE = /@ts-|eslint|prettier|biome|istanbul|\bc8\b|\bv8\b|webpack|vite-|#__|@__|@jsx|@flow|@type|@param|@returns?|@satisfies|@template|deno-|jshint|sourceMappingURL|@license|@preserve|noqa|type:|pragma|pylint|mypy|pyright|fmt:|isort|nosec|coding[:=]|^[-+ ]?#!|flake8|ruff|yapf|bandit|pytype|semgrep|nosonar|lgtm|codeql|snyk|checkov|skipcq|noinspection|coverage|-environment|cython:|\/\/\/\s*</i;

/** Tokens and named symbols of a TypeScript or JavaScript source text. */
function analyseTs(file, text) {
  const kind = /\.(tsx|jsx)$/.test(file) ? ts.ScriptKind.TSX : /\.(js|mjs|cjs)$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  if (sf.parseDiagnostics?.length) return { tokens: null, symbols: [] };
  const line = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const tokens = [];
  const symbols = [];
  const visit = (node, depth) => {
    const name = symbolName(node);
    if (name) symbols.push([name, line(node.getStart(sf)), line(node.getEnd())]);
    const kids = node.getChildren(sf);
    if (!kids.length && node.kind !== ts.SyntaxKind.EndOfFileToken) {
      // Text alone is not enough: "return\n x" and "return x" have the same tokens but
      // parse differently, so each token also carries where it sits in the tree.
      tokens.push([line(node.getStart(sf)), line(node.getEnd()), `${node.getText(sf)}\u0000${node.parent?.kind}\u0000${depth}`]);
    }
    kids.forEach((k) => visit(k, depth + 1));
  };
  visit(sf, 0);
  return { tokens, symbols };
}

function symbolName(node) {
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isMethodDeclaration(node)) return node.name?.getText() ?? null;
  if (ts.isVariableDeclaration(node) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) return node.name.getText();
  return null;
}

function analysePy(bytes) {
  const r = spawnSync('python3', ['-I', PYHELPER], { input: bytes, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) return { tokens: null, symbols: [] }; // python3 missing or helper failed: nothing proven
  return JSON.parse(r.stdout);
}

// Line breaks git does not count as line breaks. A parser that does would number lines
// differently from the diff, so such a file proves nothing.
const ODD_BREAKS = /\r(?!\n)|[\u2028\u2029\f\v\x1c-\x1e\x85]/;

function analyse(file, bytes) {
  const none = { tokens: null, symbols: [] };
  if (bytes == null) return none;
  const text = bytes.toString('utf8');
  if (ODD_BREAKS.test(text) || text.includes('\ufffd')) return none;
  // A very deeply nested file can overflow the stack while walking it; then nothing is proven.
  if (TS_EXT.test(file)) { try { return analyseTs(file, text); } catch { return none; } }
  if (PY_EXT.test(file)) return analysePy(bytes);
  return none;
}

const texts = (tokens) => JSON.stringify(tokens.map((t) => t[2]));

const inRange = (items, range) => (range ? items.filter(([s, e]) => s <= range.end && e >= range.start) : []);

function enclosing(symbols, range) {
  if (!range) return null;
  const hit = symbols.filter(([, s, e]) => s <= range.start && e >= range.end).sort((a, b) => (a[2] - a[1]) - (b[2] - b[1]))[0];
  return hit ? hit[0] : null;
}

/** Split one file's unified diff into hunks with the exact changed line range on each side. */
function parseHunks(patch) {
  const hunks = [];
  let cur = null, oldLine = 0, newLine = 0;
  for (const l of patch.split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (m) {
      cur = { diff: l, before: null, after: null, changed: [] };
      hunks.push(cur);
      oldLine = Number(m[1]); newLine = Number(m[2]);
      continue;
    }
    if (l.startsWith('diff --git ')) { cur = null; continue; } // a type change is shown as two diffs
    if (!cur || l.startsWith('\\')) { if (cur) cur.diff += '\n' + l; continue; }
    cur.diff += '\n' + l;
    if (l.startsWith('-')) { cur.before = grow(cur.before, oldLine++); cur.changed.push(l); }
    else if (l.startsWith('+')) { cur.after = grow(cur.after, newLine++); cur.changed.push(l); }
    else { oldLine++; newLine++; }
  }
  for (const h of hunks) h.diff = h.diff.replace(/\n+$/, '');
  return hunks;
}

const grow = (r, n) => (r ? { start: r.start, end: n } : { start: n, end: n });

/**
 * Every change between base and head as a list of regions with stable ids.
 */
export function buildRegions({ gitDir, base, head }) {
  // --raw gives each side's file mode too: ":<old mode> <new mode> <old id> <new id> <status>", then the path(s).
  const raw = git(gitDir, ['diff', '-M', '--raw', '-z', '--no-ext-diff', base, head]).split('\0').filter(Boolean);
  const files = [];
  for (let i = 0; i < raw.length;) {
    const [oldMode, newMode, , , st] = raw[i].slice(1).split(' ');
    const status = st[0], modes = [oldMode, newMode];
    if (status === 'R' || status === 'C') { files.push({ status: 'R', modes, oldPath: raw[i + 1], file: raw[i + 2] }); i += 3; }
    else { files.push({ status, modes, oldPath: status === 'A' ? null : raw[i + 1], file: raw[i + 1] }); i += 2; }
  }
  files.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  const regions = [];
  const add = ({ file, oldPath, status, modes, inertOk }, r) => regions.push({ id: `r${regions.length + 1}`, file, oldPath, status, label: null, neutral: false, before: null, after: null, symbol: null, diff: '', ...r,
    nonCode: plainFile(modes) && nonCode(file, r, inertOk) && (!oldPath || (nonCode(oldPath, r, inertOk) && path.extname(oldPath) === path.extname(file))) });

  for (const f of files) {
    const paths = f.status === 'R' ? [f.oldPath, f.file] : [f.file];
    const patch = git(gitDir, ['diff', '-M', '--no-color', '--no-ext-diff', '--no-textconv', '-U3', base, head, '--', ...paths]);
    const beforeBytes = f.oldPath ? readBlob(gitDir, base, f.oldPath) : null;
    const afterBytes = f.status === 'D' ? null : readBlob(gitDir, head, f.file);
    // A side that should exist but could not be read is not a picture.
    f.inertOk = !f.file.includes('\ufffd') && (f.oldPath == null || inert(f.oldPath, beforeBytes)) && (f.status === 'D' || inert(f.file, afterBytes));
    const data = DATA_PATH.test(f.file) || GENERATED_HEADER.test((afterBytes ?? beforeBytes)?.toString('utf8').split('\n', 5).join('\n') ?? '');
    const hunks = parseHunks(patch);

    if (!hunks.length && /^Binary files /m.test(patch)) { add(f, { label: 'binary file' }); continue; }
    if (!hunks.length) { add(f, { label: f.status === 'R' ? 'renamed only' : 'no content change (mode or empty file)' }); continue; }
    if (f.status === 'A' || f.status === 'D') {
      // One region for a whole added or deleted file, so it cannot vanish from the account.
      const h = hunks[0];
      add(f, { before: h.before, after: h.after, diff: hunks.map((x) => x.diff).join('\n'), label: data ? 'generated or data file' : null });
      continue;
    }

    const before = data ? null : analyse(f.oldPath, beforeBytes);
    const after = data ? null : analyse(f.file, afterBytes);
    // A hunk is a candidate when it has no directive comment and the same tokens on both sides.
    // That alone is not enough: a change can alter how untouched lines are read (an opened
    // comment or string), and moving a statement leaves every hunk's tokens equal. So the whole
    // file must read the same with each candidate hunk held in place.
    const parsed = !!(before?.tokens && after?.tokens);
    const candidate = hunks.map((h) => parsed && !h.changed.some((l) => DIRECTIVE.test(l))
      && texts(inRange(before.tokens, h.before)) === texts(inRange(after.tokens, h.after)));
    // ponytail: scans every hunk per token; index hunks by line if huge files get slow.
    const stream = (tokens, side) => {
      const out = [];
      let last = -1;
      for (const [s0, e0, text] of tokens) {
        const k = hunks.findIndex((h) => h[side] && s0 <= h[side].end && e0 >= h[side].start);
        if (k < 0) out.push(text);
        else if (candidate[k] && last !== k) out.push(`\u0001hunk${k}`);
        last = k;
      }
      return JSON.stringify(out);
    };
    // Only a plain edit of one ordinary file can be neutral: not a rename, a symlink, or a mode change.
    const ordinary = f.status === 'M' && f.modes[0] === f.modes[1] && /^100(644|755)$/.test(f.modes[0]);
    const provable = ordinary && parsed && stream(before.tokens, 'before') === stream(after.tokens, 'after');
    hunks.forEach((h, i) => {
      const neutral = provable && candidate[i];
      const symbol = (h.after ? after && enclosing(after.symbols, h.after) : before && enclosing(before.symbols, h.before)) || null;
      add(f, { before: h.before, after: h.after, diff: h.diff, neutral, symbol, label: data ? 'generated or data file' : null });
    });
  }
  return regions;
}
