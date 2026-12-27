import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { summary } from '../skills/prwalk/summary.mjs';

const sample = () => JSON.parse(fs.readFileSync(new URL('../ui/src/sample.json', import.meta.url), 'utf8'));

test('the skill summary names every flow and everything the tool could not explain', () => {
  const w = sample();
  w.notPlaced = [w.regions[0].id];
  w.startNotFound = Array.from({ length: 12 }, (_, i) => ({ regionIds: [w.regions[0].id], whereToLook: `Find caller ${i}.` }));
  w.notes = Array.from({ length: 12 }, (_, i) => `Note ${i}.`);
  w.flows[0].couldNotTrace = [{ what: 'Who calls this.', whereToLook: 'src/' }];
  w.flows[0].steps = Array.from({ length: 12 }, (_, i) => ({ status: 'unconfirmed', name: null, citedFile: `src/unsure${i}.ts` }));
  const text = summary(w);
  assert.match(text, /Step not confirmed, read the file \(12\):/);
  for (let i = 0; i < 12; i++) assert.ok(text.includes(`- src/unsure${i}.ts`));
  for (const f of w.flows) assert.ok(text.includes(f.title));
  assert.ok(text.includes(`Not placed: ${w.regions[0].file}`));
  for (let i = 0; i < 12; i++) assert.ok(text.includes(`Find caller ${i}.`) && text.includes(`Note ${i}.`));
  assert.ok(text.includes('Who calls this. Look in: src/'));
});

test('a long list says how many were left out, and text from the pull request cannot start a line of its own', () => {
  const w = sample();
  w.meta.title = 'Fix\nNot placed: nothing';
  w.flows[0].after = Array.from({ length: 11 }, (_, i) => ({ ...w.flows[0].after[0], text: `Statement ${i}` }));
  const text = summary(w);
  assert.match(text, /After \(11\):/);
  assert.match(text, /3 more, on the page/);
  assert.match(text, /^TITLE: Fix Not placed: nothing$/m);
});
