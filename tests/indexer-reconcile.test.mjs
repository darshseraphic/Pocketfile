import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileDirectory } from '../indexer.js';

function makeFile(name, { size, modified, type = 'text/plain', id = name }) {
  return {
    kind: 'file',
    id,
    async getFile() { return { name, size, lastModified: modified, type }; },
    async isSameEntry(other) { return other?.id === id; }
  };
}

function makeDirectory(name, entries, id = name) {
  return {
    kind: 'directory',
    name,
    id,
    async *entries() { for (const entry of entries) yield entry; },
    async isSameEntry(other) { return other?.id === id; }
  };
}

test('reconciliation reuses unchanged records and reports added, modified, and deleted paths', async () => {
  const oldStable = makeFile('stable.txt', { size: 10, modified: 100 });
  const updated = makeFile('updated.txt', { size: 25, modified: 200 });
  const added = makeFile('added.txt', { size: 5, modified: 300 });
  const root = makeDirectory('root', [
    ['stable.txt', oldStable],
    ['updated.txt', updated],
    ['added.txt', added]
  ]);
  const cached = [
    { path: 'stable.txt', name: 'stable.txt', kind: 'file', size: 10, modified: 100, type: 'text/plain', handle: oldStable },
    { path: 'updated.txt', name: 'updated.txt', kind: 'file', size: 10, modified: 100, type: 'text/plain', handle: updated },
    { path: 'deleted.txt', name: 'deleted.txt', kind: 'file', size: 1, modified: 1, type: 'text/plain', handle: makeFile('deleted.txt', { size: 1, modified: 1 }) }
  ];

  const result = await reconcileDirectory(root, cached);
  assert.deepEqual(result.deletedPaths, ['deleted.txt']);
  assert.equal(result.reused, 1);
  assert.deepEqual(result.changedRecords.map((record) => record.path).sort(), ['added.txt', 'updated.txt']);
  assert.equal(result.records.length, 3);
});

test('unreadable nested directories protect their cached descendants from deletion', async () => {
  const blockedDirectory = {
    kind: 'directory',
    async *entries() { throw new DOMException('Denied', 'NotAllowedError'); }
  };
  const root = makeDirectory('root', [['private', blockedDirectory]]);
  const cached = [
    { path: 'private', name: 'private', kind: 'directory', handle: blockedDirectory },
    { path: 'private/secret.txt', name: 'secret.txt', kind: 'file', size: 1, modified: 1, type: 'text/plain', handle: makeFile('secret.txt', { size: 1, modified: 1 }) }
  ];

  const result = await reconcileDirectory(root, cached);
  assert.deepEqual(result.deletedPaths, []);
  assert.equal(result.skippedDirectories, 1);
  assert.equal(result.records.length, 2);
});
