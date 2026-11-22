import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../index-db.js', import.meta.url), 'utf8');

test('IndexedDB v4 adds an indexed root-parent-sort key for directory paging', () => {
  assert.match(source, /const DATABASE_VERSION = 4/);
  assert.match(source, /by-root-parent-sort/);
  assert.match(source, /\['rootId', 'parentPath', 'sortKey', 'path'\]/);
  assert.match(source, /value\.parentPath = parentPathOf\(value\.path\)/);
  assert.match(source, /value\.sortKey = sortKeyOf\(value\.kind, value\.name\)/);
  assert.match(source, /cursor\.update\(value\)/);
});

test('directory page retrieval is cursor-based and bounded rather than getAll', () => {
  const start = source.indexOf('export async function getIndexRecordsPage(');
  const end = source.indexOf('\n/** Fetch a bounded batch across the whole root */', start);
  const block = source.slice(start, end);
  assert.match(block, /openCursor\(range, 'next'\)/);
  assert.match(block, /records\.length >= pageSize/);
  assert.match(block, /hasMore = true/);
  assert.doesNotMatch(block, /getAll\(/);
});

test('whole-root restoration supports bounded chunks and directory selection paths', () => {
  assert.match(source, /export async function getIndexRecordsChunk\(/);
  assert.match(source, /Math\.min\(1000, Math\.floor\(Number\(limit\) \|\| 500\)\)/);
  assert.match(source, /export async function getIndexPathsForDirectory\(/);
  assert.match(source, /export async function countIndexRecords\(/);
});

test('subtree cleanup uses a primary-key range instead of materializing the catalogue', () => {
  const start = source.indexOf('export async function deleteIndexSubtree(');
  const end = source.indexOf('\nexport async function deleteIndexRoot(', start);
  const block = source.slice(start, end);
  assert.match(block, /IDBKeyRange\.bound\(lower, upper\)/);
  assert.match(block, /store\.openCursor\(/);
  assert.doesNotMatch(block, /getAll\(/);
});
