import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../sidepanel.js', import.meta.url), 'utf8');

function section(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing source section: ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

test('startup restores the saved handle without prompting for permission', () => {
  const restore = section('  async function restoreFolder() {', '\n  async function requestRootPermissionFromGesture()');
  assert.match(restore, /state\.root = handle/);
  assert.match(restore, /await indexRoot\(\)/);
  assert.doesNotMatch(restore, /ensurePermission\([^\n]*true/);
  assert.doesNotMatch(restore, /requestPermission/);
});

test('indexRoot hydrates persisted records before querying filesystem permission', () => {
  const indexRoot = section('  async function indexRoot() {', '\n  async function refreshIndex()');
  const hydrate = indexRoot.indexOf('await getIndexRecords(rootId)');
  const visible = indexRoot.indexOf('rebuildRecordMap(cachedRecords');
  const permissionCheck = indexRoot.indexOf('rootHandle.queryPermission');
  assert.ok(hydrate >= 0 && visible > hydrate && permissionCheck > visible,
    'cached records must be loaded and made visible before permission is queried');
  assert.match(indexRoot, /setFolderActionLabel\('Reconnect folder'\)/);
  assert.match(indexRoot, /Reconnect to check for changes/);
});

test('reconnect requests permission from the saved handle in the button action path', () => {
  const permission = section('  async function requestRootPermissionFromGesture() {', '\n  async function reconnectSavedFolder()');
  const reconnect = section('  async function reconnectSavedFolder() {', '\n  function describeError(error)');
  assert.match(permission, /handle\.requestPermission\(\{ mode: 'readwrite' \}\)/);
  assert.match(reconnect, /requestRootPermissionFromGesture\(\)/);
  assert.match(reconnect, /await indexRoot\(\)/);
});


test('users can choose a different folder while a saved folder needs permission', async () => {
  const html = await readFile(new URL('../sidepanel.html', import.meta.url), 'utf8');
  assert.match(html, /id="choose-folder-button"/);
  assert.match(source, /chooseButton\.hidden = label !== 'Reconnect folder'/);
  assert.match(source, /\$\('#choose-folder-button'\)\?\.addEventListener\('click', connectFolder\)/);
});

test('reconnect displays an immediate connecting state and prevents duplicate requests', () => {
  const reconnect = section('  async function reconnectSavedFolder() {', '\n  function describeError(error)');
  const visibleFeedback = reconnect.indexOf("setScan(true, `Connecting to ${handle.name}…`)");
  const permissionRequest = reconnect.indexOf('await requestRootPermissionFromGesture()');
  assert.ok(visibleFeedback >= 0 && permissionRequest > visibleFeedback,
    'the Connecting status must be shown before waiting for the permission request');
  assert.match(reconnect, /state\.reconnecting/);
  assert.match(reconnect, /setReconnectBusy\(true\)/);
  assert.match(reconnect, /finally \{[\s\S]*setReconnectBusy\(false\)/);
  assert.match(reconnect, /setScan\(false\)/);
});

test('connection progress is exposed as an accessible live status', async () => {
  const html = await readFile(new URL('../sidepanel.html', import.meta.url), 'utf8');
  assert.match(html, /id="scan-status"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /id="scan-status-text">Indexing folder…/);
});
