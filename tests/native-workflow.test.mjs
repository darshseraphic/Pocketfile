import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { WindowsProvider } from '../providers/windows-provider.js';

const root = new URL('../', import.meta.url);
const [providerSource, operationsSource, managementSource, htmlSource, cssSource, panelSource, manifestSource] = await Promise.all([
  readFile(new URL('../providers/windows-provider.js', import.meta.url), 'utf8'),
  readFile(new URL('../native-host/windows/NativeOperations.cs', import.meta.url), 'utf8'),
  readFile(new URL('../native-host/windows/WindowsFileManagement.cs', import.meta.url), 'utf8'),
  readFile(new URL('../sidepanel.html', import.meta.url), 'utf8'),
  readFile(new URL('../sidepanel.css', import.meta.url), 'utf8'),
  readFile(new URL('../sidepanel.js', import.meta.url), 'utf8'),
  readFile(new URL('../manifest.json', import.meta.url), 'utf8')
]);

class WorkflowBridge {
  connected = true;
  requests = [];
  uploaded = 0;

  async connect() {
    return { protocol: 'pocketfiles.native', protocolVersion: 2, platform: 'windows', capabilities: {} };
  }

  async request(method, params = {}, options = {}) {
    this.requests.push({ method, params, options });
    if (method === 'beginFileWrite') return { writeId: 'write-1', maximumChunkBytes: 2 };
    if (method === 'appendFileWriteChunk') {
      const decoded = atob(params.data);
      this.uploaded += decoded.length;
      return { writeId: params.writeId, receivedBytes: this.uploaded, totalBytes: 5 };
    }
    if (method === 'finishFileWrite') return { written: true, path: 'Drop/test.txt', name: 'test.txt', size: this.uploaded };
    if (method === 'createFolder') return { created: true, name: params.name, path: `${params.parentRelativePath}/${params.name}` };
    if (method === 'renameItem') return { renamed: true, oldPath: params.relativePath, path: 'renamed.txt', name: params.newName };
    if (method === 'moveItems') return { moved: true, movedCount: params.paths.length, items: [] };
    if (method === 'deleteItems') return { deleted: true, deletedCount: params.paths.length, failedCount: 0, failures: [] };
    if (method === 'pasteFromClipboard') return { pasted: true, itemCount: 2, entryCount: 3, totalBytes: 100, items: [] };
    return {};
  }
}

test('Windows provider exposes the Phase 4 native file-management operations', async () => {
  const bridge = new WorkflowBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  await provider.createFolder('root-1', 'Docs', 'Archive');
  await provider.renameItem('root-1', 'Docs/old.txt', 'new.txt');
  await provider.moveItems('root-1', ['Docs/new.txt'], 'Archive');
  await provider.deleteItems('root-1', ['Archive/new.txt']);
  await provider.pasteFromClipboard('root-1', 'Archive');

  const operationRequests = bridge.requests.filter((request) => request.method !== 'getCapabilities');
  assert.deepEqual(operationRequests.map((request) => request.method), [
    'createFolder', 'renameItem', 'moveItems', 'deleteItems', 'pasteFromClipboard'
  ]);
  assert.equal(operationRequests[0].params.parentRelativePath, 'Docs');
  assert.equal(operationRequests[1].params.relativePath, 'Docs/old.txt');
  assert.deepEqual(operationRequests[2].params.paths, ['Docs/new.txt']);
  assert.deepEqual(operationRequests[3].params.paths, ['Archive/new.txt']);
  assert.equal(operationRequests[4].params.destinationRelativePath, 'Archive');
  assert.equal(operationRequests[4].options.timeoutMs, 10 * 60_000);
});

test('Windows provider rejects unsafe names and malformed move/delete paths before messaging', async () => {
  const bridge = new WorkflowBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  await assert.rejects(() => provider.createFolder('root-1', '', '../outside'), /valid Windows file or folder name/i);
  await assert.rejects(() => provider.renameItem('root-1', 'safe.txt', 'CON'), /reserved by Windows/i);
  await assert.rejects(() => provider.moveItems('root-1', ['../outside'], 'Docs'), /safe path/i);
  await assert.rejects(() => provider.deleteItems('root-1', ['']), /safe path/i);
  assert.deepEqual(bridge.requests.map((request) => request.method), ['getCapabilities']);
});

test('Windows provider uploads a dropped file in bounded sequential chunks and commits it', async () => {
  const bridge = new WorkflowBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  const blob = new Blob(['hello'], { type: 'text/plain' });
  Object.defineProperty(blob, 'name', { value: 'test.txt' });
  const progress = [];
  const result = await provider.uploadFile('root-1', 'Drop', blob, { onProgress: (item) => progress.push(item.loaded) });

  const methods = bridge.requests.map((request) => request.method).filter((method) => method !== 'getCapabilities');
  assert.deepEqual(methods, ['beginFileWrite', 'appendFileWriteChunk', 'appendFileWriteChunk', 'appendFileWriteChunk', 'finishFileWrite']);
  assert.deepEqual(bridge.requests.filter((request) => request.method === 'appendFileWriteChunk').map((request) => request.params.offset), [0, 2, 4]);
  assert.deepEqual(progress, [2, 4, 5]);
  assert.equal(result.path, 'Drop/test.txt');
});

test('Native host dispatches and advertises all Phase 4 operations', () => {
  for (const method of ['createFolder', 'renameItem', 'moveItems', 'deleteItems', 'beginFileWrite', 'appendFileWriteChunk', 'finishFileWrite', 'cancelFileWrite', 'pasteFromClipboard']) {
    assert.ok(operationsSource.includes(`"${method}"`), `missing dispatch for ${method}`);
  }
  for (const capability of ['createFolder = true', 'renameItem = true', 'moveItems = true', 'deleteToRecycleBin = true', 'fileUpload = true', 'nativeClipboardPaste = true']) {
    assert.ok(operationsSource.includes(capability), `missing capability ${capability}`);
  }
});

