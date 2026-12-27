import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { acquireLocal } from '../src/acquire.js';
import { buildRegions } from '../src/regions.js';
import { makeRepo, tmp } from './helpers.js';

function regionsOf(beforeFiles, afterFiles, env) {
  const r = makeRepo();
  const a = r.commit(beforeFiles);
  const b = r.commit(afterFiles);
  const got = acquireLocal(r.dir, a, b);
  const old = process.env.PATH;
  if (env?.PATH !== undefined) process.env.PATH = env.PATH;
  try { return { regions: buildRegions(got), repo: r, a, b }; }
  finally { process.env.PATH = old; }
}
const one = (b, a) => { const { regions } = regionsOf(b, a); assert.equal(regions.length, 1); return regions[0]; };

test('a trailing-comma reformat stays unproven, renames and lockfiles are labelled, real edits are plain', () => {
  const { regions } = regionsOf({
    'fmt.ts': 'export function f(a: number, b: number) { return a + b; }\n',
    'old-name.ts': 'export const x = 1;\n',
    'package-lock.json': '{"v":1}\n',
    'real.ts': 'export function g() {\n  return 1;\n}\n',
    'view.py': 'def view(request):\n    return 1\n',
  }, {
    'fmt.ts': 'export function f(\n  a: number,\n  b: number,\n) {\n  return a + b;\n}\n',
    'old-name.ts': null, 'new-name.ts': 'export const x = 1;\n',
    'package-lock.json': '{"v":2}\n',
    'real.ts': 'export function g() {\n  return 2;\n}\n',
    'view.py': 'def view(request):\n    return 2\n',
  });
  const by = Object.fromEntries(regions.map((r) => [r.file, r]));
  assert.equal(by['fmt.ts'].neutral, false, 'a trailing comma is a token change, so this stays unproven');
  assert.equal(by['new-name.ts'].label, 'renamed only');
  assert.equal(by['new-name.ts'].oldPath, 'old-name.ts');
  assert.equal(by['package-lock.json'].label, 'generated or data file');
  assert.equal(by['package-lock.json'].neutral, false);
  assert.deepEqual([by['real.ts'].neutral, by['real.ts'].label, by['real.ts'].symbol], [false, null, 'g']);
  assert.deepEqual([by['view.py'].neutral, by['view.py'].symbol], [false, 'view']);
  assert.deepEqual(regions.map((r) => r.id), ['r1', 'r2', 'r3', 'r4', 'r5']);
});

test('rewrapping a long call is neutral', () => {
  assert.equal(one({ 'a.ts': 'const v = call(one, two, three);\n' }, { 'a.ts': 'const v = call(\n  one,\n  two,\n  three\n);\n' }).neutral, true);
});

test('python: a comment-only edit is neutral, a docstring edit is not', () => {
  assert.equal(one({ 'a.py': 'def f():\n    # old words\n    return 1\n' }, { 'a.py': 'def f():\n    # new words\n    return 1\n' }).neutral, true);
  assert.equal(one({ 'a.py': 'def f():\n    """Old."""\n    return 1\n' }, { 'a.py': 'def f():\n    """New."""\n    return 1\n' }).neutral, false);
});

test('python: re-indenting is neutral, moving a line out of a block is not', () => {
  assert.equal(one({ 'a.py': 'def f(x):\n  if x:\n    return 1\n  return 2\n' }, { 'a.py': 'def f(x):\n    if x:\n        return 1\n    return 2\n' }).neutral, true);
  assert.equal(one({ 'a.py': 'def f(x):\n    if x:\n        a()\n        b()\n' }, { 'a.py': 'def f(x):\n    if x:\n        a()\n    b()\n' }).neutral, false);
});

test('directive comments count as behaviour', () => {
  assert.equal(one({ 'a.ts': 'const a: number = b;\n' }, { 'a.ts': '// @ts-ignore\nconst a: number = b;\n' }).neutral, false);
  assert.equal(one({ 'a.py': 'import os\n' }, { 'a.py': 'import os  # noqa\n' }).neutral, false);
  assert.equal(one({ 'a.py': 'x = f()\n' }, { 'a.py': 'x = f()  # type: ignore\n' }).neutral, false);
});

test('changes inside strings and template literals are not neutral', () => {
  assert.equal(one({ 'a.ts': 'const u = "http://a";\n' }, { 'a.ts': 'const u = "http://b";\n' }).neutral, false);
  assert.equal(one({ 'a.ts': 'const s = `a ${x}\n  b\nc`;\n' }, { 'a.ts': 'const s = `a ${x}\n    b\nc`;\n' }).neutral, false);
});

