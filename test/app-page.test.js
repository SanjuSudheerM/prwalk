import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { appPage, readApp } from '../src/app-page.js';

test('code from the pull request cannot close the data block or add a script, and is read back unchanged', () => {
  const data = { diff: '</script><script>alert(1)</script><!-- $& $1' };
  const html = appPage({ js: 'const a = "</script>"', css: 'a{}' }, JSON.stringify(data));
  assert.equal(html.match(/<script/g).length, 2);
  assert.equal(html.match(/<\/script>/g).length, 2);
  assert.deepEqual(JSON.parse(/id="walkthrough-data">(.*?)<\/script>/s.exec(html)[1]), data);
});

test('a page may load nothing, and only a served one may talk, to its own server alone', () => {
  const policy = (live) => /Content-Security-Policy" content="([^"]*)"/.exec(appPage({ js: '', css: '' }, '{}', { live }))[1];
  const shut = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'";
  assert.equal(policy(false), shut);
  assert.equal(policy(true), `${shut}; connect-src 'self'`);
});

test('a missing or old build of the app is refused with the commands that fix it', () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'prwalk-dist-'));
  assert.throws(() => readApp(dist), /run build/);
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'assets', 'a.js'), 'old');
  fs.writeFileSync(path.join(dist, 'assets', 'a.css'), '');
  assert.throws(() => readApp(dist), /too old/);
  fs.writeFileSync(path.join(dist, 'assets', 'a.js'), '"data-live"');
  assert.equal(readApp(dist).js, '"data-live"');
});

test('prwalk --app writes the app with the walkthrough inside', (t) => {
  try { readApp(); } catch (e) {
    if (process.env.CI) throw e; // CI always builds the app first, so there this is a real failure
    return t.skip('the app in ui/ is not built');
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prwalk-app-'));
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'one');
  // No changes between the two commits, so no AI call is made.
  const out = path.join(dir, 'out', 'a.app.html');
  execFileSync(process.execPath, [fileURLToPath(new URL('../bin/prwalk.js', import.meta.url)), '--local', dir, '--base', 'HEAD', '--head', 'HEAD', '-o', path.join(dir, 'a.html'), '--app', out],
    { stdio: 'pipe', env: { ...process.env, PRWALK_CACHE: path.join(dir, 'cache') } });
  const data = JSON.parse(/id="walkthrough-data">(.*?)<\/script>/s.exec(fs.readFileSync(out, 'utf8'))[1]);
  assert.equal(data.prwalk, 1);
  assert.deepEqual(data.regions, []);
});
