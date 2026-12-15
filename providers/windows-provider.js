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

  async listDirectory(rootId, relativePath = '', { offset = 0, limit = 100 } = {}) {
    this.#assertConnected();
    const safeLimit = Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(Number(limit) || 100)));
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
    const result = await this.bridge.request('listDirectory', {
      rootId,
      relativePath: normalizeRelativePath(relativePath),
      offset: safeOffset,
      limit: safeLimit
    });

    return {
      rootId: result.rootId,
      relativePath: normalizeRelativePath(result.relativePath),
      records: (result.entries || []).map((entry) => normalizeEntry(entry)),
      totalCount: Number(result.totalCount) || 0,
      nextCursor: result.nextOffset == null ? null : String(result.nextOffset),
      hasMore: Boolean(result.hasMore)
    };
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
