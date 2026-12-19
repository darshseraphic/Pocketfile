import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildWorkspaceWindowUrl,
  consumeWorkspaceLaunch,
  normalizeWorkspaceLaunch,
  workspaceLaunchStorageKey
} from '../workspace-mode.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    async get(key) { return { [key]: values.get(key) }; },
    async remove(key) { values.delete(key); },
    values
  };
}

test('workspace launch state sanitizes path, provider, view, grid, and search text', () => {
  const normalized = normalizeWorkspaceLaunch({
    provider: 'browser',
    path: ['Projects', '..', 'PocketFiles', 'D:/bad', 'src'],
    view: 'favorites',
    grid: true,
    query: 'icons & assets'
  }, 42);
  assert.deepEqual(normalized, {
    provider: 'browser',
    path: ['Projects', 'PocketFiles', 'src'],
    view: 'favorites',
    grid: true,
    query: 'icons & assets',
    sourceWindowId: 42
  });
});

test('workspace launch keeps Windows on the connected-folder view and preserves browser Recent/Favorites', () => {
  const windows = normalizeWorkspaceLaunch({ provider: 'windows', view: 'favorites' });
  const browser = normalizeWorkspaceLaunch({ provider: 'browser', view: 'recent' });
  assert.equal(windows.provider, 'windows');
  assert.equal(windows.view, 'all');
  assert.equal(browser.provider, 'browser');
  assert.equal(browser.view, 'recent');
});

test('workspace URL contains only an opaque one-time launch token, not file paths or search text', () => {
  const url = buildWorkspaceWindowUrl('chrome-extension://abcdefghijklmnop/sidepanel.html', '12345678-abcd-1234-abcd-1234567890ab', 17);
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('pfDisplay'), 'workspace');
  assert.equal(parsed.searchParams.get('pfLaunchId'), '12345678-abcd-1234-abcd-1234567890ab');
  assert.equal(parsed.searchParams.get('pfSourceWindowId'), '17');
  assert.equal(parsed.searchParams.has('pfPath'), false);
  assert.equal(parsed.searchParams.has('pfQuery'), false);
  assert.equal(parsed.searchParams.has('Projects'), false);
});

test('workspace launch payload is consumed once from extension session storage', async () => {
  const key = workspaceLaunchStorageKey('12345678-abcd-1234-abcd-1234567890ab');
  const storage = memoryStorage({
    [key]: { provider: 'windows', path: ['Projects', 'PocketFiles'], query: 'manifest.json', view: 'favorites', grid: true }
  });
  const launch = await consumeWorkspaceLaunch(
    '?pfDisplay=workspace&pfLaunchId=12345678-abcd-1234-abcd-1234567890ab&pfSourceWindowId=17',
    storage
  );
  assert.deepEqual(launch, {
    provider: 'windows',
    path: ['Projects', 'PocketFiles'],
    view: 'all',
    grid: true,
    query: 'manifest.json',
    sourceWindowId: 17
  });
  assert.equal(storage.values.has(key), false);
});

test('invalid or missing workspace state falls back safely to the Windows root', async () => {
  const launch = await consumeWorkspaceLaunch('?pfDisplay=workspace&pfLaunchId=invalid', memoryStorage());
  assert.deepEqual(launch, {
    provider: 'windows', path: [], view: 'all', grid: false, query: '', sourceWindowId: null
  });
});

test('workspace launch key rejects arbitrary storage identifiers', () => {
  assert.throws(() => workspaceLaunchStorageKey('../../prefs'), TypeError);
});

test('workspace top bar aligns compact search, display controls, theme, and future settings', async () => {
  const html = await read('sidepanel.html');
  const start = html.indexOf('<div class="top-actions">');
  const end = html.indexOf('</header>', start);
  const topActions = html.slice(start, end);
  assert.ok(topActions.indexOf('id="workspace-search-slot"') >= 0);
  assert.ok(topActions.indexOf('id="workspace-toggle"') > topActions.indexOf('id="workspace-search-slot"'));
  assert.ok(topActions.indexOf('id="workspace-settings-button"') > topActions.indexOf('id="workspace-toggle"'));
  assert.ok(topActions.indexOf('id="theme-toggle"') > topActions.indexOf('id="workspace-settings-button"'));
  assert.match(topActions, /id="workspace-settings-button"[\s\S]*?disabled hidden/);
});

