import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../search-worker.js', import.meta.url), 'utf8');

function createWorkerHarness() {
  const outgoing = [];
  let onMessage;
  const self = {
    addEventListener(type, listener) {
      if (type === 'message') onMessage = listener;
    },
    postMessage(message) { outgoing.push(message); }
  };
  runInNewContext(source, { self, Map, Set, String, Array });
  return {
    send(data) { onMessage({ data }); },
    take() { return outgoing.shift(); },
    outgoing
  };
}

test('search preserves case-insensitive substring matching across relative paths', () => {
  const worker = createWorkerHarness();
  worker.send({
    type: 'index',
    records: [
      { path: 'Project Atlas/Assets/brand-notes.txt', name: 'brand-notes.txt' },
      { path: 'Invoices/2026/Invoice-014.csv', name: 'Invoice-014.csv' },
      { path: 'Welcome.txt', name: 'Welcome.txt' }
    ]
  });
  assert.deepEqual(worker.take().count, 3);

  worker.send({ type: 'search', id: 1, query: 'ATLAS' });
  assert.deepEqual(Array.from(worker.take().paths), ['Project Atlas/Assets/brand-notes.txt']);

  worker.send({ type: 'search', id: 2, query: 'invoice' });
  assert.deepEqual(Array.from(worker.take().paths), ['Invoices/2026/Invoice-014.csv']);

  worker.send({ type: 'search', id: 3, query: 'txt' });
  assert.deepEqual(Array.from(worker.take().paths), [
    'Project Atlas/Assets/brand-notes.txt',
    'Welcome.txt'
  ]);
});

test('search worker applies incremental upserts and removals', () => {
  const worker = createWorkerHarness();
  worker.send({ type: 'index', records: [
    { path: 'old/report.txt', name: 'report.txt' },
    { path: 'keep/notes.md', name: 'notes.md' }
  ] });
  worker.take();

  worker.send({
    type: 'update',
    upsert: [{ path: 'new/report.csv', name: 'report.csv' }],
    remove: ['old/report.txt']
  });
  assert.equal(worker.take().type, 'updated');

  worker.send({ type: 'search', id: 4, query: 'report' });
  assert.deepEqual(Array.from(worker.take().paths), ['new/report.csv']);
});


test('search index does not keep a duplicate per-document trigram table', () => {
  assert.doesNotMatch(source, /pathTrigrams/);
  assert.match(source, /const previousText = documents\.get\(path\)/);
});

test('progressive worker indexing acknowledges batches and preserves search correctness', () => {
  const worker = createWorkerHarness();
  worker.send({ type: 'index-start', id: 10 });
  assert.equal(worker.take().type, 'index-started');

  worker.send({
    type: 'index-batch',
    id: 11,
    records: [
      { path: 'Archive/Invoices/2026/alpha-invoice.pdf' },
      { path: 'Pictures/holiday.jpg' }
    ]
  });
  const batch = worker.take();
  assert.equal(batch.type, 'index-batch-done');
  assert.equal(batch.count, 2);

  worker.send({ type: 'index-finish', id: 12 });
  assert.equal(worker.take().type, 'indexed');
  worker.send({ type: 'search', id: 13, query: 'invoice' });
  assert.deepEqual(Array.from(worker.take().paths), ['Archive/Invoices/2026/alpha-invoice.pdf']);
});

test('worker incremental subtree removal keeps the replacement directory record', () => {
  const worker = createWorkerHarness();
  worker.send({ type: 'index', records: [
    { path: 'Folder' },
    { path: 'Folder/old.txt' },
    { path: 'Folder/Nested/old.pdf' },
    { path: 'Unrelated/keep.txt' }
  ] });
  worker.take();
  worker.send({ type: 'update', removePrefixes: ['Folder'] });
  worker.take();
  worker.send({ type: 'search', id: 14, query: 'folder' });
  assert.deepEqual(Array.from(worker.take().paths), ['Folder']);
  worker.send({ type: 'search', id: 15, query: 'old.txt' });
  assert.deepEqual(Array.from(worker.take().paths), []);
});
