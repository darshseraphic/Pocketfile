const HOST_NAME = 'com.pocketfiles.native';
const DEFAULT_TIMEOUT_MS = 20_000;

export class NativeBridgeError extends Error {
  constructor(message, code = 'native_error') {
    super(message);
    this.name = 'NativeBridgeError';
    this.code = code;
  }
}

/** Chromium Native Messaging client for the PocketFiles Windows host. */
export class NativeBridge {
  constructor({ hostName = HOST_NAME, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.hostName = hostName;
    this.timeoutMs = timeoutMs;
    this.port = null;
    this.connecting = null;
    this.pending = new Map();
    this.disconnectReason = null;
    this.protocolInfo = null;
  }

  get connected() {
    return Boolean(this.port);
  }

  async connect() {
    if (this.port && this.protocolInfo) return this.protocolInfo;
    if (this.connecting) return this.connecting;

    this.connecting = (async () => {
      if (!globalThis.chrome?.runtime?.connectNative) {
        throw new NativeBridgeError('Native messaging is not available in this browser.', 'unsupported');
      }

      let port;
      try {
        port = chrome.runtime.connectNative(this.hostName);
      } catch (error) {
        throw new NativeBridgeError(error?.message || 'Could not start the PocketFiles native host.', 'host_unavailable');
      }

      this.port = port;
      this.disconnectReason = null;
      port.onMessage.addListener((message) => this.#handleMessage(message));
      port.onDisconnect.addListener(() => this.#handleDisconnect());

      try {
        const info = await this.request('handshake', {}, { timeoutMs: 10_000 });
        if (info?.protocol !== 'pocketfiles.native' || info?.protocolVersion !== 1 || info?.platform !== 'windows') {
          throw new NativeBridgeError('The installed native host uses an unsupported protocol.', 'protocol_mismatch');
        }
        this.protocolInfo = info;
        return info;
      } catch (error) {
        this.#disconnect();
        throw error;
      }
    })();

    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  async request(method, params = {}, { timeoutMs = this.timeoutMs } = {}) {
    if (!this.port) throw new NativeBridgeError('The PocketFiles native host is not connected.', 'not_connected');
    const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new NativeBridgeError(`The native host did not respond to ${method}.`, 'timeout'));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.port.postMessage({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new NativeBridgeError(error?.message || 'Could not send a message to the native host.', 'send_failed'));
      }
    });
  }

  disconnect() {
    this.#disconnect();
  }

  #handleMessage(message) {
    if (!message || typeof message.id !== 'string') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;

    clearTimeout(pending.timer);
    this.pending.delete(message.id);
    if (message.ok) {
      pending.resolve(message.result);
    } else {
      const error = message.error || {};
      pending.reject(new NativeBridgeError(error.message || 'The native host rejected the request.', error.code || 'native_error'));
    }
  }

  #handleDisconnect() {
    const runtimeError = chrome.runtime?.lastError;
    this.disconnectReason = runtimeError?.message || 'The native messaging connection was closed.';
    this.port = null;
    this.protocolInfo = null;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new NativeBridgeError(this.disconnectReason, 'disconnected'));
      this.pending.delete(id);
    }
  }

  #disconnect() {
    const port = this.port;
    this.port = null;
    this.protocolInfo = null;
    try { port?.disconnect(); } catch (_) {}
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new NativeBridgeError('The native messaging connection was closed.', 'disconnected'));
      this.pending.delete(id);
    }
  }
}

export { HOST_NAME as POCKETFILES_NATIVE_HOST_NAME };
