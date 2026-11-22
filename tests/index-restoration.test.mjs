import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../sidepanel.js', import.meta.url), 'utf8');
const database = await readFile(new URL('../index-db.js', import.meta.url), 'utf8');
const indexer = await readFile(new URL('../indexer.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../sidepanel.html', import.meta.url), 'utf8');

function section(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing source section: ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

test('startup restores saved records before querying filesystem permission', () => {
  const indexRoot = section('  async function indexRoot(', '  async function refreshIndex()');
  const hydrate = indexRoot.indexOf('await getIndexRecords(rootId)');
  const permissionCheck = indexRoot.indexOf('rootHandle.queryPermission');
  assert.ok(hydrate >= 0 && permissionCheck > hydrate);
  assert.match(indexRoot, /loadDirectorySurface\(state\.currentPath\.join\('\/'\)/);
  assert.match(indexRoot, /Search previously discovered folders and files/);
});

test('reconnect requests permission from the saved handle in the button action path', () => {
  const permission = section('  async function requestRootPermissionFromGesture() {', '  async function reconnectSavedFolder()');
  const reconnect = section('  async function reconnectSavedFolder() {', '  function describeError(error)');
  assert.match(permission, /handle\.requestPermission\(\{ mode: 'readwrite' \}\)/);
  assert.match(reconnect, /requestRootPermissionFromGesture\(\)/);
  assert.match(reconnect, /await indexRoot\(\)/);
});

test('reconnect displays an immediate connecting state and prevents duplicate requests', () => {
  const reconnect = section('  async function reconnectSavedFolder() {', '  function describeError(error)');
  const visibleFeedback = reconnect.indexOf("setScan(true, `Connecting to ${handle.name}…`)");
  const permissionRequest = reconnect.indexOf('await requestRootPermissionFromGesture()');
  assert.ok(visibleFeedback >= 0 && permissionRequest > visibleFeedback);
  assert.match(reconnect, /state\.reconnecting/);
  assert.match(reconnect, /setReconnectBusy\(true\)/);
  assert.match(reconnect, /finally \{[\s\S]*setReconnectBusy\(false\)/);
});

test('database schema v3 persists per-directory metadata and indexes records by parent path', () => {
  assert.match(database, /DATABASE_VERSION = 3/);
  assert.match(database, /createIndex\('by-root-parent', \['rootId', 'parentPath'\]/);
  assert.match(database, /createObjectStore\('directoryMetadata', \{ keyPath: \['rootId', 'path'\] \}\)/);
  assert.match(database, /cursor\.update\(value\)/);
  assert.match(database, /export async function getDirectoryRecords/);
  assert.match(database, /export async function deleteDirectorySubtree/);
});

test('directory loader reads and persists only the requested directory surface', () => {
  const loader = section('  async function loadDirectorySurface(', '  async function resolveCurrentDirectory()');
  assert.match(loader, /getDirectoryRecords\(rootId, relativePath\)/);
  assert.match(loader, /getDirectoryMetadata\(rootId, relativePath\)/);
  assert.match(loader, /indexDirectorySurface\(handle, relativePath, cachedRecords/);
  assert.match(loader, /setDirectoryMetadata\(rootId, relativePath/);
  assert.doesNotMatch(loader, /reconcileDirectory|pending\.push/);
});

test('opening a folder discovers that folder after cached contents are displayed', () => {
  const navigate = section('  async function navigateToDirectory(', '  function folderSvg()');
  assert.match(navigate, /await resolveCurrentDirectory\(\)/);
  assert.match(navigate, /render\(\)/);
  assert.match(navigate, /await loadDirectorySurface\(state\.currentPath\.join\('\/'\)/);
});

test('manual Refresh forces only the currently open directory to be rescanned', () => {
  const refresh = section('  async function refreshIndex() {', '  async function getDirectoryHandleForPath(relativePath');
  assert.match(refresh, /state\.currentPath\.join\('\/'\)/);
  assert.match(refresh, /loadDirectorySurface\(directoryPath, \{ force: true/);
  assert.doesNotMatch(refresh, /indexRoot/);
});

test('search scope is described as previously discovered content', () => {
  assert.match(html, /Search previously discovered folders and files/);
  assert.match(html, /Search discovered files and folders/);
  assert.match(indexer, /traversed until the user opens them/);
});
