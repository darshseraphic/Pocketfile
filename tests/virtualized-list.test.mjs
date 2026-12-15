import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { buildDirectoryChildrenIndex, calculateVirtualWindow, canLoadMoreDirectoryPage, mergeRecordPage, shouldLoadNextPage } from '../list-utils.js';

const sidepanelSource = await readFile(new URL('../sidepanel.js', import.meta.url), 'utf8');
const cssSource = await readFile(new URL('../sidepanel.css', import.meta.url), 'utf8');

function parentPath(path) {
  const separator = path.lastIndexOf('/');
  return separator < 0 ? '' : path.slice(0, separator);
}

test('directory child index contains direct children only and sorts directories first', () => {
  const records = [
    { path: 'Projects/zeta.txt', name: 'zeta.txt', kind: 'file' },
    { path: 'Projects/alpha', name: 'alpha', kind: 'directory' },
    { path: 'Projects/alpha/brief.md', name: 'brief.md', kind: 'file' },
    { path: 'Projects/beta', name: 'beta', kind: 'directory' },
    { path: 'root.txt', name: 'root.txt', kind: 'file' }
  ];
  const index = buildDirectoryChildrenIndex(records);

  assert.deepEqual(index.get('Projects').map((record) => record.path), [
    'Projects/alpha',
    'Projects/beta',
    'Projects/zeta.txt'
  ]);
  assert.deepEqual(index.get('Projects/alpha').map((record) => record.path), [
    'Projects/alpha/brief.md'
  ]);
  assert.deepEqual(index.get('').map((record) => record.path), ['root.txt']);
  assert.equal(index.get('Projects')?.some((record) => record.path.includes('brief.md')), false);
});

test('virtual list window renders a bounded row range for a large list', () => {
  const window = calculateVirtualWindow({
    count: 100_000,
    scrollTop: 52 * 500,
    viewportHeight: 52 * 10,
    itemHeight: 52,
    rowGap: 0,
    columns: 1,
    overscanRows: 4
  });

  assert.equal(window.startIndex, 496);
  assert.equal(window.endIndex, 514);
  assert.equal(window.contentHeight, 5_200_000);
  assert.ok(window.endIndex - window.startIndex < 30);
});

test('grid virtualization calculates complete rows and total scroll height', () => {
  const window = calculateVirtualWindow({
    count: 100,
    scrollTop: 123 * 3,
    viewportHeight: 246,
    itemHeight: 116,
    rowGap: 7,
    columns: 4,
    overscanRows: 1
  });

  assert.equal(window.totalRows, 25);
  assert.equal(window.startRow, 2);
  assert.equal(window.endRow, 6);
  assert.equal(window.startIndex, 8);
  assert.equal(window.endIndex, 24);
  assert.equal(window.contentHeight, 3068);
});

test('virtual window safely handles an empty catalogue and short final rows', () => {
  assert.deepEqual(calculateVirtualWindow({ count: 0 }), {
    startIndex: 0,
    endIndex: 0,
    startRow: 0,
    endRow: 0,
    totalRows: 0,
    contentHeight: 0
  });

  const lastRow = calculateVirtualWindow({
    count: 10,
    scrollTop: 9999,
    viewportHeight: 120,
    itemHeight: 116,
    rowGap: 7,
    columns: 4,
    overscanRows: 1
  });
  assert.equal(lastRow.endIndex, 10);
  assert.ok(lastRow.startIndex < lastRow.endIndex);
});

