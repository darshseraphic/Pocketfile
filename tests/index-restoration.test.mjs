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
  const indexRoot = section('  async function indexRoot({ force = false } = {}) {', '\n  async function refreshIndex()');
  const hydrate = indexRoot.indexOf('await getIndexRecords(rootId)');
  const visible = indexRoot.indexOf('rebuildRecordMap(cachedRecords');
  const permissionCheck = indexRoot.indexOf('rootHandle.queryPermission');
  assert.ok(hydrate >= 0 && visible > hydrate && permissionCheck > visible,
    'cached records must be loaded and made visible before permission is queried');
  assert.match(indexRoot, /setFolderActionLabel\('Reconnect folder'\)/);
  assert.match(indexRoot, /Reconnect to discover more/);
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
  assert.match(html, /id="scan-status-text">Discovering folder…/);
});


test('normal browsing scans only one directory surface and caches it for five minutes', () => {
  const surface = section('  async function loadDirectorySurface(', '\n  async function hydrateVisibleMetadata(');
  assert.match(source, /DIRECTORY_SCAN_MAX_AGE_MS/);
  assert.match(source, /indexDirectorySurface/);
  assert.match(surface, /directoryScannedAt/);
  assert.match(surface, /Date\.now\(\) - scannedAt < DIRECTORY_SCAN_MAX_AGE_MS/);
});

test('manual Refresh forces a rescan of the current directory surface', () => {
  const refresh = section('  async function refreshIndex() {', '\n  async function resolveCurrentDirectory(');
  assert.match(refresh, /loadDirectorySurface\(\{ force: true \}\)/);
});

test('Entire folder search traverses nested directories only after explicit selection', async () => {
  const html = await readFile(new URL('../sidepanel.html', import.meta.url), 'utf8');
  const search = section('  function queueSearch(query) {', '\n  function clearDragFileCache()');
  assert.match(html, /id="scope-toggle-button"/);
  assert.match(source, /function toggleSearchScope\(\)/);
  assert.match(source, /state\.searchScope === 'discovered' \? 'entire' : 'discovered'/);
  assert.match(search, /scope === 'entire'/);
  assert.match(search, /discoverEntireFolder\(\)/);
  assert.match(source, /visitedDirectories/);
});

test('entire-folder traversal can be cancelled and preserves successful surfaces', async () => {
  const html = await readFile(new URL('../sidepanel.html', import.meta.url), 'utf8');
  const scan = section('  async function discoverEntireFolder() {', '\n  async function indexRoot(');
  assert.match(html, /id="cancel-scan-button"/);
  assert.match(source, /cancelEntireFolderScan\(\)/);
  assert.match(scan, /state\.fullFolderScanCancelled/);
  assert.match(scan, /Partial scan saved/);
  assert.match(scan, /entireFolderScannedAt: Date\.now\(\)/);
});

test('visible metadata hydration is lazy and bounded', () => {
  const hydrate = section('  async function hydrateVisibleMetadata(', '\n  async function discoverEntireFolder(');
  assert.match(source, /metadataNeedsHydration/);
  assert.match(hydrate, /VISIBLE_METADATA_HYDRATION_LIMIT/);
  assert.match(hydrate, /FILE_METADATA_CONCURRENCY/);
  assert.match(hydrate, /prefetchDragFile\(record\)/);
  assert.match(hydrate, /putIndexRecords/);
});

test('search worker indexing is lazy and starts from the current catalogue on first search', () => {
  const indexRoot = section('  async function indexRoot(', '\n  async function refreshIndex()');
  const queueSearch = section('  function queueSearch(query) {', '\n  function clearDragFileCache()');
  const resetSearch = section('  function resetSearchIndex(', '\n  function updateSearchIndex(');
  assert.doesNotMatch(indexRoot, /ensureSearchWorker|type: 'index'/);
  assert.match(resetSearch, /if \(!state\.searchWorker\) return/);
  assert.match(queueSearch, /if \(!state\.searchWorkerIndexed\)/);
  assert.match(queueSearch, /type: 'index', records: state\.records\.map\(workerRecord\)/);
});

test('catalogue records do not retain File objects and drag preparation uses a bounded cache', async () => {
  const indexer = await readFile(new URL('../indexer.js', import.meta.url), 'utf8');
  const dragCache = section('  function clearDragFileCache() {', '\n  async function indexRoot(');
  assert.doesNotMatch(indexer, /file,\s*$/m);
  assert.match(source, /MAX_DRAG_FILE_CACHE = 8/);
  assert.match(dragCache, /record\.handle\.getFile\(\)/);
  assert.match(dragCache, /state\.dragFileCache\.size > MAX_DRAG_FILE_CACHE/);
});


test('opening a folder uses its selected directory handle and retries with a fresh root lookup', () => {
  const openFolder = section('  async function openDirectoryRecord(record) {', '\n  function folderSvg()');
  const clickHandler = section('  async function handleFileListClick(event) {', '\n  function handleFileListPointerOver(');
  assert.match(openFolder, /state\.current = record\.handle/);
  assert.match(openFolder, /await loadDirectorySurface\(\)/);
  assert.match(openFolder, /resolveCurrentDirectory\(\{ useCachedHandles: false \}\)/);
  assert.match(openFolder, /loadDirectorySurface\(\{ force: true \}\)/);
  assert.match(clickHandler, /await openDirectoryRecord\(record\)/);
});
