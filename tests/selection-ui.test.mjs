import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { summarizeVisibleSelection, togglePathSelection, updateVisibleSelection } from '../selection-utils.js';

const sidepanelSource = await readFile(new URL('../sidepanel.js', import.meta.url), 'utf8');
const htmlSource = await readFile(new URL('../sidepanel.html', import.meta.url), 'utf8');
const cssSource = await readFile(new URL('../sidepanel.css', import.meta.url), 'utf8');

const visible = [
  { path: 'current/alpha.txt', kind: 'file' },
  { path: 'current/Folder', kind: 'directory' },
  { path: 'current/beta.pdf', kind: 'file' }
];

test('visible selection summary supports unchecked, indeterminate, and checked states', () => {
  assert.deepEqual(summarizeVisibleSelection(visible, new Set()), {
    total: 3, selected: 0, checked: false, indeterminate: false
  });
  assert.deepEqual(summarizeVisibleSelection(visible, new Set(['current/Folder'])), {
    total: 3, selected: 1, checked: false, indeterminate: true
  });
  assert.deepEqual(summarizeVisibleSelection(visible, new Set(visible.map((item) => item.path))), {
    total: 3, selected: 3, checked: true, indeterminate: false
  });
  assert.deepEqual(summarizeVisibleSelection([], new Set()), {
    total: 0, selected: 0, checked: false, indeterminate: false
  });
});

test('master selection adds or removes only visible items and preserves other selections', () => {
  const outsideSelection = new Set(['elsewhere/keep.txt']);
  const allVisible = updateVisibleSelection(outsideSelection, visible, true);
  assert.deepEqual([...allVisible].sort(), [
    'current/Folder', 'current/alpha.txt', 'current/beta.pdf', 'elsewhere/keep.txt'
  ]);
  const clearedVisible = updateVisibleSelection(allVisible, visible, false);
  assert.deepEqual([...clearedVisible], ['elsewhere/keep.txt']);
});

test('individual selection toggles a file or folder path immutably', () => {
  const initial = new Set(['current/alpha.txt']);
  const withFolder = togglePathSelection(initial, 'current/Folder');
  assert.deepEqual([...withFolder].sort(), ['current/Folder', 'current/alpha.txt']);
  const withoutFile = togglePathSelection(withFolder, 'current/alpha.txt');
  assert.deepEqual([...withoutFile], ['current/Folder']);
  assert.deepEqual([...initial], ['current/alpha.txt']);
});

test('search scope is a single button that cycles between Discover and Entire folder', () => {
  assert.match(htmlSource, /id="scope-toggle-button"[^>]*>Discover<\/button>/);
  assert.doesNotMatch(htmlSource, /data-search-scope=/);
  assert.doesNotMatch(htmlSource, /<select[^>]*id="search-scope"/);
  assert.match(sidepanelSource, /function toggleSearchScope\(\) \{\s*changeSearchScope\(state\.searchScope === 'discovered' \? 'entire' : 'discovered'\);/);
  assert.match(sidepanelSource, /button\.textContent = currentLabel/);
  assert.match(sidepanelSource, /\$\('#scope-toggle-button'\)\.addEventListener\('click', toggleSearchScope\)/);
  assert.match(cssSource, /\.scope-button:hover/);
});

test('selection toolbar exposes a master checkbox beside the selected count', () => {
  assert.match(htmlSource, /id="select-visible-checkbox" class="file-select" type="checkbox"/);
  assert.match(htmlSource, /id="selection-count"/);
  assert.match(sidepanelSource, /summarizeVisibleSelection\(records, state\.selected\)/);
  assert.match(sidepanelSource, /getIndexPathsForDirectory\(state\.rootId, state\.currentPath\.join\('\/'\)\)/);
  assert.match(sidepanelSource, /if \(checked\) for \(const path of paths\) state\.selected\.add\(path\)/);
  assert.match(sidepanelSource, /state\.selected = updateVisibleSelection\(state\.selected, state\.visibleRecords, checked\)/);
  assert.match(sidepanelSource, /\$\('#select-visible-checkbox'\)\.addEventListener\('change', handleSelectVisibleChange\)/);
});

test('selection toolbar collapses smoothly when selection clears', () => {
  assert.match(htmlSource, /id="selection-toolbar" class="selection-toolbar" aria-hidden="true" inert/);
  assert.match(sidepanelSource, /selectionToolbar\.classList\.toggle\('is-visible', selectionActive\)/);
  assert.match(sidepanelSource, /selectionToolbar\.inert = !selectionActive/);
  assert.match(cssSource, /\.selection-toolbar\s*\{[^}]*max-height:\s*0[^}]*opacity:\s*0/s);
  assert.match(cssSource, /\.selection-toolbar\.is-visible\s*\{[^}]*min-height:\s*62px[^}]*max-height:\s*76px[^}]*opacity:\s*1/s);
  assert.match(cssSource, /transition:\s*max-height 240ms ease/);
  assert.match(cssSource, /flex-direction:\s*column/);
  assert.match(cssSource, /\.selection-actions[^}]*overflow-x:\s*auto/s);
});

test('row clicks select or deselect while selection is active and otherwise open or preview', () => {
  assert.match(sidepanelSource, /if \(state\.selected\.size > 0\) \{\s*state\.selected = togglePathSelection\(state\.selected, path\);\s*render\(\);\s*\} else if \(record\.kind === 'directory'\)/);
  assert.match(sidepanelSource, /await previewRecord\(record\)/);
  assert.match(sidepanelSource, /draggable="\$\{!isFolder && !selectionActive\}"/);
});