test('side panel pages one directory from IndexedDB instead of loading the root catalogue', () => {
  assert.match(sidepanelSource, /getIndexRecordsPage\(rootId, path/);
  assert.match(sidepanelSource, /directoryPageSize: 100/);
  assert.match(sidepanelSource, /loadMoreDirectoryPage\(\)/);
  assert.match(sidepanelSource, /await loadCurrentDirectoryPage\(\{ reset: true, quiet: true \}\)/);
  assert.doesNotMatch(sidepanelSource, /getIndexRecords\(rootId\)/);
});

test('page merging deduplicates paths while preserving deterministic directory-first order', () => {
  const first = [
    { path: 'Folder', name: 'Folder', kind: 'directory' },
    { path: 'a.txt', name: 'a.txt', kind: 'file' }
  ];
  const merged = mergeRecordPage(first, [
    { path: 'b.txt', name: 'b.txt', kind: 'file' },
    { path: 'a.txt', name: 'a.txt', kind: 'file', size: 12 }
  ]);
  assert.deepEqual(merged.map((record) => record.path), ['Folder', 'a.txt', 'b.txt']);
  assert.equal(merged.find((record) => record.path === 'a.txt').size, 12);
});

test('infinite paging trigger responds near the loaded tail', () => {
  assert.equal(shouldLoadNextPage({ scrollTop: 700, clientHeight: 300, scrollHeight: 1100, threshold: 200 }), true);
  assert.equal(shouldLoadNextPage({ scrollTop: 100, clientHeight: 300, scrollHeight: 1100, threshold: 200 }), false);
});

test('file rows are virtualized and use list position metadata for assistive technology', () => {
  assert.match(sidepanelSource, /calculateVirtualWindow\(/);
  assert.match(sidepanelSource, /window\.startIndex; index < window\.endIndex/);
  assert.match(sidepanelSource, /aria-setsize="\$\{totalCount\}"/);
  assert.match(sidepanelSource, /aria-posinset="\$\{absoluteIndex \+ 1\}"/);
  assert.match(cssSource, /\.file-list:not\(\.grid-layout\) \.file-row \{ position: absolute/);
  assert.match(cssSource, /\.file-list\.grid-layout \.file-list-content \{ display: grid/);
});

test('file row and breadcrumb interactions use delegated container listeners', () => {
  assert.doesNotMatch(sidepanelSource, /function wireRows\(/);
  assert.match(sidepanelSource, /fileList\.addEventListener\('click', handleFileListClick\)/);
  assert.match(sidepanelSource, /fileList\.addEventListener\('change', handleFileListChange\)/);
  assert.match(sidepanelSource, /fileList\.addEventListener\('pointerover', handleFileListPointerOver\)/);
  assert.match(sidepanelSource, /fileList\.addEventListener\('dragstart', handleFileListDragStart\)/);
  assert.match(sidepanelSource, /\$\('#breadcrumbs'\)\.addEventListener\('click', handleBreadcrumbClick\)/);
  assert.doesNotMatch(sidepanelSource, /row\.addEventListener\(/);
});


test('side panel parses as an ES module so its controls can initialize', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '--check'], {
    input: sidepanelSource,
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('dragstart handler stays synchronous and uses the paged record cache', () => {
  const start = sidepanelSource.indexOf('function handleFileListDragStart(event) {');
  const end = sidepanelSource.indexOf('\n  function handleBreadcrumbClick', start);
  assert.ok(start >= 0 && end > start, 'dragstart handler should be present');
  const handler = sidepanelSource.slice(start, end);
  assert.doesNotMatch(handler, /\bawait\b/);
  assert.match(handler, /state\.recordMap\.get\(path\)/);
  assert.match(handler, /event\.preventDefault\(\)/);
});


test('directory paging stops after the final page and while another page is loading', () => {
  assert.equal(canLoadMoreDirectoryPage({ hasMore: true, loading: false, hasQuery: false, view: 'all' }), true);
  assert.equal(canLoadMoreDirectoryPage({ hasMore: false, loading: false, hasQuery: false, view: 'all' }), false);
  assert.equal(canLoadMoreDirectoryPage({ hasMore: true, loading: true, hasQuery: false, view: 'all' }), false);
  assert.equal(canLoadMoreDirectoryPage({ hasMore: true, loading: false, hasQuery: true, view: 'all' }), false);
  assert.equal(canLoadMoreDirectoryPage({ hasMore: true, loading: false, hasQuery: false, view: 'favorites' }), false);
});

test('virtual rendering has no paging side effects and scroll paging is frame-coalesced', () => {
  const renderStart = sidepanelSource.indexOf('function renderVirtualWindow(force = false) {');
  const renderEnd = sidepanelSource.indexOf('  function render() {', renderStart);
  assert.ok(renderStart >= 0 && renderEnd > renderStart, 'virtual renderer should be present');
  const renderer = sidepanelSource.slice(renderStart, renderEnd);
  assert.doesNotMatch(renderer, /loadMoreDirectoryPage\(/);
  assert.doesNotMatch(renderer, /loadMoreSearchResults\(/);

  const bindStart = sidepanelSource.indexOf('function bindEvents() {');
  const bindEnd = sidepanelSource.indexOf('  }', bindStart);
  const bindSection = sidepanelSource.slice(bindStart, bindStart + 5000);
  assert.match(bindSection, /fileListScrollFrame = requestAnimationFrame\(/);
  assert.match(bindSection, /renderVirtualWindow\(false\)/);
});

test('native pagination is guarded by hasMore before interpreting a null cursor as offset zero', () => {
  const start = sidepanelSource.indexOf('async function loadMoreDirectoryPage() {');
  const end = sidepanelSource.indexOf('  async function loadMoreSearchResults()', start);
  assert.ok(start >= 0 && end > start, 'directory paging function should be present');
  const handler = sidepanelSource.slice(start, end);
  assert.match(handler, /canLoadMoreDirectoryPage\(/);
  assert.ok(handler.indexOf('canLoadMoreDirectoryPage(') < handler.indexOf('if (state.nativeMode)'));
});