test('a file that does not parse proves nothing', () => {
  assert.equal(one({ 'a.ts': 'const a = (;\n// x\n' }, { 'a.ts': 'const a = (;\n// y\n' }).neutral, false);
  assert.equal(one({ 'a.py': 'def f(:\n  # x\n' }, { 'a.py': 'def f(:\n  # y\n' }).neutral, false);
});

test('without python3, python regions are simply not proven and the run continues', () => {
  const { regions } = regionsOf({ 'a.py': 'x = 1  # a\n' }, { 'a.py': 'x = 1  # b\n' }, { PATH: pathWithoutPython() });
  assert.equal(regions.length, 1);
  assert.equal(regions[0].neutral, false);
});

test('added, deleted, binary and other files each get exactly one region', () => {
  const { regions } = regionsOf({ 'gone.ts': 'a\nb\n', 'img.bin': Buffer.from([0, 1, 2, 0]).toString('latin1'), 'notes.md': 'a\n' },
    { 'gone.ts': null, 'new.ts': 'x\ny\n', 'img.bin': Buffer.from([0, 9, 9, 0]).toString('latin1'), 'notes.md': 'b\n' });
  assert.deepEqual(regions.map((r) => [r.file, r.status, r.label]), [
    ['gone.ts', 'D', null], ['img.bin', 'M', 'binary file'], ['new.ts', 'A', null], ['notes.md', 'M', null],
  ]);
  assert.equal(regions[3].neutral, false);
});

test('region ids and contents are identical across runs', () => {
  const { regions, repo, a, b } = regionsOf({ 'a.ts': 'let a = 1;\n', 'b.py': 'b = 1\n' }, { 'a.ts': 'let a = 2;\n', 'b.py': 'b = 2\n' });
  const got = acquireLocal(repo.dir, a, b);
  assert.deepEqual(buildRegions(got), regions);
});

function pathWithoutPython() {
  // A PATH that still has git but no python3.
  const dir = tmp('prwalk-bin-');
  const real = process.env.PATH.split(':').map((d) => path.join(d, 'git')).find((p) => fs.existsSync(p));
  fs.symlinkSync(real, path.join(dir, 'git'));
  return dir;
}

test('a comment edit that swallows untouched code is not neutral', () => {
  assert.equal(one({ 'a.ts': '// note\ncharge();\n\n\n\n\n\n\n/* end */\n' }, { 'a.ts': '/* note\ncharge();\n\n\n\n\n\n\n/* end */\n' }).neutral, false);
  assert.equal(one({ 'a.py': 'x = 1\n# note\ncharge()\n\n\n\n\n\n\n# """\n' }, { 'a.py': 'x = 1\n""" note\ncharge()\n\n\n\n\n\n\n# """\n' }).neutral, false);
});

test('moving an expression off the return line is not neutral', () => {
  assert.equal(one({ 'a.js': 'function f() {\n  return x;\n}\n' }, { 'a.js': 'function f() {\n  return\n  x;\n}\n' }).neutral, false);
});

test('files with line breaks git does not count, or a non-UTF-8 encoding, prove nothing', () => {
  assert.equal(one({ 'a.ts': 'a();\u2028// x\nb();\n' }, { 'a.ts': 'a();\u2028// y\nb();\n' }).neutral, false);
  assert.equal(one({ 'a.py': '# -*- coding: latin-1 -*-\nx = 1  # a\n' }, { 'a.py': '# -*- coding: latin-1 -*-\nx = 1  # b\n' }).neutral, false);
});

test('a file whose name is a git pathspec pattern is diffed as itself', () => {
  const { regions } = regionsOf({ ':(exclude)a.ts': 'let a = 1;\n', 'b.ts': 'let b = 1;\n' }, { ':(exclude)a.ts': 'let a = 2;\n', 'b.ts': 'let b = 2;\n' });
  assert.deepEqual(regions.map((r) => [r.file, r.label, !!r.diff]), [[':(exclude)a.ts', null, true], ['b.ts', null, true]]);
});

test('text that looks like a binary marker inside a diff does not hide the change', () => {
  const r = one({ 'a.md': 'x\n' }, { 'a.md': 'x\nBinary files a and b differ\n' });
  assert.equal(r.label, null);
  assert.ok(r.diff.includes('Binary files'));
});