test('workspace search options move into the command bar and sidebar matches the main surface', async () => {
  const panel = await read('sidepanel.js');
  const css = await read('sidepanel.css');
  assert.match(panel, /\$\('#workspace-search-slot'\)\.append\(searchSection\)/);
  assert.match(panel, /\$\('.workspace-command-end'\)\.prepend\(searchMetaControls\)/);
  assert.match(css, /workspace-search-slot \.search-box[^}]*height: 29px/);
  assert.match(css, /workspace-sidebar \{[^}]*background: var\(--surface\)/);
});

test('fullscreen folder navigation uses the monochrome workspace folder icon without changing the compact side panel icon', async () => {
  const panel = await read('sidepanel.js');
  const css = await read('sidepanel.css');
  const start = panel.indexOf('  function renderFolderTreeNode(');
  const end = panel.indexOf('  function renderFolderTree()', start);
  const renderer = panel.slice(start, end);

  assert.ok(start >= 0 && end > start, 'folder tree renderer should exist');
  assert.match(renderer, /workspaceFolderIconSvg\('list'\)/);
  assert.match(renderer, /workspace-folder-tree-icon/);
  assert.match(renderer, /: folderSvg\(\)/);
  assert.match(css, /folder-tree-icon\.workspace-folder-tree-icon[\s\S]*?color: var\(--ink\)/);
  assert.match(css, /folder-tree-icon \.workspace-list-folder-icon[\s\S]*?width: 20px[\s\S]*?height: 18px/);
});

test('full-screen workspace closes the source side panel and can return to it', async () => {
  const panel = await read('sidepanel.js');
  const manifest = JSON.parse(await read('manifest.json'));
  assert.match(panel, /chrome\.windows\.create\([\s\S]*?type: 'popup',[\s\S]*?state: 'fullscreen'/);
  assert.match(panel, /chrome\.sidePanel\.close\(\{ windowId: sourceWindow\.id \}\)/);
  assert.match(panel, /chrome\.sidePanel\.open\(\{ windowId: sourceWindowId \}\)/);
  assert.match(panel, /chrome\.windows\.remove\(currentWindow\.id\)/);
  assert.match(panel, /chrome\.storage\.session\.set/);
  assert.match(panel, /consumeWorkspaceLaunch\(window\.location\.search, chrome\.storage\.session\)/);
  assert.equal(manifest.minimum_chrome_version, '141');
});

test('workspace mode has a desktop navigation layout and preserves a compact side panel', async () => {
  const css = await read('sidepanel.css');
  const displayMode = await read('display-mode.js');
  const html = await read('sidepanel.html');
  assert.match(displayMode, /pfDisplay.*workspace/);
  assert.match(css, /data-display-mode="workspace"/);
  assert.match(css, /grid-template-areas:[\s\S]*"intro intro"[\s\S]*"nav search"[\s\S]*"nav browser"/);
  assert.match(css, /@media \(max-width: 560px\)/);
  assert.match(html, /class="workspace-nav-label">Library/);
});


test('workspace Refresh reloads the live folder, rebuilds the folder tree, and reruns an active query', async () => {
  const panel = await read('sidepanel.js');
  const start = panel.indexOf('  async function refreshIndex() {');
  const end = panel.indexOf('\n  async function resolveCurrentDirectory', start);
  const refresh = panel.slice(start, end);
  assert.ok(start >= 0 && end > start, 'refreshIndex implementation should exist');
  assert.match(refresh, /loadCurrentDirectoryPage\(\{ reset: true, quiet: true \}\)/);
  assert.match(refresh, /resetFolderTree\(\)/);
  assert.match(refresh, /syncFolderTreeToCurrentPath\(\)/);
  assert.match(refresh, /if \(query\) queueSearch\(query\)/);
  assert.match(refresh, /loadDirectorySurface\(\{ force: true \}\)/);
});
