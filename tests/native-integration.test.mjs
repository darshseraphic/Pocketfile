import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { WindowsProvider, normalizeRelativePath } from '../providers/windows-provider.js';
import { NativeBridge } from '../native-bridge.js';

const providerSource = await readFile(new URL('../providers/windows-provider.js', import.meta.url), 'utf8');
const bridgeSource = await readFile(new URL('../native-bridge.js', import.meta.url), 'utf8');
const operationsSource = await readFile(new URL('../native-host/windows/NativeOperations.cs', import.meta.url), 'utf8');
const directoryListingSource = await readFile(new URL('../native-host/windows/DirectoryListingManager.cs', import.meta.url), 'utf8');
const fileOperationsSource = await readFile(new URL('../native-host/windows/WindowsFileOperations.cs', import.meta.url), 'utf8');
const clipboardSource = await readFile(new URL('../native-host/windows/NativeClipboard.cs', import.meta.url), 'utf8');
const managementSource = await readFile(new URL('../native-host/windows/WindowsFileManagement.cs', import.meta.url), 'utf8');
const pathResolverSource = await readFile(new URL('../native-host/windows/ApprovedPathResolver.cs', import.meta.url), 'utf8');
const searchSource = await readFile(new URL('../native-host/windows/WindowsSearchClient.cs', import.meta.url), 'utf8');
const searchManagerSource = await readFile(new URL('../native-host/windows/SearchRequestManager.cs', import.meta.url), 'utf8');
const interopSource = await readFile(new URL('../native-host/windows/SearchInterop.cs', import.meta.url), 'utf8');
const startBatSource = await readFile(new URL('../Start.bat', import.meta.url), 'utf8');
const programSource = await readFile(new URL('../native-host/windows/Program.cs', import.meta.url), 'utf8');
const projectSource = await readFile(new URL('../native-host/windows/PocketFiles.NativeHost.csproj', import.meta.url), 'utf8');
const sidepanelSource = await readFile(new URL('../sidepanel.js', import.meta.url), 'utf8');
const sidepanelHtml = await readFile(new URL('../sidepanel.html', import.meta.url), 'utf8');
const sidepanelCss = await readFile(new URL('../sidepanel.css', import.meta.url), 'utf8');

class MockBridge {
  connected = true;
  requests = [];

  async connect() {
    return {
      protocol: 'pocketfiles.native',
      protocolVersion: 2,
      platform: 'windows',
      capabilities: { listDirectory: true }
    };
  }

  async request(method, params, options) {
    this.requests.push({ method, params, options });
    if (method === 'search') {
      return {
        results: [{ name: 'notes.txt', path: 'docs/notes.txt', kind: 'file', size: 123, modified: 456 }],
        offset: params.offset,
        limit: params.limit,
        hasMore: true,
        maximumResults: 5000,
        searchSource: 'windows-search',
        mode: params.mode
      };
    }
    if (method === 'listDirectory') {
      return {
        rootId: params.rootId,
        relativePath: params.relativePath,
        entries: [
          { name: 'Docs', kind: 'directory', path: 'Docs', size: null, modified: 10, isReparsePoint: false },
          { name: 'readme.txt', kind: 'file', path: 'readme.txt', size: 40, modified: 20, isReparsePoint: false }
        ],
        totalCount: 2,
        totalCountKnown: false,
        nextCursor: 'cursor-next',
        hasMore: true
      };
    }
    return { roots: [] };
  }
}