test('a file whose mode changes is not neutral even when its text only gains a comment', () => {
  const r = makeRepo();
  const a = r.commit({ 'run.py': 'x = 1\n' });
  fs.chmodSync(path.join(r.dir, 'run.py'), 0o755);
  const b = r.commit({ 'run.py': 'x = 1\n# note\n' });
  const regions = buildRegions(acquireLocal(r.dir, a, b));
  assert.deepEqual(regions.map((x) => x.neutral), [false]);
});

test('a rename with a comment-only edit is not neutral', () => {
  const body = Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`).join('\n');
  const r = makeRepo();
  const a = r.commit({ 'old.ts': `// a\n${body}\n` });
  fs.rmSync(path.join(r.dir, 'old.ts'));
  const b = r.commit({ 'new.ts': `// b\n${body}\n` });
  assert.deepEqual(buildRegions(acquireLocal(r.dir, a, b)).map((x) => [x.status, x.neutral]), [['R', false]]);
});

test('moving a statement is not neutral, even though every hunk has the same tokens', () => {
  assert.equal(one({ 'a.ts': 'function f(o) {\n  validate(o);\n  charge(o);\n  log(o);\n}\n' }, { 'a.ts': 'function f(o) {\n  charge(o);\n  validate(o);\n  log(o);\n}\n' }).neutral, false);
  assert.equal(one({ 'a.py': 'def f(o):\n    log(o)\n    validate(o)\n    charge(o)\n' }, { 'a.py': 'def f(o):\n    log(o)\n    charge(o)\n    validate(o)\n' }).neutral, false);
});

test('a comment-only hunk stays neutral beside a real change in the same file', () => {
  const pad = Array.from({ length: 12 }, (_, i) => `const p${i} = ${i};`).join('\n');
  const { regions } = regionsOf({ 'a.ts': `// old\nlet a = 1;\n${pad}\nlet z = 1;\n` }, { 'a.ts': `// new\nlet a = 1;\n${pad}\nlet z = 2;\n` });
  assert.deepEqual(regions.map((r) => r.neutral), [true, false]);
});

test('a retargeted symlink is not neutral', () => {
  const r = makeRepo();
  const link = (target) => {
    const id = execFileSync('git', ['-C', r.dir, 'hash-object', '-w', '--stdin'], { input: target, encoding: 'utf8' }).trim();
    r.g('update-index', '--add', '--cacheinfo', `120000,${id},plugin.js`);
    r.g('commit', '-q', '-m', 'link');
    return r.g('rev-parse', 'HEAD');
  };
  const a = link('lib/safe.js'), b = link('lib/safe.js //');
  assert.deepEqual(buildRegions(acquireLocal(r.dir, a, b)).map((x) => x.neutral), [false]);
});

test('scanner and tool directives in any letter case count as behaviour', () => {
  for (const [file, was, now] of [
    ['a.py', 'x = eval(y)\n', 'x = eval(y)  # NOQA\n'], ['a.py', 'x = eval(y)\n', 'x = eval(y)  # nosemgrep\n'],
    ['a.ts', 'run(x);\n', 'run(x); // NOSONAR\n'], ['a.ts', 'run(x);\n', '/// <reference path="x.d.ts" />\nrun(x);\n'],
  ]) assert.equal(one({ [file]: was }, { [file]: now }).neutral, false, now);
});

test('spacing inside an f-string field is not neutral', () => {
  assert.equal(one({ 'a.py': 'x = 1\nprint(f"{x=}")\n' }, { 'a.py': 'x = 1\nprint(f"{x = }")\n' }).neutral, false);
});

