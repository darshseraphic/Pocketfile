import { NativeBridge, NativeBridgeError } from '../native-bridge.js';

const MAX_PAGE_SIZE = 250;
const MAX_SEARCH_PAGE_SIZE = 100;

export class WindowsProvider {
  constructor({ bridge = new NativeBridge() } = {}) {
    this.bridge = bridge;
    this.capabilities = null;
    this.protocolInfo = null;
  }

  get connected() {
    return this.bridge.connected;
  }

  async connect() {
    this.protocolInfo = await this.bridge.connect();
    this.capabilities = this.protocolInfo.capabilities || {};
    return this.getCapabilities();
  }

  async getCapabilities() {
    if (!this.connected) {
      await this.connect();
      return this.capabilities || {};
    }
    const result = await this.bridge.request('getCapabilities');
    this.capabilities = result;
    return result;
  }

  async selectRoot() {
    this.#assertConnected();
    const result = await this.bridge.request('selectRoot', {}, { timeoutMs: 5 * 60 * 1000 });
    return result.cancelled ? null : normalizeRoot(result.root);
  }

  async listRoots() {
    this.#assertConnected();
    const result = await this.bridge.request('listRoots');
    return (result.roots || []).map(normalizeRoot);
  }

  async registerRoot(path) {
    this.#assertConnected();
    const result = await this.bridge.request('registerRoot', { path }, { timeoutMs: 5 * 60 * 1000 });
    return result.cancelled ? null : normalizeRoot(result.root);
  }

  async removeRoot(rootId) {
    this.#assertConnected();
    return this.bridge.request('removeRoot', { rootId });
  }

