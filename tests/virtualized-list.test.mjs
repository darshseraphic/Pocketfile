import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildDirectoryChildrenIndex, calculateVirtualWindow } from '../list-utils.js';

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

test('side panel uses the parent index and does not filter the full catalogue for folder navigation', () => {
  assert.match(sidepanelSource, /buildDirectoryChildrenIndex\(state\.records\)/);
  assert.match(sidepanelSource, /state\.directoryChildren\.get\(currentKey\) \|\| \[\]/);
  assert.doesNotMatch(sidepanelSource, /state\.records\.filter\(\(record\) => parentPath\(record\.path\) === currentKey\)/);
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
