import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const panel = await readFile(new URL('../sidepanel.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../sidepanel.html', import.meta.url), 'utf8');
const db = await readFile(new URL('../index-db.js', import.meta.url), 'utf8');
const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const hostOperations = await readFile(new URL('../native-host/windows/NativeOperations.cs', import.meta.url), 'utf8');
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');

function section(startMarker, endMarker) {
  const start = panel.indexOf(startMarker);
  assert.notEqual(start, -1, `missing source section: ${startMarker}`);
  const end = panel.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return panel.slice(start, end);
}

test('browser indexing modules are dynamically imported rather than statically loaded by the side panel', () => {
  assert.doesNotMatch(panel, /^import[\s\S]*from ['"]\.\/index-db\.js['"]/m);
  assert.doesNotMatch(panel, /^import[\s\S]*from ['"]\.\/indexer\.js['"]/m);
  assert.match(panel, /import\('\.\/index-db\.js'\)/);
  assert.match(panel, /import\('\.\/indexer\.js'\)/);
  assert.match(panel, /function loadIndexDbModule\(\)/);
  assert.match(panel, /function loadIndexerModule\(\)/);
});

test('native-first startup does not restore the browser handle when Windows host is available', () => {
  const init = section('  async function init() {', '\n  init().catch');
  assert.match(init, /nativeAvailable = await initializeNativeProvider\(\)/);
  assert.match(init, /if \(!nativeAvailable && !state\.nativeMode && !workspaceLaunch\) await restoreFolder\(\)/);
});

test('browser catalogue/index entry points have a hard native-mode guard', () => {
  const indexRoot = section('  async function indexRoot(', '\n  async function refreshIndex(');
  const loadSurface = section('  async function loadDirectorySurface(', '\n  async function hydrateVisibleMetadata(');
  assert.match(indexRoot, /if \(state\.nativeMode\) return/);
  assert.match(loadSurface, /if \(state\.nativeMode\) return null/);
  const persist = section('  async function persistDirectorySurfaceUnlocked(', '\n  // Serialize scans for the same root/directory.');
  const discover = section('  async function discoverEntireFolder() {', '\n  async function indexRoot(');
  assert.match(persist, /if \(state\.nativeMode\) return null/);
  assert.match(discover, /if \(state\.nativeMode\) return \{ cancelled: false, unavailable: true, skipped: true \}/);
  const worker = section('  function ensureSearchWorker() {', '\n  async function ensureSearchWorkerIndexed(');
  assert.match(worker, /if \(state\.nativeMode\) return null/);
  const hydration = section('  async function hydrateVisibleMetadata(', '\n  async function discoverEntireFolder(');
  assert.match(hydration, /if \(state\.nativeMode \|\|/);
});


test('browser indexer is not evaluated just to check an empty browser database', () => {
  const restore = section('  async function restoreFolder() {', '\n  function replaceResidentRecords(');
  const dbLoad = restore.indexOf('await loadIndexDbModule()');
  const handleLookup = restore.indexOf("const handle = await idbGet('root')");
  const indexerLoad = restore.indexOf('await loadIndexerModule()');
  assert.ok(dbLoad >= 0 && handleLookup > dbLoad && indexerLoad > handleLookup);
  assert.match(restore.slice(handleLookup, indexerLoad), /if \(!handle\) return/);
});

test('native path resolution uses resident records or live Windows metadata, not IndexedDB', () => {
  const resolver = section('  async function getRecordsForPaths(', '\n  async function getSelectedRecords(');
  const nativeStart = resolver.indexOf('    if (state.nativeMode) {');
  const nativeEnd = resolver.indexOf('\n    const output = [];', nativeStart + 1);
  const nativeBranch = resolver.slice(nativeStart, nativeEnd);
  assert.ok(nativeStart >= 0 && nativeEnd > nativeStart);
  assert.match(nativeBranch, /state\.recordMap\.get\(path\)/);
  assert.match(nativeBranch, /fileProviders\.windows\.getMetadata\(state\.rootId, path\)/);
  assert.doesNotMatch(nativeBranch, /getIndexRecordsByPaths/);
});

test('provider Favorites and Recents are independent and ambiguous legacy values are preserved in both scopes', () => {
  assert.match(panel, /browserFavorites/);
  assert.match(panel, /windowsFavorites/);
  assert.match(panel, /browserRecents/);
  assert.match(panel, /windowsRecents/);
  assert.match(panel, /migration\.browserFavorites = saved\.favorites/);
  assert.match(panel, /migration\.windowsFavorites = saved\.favorites/);
  assert.match(panel, /migration\.browserRecents = saved\.recents/);
  assert.match(panel, /migration\.windowsRecents = saved\.recents/);
  assert.match(panel, /providerPreferencesMigratedV1/);
  assert.match(panel, /if \(state\.nativeMode\) \{\s*state\.windowsFavorites/);
});

test('database migration is non-destructive and records remain browser-scoped', () => {
  assert.equal(db.match(/const DATABASE_VERSION = 5/).length, 1);
  assert.match(db, /providerState\.put\(\{ key: providerKey, value: legacyRequest\.result \}\)/);
  assert.match(db, /provider: 'browser'/);
  assert.match(db, /records\.openCursor\(\)/);
  assert.doesNotMatch(db, /deleteDatabase\(/);
  assert.doesNotMatch(db, /records\.clear\(/);
  assert.match(db, /export async function getProviderState\(/);
  assert.match(db, /export async function setProviderState\(/);
});

test('extension release metadata advances while the unchanged native host stays at 1.0.0', () => {
  assert.equal(manifest.version, '1.3.1');
  assert.equal(packageJson.version, '1.3.1');
  assert.match(hostOperations, /hostVersion = "1\.0\.0"/);
});

test('native sessions retain an explicit browser-provider switch without loading browser modules', () => {
  const initNative = section('  async function initializeNativeProvider() {', '\n  async function restoreFolder()');
  const activateNative = section('  async function activateNativeRoot(', '\n  async function initializeNativeProvider()');
  assert.match(initNative, /setBrowserPickerFallback\(true\)/);
  assert.match(activateNative, /setBrowserPickerFallback\(true\)/);
  assert.match(html, /id=\"browser-folder-button\"[^>]*hidden/);
  assert.match(panel, /function loadIndexDbModule\(\)/);
});

test('documentation records provider isolation and the v5 migration', () => {
  assert.match(readme, /loaded only when browser folder mode is selected/);
  assert.match(readme, /does not load the browser indexer or open its IndexedDB catalogue at startup/);
  assert.match(readme, /IndexedDB/);
});