test('Native file mutations are root-confined, non-overwriting, and use the Recycle Bin', () => {
  assert.match(managementSource, /ApprovedPathResolver\.ResolveDirectory/);
  assert.match(managementSource, /ApprovedPathResolver\.ResolveAny/);
  assert.match(managementSource, /EnsureWithinRoot/);
  assert.match(managementSource, /EnsureNoNestedSelection/);
  assert.match(managementSource, /move_into_self/);
  assert.match(managementSource, /EnsureDestinationAvailable/);
  assert.match(managementSource, /RecycleOption\.SendToRecycleBin/);
  assert.match(managementSource, /MaxUploadChunkBytes = 320 \* 1024/);
  assert.match(managementSource, /MaxUploadBytes = 256L \* 1024 \* 1024/);
  assert.match(managementSource, /incomplete_upload/);
});

test('Native UI wires Open, Properties, Rename, Move, Delete, New Folder, and dropped-file upload', () => {
  for (const id of ['open-native-button', 'properties-button', 'rename-button', 'move-button', 'delete-button', 'new-folder-button', 'paste-files-button', 'properties-dialog', 'action-dialog']) {
    assert.ok(htmlSource.includes(`id="${id}"`), `missing UI element ${id}`);
  }
  for (const handler of ['openSelectedInWindows', 'showSelectedProperties', 'renameSelectedNative', 'moveSelectedNative', 'deleteSelectedNative', 'createNativeFolder', 'pasteClipboardIntoCurrentFolder']) {
    assert.ok(panelSource.includes(`addEventListener('click', ${handler})`), `missing event binding for ${handler}`);
  }
  assert.match(panelSource, /fileProviders\.windows\.uploadFile\(state\.rootId/);
  assert.match(panelSource, /key === 'c'/);
  assert.match(panelSource, /key === 'v'/);
  assert.match(panelSource, /if \(state\.nativeMode\) \{/);
  assert.match(cssSource, /\.properties-grid/);
  assert.match(cssSource, /\.action-dialog-field/);
});

test('Action dialog disables its hidden input in confirmation-only mode', () => {
  assert.match(htmlSource, /<input id="action-dialog-input" name="actionValue"/);
  assert.match(panelSource, /const hasInput = Boolean\(input\);/);
  assert.match(panelSource, /const inputIsRequired = hasInput && Boolean\(required\);/);
  assert.match(panelSource, /inputWrap\.hidden = !hasInput;/);
  assert.match(panelSource, /inputElement\.disabled = !hasInput;/);
  assert.match(panelSource, /inputElement\.required = inputIsRequired;/);
  assert.match(panelSource, /inputElement\.setAttribute\('aria-required', String\(inputIsRequired\)\);/);
  assert.match(panelSource, /inputElement\.setCustomValidity\(''\);/);
});

test('Extension metadata identifies the 1.3.1 form-validation hotfix', () => {
  const manifest = JSON.parse(manifestSource);
  assert.equal(manifest.version, '1.3.1');
});



test('WindowsFileManagement defines its own best-effort temporary-file cleanup helper', () => {
  assert.match(managementSource, /private static void TryDeleteFile\(string path\)/);
  assert.match(managementSource, /if \(File\.Exists\(path\)\) File\.Delete\(path\);/);
});

test('Upload completion normalizes native Windows separators for extension paths', () => {
  assert.match(managementSource, /Path\.GetRelativePath\(RootManager\.Get\(session\.RootId\)\.Path, session\.DestinationPath\)\.Replace\('\\\\', '\/'\)/);
  assert.doesNotMatch(managementSource, /Replace\('\', '\/'\)/);
});

test('Native UI exposes upload/drop handling only through the registered Windows root', () => {
  assert.match(panelSource, /if \(state\.nativeMode\) \{[\s\S]*?fileProviders\.windows\.uploadFile\(state\.rootId, state\.currentPath\.join\('\/'\), file/);
  assert.match(panelSource, /if \(files\.length && !state\.root\) return/);
  assert.match(managementSource, /ResolveDirectory\(root, destinationRelativePath\)/);
});

test('Windows provider supports zero-byte dropped files without sending empty chunks', async () => {
  const bridge = new WorkflowBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  const blob = new Blob([]);
  Object.defineProperty(blob, 'name', { value: 'empty.txt' });
  const result = await provider.uploadFile('root-1', 'Drop', blob);
  const methods = bridge.requests.map((request) => request.method).filter((method) => method !== 'getCapabilities');
  assert.deepEqual(methods, ['beginFileWrite', 'finishFileWrite']);
  assert.equal(result.size, 0);
});

test('Windows provider sends best-effort upload cancellation after an aborted chunked transfer', async () => {
  const bridge = new WorkflowBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  const blob = new Blob(['hello'], { type: 'text/plain' });
  Object.defineProperty(blob, 'name', { value: 'test.txt' });
  const controller = new AbortController();
  await assert.rejects(
    () => provider.uploadFile('root-1', 'Drop', blob, {
      signal: controller.signal,
      onProgress: () => controller.abort()
    }),
    /cancelled/i
  );
  const methods = bridge.requests.map((request) => request.method).filter((method) => method !== 'getCapabilities');
  assert.deepEqual(methods, ['beginFileWrite', 'appendFileWriteChunk', 'cancelFileWrite']);
});
