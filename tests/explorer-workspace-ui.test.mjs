import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('full-screen workspace provides Explorer-style tabs, navigation, toolbar, and preview pane', async () => {
  const html = await read('sidepanel.html');
  for (const id of [
    'workspace-tabbar', 'workspace-tab-list', 'workspace-new-tab',
    'workspace-navigation', 'workspace-back', 'workspace-forward',
    'workspace-address-slot', 'workspace-search-slot', 'workspace-commandbar',
    'workspace-sidebar', 'workspace-content', 'workspace-preview-pane',
    'workspace-preview-toggle', 'workspace-preview-content'
  ]) assert.match(html, new RegExp(`id="${id}"`));
});

test('workspace layout reuses the application file browser and does not create a demo filesystem', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /function setupWorkspaceLayout\(\)/);
  assert.match(script, /workspace-content'\)\.append\(browserCard\)/);
  assert.match(script, /workspace-sidebar'\)\.append\(viewTabs\)/);
  assert.match(script, /workspace-search-slot'\)\.append\(searchSection\)/);
  assert.doesNotMatch(script, /const studioFolderNames\s*=/);
  assert.doesNotMatch(script, /const FS\s*=\s*\{/);
});

test('workspace tabs retain independent paths, queries, views, layout, and navigation history', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /function makeWorkspaceTab\(snapshot = \{\}\)/);
  assert.match(script, /history: \[\{ path: \[\.\.\.path\], view \}\]/);
  assert.match(script, /async function createWorkspaceTab\(\)/);
  assert.match(script, /async function activateWorkspaceTab\(id\)/);
  assert.match(script, /async function closeWorkspaceTab\(id\)/);
  assert.match(script, /async function moveWorkspaceHistory\(delta\)/);
  assert.match(script, /tab\.query = \$\('#search-input'\)\.value/);
  assert.match(script, /tab\.grid = state\.grid/);
});

test('workspace Back, Forward, Up, and Refresh controls use real navigation operations', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /workspace-back'\)\.addEventListener\('click', \(\) => void moveWorkspaceHistory\(-1\)/);
  assert.match(script, /workspace-forward'\)\.addEventListener\('click', \(\) => void moveWorkspaceHistory\(1\)/);
  assert.match(script, /async function restoreWorkspaceTab\(tab\)/);
  assert.match(script, /fileProviders\.windows\.listDirectory\(rootId, path/);
  assert.match(script, /await resolveCurrentDirectory\(\)/);
});

test('left navigation tree continues to use actual provider directory entries only', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /fileProviders\.windows\.listDirectory\(state\.rootId, path/);
  assert.match(script, /page\.records\.filter\(\(record\) => record\.kind === 'directory' && !record\.isReparsePoint\)/);
  assert.match(script, /for await \(const \[name, handle\] of directory\.entries\(\)\)/);
  assert.match(script, /Only folders from your connected location appear here/);
});

test('workspace Preview pane clones the live preview produced by the provider-backed reader', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /async function previewRecord\(record\)/);
  assert.match(script, /fileProviders\.windows\.readFile\(state\.rootId, record\.path/);
  assert.match(script, /const source = \$\('#preview-content'\)/);
  assert.match(script, /target\.append\(child\.cloneNode\(true\)\)/);
  assert.match(script, /if \(isWorkspaceWindow && state\.workspacePreviewOpen\) updateWorkspacePreviewPane\(\)/);
});

test('workspace Details view continues to render provider metadata in all library views', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /const detailsMode = isWorkspaceWindow && !state\.grid/);
  assert.match(script, /if \(isWorkspaceWindow && !grid\)/);
  assert.match(script, /formatDateTime\(record\.modified\)/);
  assert.match(script, /const sizeText = isFolder \? ''/);
});

test('workspace shortcuts are scoped to the full-screen workspace', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /isWorkspaceWindow && !isEditable && !dialogOpen && \(event\.ctrlKey \|\| event\.metaKey\) && key === 't'/);
  assert.match(script, /isWorkspaceWindow && !isEditable && !dialogOpen && event\.altKey && key === 'arrowleft'/);
  assert.match(script, /isWorkspaceWindow && !isEditable && !dialogOpen && event\.altKey && key === 'arrowright'/);
});


test('workspace uses the existing Up control rather than a duplicate inactive button', async () => {
  const html = await read('sidepanel.html');
  const script = await read('sidepanel.js');
  assert.doesNotMatch(html, /id="workspace-up"/);
  assert.match(script, /append\(\$\('#up-button'\), \$\('#refresh-button'\)\)/);
  assert.match(script, /\$\('#up-button'\)\.addEventListener\('click'/);
});

test('workspace clears a previous tab preview when the active location changes', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /function clearWorkspacePreview\(\)/);
  assert.match(script, /if \(key !== tab\.locationKey\) \{\s*clearWorkspacePreview\(\);/);
  assert.match(script, /URL\.revokeObjectURL\(state\.previewUrl\)/);
});

test('workspace preserves browser special views while Windows mode stays on the connected folder', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /state\.view = state\.nativeMode \? 'all' : tab\.view/);
  assert.match(script, /if \(!state\.nativeMode && \(state\.view === 'recent' \|\| state\.view === 'favorites'\)\)/);
});


test('workspace Details headers sort loaded provider records with direction toggles', async () => {
  const html = await read('sidepanel.html');
  const script = await read('sidepanel.js');
  for (const key of ['name', 'date', 'type', 'size']) {
    assert.match(html, new RegExp(`data-workspace-sort=\"${key}\"`));
  }
  assert.match(script, /function sortVisibleRecords\(records\)/);
  assert.match(script, /state\.sortBy === 'date'\) comparison = \(Number\(left\.modified\) \|\| 0\) - \(Number\(right\.modified\) \|\| 0\)/);
  assert.match(script, /state\.sortDir = state\.sortDir === 'asc' \? 'desc' : 'asc'/);
  assert.match(script, /updateWorkspaceSortHeaders\(\)/);
});

test('workspace opens its Preview pane without leaving the modal preview covering it', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /if \(state\.workspacePreviewOpen\) \{\s*const previewDialog = \$\('#preview-dialog'\);\s*if \(previewDialog\?\.open\) previewDialog\.close\(\);/);
});
