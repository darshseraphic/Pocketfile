import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DIRECTORY_RECONCILE_COOLDOWN_MS,
  FILE_METADATA_CONCURRENCY,
  indexDirectorySurface,
  shouldReconcileDirectory
} from '../indexer.js';

function makeFile(name, { size, modified, type = 'text/plain', id = name, fail = false } = {}) {
  return {
    kind: 'file',
    id,
    async getFile() {
      if (fail) throw new DOMException('Denied', 'NotAllowedError');
      return { name, size, lastModified: modified, type };
    },
    async isSameEntry(other) { return other?.id === id; }
  };
}

function makeDirectory(name, entries, id = name) {
  let reads = 0;
  return {
    kind: 'directory',
    name,
    id,
    get reads() { return reads; },
    async *entries() {
      reads++;
      for (const entry of entries) yield entry;
    },
    async isSameEntry(other) { return other?.id === id; }
  };
}

test('surface indexing inspects immediate children without traversing nested directories', async () => {
  const nested = makeDirectory('nested', [['deep.txt', makeFile('deep.txt', { size: 1, modified: 1 })]]);
  const root = makeDirectory('root', [
    ['File1', nested],
    ['root.txt', makeFile('root.txt', { size: 10, modified: 100 })]
  ]);

  const result = await indexDirectorySurface(root, '', []);
  assert.equal(root.reads, 1);
  assert.equal(nested.reads, 0, 'a child directory must not be enumerated by its parent surface scan');
  assert.deepEqual(result.records.map((record) => record.path).sort(), ['File1', 'root.txt']);
  assert.equal(result.visited, 2);
});

test('surface reconciliation reuses unchanged records and reports direct additions, modifications, and deletions', async () => {
  const stableHandle = makeFile('stable.txt', { size: 10, modified: 100 });
  const updatedHandle = makeFile('updated.txt', { size: 25, modified: 200 });
  const addedHandle = makeFile('added.txt', { size: 5, modified: 300 });
  const removedFolder = makeDirectory('removed', []);
  const root = makeDirectory('root', [
    ['stable.txt', stableHandle],
    ['updated.txt', updatedHandle],
    ['added.txt', addedHandle]
  ]);
  const cached = [
    { path: 'stable.txt', name: 'stable.txt', kind: 'file', size: 10, modified: 100, type: 'text/plain', handle: stableHandle },
    { path: 'updated.txt', name: 'updated.txt', kind: 'file', size: 10, modified: 100, type: 'text/plain', handle: updatedHandle },
    { path: 'removed', name: 'removed', kind: 'directory', handle: removedFolder }
  ];

  const result = await indexDirectorySurface(root, '', cached);
  assert.deepEqual(result.deletedPaths, ['removed']);
  assert.deepEqual(result.subtreeDeletes, [{ path: 'removed', includeSelf: true }]);
  assert.equal(result.reused, 1);
  assert.deepEqual(result.changedRecords.map((record) => record.path).sort(), ['added.txt', 'updated.txt']);
  assert.equal(result.records.length, 3);
});

test('replacing a directory invalidates its descendants but preserves the new directory row', async () => {
  const oldDirectory = makeDirectory('Project', [] , 'old');
  const newDirectory = makeDirectory('Project', [], 'new');
  const root = makeDirectory('root', [['Project', newDirectory]]);
  const cached = [{ path: 'Project', name: 'Project', kind: 'directory', handle: oldDirectory }];

  const result = await indexDirectorySurface(root, '', cached);
  assert.deepEqual(result.subtreeDeletes, [{ path: 'Project', includeSelf: false }]);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].handle, newDirectory);
});

test('an unreadable file keeps its previous metadata and marks the surface incomplete', async () => {
  const previousHandle = makeFile('private.txt', { size: 12, modified: 100 });
  const unreadableHandle = makeFile('private.txt', { fail: true, id: 'private' });
  const root = makeDirectory('root', [['private.txt', unreadableHandle]]);
  const cached = [{
    path: 'private.txt', name: 'private.txt', kind: 'file', size: 12, modified: 100,
    type: 'text/plain', handle: previousHandle
  }];

  const originalDebug = console.debug;
  console.debug = () => {};
  let result;
  try { result = await indexDirectorySurface(root, '', cached); }
  finally { console.debug = originalDebug; }
  assert.equal(result.records[0].size, 12);
  assert.equal(result.records[0].handle, unreadableHandle);
  assert.equal(result.skippedFiles, 1);
  assert.equal(result.complete, false);
});

test('a failed directory enumeration rejects without reporting cached children as deleted', async () => {
  const root = {
    kind: 'directory',
    async *entries() { throw new DOMException('Denied', 'NotAllowedError'); }
  };
  await assert.rejects(indexDirectorySurface(root, 'private', [
    { path: 'private/keep.txt', name: 'keep.txt', kind: 'file', size: 1, modified: 1 }
  ]), { name: 'NotAllowedError' });
});

test('directory freshness is independent and incomplete surfaces are retried', () => {
  const now = 1_000_000;
  assert.equal(shouldReconcileDirectory(null, now), true);
  assert.equal(shouldReconcileDirectory({ lastScannedAt: now - 60_000, complete: true }, now), false);
  assert.equal(shouldReconcileDirectory({ lastScannedAt: now - DEFAULT_DIRECTORY_RECONCILE_COOLDOWN_MS, complete: true }, now), true);
  assert.equal(shouldReconcileDirectory({ lastScannedAt: now - 60_000, complete: false }, now), true);
  assert.equal(shouldReconcileDirectory({ lastScannedAt: now + 1, complete: true }, now), true);
});

test('file metadata concurrency remains bounded at four operations per surface', async () => {
  assert.equal(FILE_METADATA_CONCURRENCY, 4);
  let active = 0;
  let maximumActive = 0;
  let reads = 0;
  const entries = Array.from({ length: 16 }, (_, index) => {
    const name = `file-${index}.txt`;
    const handle = {
      kind: 'file',
      async getFile() {
        active++;
        reads++;
        maximumActive = Math.max(maximumActive, active);
        await new Promise((resolve) => setTimeout(resolve, 3));
        active--;
        return { name, size: index + 1, lastModified: 100 + index, type: 'text/plain' };
      },
      async isSameEntry(other) { return other === this; }
    };
    return [name, handle];
  });
  const root = makeDirectory('root', entries);
  const result = await indexDirectorySurface(root, '', []);
  assert.equal(reads, 16);
  assert.ok(maximumActive <= 4, `observed ${maximumActive} concurrent getFile calls`);
  assert.equal(result.records.length, 16);
});

test('catalogue records do not retain File objects', async () => {
  const handle = makeFile('on-demand.txt', { size: 12, modified: 500 });
  const root = makeDirectory('root', [['on-demand.txt', handle]]);
  const result = await indexDirectorySurface(root, '', []);
  assert.equal(result.records.length, 1);
  assert.equal(Object.hasOwn(result.records[0], 'file'), false);
});
