import { WindowsProvider } from './providers/windows-provider.js';

/** The extension-facing provider registry. Browser FS APIs remain the fallback. */
export class FileProviderRegistry {
  constructor() {
    this.windows = new WindowsProvider();
    this.active = 'browser';
  }

  async connectWindows() {
    await this.windows.connect();
    return this.windows;
  }

  useWindows() {
    this.active = 'windows';
    return this.windows;
  }

  useBrowser() {
    this.active = 'browser';
  }

  get isWindowsActive() {
    return this.active === 'windows';
  }
}

export const fileProviders = new FileProviderRegistry();
