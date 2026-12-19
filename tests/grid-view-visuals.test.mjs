import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('grid view uses Explorer-reference large artwork for folders, archives, and files', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /function gridFolderIconSvg\(index\)/);
  assert.match(script, /function gridArchiveIconSvg\(ext, index\)/);
  assert.match(script, /function gridFileIconSvg\(ext\)/);
  assert.match(script, /GRID_ARCHIVE_EXTENSIONS/);
  assert.match(script, /grid-folder-icon/);
  assert.match(script, /grid-archive-icon/);
  assert.match(script, /grid-file-icon/);
  assert.match(script, /function gridIconSvg\(record, absoluteIndex\)/);
});

test('grid cards are rendered from real provider records and retain existing item actions', async () => {
  const script = await read('sidepanel.js');
  const branch = script.slice(script.indexOf('    if (grid) {', script.indexOf('function renderRecord')), script.indexOf('    if (isWorkspaceWindow && !grid)', script.indexOf('function renderRecord')));
  assert.match(branch, /record\.path/);
  assert.match(branch, /record\.name/);
  assert.match(branch, /class=\"file-select grid-card-select/);
  assert.match(branch, /class=\"file-open grid-card-open/);
  assert.match(branch, /favorite-button/);
  assert.match(branch, /download-one/);
  assert.doesNotMatch(script, /const studioFolderNames\s*=/);
  assert.doesNotMatch(script, /const FS\s*=\s*\{/);
});

test('grid card styling is scoped to grid mode and does not replace Details/list styles', async () => {
  const css = await read('sidepanel.css');
  const script = await read('sidepanel.js');
  assert.match(css, /\.file-list\.grid-layout \.file-row\.grid-card/);
  assert.match(css, /\.grid-card-selected|\.file-row\.grid-card\.selected/);
  assert.match(script, /if \(isWorkspaceWindow && !grid\)/);
  assert.match(script, /details-list-mode/);
  assert.match(script, /calculateVirtualWindow/);
});

test('folder and archive SVG gradient identifiers are unique per virtual row', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /pf-folder-back-\$\{suffix\}/);
  assert.match(script, /pf-folder-front-\$\{suffix\}/);
  assert.match(script, /pf-archive-gradient-\$\{suffix\}/);
});

test('workspace grid and list icons are monochrome while the browser side panel keeps its existing icons', async () => {
  const script = await read('sidepanel.js');
  const css = await read('sidepanel.css');
  const gridBranch = script.slice(
    script.indexOf('  function gridIconSvg('),
    script.indexOf('  function renderBreadcrumbs(', script.indexOf('  function gridIconSvg('))
  );
  assert.match(script, /function workspaceFolderIconSvg\(size = 'grid'\)/);
  assert.match(script, /function workspaceArchiveIconSvg\(ext = 'zip', size = 'grid'\)/);
  assert.match(script, /function workspaceFileIconSvg\(ext, size = 'grid'\)/);
  assert.match(gridBranch, /if \(isWorkspaceWindow\)/);
  assert.match(gridBranch, /gridFolderIconSvg\(absoluteIndex\)/);
  assert.match(gridBranch, /gridArchiveIconSvg\(ext, absoluteIndex\)/);
  assert.match(script, /workspaceListIconSvg\(record\)/);
  assert.match(css, /:root\[data-display-mode="workspace"\] \.workspace-mono-icon/);
  assert.match(css, /color: var\(--ink\)/);
  assert.match(css, /filter: none/);
});