test('Native Messaging uses a correlated request protocol and validates the handshake', () => {
  assert.match(bridgeSource, /connectNative\(this\.hostName\)/);
  assert.match(bridgeSource, /protocolVersion !== 2/);
  assert.match(bridgeSource, /this\.pending\.set\(id/);
  assert.match(bridgeSource, /port\.onMessage\.addListener/);
  assert.match(bridgeSource, /port\.onDisconnect\.addListener/);
});

test('Windows provider normalizes Windows separators and clamps paging to host limits', async () => {
  assert.equal(normalizeRelativePath('Projects\\PocketFiles//src/./'), 'Projects/PocketFiles/src');
  const bridge = new MockBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  const page = await provider.listDirectory('root-1', 'Projects\\PocketFiles', { cursor: 'cursor-prev', limit: 1000 });

  const listRequest = bridge.requests.find((request) => request.method === 'listDirectory');
  assert.ok(listRequest);
  assert.deepEqual(listRequest.params, {
    rootId: 'root-1',
    relativePath: 'Projects/PocketFiles',
    cursor: 'cursor-prev',
    limit: 250
  });
  assert.equal(page.records[0].kind, 'directory');
  assert.equal(page.records[1].size, 40);
  assert.equal(page.nextCursor, 'cursor-next');
  assert.equal(page.totalCountKnown, false);
  assert.equal(page.hasMore, true);
});

test('Windows directory listing uses an opaque streaming cursor and a longer bounded timeout', async () => {
  const bridge = new MockBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  const page = await provider.listDirectory('root-1', '', { limit: 100 });
  const request = bridge.requests.find((item) => item.method === 'listDirectory');
  assert.equal(request.params.cursor, undefined);
  assert.equal(request.params.offset, undefined);
  assert.equal(request.options.timeoutMs, 60_000);
  assert.equal(page.nextCursor, 'cursor-next');
  assert.equal(page.totalCountKnown, false);

  await provider.closeDirectoryCursor('cursor-next');
  assert.ok(bridge.requests.some((item) => item.method === 'closeDirectoryCursor' && item.params.cursor === 'cursor-next'));
});

test('native directory listing streams bounded pages instead of materializing and sorting the whole folder', () => {
  assert.match(operationsSource, /DirectoryListingManager\.ListDirectory\(parameters\)/);
  assert.match(operationsSource, /closeDirectoryCursor/);
  assert.match(directoryListingSource, /Directory\.EnumerateFileSystemEntries\(directoryPath\)\.GetEnumerator\(\)/);
  assert.match(directoryListingSource, /MaxRawEntriesPerPage/);
  assert.match(directoryListingSource, /PendingItem/);
  assert.doesNotMatch(directoryListingSource, /entries\.Sort\(/);
  assert.match(sidepanelSource, /cursor: state\.directoryPageCursor/);
  assert.match(sidepanelSource, /closeDirectoryCursor\(previousCursor\)/);
});

test('Windows provider rejects malformed registered roots instead of trusting their data', async () => {
  const bridge = new MockBridge();
  bridge.request = async () => ({ roots: [{ id: 'root-1', name: 'Bad root' }] });
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  await assert.rejects(() => provider.listRoots(), /invalid registered folder/i);
});

test('Native host frames messages, bounds payloads, and dispatches the Phase 1 operations', () => {
  assert.match(programSource, /BinaryPrimitives\.ReadInt32LittleEndian/);
  assert.match(programSource, /BinaryPrimitives\.WriteInt32LittleEndian/);
  assert.match(programSource, /MaxMessageBytes = 1024 \* 1024/);
  for (const method of ['handshake', 'getCapabilities', 'selectRoot', 'listRoots', 'registerRoot', 'removeRoot', 'listDirectory']) {
    assert.ok(operationsSource.includes(`"${method}"`), `missing host operation ${method}`);
  }
});

test('native directory traversal is root-bounded and refuses linked subdirectories', () => {
  assert.match(directoryListingSource, /ApprovedPathResolver\.ResolveDirectory\(root, normalizedPath\)/);
  assert.match(directoryListingSource, /directory_cursor_mismatch/);
  assert.match(directoryListingSource, /directory_cursor_expired/);
  assert.match(directoryListingSource, /FileAttributes\.ReparsePoint/);
  assert.match(directoryListingSource, /MaxRawEntriesPerPage = 5_000/);
  assert.match(directoryListingSource, /MaxActiveSessions = 32/);
});

test('Windows browsing uses the native directory provider rather than the IndexedDB browser index', () => {
  assert.match(sidepanelSource, /if \(state\.nativeMode && state\.nativeRoot\)/);
  assert.match(sidepanelSource, /fileProviders\.windows\.listDirectory/);
  assert.match(sidepanelSource, /Windows filesystem/);
  assert.match(sidepanelSource, /if \(state\.nativeMode\) \{\s*await loadCurrentDirectoryPage\(\{ reset: true, quiet: true \}\)/);
});


test('Windows provider sends scoped filename/content search and normalizes result batches', async () => {
  const bridge = new MockBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  const controller = new AbortController();
  const page = await provider.search('invoice', {
    rootId: 'root-1', mode: 'content', offset: 100, limit: 1000, signal: controller.signal
  });

  const searchRequest = bridge.requests.find((request) => request.method === 'search');
  assert.ok(searchRequest);
  assert.equal(searchRequest.params.rootId, 'root-1');
  assert.equal(searchRequest.params.query, 'invoice');
  assert.equal(searchRequest.params.mode, 'content');
  assert.equal(searchRequest.params.offset, 100);
  assert.equal(searchRequest.params.limit, 100);
  assert.equal(searchRequest.options.signal, controller.signal);
  assert.equal(page.results[0].path, 'docs/notes.txt');
  assert.equal(page.results[0].native, true);
  assert.equal(page.mode, 'content');
  assert.equal(page.hasMore, true);
});

test('Windows provider refuses a search without an approved root', async () => {
  const provider = new WindowsProvider({ bridge: new MockBridge() });
  await provider.connect();
  await assert.rejects(() => provider.search('report'), /registered folder/i);
});


test('native search modes are rendered as accessible buttons rather than a dropdown', () => {
  assert.match(sidepanelHtml, /id="search-mode"[^>]*role="group"/);
  assert.match(sidepanelHtml, /data-search-mode="filename"[^>]*aria-pressed="true"/);
  assert.match(sidepanelHtml, /data-search-mode="content"[^>]*aria-pressed="false"/);
  assert.doesNotMatch(sidepanelHtml, /<select[^>]*id="search-mode"/);
  assert.match(sidepanelCss, /\.search-mode-button\[aria-pressed="true"\]/);
  assert.match(sidepanelSource, /function getNativeSearchMode\(\)/);
  assert.match(sidepanelSource, /setNativeSearchMode\(button\.dataset\.searchMode\)/);
  assert.match(sidepanelSource, /const mode = getNativeSearchMode\(\)/);
});

test('native side-panel search routes to Windows Search, supports modes and cancels stale queries', () => {
  assert.match(sidepanelSource, /fileProviders\.windows\.search\(query/);
  assert.match(sidepanelSource, /state\.searchAbortController\?\.abort\(\)/);
  assert.match(sidepanelSource, /state\.nativeMode\) \{/);
  assert.match(sidepanelSource, /search-mode/);
  assert.match(sidepanelSource, /loadMoreSearchResults/);
});

test('native search uses SystemIndex, ISearchQueryHelper, scoped queries and OLE DB', () => {
  assert.match(searchSource, /SystemIndex/);
  assert.match(searchSource, /System\.Search\.Contents/);
  assert.match(searchSource, /System\.FileName/);
  assert.match(searchSource, /OleDbConnection/);
  assert.match(searchSource, /PutQueryWhereRestrictions/);
  assert.match(searchSource, /TryGetSafeKind/);
  assert.match(searchSource, /Path\.EndsInDirectorySeparator\(normalizedRoot\)/);
  assert.match(searchSource, /FileAttributes\.ReparsePoint/);
  assert.match(searchSource, /\.Cancel\(\)/);
  assert.match(interopSource, /ISearchQueryHelper/);
  assert.match(searchManagerSource, /ConcurrentDictionary/);
  assert.match(searchManagerSource, /cancellation\.Cancel\(\)/);
  assert.match(operationsSource, /"cancelSearch"/);
  assert.match(programSource, /SearchRequestManager\.Start/);
});

test('Start.bat prompts for the extension ID and invokes the installer without an execution-policy prompt', () => {
  assert.match(startBatSource, /set \/p "EXTENSION_ID=/i);
  assert.match(startBatSource, /ExecutionPolicy Bypass/i);
  assert.match(startBatSource, /Install-NativeHost\.ps1/i);
  assert.match(startBatSource, /native-host\\windows/i);
});

test('NativeBridge correlates responses and closes pending requests on disconnect', async () => {
  const originalChrome = globalThis.chrome;
  const messageListeners = [];
  const disconnectListeners = [];
  const port = {
    onMessage: { addListener: (listener) => messageListeners.push(listener) },
    onDisconnect: { addListener: (listener) => disconnectListeners.push(listener) },
    postMessage(message) {
      queueMicrotask(() => messageListeners.forEach((listener) => listener({
        id: message.id,
        ok: true,
        result: { protocol: 'pocketfiles.native', protocolVersion: 2, platform: 'windows', capabilities: {} }
      })));
    },
    disconnect() {
      disconnectListeners.forEach((listener) => listener());
    }
  };
  globalThis.chrome = { runtime: { connectNative: () => port, lastError: null } };
  try {
    const bridge = new NativeBridge();
    const handshake = await bridge.connect();
    assert.equal(handshake.protocol, 'pocketfiles.native');
    assert.equal(bridge.connected, true);
    bridge.disconnect();
    assert.equal(bridge.connected, false);
  } finally {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
  }
});

test('NativeBridge aborts a Windows search and sends cancelSearch over the same connection', async () => {
  const originalChrome = globalThis.chrome;
  const messageListeners = [];
  const disconnectListeners = [];
  const posted = [];
  const port = {
    onMessage: { addListener: (listener) => messageListeners.push(listener) },
    onDisconnect: { addListener: (listener) => disconnectListeners.push(listener) },
    postMessage(message) {
      posted.push(message);
      if (message.method === 'handshake') {
        queueMicrotask(() => messageListeners.forEach((listener) => listener({
          id: message.id,
          ok: true,
          result: { protocol: 'pocketfiles.native', protocolVersion: 2, platform: 'windows', capabilities: {} }
        })));
      } else if (message.method === 'cancelSearch') {
        queueMicrotask(() => messageListeners.forEach((listener) => listener({
          id: message.id, ok: true, result: { cancelled: true }
        })));
      }
    },
    disconnect() { disconnectListeners.forEach((listener) => listener()); }
  };
  globalThis.chrome = { runtime: { connectNative: () => port, lastError: null } };
  try {
    const bridge = new NativeBridge();
    await bridge.connect();
    const controller = new AbortController();
    const pendingSearch = bridge.request('search', { searchId: 'search-test', query: 'invoice' }, {
      timeoutMs: 5000, signal: controller.signal
    });
    controller.abort();
    await assert.rejects(pendingSearch, (error) => error.code === 'aborted');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(posted.some((message) => message.method === 'cancelSearch' && message.params.searchId === 'search-test'));
    bridge.disconnect();
  } finally {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
  }
});



test('filename search supplements Windows Search with bounded live filesystem fallback for unindexed files', () => {
  assert.match(searchSource, /IsFilenameLikeQuery/);
  assert.match(searchSource, /SearchFileSystem\(root, query, cancellationToken\)/);
  assert.match(searchSource, /Directory\.EnumerateFileSystemEntries/);
  assert.match(searchSource, /MaxLiveScanEntries = 500_000/);
  assert.match(searchSource, /MaxLiveScanDuration = TimeSpan\.FromSeconds\(30\)/);
  assert.match(searchSource, /FileAttributes\.ReparsePoint/);
  assert.match(searchSource, /StringComparison\.OrdinalIgnoreCase/);
  assert.match(searchSource, /filesystem-fallback/);
  assert.match(searchSource, /windows-search\+filesystem/);
  assert.match(sidepanelSource, /nativeSearchSourceLabel\(page\.searchSource\)/);
});


test('Windows provider exposes native metadata, open, reveal, clipboard, ZIP and extraction operations', async () => {
  const bridge = new MockBridge();
  bridge.request = async (method, params, options) => {
    bridge.requests.push({ method, params, options });
    if (method === 'getCapabilities') return { fileMetadata: true, zipCreation: true };
    if (method === 'getMetadata') return {
      name: 'readme.txt', path: 'docs/readme.txt', kind: 'file', size: 40, modified: 20,
      created: 10, accessed: 15, extension: '.txt', contentType: 'text/plain'
    };
    if (method === 'createZip') return { name: 'readme.txt.zip', path: 'docs/readme.txt.zip', size: 100, modified: 30 };
    if (method === 'extractZip') return { extracted: true, targetRelativePath: 'docs/archive', targetName: 'archive', extractedFiles: 2 };
    return { opened: true, revealed: true, copied: true, itemCount: params.paths?.length || 1 };
  };
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  await provider.getMetadata('root-1', 'docs/readme.txt');
  await provider.openFile('root-1', 'docs/readme.txt');
  await provider.revealInExplorer('root-1', 'docs/readme.txt');
  await provider.copyToClipboard('root-1', ['docs/readme.txt', 'docs']);
  await provider.createZip('root-1', ['docs/readme.txt'], 'docs');
  await provider.extractZip('root-1', 'docs/archive.zip', 'docs');

  assert.deepEqual(bridge.requests.map((request) => request.method).filter((method) => method !== 'getCapabilities'), [
    'getMetadata', 'openFile', 'revealInExplorer', 'copyToClipboard', 'createZip', 'extractZip'
  ]);
  assert.deepEqual(bridge.requests.find((request) => request.method === 'copyToClipboard').params.paths, ['docs/readme.txt', 'docs']);
  assert.equal(bridge.requests.find((request) => request.method === 'createZip').params.destinationRelativePath, 'docs');
  await assert.rejects(() => provider.openFile('root-1', '../outside.txt'), /safe path/i);
});

test('Windows provider reads file data in bounded native chunks and returns a File', async () => {
  const bridge = new MockBridge();
  bridge.request = async (method, params, options) => {
    bridge.requests.push({ method, params, options });
    if (method === 'getCapabilities') return { chunkedFileRead: true };
    if (method === 'getMetadata') return {
      name: 'notes.txt', path: 'notes.txt', kind: 'file', size: 5, modified: 123,
      created: 100, accessed: 110, extension: '.txt', contentType: 'text/plain'
    };
    if (method === 'readFileChunk') {
      const bytes = new TextEncoder().encode('hello').slice(params.offset, params.offset + params.length);
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return { offset: params.offset, nextOffset: params.offset + bytes.length, totalLength: 5, modified: 123, data: btoa(binary), eof: params.offset + bytes.length >= 5 };
    }
    return {};
  };
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  const progress = [];
  const file = await provider.readFile('root-1', 'notes.txt', { maxBytes: 1024, onProgress: (item) => progress.push(item.loaded) });
  assert.equal(file.name, 'notes.txt');
  assert.equal(await file.text(), 'hello');
  assert.deepEqual(progress, [5]);
  const read = bridge.requests.find((request) => request.method === 'readFileChunk');
  assert.equal(read.params.length, 5);
});

test('Windows provider enforces a caller-supplied native read size limit', async () => {
  const bridge = new MockBridge();
  bridge.request = async (method) => {
    if (method === 'getCapabilities') return {};
    if (method === 'getMetadata') return {
      name: 'large.bin', path: 'large.bin', kind: 'file', size: 2048, modified: 1, contentType: 'application/octet-stream'
    };
    return {};
  };
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  await assert.rejects(() => provider.readFile('root-1', 'large.bin', { maxBytes: 100 }), /current read limit/i);
});

test('native host dispatches Phase 3 operations and advertises the supported capabilities', () => {
  for (const method of ['getMetadata', 'openFile', 'revealInExplorer', 'copyToClipboard', 'pasteFromClipboard', 'readFileChunk', 'createZip', 'extractZip']) {
    assert.ok(operationsSource.includes(`"${method}"`), `missing native operation ${method}`);
  }
  for (const capability of ['fileMetadata = true', 'openFile = true', 'revealInExplorer = true', 'nativeClipboardCopy = true', 'nativeClipboardPaste = true', 'chunkedFileRead = true', 'zipCreation = true', 'zipExtraction = true']) {
    assert.ok(operationsSource.includes(capability), `missing capability ${capability}`);
  }
  assert.match(fileOperationsSource, /NativeClipboard\.SetFileDropList/);
  assert.match(clipboardSource, /CfHdrop = 15/);
  assert.match(clipboardSource, /Preferred DropEffect/);
  assert.match(clipboardSource, /SetClipboardData\(CfHdrop, dropMemory\)/);
  assert.match(clipboardSource, /ClipboardOwner = CreateClipboardOwner\(\)/);
  assert.match(clipboardSource, /SequenceEqual\(normalized, StringComparer\.OrdinalIgnoreCase\)/);
  assert.match(fileOperationsSource, /overlapping_clipboard_selection/);
  assert.match(clipboardSource, /GlobalAlloc/);
  assert.match(clipboardSource, /DragQueryFileW/);
  assert.match(managementSource, /NativeClipboard\.ReadFileDropList/);
  assert.match(fileOperationsSource, /ProcessStartInfo.*UseShellExecute/s);
  assert.match(fileOperationsSource, /MaxReadChunkBytes = 480 \* 1024/);
  assert.match(fileOperationsSource, /ZipArchiveMode\.Create/);
  assert.match(fileOperationsSource, /ZipFile\.OpenRead/);
  assert.match(fileOperationsSource, /MaxExtractBytes/);
  assert.match(fileOperationsSource, /archive_symlink_blocked/);
  assert.match(fileOperationsSource, /FileAttributes\.ReparsePoint/);
  assert.match(fileOperationsSource, /IsReservedWindowsDeviceName/);
  assert.match(pathResolverSource, /path_outside_root/);
  assert.match(pathResolverSource, /linked_item_blocked/);
  assert.match(pathResolverSource, /segment is "\." or "\.\."/);
});

test('native side panel routes preview, open, download, clipboard and ZIP operations to Windows provider', () => {
  assert.match(sidepanelSource, /fileProviders\.windows\.getMetadata\(state\.rootId, record\.path\)/);
  assert.match(sidepanelSource, /fileProviders\.windows\.readFile\(state\.rootId, record\.path/);
  assert.match(sidepanelSource, /fileProviders\.windows\.openFile\(state\.rootId, active\.record\.path\)/);
  assert.match(sidepanelSource, /fileProviders\.windows\.revealInExplorer\(state\.rootId, path\)/);
  assert.match(sidepanelSource, /fileProviders\.windows\.copyToClipboard\(state\.rootId/);
  assert.match(sidepanelSource, /fileProviders\.windows\.pasteFromClipboard\(state\.rootId/);
  assert.match(sidepanelSource, /fileProviders\.windows\.createZip\(state\.rootId/);
  assert.match(sidepanelSource, /fileProviders\.windows\.extractZip\(state\.rootId/);
  assert.match(sidepanelSource, /if \(state\.nativeMode\) \{\s*try \{\s*const metadata = await fileProviders\.windows\.getMetadata/);
});


test('native folder picker is shown with an explicit top-most owner window', () => {
  assert.match(operationsSource, /using var owner = new Form/);
  assert.match(operationsSource, /TopMost = true/);
  assert.match(operationsSource, /picker\.ShowDialog\(owner\)/);
  assert.match(programSource, /Application\.SetHighDpiMode\(/);
  assert.match(programSource, /Application\.EnableVisualStyles\(\)/);
  assert.match(programSource, /Application\.SetCompatibleTextRenderingDefault\(false\)/);
  assert.match(projectSource, /<OutputType>Exe<\/OutputType>/);
  assert.match(projectSource, /<UseWindowsForms>true<\/UseWindowsForms>/);
  assert.doesNotMatch(programSource, /ApplicationConfiguration\.Initialize\(\)/);
});

test('primary folder action always launches native-first folder selection', () => {
  const actionStart = sidepanelSource.indexOf('  function handleFolderAction() {');
  const actionEnd = sidepanelSource.indexOf('\n  function effectiveTheme()', actionStart);
  assert.ok(actionStart >= 0 && actionEnd > actionStart);
  const action = sidepanelSource.slice(actionStart, actionEnd);
  assert.match(action, /return connectFolder\(\)/);
  assert.doesNotMatch(action, /reconnectSavedFolder\(\)/);
});

test('folder selection reports progress, prevents duplicate picker requests, and resets controls', () => {
  const start = sidepanelSource.indexOf('  async function connectFolder() {');
  const end = sidepanelSource.indexOf('\n  async function activateNativeRoot', start);
  assert.ok(start >= 0 && end > start);
  const picker = sidepanelSource.slice(start, end);
  assert.match(picker, /if \(state\.folderSelectionActive\) return/);
  assert.match(picker, /setReconnectBusy\(true\)/);
  assert.match(picker, /Waiting for the Windows folder picker/);
  assert.match(picker, /if \(!nativeRoot\)/);
  assert.match(picker, /finally \{/);
  assert.match(picker, /state\.folderSelectionActive = false/);
  assert.match(picker, /setReconnectBusy\(false\)/);
});

test('native picker failure does not call browser picker after an asynchronous native handshake', () => {
  const nativeStart = sidepanelSource.indexOf('  async function connectFolder() {');
  const browserStart = sidepanelSource.indexOf('  async function connectBrowserFolder() {');
  const activateStart = sidepanelSource.indexOf('  async function activateNativeRoot(', browserStart);
  assert.ok(nativeStart >= 0 && browserStart > nativeStart && activateStart > browserStart);
  const nativeFlow = sidepanelSource.slice(nativeStart, browserStart);
  const browserFlow = sidepanelSource.slice(browserStart, activateStart);
  assert.doesNotMatch(nativeFlow, /window\.showDirectoryPicker/);
  assert.match(nativeFlow, /setBrowserPickerFallback\(true\)/);
  assert.match(browserFlow, /pickerPromise = window\.showDirectoryPicker/);
  assert.ok(browserFlow.indexOf('window.showDirectoryPicker') < browserFlow.indexOf('await pickerPromise'));
  assert.match(sidepanelSource, /browser-folder-button.*addEventListener\('click', connectBrowserFolder\)/);
});

test('folder picker error diagnostics preserve DOMException name and native error code', () => {
  assert.match(sidepanelSource, /function describeFolderPickerError\(error\)/);
  assert.match(sidepanelSource, /error\?\.name/);
  assert.match(sidepanelSource, /error\?\.code/);
  assert.match(sidepanelSource, /error\?\.stack/);
});


test('native provider routes constrained executable launches to the Windows host', async () => {
  const bridge = new MockBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  await provider.runExecutable('root-1', 'tools/setup.exe');

  const request = bridge.requests.find((entry) => entry.method === 'runExecutable');
  assert.ok(request);
  assert.deepEqual(request.params, { rootId: 'root-1', relativePath: 'tools/setup.exe' });
  assert.equal(request.options.timeoutMs, 30_000);
});

test('native executable launch is allowlisted, root-confined, and uses the Windows Shell open verb', () => {
  assert.match(operationsSource, /"runExecutable" => WindowsFileOperations\.RunExecutable\(parameters\)/);
  assert.match(operationsSource, /runExecutable = true/);
  assert.match(operationsSource, /runnableExecutableExtensions/);
  const start = fileOperationsSource.indexOf('public static object RunExecutable(');
  const end = fileOperationsSource.indexOf('public static object RevealInExplorer(', start);
  assert.ok(start >= 0 && end > start);
  const method = fileOperationsSource.slice(start, end);
  assert.match(method, /ApprovedPathResolver\.ResolveFile\(root, relativePath\)/);
  assert.match(method, /RunnableExtensions\.Contains\(extension\)/);
  assert.match(method, /UseShellExecute = true/);
  assert.match(method, /Verb = "open"/);
  assert.doesNotMatch(method, /runas|Arguments\s*=/i);
  assert.match(method, /launch_failed/);
});

test('side panel exposes a confirmed Run action only for supported native executable types', () => {
  assert.match(sidepanelSource, /RUNNABLE_EXECUTABLE_EXTENSIONS = new Set\(\['exe', 'com', 'scr', 'bat', 'cmd'\]\)/);
  assert.match(sidepanelSource, /run-executable-button/);
  assert.match(sidepanelSource, /confirmAndRunExecutable/);
  assert.match(sidepanelSource, /Only run programs or command scripts you trust/);
  assert.match(sidepanelSource, /fileProviders\.windows\.runExecutable\(state\.rootId, path\)/);
  assert.match(sidepanelHtml, /id="run-executable-button"/);
});
