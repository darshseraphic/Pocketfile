import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { WindowsProvider, normalizeRelativePath } from '../providers/windows-provider.js';
import { NativeBridge } from '../native-bridge.js';

const providerSource = await readFile(new URL('../providers/windows-provider.js', import.meta.url), 'utf8');
const bridgeSource = await readFile(new URL('../native-bridge.js', import.meta.url), 'utf8');
const operationsSource = await readFile(new URL('../native-host/windows/NativeOperations.cs', import.meta.url), 'utf8');
const programSource = await readFile(new URL('../native-host/windows/Program.cs', import.meta.url), 'utf8');
const sidepanelSource = await readFile(new URL('../sidepanel.js', import.meta.url), 'utf8');

class MockBridge {
  connected = true;
  requests = [];

  async connect() {
    return {
      protocol: 'pocketfiles.native',
      protocolVersion: 1,
      platform: 'windows',
      capabilities: { listDirectory: true }
    };
  }

  async request(method, params, options) {
    this.requests.push({ method, params, options });
    if (method === 'listDirectory') {
      return {
        rootId: params.rootId,
        relativePath: params.relativePath,
        entries: [
          { name: 'Docs', kind: 'directory', path: 'Docs', size: null, modified: 10, isReparsePoint: false },
          { name: 'readme.txt', kind: 'file', path: 'readme.txt', size: 40, modified: 20, isReparsePoint: false }
        ],
        totalCount: 260,
        nextOffset: 102,
        hasMore: true
      };
    }
    return { roots: [] };
  }
}

test('Native Messaging uses a correlated request protocol and validates the handshake', () => {
  assert.match(bridgeSource, /connectNative\(this\.hostName\)/);
  assert.match(bridgeSource, /protocolVersion !== 1/);
  assert.match(bridgeSource, /this\.pending\.set\(id/);
  assert.match(bridgeSource, /port\.onMessage\.addListener/);
  assert.match(bridgeSource, /port\.onDisconnect\.addListener/);
});

test('Windows provider normalizes Windows separators and clamps paging to host limits', async () => {
  assert.equal(normalizeRelativePath('Projects\\PocketFiles//src/./'), 'Projects/PocketFiles/src');
  const bridge = new MockBridge();
  const provider = new WindowsProvider({ bridge });
  await provider.connect();
  const page = await provider.listDirectory('root-1', 'Projects\\PocketFiles', { offset: 2, limit: 1000 });

  const listRequest = bridge.requests.find((request) => request.method === 'listDirectory');
  assert.ok(listRequest);
  assert.deepEqual(listRequest.params, {
    rootId: 'root-1',
    relativePath: 'Projects/PocketFiles',
    offset: 2,
    limit: 250
  });
  assert.equal(page.records[0].kind, 'directory');
  assert.equal(page.records[1].size, 40);
  assert.equal(page.nextCursor, '102');
  assert.equal(page.hasMore, true);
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
  assert.match(operationsSource, /Path\.IsPathRooted\(relativePath\)/);
  assert.match(operationsSource, /segment is "\." or "\.\."/);
  assert.match(operationsSource, /IsWithinRoot\(root\.Path, current\)/);
  assert.match(operationsSource, /FileAttributes\.ReparsePoint/);
  assert.match(operationsSource, /linked_directory_blocked/);
});

test('Windows browsing uses the native directory provider rather than the IndexedDB browser index', () => {
  assert.match(sidepanelSource, /if \(state\.nativeMode && state\.nativeRoot\)/);
  assert.match(sidepanelSource, /fileProviders\.windows\.listDirectory/);
  assert.match(sidepanelSource, /Windows filesystem · live directory listing/);
  assert.match(sidepanelSource, /if \(state\.nativeMode\) \{\s*await loadCurrentDirectoryPage\(\{ reset: true, quiet: true \}\)/);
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
        result: { protocol: 'pocketfiles.native', protocolVersion: 1, platform: 'windows', capabilities: {} }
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
