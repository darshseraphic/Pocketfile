import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FILE_METADATA_CONCURRENCY,
  DIRECTORY_SCAN_MAX_AGE_MS,
  VISIBLE_METADATA_HYDRATION_LIMIT,
  indexDirectorySurface,
  scanDirectorySurfaceBatched,
  metadataNeedsHydration,
  resolveDirectoryHandle
} from '../indexer.js';

function makeFile(name, { id = name } = {}) {
  let getFileCalls = 0;
  return {
    kind: 'file', id,
    get getFileCalls() { return getFileCalls; },
    async getFile() { getFileCalls++; return { name, size: 12, lastModified: 100, type: 'text/plain' }; },
    async isSameEntry(other) { return other?.id === id; }
  };
}

function makeDirectory(name, entries, id = name) {
  return {
    kind: 'directory', name, id,
    async *entries() { for (const entry of entries) yield entry; },
    async isSameEntry(other) { return other?.id === id; }
  };
}

test('directory surface indexes only immediate children and never reads file metadata', async () => {
  const file = makeFile('visible.txt');
  const nested = makeDirectory('Nested', [['deep.txt', makeFile('deep.txt')]]);
  const root = makeDirectory('root', [['visible.txt', file], ['Nested', nested]]);
  const result = await indexDirectorySurface(root, '', []);

  assert.deepEqual(result.directRecords.map((record) => record.path).sort(), ['Nested', 'visible.txt']);
  assert.equal(result.records.length, 2);
  assert.equal(file.getFileCalls, 0);
  assert.equal(result.directRecords.find((record) => record.path === 'visible.txt').size, null);
  assert.equal(result.directRecords.find((record) => record.path === 'Nested').directoryScannedAt, 0);
});

test('same file handles retain cached display metadata but become eligible for lazy hydration', async () => {
  const file = makeFile('stable.txt');
  const root = makeDirectory('root', [['stable.txt', file]]);
  const cached = [{
    path: 'stable.txt', name: 'stable.txt', kind: 'file', size: 42,
    modified: 123, type: 'text/plain', metadataCheckedAt: 500, handle: file
  }];

  const result = await indexDirectorySurface(root, '', cached);
  const [record] = result.directRecords;
  assert.equal(record.size, 42);
  assert.equal(record.modified, 123);
  assert.equal(record.metadataCheckedAt, 0);
  assert.equal(metadataNeedsHydration(record, 1000), true);
  assert.equal(file.getFileCalls, 0);
});

test('removed directory paths also remove cached descendants', async () => {
  const root = makeDirectory('root', [['keep.txt', makeFile('keep.txt')]]);
  const cached = [
    { path: 'Old', name: 'Old', kind: 'directory', handle: makeDirectory('Old', []) },
    { path: 'Old/child.txt', name: 'child.txt', kind: 'file', handle: makeFile('child.txt') },
    { path: 'keep.txt', name: 'keep.txt', kind: 'file', handle: makeFile('keep.txt') }
  ];
  const result = await indexDirectorySurface(root, '', cached);
  assert.deepEqual(result.deletedPaths.sort(), ['Old', 'Old/child.txt']);
  assert.deepEqual(result.records.map((record) => record.path), ['keep.txt']);
});

test('directory read failures reject without pruning the cached catalogue', async () => {
  const unreadable = { kind: 'directory', async *entries() { throw new DOMException('Denied', 'NotAllowedError'); } };
  await assert.rejects(() => indexDirectorySurface(unreadable, 'Private', [
    { path: 'Private/secret.txt', kind: 'file', name: 'secret.txt' }
  ]), { name: 'NotAllowedError' });
});

test('metadata hydration uses its own five-minute freshness window', () => {
  assert.equal(metadataNeedsHydration({ kind: 'directory' }, 1000), false);
  assert.equal(metadataNeedsHydration({ kind: 'file', metadataCheckedAt: 0 }, 1000), true);
  assert.equal(metadataNeedsHydration({ kind: 'file', metadataCheckedAt: 100 }, 1000), false);
  assert.equal(metadataNeedsHydration({ kind: 'file', metadataCheckedAt: 100 }, 100 + DIRECTORY_SCAN_MAX_AGE_MS), true);
});

test('directory scans and visible hydration stay bounded', () => {
  assert.equal(DIRECTORY_SCAN_MAX_AGE_MS, 5 * 60 * 1000);
  assert.equal(FILE_METADATA_CONCURRENCY, 3);
  assert.equal(VISIBLE_METADATA_HYDRATION_LIMIT, 18);
});



test('directory navigation uses cached descendant handles instead of reopening ancestor names', async () => {
  const root = {
    kind: 'directory',
    async getDirectoryHandle() {
      throw new DOMException('Ancestor lookup should not be needed.', 'NotFoundError');
    }
  };
  const nested = { kind: 'directory', marker: 'cached nested handle' };
  const resolved = await resolveDirectoryHandle(root, 'Parent/Nested', [
    { path: 'Parent', kind: 'directory', handle: { kind: 'directory', marker: 'cached parent' } },
    { path: 'Parent/Nested', kind: 'directory', handle: nested }
  ]);
  assert.equal(resolved, nested);
});

test('directory navigation can bypass cached handles for a fresh lookup', async () => {
  const nested = { kind: 'directory', marker: 'fresh lookup' };
  const parent = {
    async getDirectoryHandle(name) {
      assert.equal(name, 'Nested');
      return nested;
    }
  };
  const root = {
    async getDirectoryHandle(name) {
      assert.equal(name, 'Parent');
      return parent;
    }
  };
  const resolved = await resolveDirectoryHandle(root, 'Parent/Nested', [
    { path: 'Parent', kind: 'directory', handle: { marker: 'stale parent' } },
    { path: 'Parent/Nested', kind: 'directory', handle: { marker: 'stale nested' } }
  ], { useCachedHandles: false });
  assert.equal(resolved, nested);
});


test('batched directory scanning persists bounded surfaces without reading file metadata', async () => {
  const entries = Array.from({ length: 450 }, (_, index) => [`file-${String(index).padStart(3, '0')}.txt`, makeFile(`file-${index}.txt`)]);
  const root = makeDirectory('root', entries);
  const batchSizes = [];
  let completed = 0;
  const result = await scanDirectorySurfaceBatched(root, '', {
    batchSize: 200,
    getCachedRecords: async () => [],
    onBatch: async (records) => { batchSizes.push(records.length); },
    onComplete: async () => { completed++; return {}; }
  });

  assert.deepEqual(batchSizes, [200, 200, 50]);
  assert.equal(result.visited, 450);
  assert.equal(result.batches, 3);
  assert.equal(result.cancelled, false);
  assert.equal(completed, 1);
  assert.equal(entries[0][1].getFileCalls, 0);
});

test('batched directory scanning observes cancellation between persisted batches', async () => {
  const entries = Array.from({ length: 600 }, (_, index) => [`item-${index}.txt`, makeFile(`item-${index}.txt`)]);
  const root = makeDirectory('root', entries);
  let cancel = false;
  let persisted = 0;
  let completed = 0;
  const result = await scanDirectorySurfaceBatched(root, '', {
    batchSize: 100,
    getCachedRecords: async () => [],
    onBatch: async (records) => { persisted += records.length; cancel = true; },
    shouldCancel: () => cancel,
    onComplete: async () => { completed++; return {}; }
  });

  assert.equal(result.cancelled, true);
  assert.equal(persisted, 100);
  assert.equal(completed, 0, 'cancelled scans must not prune unseen cached entries');
});
