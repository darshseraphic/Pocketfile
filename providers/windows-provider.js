import { NativeBridge, NativeBridgeError } from '../native-bridge.js';

const MAX_PAGE_SIZE = 250;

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