  async listDirectory(rootId, relativePath = '', { cursor = null, limit = 100 } = {}) {
    this.#assertConnected();
    const safeLimit = Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(Number(limit) || 100)));
    const safeCursor = typeof cursor === 'string' && cursor ? cursor : null;
    const result = await this.bridge.request('listDirectory', {
      rootId,
      relativePath: normalizeRelativePath(relativePath),
      ...(safeCursor ? { cursor: safeCursor } : {}),
      limit: safeLimit
    }, { timeoutMs: 60_000 });

    return {
      rootId: result.rootId,
      relativePath: normalizeRelativePath(result.relativePath),
      records: (result.entries || []).map((entry) => normalizeEntry(entry)),
      totalCount: Number(result.totalCount) || 0,
      totalCountKnown: Boolean(result.totalCountKnown),
      nextCursor: result.nextCursor == null ? null : String(result.nextCursor),
      hasMore: Boolean(result.hasMore)
    };
  }

  async closeDirectoryCursor(cursor) {
    if (!this.connected || typeof cursor !== 'string' || !cursor) return false;
    try {
      const result = await this.bridge.request('closeDirectoryCursor', { cursor }, { timeoutMs: 5_000 });
      return Boolean(result.closed);
    } catch {
      return false;
    }
  }


  async getMetadata(rootId, relativePath) {
    this.#assertConnected();
    const result = await this.bridge.request('getMetadata', {
      rootId,
      relativePath: requireRelativePath(relativePath)
    });
    return normalizeMetadata(result);
  }

  async openFile(rootId, relativePath) {
    this.#assertConnected();
    return this.bridge.request('openFile', {
      rootId,
      relativePath: requireRelativePath(relativePath)
    }, { timeoutMs: 30_000 });
  }

  async runExecutable(rootId, relativePath) {
    this.#assertConnected();
    return this.bridge.request('runExecutable', {
      rootId,
      relativePath: requireRelativePath(relativePath)
    }, { timeoutMs: 30_000 });
  }

  async revealInExplorer(rootId, relativePath) {
    this.#assertConnected();
    return this.bridge.request('revealInExplorer', {
      rootId,
      relativePath: requireRelativePath(relativePath)
    }, { timeoutMs: 30_000 });
  }

  async copyToClipboard(rootId, paths) {
    this.#assertConnected();
    const safePaths = normalizePathList(paths, 500);
    if (!safePaths.length) throw new NativeBridgeError('Select at least one item to copy.', 'empty_selection');
    return this.bridge.request('copyToClipboard', { rootId, paths: safePaths }, { timeoutMs: 60_000 });
  }

  async pasteFromClipboard(rootId, destinationRelativePath = '') {
    this.#assertConnected();
    const destination = normalizeRelativePath(destinationRelativePath);
    if (destination.split('/').some((part) => part === '..' || part.includes(':') || part.includes('\0'))) {
      throw new NativeBridgeError('Choose a safe destination inside the connected folder.', 'invalid_relative_path');
    }
    return this.bridge.request('pasteFromClipboard', {
      rootId,
      destinationRelativePath: destination
    }, { timeoutMs: 10 * 60_000 });
  }

  async readFile(rootId, relativePath, {
    maxBytes = 100 * 1024 * 1024,
    signal,
    onProgress
  } = {}) {
    this.#assertConnected();
    const path = requireRelativePath(relativePath);
    const metadata = await this.getMetadata(rootId, path);
    if (metadata.kind !== 'file') throw new NativeBridgeError('The selected item is a folder, not a file.', 'not_a_file');
    if (metadata.size > maxBytes) {
      throw new NativeBridgeError(`This file is ${formatBytes(metadata.size)}. The current read limit is ${formatBytes(maxBytes)}.`, 'file_too_large');
    }

    const chunkSize = 480 * 1024;
    const chunks = [];
    let offset = 0;
    while (offset < metadata.size) {
      if (signal?.aborted) throw new NativeBridgeError('The file read was cancelled.', 'aborted');
      const result = await this.bridge.request('readFileChunk', {
        rootId,
        relativePath: path,
        offset,
        length: Math.min(chunkSize, metadata.size - offset),
        expectedSize: metadata.size,
        expectedModified: metadata.modified
      }, { timeoutMs: 60_000, signal });
      if (typeof result.data !== 'string' || !Number.isFinite(Number(result.nextOffset)) || Number(result.nextOffset) <= offset || Number(result.totalLength) !== metadata.size || Number(result.modified) !== metadata.modified) {
        throw new NativeBridgeError('The native host returned an invalid file chunk.', 'invalid_file_chunk');
      }
      const binary = atob(result.data);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
      chunks.push(bytes);
      offset = Number(result.nextOffset);
      onProgress?.({ loaded: offset, total: metadata.size });
    }

    const blob = new Blob(chunks, { type: metadata.contentType || 'application/octet-stream' });
    return new File([blob], metadata.name, {
      type: metadata.contentType || 'application/octet-stream',
      lastModified: metadata.modified || Date.now()
    });
  }

  async createZip(rootId, paths, destinationRelativePath = '', { archiveName } = {}) {
    this.#assertConnected();
    const safePaths = normalizePathList(paths, 500);
    if (!safePaths.length) throw new NativeBridgeError('Select at least one file or folder to archive.', 'empty_selection');
    const result = await this.bridge.request('createZip', {
      rootId,
      paths: safePaths,
      destinationRelativePath: normalizeRelativePath(destinationRelativePath),
      ...(archiveName ? { archiveName: String(archiveName) } : {})
    }, { timeoutMs: 10 * 60 * 1000 });
    return normalizeEntry({
      name: result.name,
      path: result.path,
      kind: 'file',
      size: result.size,
      modified: result.modified,
      isReparsePoint: false
    });
  }

  async extractZip(rootId, archiveRelativePath, destinationRelativePath = '') {
    this.#assertConnected();
    const result = await this.bridge.request('extractZip', {
      rootId,
      archiveRelativePath: requireRelativePath(archiveRelativePath),
      destinationRelativePath: normalizeRelativePath(destinationRelativePath)
    }, { timeoutMs: 10 * 60 * 1000 });
    return result;
  }

  async createFolder(rootId, parentRelativePath = '', name) {
    this.#assertConnected();
    const safeName = validateLeafName(name);
    return this.bridge.request('createFolder', {
      rootId,
      parentRelativePath: normalizeRelativePath(parentRelativePath),
      name: safeName
    }, { timeoutMs: 30_000 });
  }

  async renameItem(rootId, relativePath, newName) {
    this.#assertConnected();
    return this.bridge.request('renameItem', {
      rootId,
      relativePath: requireRelativePath(relativePath),
      newName: validateLeafName(newName)
    }, { timeoutMs: 30_000 });
  }

  async moveItems(rootId, paths, destinationRelativePath = '') {
    this.#assertConnected();
    const safePaths = normalizePathList(paths, 500);
    if (!safePaths.length) throw new NativeBridgeError('Select at least one item to move.', 'empty_selection');
    return this.bridge.request('moveItems', {
      rootId,
      paths: safePaths,
      destinationRelativePath: normalizeRelativePath(destinationRelativePath)
    }, { timeoutMs: 2 * 60 * 1000 });
  }

  async deleteItems(rootId, paths) {
    this.#assertConnected();
    const safePaths = normalizePathList(paths, 500);
    if (!safePaths.length) throw new NativeBridgeError('Select at least one item to delete.', 'empty_selection');
    return this.bridge.request('deleteItems', {
      rootId,
      paths: safePaths
    }, { timeoutMs: 2 * 60 * 1000 });
  }

  async uploadFile(rootId, destinationRelativePath, file, { signal, onProgress } = {}) {
    this.#assertConnected();
    if (!file || typeof file.name !== 'string' || typeof file.slice !== 'function' || !Number.isFinite(file.size)) {
      throw new NativeBridgeError('A browser File object is required for upload.', 'invalid_file');
    }
    if (file.size > 256 * 1024 * 1024) {
      throw new NativeBridgeError('Files larger than 256 MB cannot be added through drag and drop.', 'upload_too_large');
    }

    const started = await this.bridge.request('beginFileWrite', {
      rootId,
      destinationRelativePath: normalizeRelativePath(destinationRelativePath),
      name: validateLeafName(file.name),
      size: file.size
    }, { timeoutMs: 30_000, signal });
    const writeId = String(started.writeId || '');
    if (!writeId) throw new NativeBridgeError('The native host did not start the file transfer.', 'invalid_response');

    try {
      const chunkSize = Math.min(320 * 1024, Number(started.maximumChunkBytes) || 320 * 1024);
      let offset = 0;
      while (offset < file.size) {
        if (signal?.aborted) throw new NativeBridgeError('The file upload was cancelled.', 'aborted');
        const bytes = new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer());
        let binary = '';
        for (let index = 0; index < bytes.length; index++) binary += String.fromCharCode(bytes[index]);
        const result = await this.bridge.request('appendFileWriteChunk', {
          writeId,
          offset,
          data: btoa(binary)
        }, { timeoutMs: 60_000, signal });
        offset = Number(result.receivedBytes);
        if (!Number.isFinite(offset) || offset <= 0 || offset > file.size || Number(result.totalBytes) !== file.size) {
          throw new NativeBridgeError('The native host returned an invalid upload acknowledgement.', 'invalid_response');
        }
        onProgress?.({ loaded: offset, total: file.size, name: file.name });
      }
      return await this.bridge.request('finishFileWrite', { writeId }, { timeoutMs: 60_000, signal });
    } catch (error) {
      void this.bridge.request('cancelFileWrite', { writeId }, { timeoutMs: 10_000 }).catch(() => {});
      throw error;
    }
  }

  async search(query, {
    rootId,
    mode = 'filename',
    offset = 0,
    limit = 100,
    signal
  } = {}) {
    this.#assertConnected();
    const normalizedQuery = String(query || '').trim();
    if (!normalizedQuery) return emptySearchPage(mode, offset, limit);
    if (!rootId) throw new NativeBridgeError('Choose a registered folder before searching.', 'root_required');
    if (!['filename', 'content'].includes(mode)) {
      throw new NativeBridgeError('Choose filename or indexed-content search.', 'invalid_search_mode');
    }

    const safeLimit = Math.max(1, Math.min(MAX_SEARCH_PAGE_SIZE, Math.floor(Number(limit) || 100)));
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
    const searchId = globalThis.crypto?.randomUUID?.() || `search-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const result = await this.bridge.request('search', {
      searchId,
      rootId,
      query: normalizedQuery,
      mode,
      offset: safeOffset,
      limit: safeLimit
    }, { timeoutMs: 90_000, signal });

    return {
      results: (result.results || []).map((item) => normalizeSearchResult(item)),
      offset: Number(result.offset) || safeOffset,
      limit: Number(result.limit) || safeLimit,
      hasMore: Boolean(result.hasMore),
      maximumResults: Number(result.maximumResults) || 5000,
      searchSource: String(result.searchSource || 'windows-search'),
      mode: result.mode === 'content' ? 'content' : 'filename'
    };
  }

  disconnect() {
    this.bridge.disconnect();
    this.protocolInfo = null;
    this.capabilities = null;
  }

  #assertConnected() {
    if (!this.connected) throw new NativeBridgeError('Connect to the PocketFiles Windows host first.', 'not_connected');
  }
}

export function normalizeRelativePath(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.').join('/');
}

function normalizeRoot(root) {
  if (!root || typeof root.id !== 'string' || typeof root.path !== 'string') {
    throw new NativeBridgeError('The native host returned an invalid registered folder.', 'invalid_response');
  }
  return {
    id: root.id,
    name: String(root.name || root.path),
    path: root.path,
    addedAt: Number(root.addedAt) || 0
  };
}

function normalizeEntry(entry) {
  const path = normalizeRelativePath(entry.path);
  const kind = entry.kind === 'directory' ? 'directory' : 'file';
  return {
    name: String(entry.name || path.split('/').pop() || ''),
    path,
    kind,
    size: kind === 'file' && entry.size != null && Number.isFinite(Number(entry.size)) ? Number(entry.size) : null,
    modified: Number(entry.modified) || 0,
    metadataCheckedAt: Date.now(),
    isReparsePoint: Boolean(entry.isReparsePoint),
    native: true
  };
}

function normalizeSearchResult(item) {
  if (!item || typeof item.path !== 'string' || !item.path) {
    throw new NativeBridgeError('Windows Search returned a result without a relative path.', 'invalid_search_result');
  }
  const path = normalizeRelativePath(item.path);
  const kind = item.kind === 'directory' ? 'directory' : 'file';
  const numericSize = item.size == null ? null : Number(item.size);
  return {
    name: String(item.name || path.split('/').pop() || ''),
    path,
    kind,
    size: kind === 'file' && Number.isFinite(numericSize) ? numericSize : null,
    modified: Number(item.modified) || 0,
    metadataCheckedAt: Date.now(),
    isReparsePoint: false,
    native: true,
    searchSource: 'windows-search'
  };
}

function requireRelativePath(value) {
  const normalized = normalizeRelativePath(value);
  if (!normalized || normalized.split('/').some((part) => part === '..' || part.includes(':') || part.includes('\0'))) {
    throw new NativeBridgeError('A safe path relative to the approved folder is required.', 'invalid_relative_path');
  }
  return normalized;
}

function validateLeafName(value) {
  const name = String(value ?? '');
  if (!name || name !== name.trim() || name === '.' || name === '..' || /[\\/:*?"<>|\0]/.test(name) || /[. ]$/.test(name)) {
    throw new NativeBridgeError('Enter a valid Windows file or folder name.', 'invalid_name');
  }
  if (name.length > 240) throw new NativeBridgeError('Names must be 240 characters or fewer.', 'invalid_name');
  const stem = name.split('.')[0].toUpperCase();
  if (['CON', 'PRN', 'AUX', 'NUL'].includes(stem) || /^(COM|LPT)[1-9¹²³]$/.test(stem)) {
    throw new NativeBridgeError('That name is reserved by Windows.', 'invalid_name');
  }
  return name;
}

function normalizePathList(paths, maximum) {
  if (!Array.isArray(paths)) throw new NativeBridgeError('A list of relative paths is required.', 'invalid_request');
  if (paths.length > maximum) throw new NativeBridgeError(`Select no more than ${maximum} items at once.`, 'selection_limit');
  return [...new Set(paths.map(requireRelativePath))];
}

function normalizeMetadata(metadata) {
  if (!metadata || typeof metadata.name !== 'string' || typeof metadata.path !== 'string') {
    throw new NativeBridgeError('The native host returned invalid file metadata.', 'invalid_response');
  }
  return {
    ...normalizeEntry(metadata),
    created: Number(metadata.created) || 0,
    accessed: Number(metadata.accessed) || 0,
    extension: String(metadata.extension || ''),
    isHidden: Boolean(metadata.isHidden),
    isReadOnly: Boolean(metadata.isReadOnly),
    contentType: String(metadata.contentType || 'application/octet-stream')
  };
}

function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function emptySearchPage(mode, offset, limit) {
  return {
    results: [],
    offset: Math.max(0, Number(offset) || 0),
    limit: Math.max(1, Number(limit) || 100),
    hasMore: false,
    maximumResults: 5000,
    searchSource: 'windows-search',
    mode: mode === 'content' ? 'content' : 'filename'
  };
}
