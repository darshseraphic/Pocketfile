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

test('workspace launch always uses the All files view for the Windows provider', () => {
  const normalized = normalizeWorkspaceLaunch({ provider: 'windows', view: 'favorites' });
  assert.equal(normalized.provider, 'windows');
  assert.equal(normalized.view, 'all');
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

test('side panel exposes the full-screen control beside the theme button', async () => {
  const html = await read('sidepanel.html');
  const topActions = html.slice(html.indexOf('<div class="top-actions">'), html.indexOf('</div>', html.indexOf('<div class="top-actions">')));
  assert.ok(topActions.indexOf('id="workspace-toggle"') >= 0);
  assert.ok(topActions.indexOf('id="theme-toggle"') > topActions.indexOf('id="workspace-toggle"'));
});

test('full-screen workspace opens a fullscreen popup and can return to the source side panel', async () => {
  const panel = await read('sidepanel.js');
  assert.match(panel, /chrome\.windows\.create\([\s\S]*?type: 'popup',[\s\S]*?state: 'fullscreen'/);
  assert.match(panel, /chrome\.sidePanel\.open\(\{ windowId: sourceWindowId \}\)/);
  assert.match(panel, /chrome\.windows\.remove\(currentWindow\.id\)/);
  assert.match(panel, /chrome\.storage\.session\.set/);
  assert.match(panel, /consumeWorkspaceLaunch\(window\.location\.search, chrome\.storage\.session\)/);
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