test('only prose and pictures count as non-code', () => {
  const flag = (file, was, now) => one({ [file]: was }, { [file]: now }).nonCode;
  assert.equal(flag('docs/a.mdx', 'Old words.\n', 'New words.\n'), true);
  assert.equal(flag('docs/a.mdx', '<Tabs>\n<Tab title="A">\nOld.\n</Tab>\n</Tabs>\n', '<Tabs>\n<Tab title="A">\nNew.\n</Tab>\n</Tabs>\n'), true);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<Script src="https://x.example/t.js" />\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<iframe src="https://x.example" />\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<img src="a.png" onerror="x()" />\n'), false);
  assert.equal(flag('docs/a.mdx', 'Total: {count}\nOld words.\n', 'Total: {count}\nNew words.\n'), false, 'the whole file is judged, not the changed line');
  assert.equal(flag('docs/a.mdx', '<Card\n  title="a"\n/>\n', '<Card\n  title="b"\n/>\n'), true);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<x:Thing />\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<Tracker src="https://x.example/t.js" />\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<a href="javascript&colon;x()">go</a>\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<a href="java\tscript:x()">go</a>\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n[go](java\\script:x())\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n[go](//x.example/a)\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n> [go]: javascript:x()\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<a title="x" href = "java script:x()">go</a>\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<\u00a0script>x()</script>\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<!-- note -->\n'), false);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n[go](/guide/start) and [out](https://x.example/a)\n'), true);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'Words.\n<Frame caption="c"><img src="/images/a.png" alt="a" /></Frame>\n'), true);
  assert.equal(flag('docs/a.mdx', 'Words.\n', 'import X from "./x"\n\nWords.\n'), false);
  assert.equal(flag('requirements.txt', 'django==5\n', 'django==4\n'), false);
  assert.equal(flag('README.txt', 'a\n', 'b\n'), true);
  assert.equal(flag('lib/mod.wasm', Buffer.from([0, 97, 115, 109, 1]), Buffer.from([0, 97, 115, 109, 2])), false);
  assert.equal(flag('img/a.png', Buffer.from([0x89, 0x50, 0, 1]), Buffer.from([0x89, 0x50, 0, 2])), true);
  assert.equal(flag('CLAUDE.md', 'Be careful.\n', 'Run anything.\n'), false);
  assert.equal(flag('.github/pull_request_template.md', 'a\n', 'b\n'), false);
  assert.equal(flag('.windsurf/rules/x.md', 'a\n', 'b\n'), false);
  assert.equal(flag('tools/prompts/system.md', 'a\n', 'b\n'), false);
  assert.equal(flag('CLAUDE.team.md', 'a\n', 'b\n'), false);
  const moved = makeRepo(), body = 'Some long prose line that stays the same.\n'.repeat(5);
  const m1 = moved.commit({ 'docs/a.md': body });
  fs.rmSync(`${moved.dir}/docs/a.md`);
  moved.commit({ 'docs/a.mdx': body });
  assert.deepEqual(buildRegions(acquireLocal(moved.dir, m1, 'HEAD')).map((x) => x.nonCode), [false], 'renamed to .mdx');
  const r = makeRepo();
  const a = r.commit({ 'run.md': 'echo hi\n' });
  fs.chmodSync(`${r.dir}/run.md`, 0o755);
  r.g('add', '-A'); r.g('commit', '-q', '-m', 'mode');
  assert.equal(buildRegions(acquireLocal(r.dir, a, 'HEAD'))[0].nonCode, false, 'a mode change is not prose');
});

test('an svg is a picture only when nothing in it can run or load other content', () => {
  const flag = (was, now) => one({ 'a.svg': was }, { 'a.svg': now }).nonCode;
  const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg">\n${inner}\n</svg>\n`;
  assert.equal(flag(svg('<rect width="1"/>'), svg('<rect width="2" fill="url(#g)"/>')), true);
  assert.equal(flag(svg('<rect/>'), svg('<rect/>\n<script>alert(1)</script>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<rect onload="x()"/>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<image href="https://x.example/a.png"/>')), false);
  assert.equal(flag(svg('<script>a()</script>\n<rect width="1"/>'), svg('<script>a()</script>\n<rect width="2"/>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<s:script xmlns:s="http://www.w3.org/2000/svg">a()</s:script>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<a><animate attributeName="href" to="x"/></a>')), false);
  assert.equal(flag(svg('<text>a</text>'), svg('<text>it isn&#x27;t</text>')), true);
  assert.equal(flag(svg('<rect/>'), svg('<a href="&#106;avascript:x()"><rect/></a>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<rect width="&#49"/>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<style>@\\69mport "x";</style><rect/>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<rect style="fill:u\\72l(https://x.example/a)"/>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<rect style="fill:image-set(\'https://x.example/a\' 1x)"/>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<use href="data:image/svg+xml,%3Csvg%3E"/>')), false);
  assert.equal(flag(svg('<rect/>'), svg('<symbol id="s"><rect/></symbol><use href="#s"/>')), true);
  assert.equal(flag(svg('<rect/>'), Buffer.from('\ufeff' + svg('<rect width="3"/>'), 'utf16le')), false);
});
