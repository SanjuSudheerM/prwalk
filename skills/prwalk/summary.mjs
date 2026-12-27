#!/usr/bin/env node
// Prints the parts of a walkthrough's data that a chat summary needs. The whole file can be megabytes of diffs.
import fs from 'node:fs';

const MAX = 8; // items shown per list, unless the reader must see them all; the count left out is always printed
const line = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const at = (c) => (c?.file ? ` [${line(c.file)}:${c.start}${c.side === 'before' ? ' before' : ''}]` : '');

export function summary(w) {
  const out = [], put = (s) => out.push(s);
  const list = (name, items, show, max = MAX) => {
    if (!items?.length) return;
    put(`${name} (${items.length}):`);
    for (const x of items.slice(0, max)) put(`- ${show(x)}`);
    if (items.length > max) put(`- ...${items.length - max} more, on the page`);
  };
  const files = new Map(w.regions.map((r) => [r.id, r.file]));
  const where = (ids) => [...new Set(ids.map((id) => files.get(id) ?? id))].map(line).join(', ');
  const said = (s) => line(s.text) + at(s);

  put(`TITLE: ${line(w.meta.title)}`);
  put(`COMMIT: ${w.head} compared with ${w.base}`);
  put(`CHANGES: ${w.regions.length}`);
  list('APPLICATION PARTS TOUCHED', w.app?.parts.filter((p) => p.status !== 'same' || p.regionIds.length), (p) => `${line(p.name)}: ${p.status}, ${p.regionIds.length} change(s)`);
  w.flows.forEach((f, i) => {
    put(`\nFLOW ${i + 1}${f.isNew ? ' (new)' : ''}: ${line(f.title)}`);
    list('Before', f.before, said);
    list('After', f.after, said);
    list('Could not trace', f.couldNotTrace, (c) => `${line(c.what)} Look in: ${line(c.whereToLook)}`);
    list('Step not confirmed, read the file', f.steps.filter((s) => s.status === 'unconfirmed'), (s) => line(s.citedFile), Infinity);
    if (f.notDescribed.length) put(`Changed but not described: ${where(f.notDescribed)}`);
  });
  put('\nOUTSIDE THE FLOWS');
  list('On no flow', w.outside, (o) => `${line(o.title)} (${o.regionIds.length} change(s))`);
  list('Flow start not found', w.startNotFound, (s) => `${where(s.regionIds)}. ${line(s.whereToLook)}`, Infinity);
  if (w.notPlaced.length) put(`Not placed: ${where(w.notPlaced)}`);
  put(`No behavioural effect: ${w.neutral.length}. Documentation or images: ${w.nonCode.length}.`);
  put(`Statements removed because their quoted code was not found: ${w.removedStatements}`);
  list('Notes', w.notes, line, Infinity);
  list('In the code, not mentioned in the documents', w.docs?.notMentioned, said);
  return out.join('\n');
}

if (process.argv[1]?.endsWith('summary.mjs')) {
  if (!process.argv[2]) throw new Error('Usage: node summary.mjs <walkthrough.json>');
  const w = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  if (w.prwalk !== 1) throw new Error('This is not a walkthrough data file this version can read.');
  console.log(summary(w));
}
