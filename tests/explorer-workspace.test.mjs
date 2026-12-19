import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('full-screen workspace includes a dedicated folder tree beneath the library views', async () => {
  const html = await read('sidepanel.html');
  assert.match(html, /id="folder-tree-section"/);
  assert.match(html, /id="folder-tree"[^>]*role="tree"/);
  assert.match(html, /class="workspace-nav-label">Library/);
});

test('folder tree loads only immediate directory children from the active provider', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /async function loadFolderTreeChildren\(path, \{ append = false/);
  assert.match(script, /fileProviders\.windows\.listDirectory\(state\.rootId, path,[\s\S]*?limit: 250/);
  assert.match(script, /page\.records\.filter\(\(record\) => record\.kind === 'directory' && !record\.isReparsePoint\)/);
  assert.match(script, /for await \(const \[name, handle\] of directory\.entries\(\)\)/);
  assert.match(script, /data-tree-more/);
  assert.match(script, /closeDirectoryCursor\(node\.cursor\)/);
});

test('folder tree selection navigates the main file pane through provider directory loading', async () => {
  const script = await read('sidepanel.js');
  assert.match(script, /async function navigateToFolderTreePath\(path\)/);
  assert.match(script, /await loadCurrentDirectoryPage\(\{ reset: true, quiet: true \}\)/);
  assert.match(script, /await resolveCurrentDirectory\(\);[\s\S]*?await loadDirectorySurface\(\{ force: true \}\)/);
  assert.match(script, /data-tree-select/);
  assert.match(script, /syncFolderTreeToCurrentPath/);
});

test('workspace Details view provides Name, Date modified, Type, and Size columns', async () => {
  const html = await read('sidepanel.html');
  const script = await read('sidepanel.js');
  assert.match(html, /details-column-name[^>]*data-workspace-sort="name"[^>]*>Name/);
  assert.match(html, /data-workspace-sort="date"[^>]*>Date modified/);
  assert.match(html, /details-column-type[^>]*data-workspace-sort="type"[^>]*>Type/);
  assert.match(html, /details-column-size[^>]*data-workspace-sort="size"[^>]*>Size/);
  assert.match(script, /formatDateTime\(record\.modified\)/);
  assert.match(script, /formatSize\(record\.size\)/);
  assert.match(script, /const typeText = isFolder \? 'File folder'/);
  assert.match(script, /const sizeText = isFolder \? ''/);
});

test('Details view is workspace-only and the full-screen workspace defaults to list presentation', async () => {
  const script = await read('sidepanel.js');
  const css = await read('sidepanel.css');
  assert.match(script, /const detailsMode = isWorkspaceWindow && !state\.grid/);
  assert.match(script, /grid: false/);
  assert.match(css, /:root\[data-display-mode="workspace"\] \.details-header/);
  assert.match(css, /file-list\.details-list-mode/);
  assert.match(css, /folder-tree-section:not\(\[hidden\]\)/);
});

test('folder tree and Details view do not alter the compact side-panel presentation', async () => {
  const css = await read('sidepanel.css');
  const script = await read('sidepanel.js');
  assert.match(css, /\.folder-tree-section \{ display: none; \}/);
  assert.match(css, /:root\[data-display-mode="workspace"\] \.folder-tree-section/);
  assert.match(script, /isWorkspaceWindow && Boolean\(state\.root\)/);
  assert.match(script, /isWorkspaceWindow && !state\.grid/);
});
