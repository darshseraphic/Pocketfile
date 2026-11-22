import {
  deleteIndexRecords,
  deleteIndexRoot,
  getIndexRecords,
  getStoredHandle,
  putIndexRecords,
  setIndexMetadata,
  setStoredHandle
} from './index-db.js';
import { reconcileDirectory } from './indexer.js';

(() => {
  const $ = (selector) => document.querySelector(selector);
  const state = {
    root: null,
    current: null,
    currentPath: [],
    records: [],
    recordMap: new Map(),
    rootId: null,
    permissionGranted: false,
    reconnecting: false,
    indexingPromise: null,
    indexingRootId: null,
    searchWorker: null,
    searchRequestId: 0,
    searchQuery: '',
    searchResultQuery: null,
    searchResults: [],
    searchDebounceTimer: null,
    selected: new Set(),
    favorites: new Set(),
    recents: [],
    view: 'all',
    grid: false,
    activePreview: null,
    previewUrl: null,
    toastTimer: null,
    themePreference: 'system'
  };

  async function idbGet(key) { return getStoredHandle(key); }
  async function idbSet(key, value) { return setStoredHandle(key, value); }

  const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const basename = (path) => path.split('/').filter(Boolean).pop() || path;
  const parentPath = (path) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const extOf = (name) => name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  const formatSize = (bytes) => {
    if (bytes == null) return 'Folder';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  };
  const formatDate = (value) => value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

  function toast(message, duration = 2500) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('visible'), duration);
  }
  function setFooter(message) { $('#footer-status').textContent = message; }
  function setConnected(connected, label = 'Connected') {
    const el = $('#connection-indicator');
    el.classList.toggle('connected', connected);
    el.querySelector('span').textContent = label;
  }
  function setScan(active, message = 'Indexing folder…') {
    const status = $('#scan-status');
    status.hidden = !active;
    status.setAttribute('aria-busy', String(active));
    $('#scan-status-text').textContent = message;
  }

  function setReconnectBusy(active) {
    for (const selector of ['#connect-button', '#empty-connect-button', '#choose-folder-button']) {
      const button = $(selector);
      if (!button) continue;
      button.disabled = active;
      if (active) button.setAttribute('aria-busy', 'true');
      else button.removeAttribute('aria-busy');
    }
  }

  function setFolderActionLabel(label) {
    const button = $('#connect-button');
    const text = button?.querySelector('span');
    if (text) text.textContent = label;
    if (button) button.setAttribute('aria-label', label);

    const emptyButton = $('#empty-connect-button');
    if (emptyButton) emptyButton.textContent = label === 'Reconnect folder' ? label : 'Choose a folder';

    const chooseButton = $('#choose-folder-button');
    if (chooseButton) chooseButton.hidden = label !== 'Reconnect folder';
  }

  function handleFolderAction() {
    if (state.root && !state.permissionGranted) return reconnectSavedFolder();
    return connectFolder();
  }

  function effectiveTheme() {
    if (state.themePreference !== 'system') return state.themePreference;
    return systemThemeQuery?.matches ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    const preference = ['system', 'light', 'dark'].includes(theme) ? theme : 'system';
    state.themePreference = preference;

    if (preference === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', preference);

    const activeTheme = effectiveTheme();
    const button = $('#theme-toggle');
    button.dataset.activeTheme = activeTheme;
    button.setAttribute('aria-label', `Switch to ${activeTheme === 'dark' ? 'light' : 'dark'} theme`);
    button.setAttribute('aria-pressed', String(activeTheme === 'dark'));
    button.removeAttribute('title');
  }

  async function setTheme(theme) {
    if (!['system', 'light', 'dark'].includes(theme)) return;
    applyTheme(theme);
    await chrome.storage.local.set({ theme, themePreferenceVersion: 3 });
  }

  async function loadPreferences() {
    const saved = await chrome.storage.local.get(['theme', 'themePreferenceVersion', 'favorites', 'recents']);
    // System is the new default. Preserve explicit preferences from this version onward.
    const theme = saved.themePreferenceVersion === 3 && ['system', 'light', 'dark'].includes(saved.theme)
      ? saved.theme
      : 'system';
    applyTheme(theme);
    if (saved.themePreferenceVersion !== 3 || saved.theme !== theme) {
      await chrome.storage.local.set({ theme, themePreferenceVersion: 3 });
    }
    state.favorites = new Set(saved.favorites || []);
    state.recents = saved.recents || [];
  }

  const systemThemeQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (systemThemeQuery?.addEventListener) {
    systemThemeQuery.addEventListener('change', () => {
      if (state.themePreference === 'system') applyTheme('system');
    });
  } else if (systemThemeQuery?.addListener) {
    systemThemeQuery.addListener(() => {
      if (state.themePreference === 'system') applyTheme('system');
    });
  }
  async function persistFavorites() {
    await chrome.storage.local.set({ favorites: [...state.favorites] });
  }
  async function persistRecents() {
    await chrome.storage.local.set({ recents: state.recents.slice(0, 20) });
  }

  async function ensurePermission(handle, mode = 'readwrite', ask = false) {
    if (!handle) return false;
    let permission = await handle.queryPermission({ mode });
    if (permission === 'granted') return true;
    if (ask) permission = await handle.requestPermission({ mode });
    return permission === 'granted';
  }

  async function connectFolder() {
    if (!('showDirectoryPicker' in window)) {
      toast('Folder access is not supported in this browser. Try Chrome or Edge on desktop.');
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ id: 'pocketfiles-root', mode: 'readwrite' });
      const granted = await ensurePermission(handle, 'readwrite', true);
      if (!granted) { toast('Folder permission was not granted.'); return; }

      const previousHandle = await idbGet('root');
      const previousRootId = await idbGet('root-id');
      let sameRoot = false;
      if (previousHandle && previousRootId && typeof handle.isSameEntry === 'function') {
        try { sameRoot = await handle.isSameEntry(previousHandle); } catch (_) {}
      }
      state.rootId = sameRoot ? previousRootId : crypto.randomUUID();
      state.permissionGranted = true;
      state.root = handle;
      state.current = handle;
      state.currentPath = [];
      state.selected.clear();
      if (!sameRoot) {
        state.records = [];
        state.recordMap.clear();
        state.searchResults = [];
        state.searchResultQuery = null;
        $('#search-input').value = '';
        queueSearch('');
        setScan(false);
        setFooter('Loading local index');
      }
      setConnected(true, handle.name);
      setFolderActionLabel('Change folder');
      render();
      await Promise.all([idbSet('root', handle), idbSet('root-id', state.rootId)]);
      await indexRoot();
      if (previousRootId && previousRootId !== state.rootId) {
        try {
          await deleteIndexRoot(previousRootId);
        } catch (cleanupError) {
          console.warn('PocketFiles could not remove the previous folder index:', cleanupError);
        }
      }
      toast(`Connected ${handle.name}`);
    } catch (error) {
      if (error?.name !== 'AbortError') {
        console.error(error);
        toast('Could not connect that folder.');
      }
    }
  }

  async function restoreFolder() {
    try {
      const handle = await idbGet('root');
      if (!handle) return;

      state.rootId = await idbGet('root-id');
      if (!state.rootId) {
        state.rootId = crypto.randomUUID();
        await idbSet('root-id', state.rootId);
      }

      // Restore the saved handle and let indexRoot hydrate IndexedDB before it
      // checks permission. A permission prompt must never hide the cached index.
      state.root = handle;
      state.current = handle;
      state.currentPath = [];
      state.permissionGranted = false;
      setConnected(false, 'Checking folder');
      setFolderActionLabel('Reconnect folder');
      await indexRoot();
    } catch (error) {
      console.warn('Could not restore PocketFiles folder handle:', error);
      setConnected(false, 'Folder unavailable');
      setFooter('Saved folder could not be restored');
    }
  }

  async function requestRootPermissionFromGesture() {
    const handle = state.root;
    if (!handle) return false;
    if (state.permissionGranted) return true;

    // This function is called directly by explicit user actions. Keep the
    // requestPermission call ahead of any asynchronous storage or filesystem
    // work so Chrome's transient user activation is still available.
    if (typeof handle.requestPermission !== 'function') return false;
    const permission = await handle.requestPermission({ mode: 'readwrite' });
    if (permission !== 'granted') return false;

    state.permissionGranted = true;
    setConnected(true, handle.name);
    setScan(true, `Connected to ${handle.name}. Preparing your files…`);
    try { await resolveCurrentDirectory(); }
    catch (_) { state.currentPath = []; state.current = handle; }
    return true;
  }

  async function reconnectSavedFolder() {
    const handle = state.root;
    if (!handle) return connectFolder();
    if (state.reconnecting) return;

    // Give immediate feedback before requesting permission. Keep this setup
    // synchronous so requestPermission still runs in the original click gesture.
    state.reconnecting = true;
    setReconnectBusy(true);
    setFolderActionLabel('Connecting…');
    setConnected(false, 'Connecting…');
    setScan(true, `Connecting to ${handle.name}…`);
    setFooter('Requesting folder access…');

    try {
      const granted = await requestRootPermissionFromGesture();
      if (!granted) {
        setScan(false);
        setConnected(false, 'Permission needed');
        setFolderActionLabel('Reconnect folder');
        setFooter('Cached index · permission required to update');
        toast('Folder access was not granted. Your saved index is still available.');
        return;
      }

      setConnected(true, handle.name);
      setScan(true, `Connected. Checking ${handle.name}…`);
      setFooter(state.records.length ? 'Checking saved index' : 'Building local index');
      await indexRoot();
      if (state.permissionGranted) toast(`Reconnected ${handle.name}`);
    } catch (error) {
      console.warn('PocketFiles could not reconnect the saved folder:', describeError(error));
      state.permissionGranted = false;
      setScan(false);
      setConnected(false, 'Permission needed');
      setFolderActionLabel('Reconnect folder');
      setFooter('Cached index · permission required to update');
      toast('Could not reconnect the saved folder. You can choose it again.');
    } finally {
      state.reconnecting = false;
      setFolderActionLabel(state.permissionGranted ? 'Change folder' : 'Reconnect folder');
      setReconnectBusy(false);
    }
  }

  function describeError(error) {
    const name = error?.name || 'Error';
    const message = typeof error?.message === 'string' && error.message.trim()
      ? error.message.trim()
      : String(error);
    return `${name}: ${message}`;
  }

  function sortRecords(records) {
    return records.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name));
  }

  function rebuildRecordMap(records) {
    state.records = sortRecords(records);
    state.recordMap = new Map(state.records.map((record) => [record.path, record]));
  }

  function ensureSearchWorker() {
    if (state.searchWorker) return state.searchWorker;
    if (typeof Worker === 'undefined') return null;

    try {
      const worker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
      worker.addEventListener('message', (event) => {
        const message = event.data || {};
        if (message.type !== 'results' || message.id !== state.searchRequestId) return;
        state.searchResults = (message.paths || []).map((path) => state.recordMap.get(path)).filter(Boolean);
        state.searchResultQuery = state.searchQuery;
        render();
      });
      worker.addEventListener('error', (error) => {
        console.warn('PocketFiles search worker failed; using the local fallback:', error);
        try { worker.terminate(); } catch (_) {}
        if (state.searchWorker === worker) state.searchWorker = null;
        if (state.searchQuery) runSearchFallback(state.searchQuery, state.searchRequestId);
      });
      state.searchWorker = worker;
      return worker;
    } catch (error) {
      console.warn('PocketFiles could not start its search worker:', error);
      return null;
    }
  }

  function workerRecord(record) {
    return { path: record.path, name: record.name };
  }

  function initializeSearchIndex(records) {
    state.searchResults = [];
    state.searchResultQuery = null;
    const worker = ensureSearchWorker();
    if (worker) {
      worker.postMessage({
        type: 'index',
        records: records.map(workerRecord)
      });
    }
  }

  function updateSearchIndex(upsert = [], remove = []) {
    const worker = ensureSearchWorker();
    if (worker) {
      worker.postMessage({
        type: 'update',
        upsert: upsert.map(workerRecord),
        remove
      });
    }
  }

  function runSearchFallback(query, requestId) {
    const normalized = query.toLocaleLowerCase();
    const results = state.records.filter((record) => `${record.name} ${record.path}`.toLocaleLowerCase().includes(normalized));
    if (requestId !== state.searchRequestId) return;
    state.searchResults = results;
    state.searchResultQuery = query;
    render();
  }

  function queueSearch(query) {
    state.searchQuery = query;
    const requestId = ++state.searchRequestId;
    state.searchResults = [];
    state.searchResultQuery = query ? null : '';
    if (state.searchDebounceTimer) clearTimeout(state.searchDebounceTimer);
    if (!query) return;

    state.searchDebounceTimer = setTimeout(() => {
      const worker = ensureSearchWorker();
      if (!worker) {
        runSearchFallback(query, requestId);
        return;
      }
      worker.postMessage({ type: 'search', id: requestId, query });
    }, 45);
  }

  async function indexRoot() {
    if (!state.root) return;

    while (state.indexingPromise) {
      if (state.indexingRootId === state.rootId) return state.indexingPromise;
      const activeIndexing = state.indexingPromise;
      await activeIndexing;
    }

    const rootHandle = state.root;
    if (!state.rootId) {
      state.rootId = crypto.randomUUID();
      await idbSet('root-id', state.rootId);
    }
    const rootId = state.rootId;
    const isCurrentRoot = () => state.rootId === rootId;

    const operation = (async () => {
      try {
        // Always hydrate the persisted catalogue before checking filesystem
        // permission. Directory handles and metadata can be restored from
        // IndexedDB even when Chrome has reset the permission to "prompt".
        const cachedRecords = await getIndexRecords(rootId);
        if (!isCurrentRoot()) return;
        rebuildRecordMap(cachedRecords.map((record) => ({ ...record, file: null })));
        initializeSearchIndex(state.records);
        const activeQuery = $('#search-input').value.trim();
        if (activeQuery) queueSearch(activeQuery);
        try {
          await resolveCurrentDirectory();
        } catch (_) {
          state.currentPath = [];
          state.current = rootHandle;
        }
        $('#search-hint').textContent = `Search ${rootHandle.name} and its subfolders`;
        render();

        let permission = 'denied';
        try {
          permission = await rootHandle.queryPermission({ mode: 'readwrite' });
        } catch (permissionError) {
          console.debug('PocketFiles could not query the saved folder permission:', permissionError);
        }

        if (!isCurrentRoot()) return;
        if (permission !== 'granted') {
          state.permissionGranted = false;
          setConnected(false, 'Permission needed');
          setFolderActionLabel('Reconnect folder');
          setScan(false);
          setFooter(state.records.length
            ? `${state.records.length.toLocaleString()} cached items · Reconnect to check for changes`
            : 'Folder permission required to build the index');
          if (!state.records.length) render();
          return;
        }

        state.permissionGranted = true;
        setConnected(true, rootHandle.name);
        if (!state.reconnecting) setFolderActionLabel('Change folder');
        setFooter(state.records.length ? `${state.records.length.toLocaleString()} items cached · Checking for changes` : 'Building local index');
        render();
        setScan(true, `Checking ${rootHandle.name}…`);
        const summary = await reconcileDirectory(rootHandle, cachedRecords, {
          onBatch: async (batch) => {
            await putIndexRecords(rootId, batch);
          },
          onProgress: (visited) => {
            if (isCurrentRoot()) setScan(true, `Checking… ${visited.toLocaleString()} items visited`);
          }
        });

        if (summary.deletedPaths.length) {
          await deleteIndexRecords(rootId, summary.deletedPaths);
        }
        if (!isCurrentRoot()) return;

        rebuildRecordMap(summary.records);
        updateSearchIndex(summary.changedRecords, summary.deletedPaths);
        await setIndexMetadata(rootId, {
          rootName: rootHandle.name,
          lastReconciledAt: Date.now(),
          recordCount: state.records.length,
          skippedDirectories: summary.skippedDirectories,
          skippedFiles: summary.skippedFiles,
          schemaVersion: 1
        });

        state.currentPath = state.currentPath.filter(Boolean);
        try {
          await resolveCurrentDirectory();
        } catch (pathError) {
          console.warn('PocketFiles reset a stale folder location:', describeError(pathError));
          state.currentPath = [];
          state.current = rootHandle;
        }

        setScan(false);
        const indexedCount = state.records.length.toLocaleString();
        const skippedCount = summary.skippedDirectories + summary.skippedFiles;
        setFooter(`${indexedCount} items indexed${skippedCount ? ` · ${skippedCount.toLocaleString()} unavailable` : ''}`);
        $('#search-hint').textContent = `Search ${rootHandle.name} and its subfolders`;
        if (skippedCount) {
          toast(`Indexed ${indexedCount} items. ${skippedCount.toLocaleString()} unavailable entries were retained or skipped.`);
        }

        // Re-run an active query against the reconciled catalogue.
        if ($('#search-input').value.trim()) queueSearch($('#search-input').value.trim());
        render();
      } catch (error) {
        if (!isCurrentRoot()) return;
        const detail = describeError(error);
        console.error('PocketFiles could not reconcile the selected folder:', detail, error);
        setScan(false);
        setFooter('Index check failed');
        if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
          state.permissionGranted = false;
          setConnected(false, 'Permission needed');
          setFolderActionLabel('Reconnect folder');
          toast('Folder access was denied. Reconnect the folder and grant permission.');
        } else if (error?.name === 'NotFoundError') {
          toast('The selected folder is no longer available. Reconnect it and try again.');
        } else {
          toast(`Could not update the local index (${error?.name || 'filesystem error'}). Cached results were preserved.`);
        }
        // A scan can fail after one or more safe metadata batches have committed.
        // Re-hydrate those committed records so the visible catalogue and worker agree.
        try {
          const savedRecords = await getIndexRecords(rootId);
          if (!isCurrentRoot()) return;
          rebuildRecordMap(savedRecords.map((record) => ({ ...record, file: null })));
          initializeSearchIndex(state.records);
          const activeQuery = $('#search-input').value.trim();
          if (activeQuery) queueSearch(activeQuery);
        } catch (storageError) {
          console.warn('PocketFiles could not reload the last committed index:', storageError);
        }
        render();
      }
    })();

    const trackedOperation = operation.finally(() => {
      if (state.indexingPromise === trackedOperation) {
        state.indexingPromise = null;
        state.indexingRootId = null;
      }
    });
    state.indexingPromise = trackedOperation;
    state.indexingRootId = rootId;
    return trackedOperation;
  }

  async function refreshIndex() {
    const activeIndexing = state.indexingPromise;
    if (activeIndexing) await activeIndexing;
    await indexRoot();
  }

  async function resolveCurrentDirectory() {
    if (!state.root) return;

    if (!state.permissionGranted && state.currentPath.length) {
      const cachedPath = state.currentPath.join('/');
      const cachedDirectory = state.recordMap.get(cachedPath);
      state.current = cachedDirectory?.kind === 'directory' ? cachedDirectory.handle : state.root;
      return;
    }

    let handle = state.root;
    for (const part of state.currentPath) {
      handle = await handle.getDirectoryHandle(part);
    }
    state.current = handle;
  }

  function folderSvg() { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7A2.5 2.5 0 0 1 6 4.5h4l2 2h6A2.5 2.5 0 0 1 20.5 9v8A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17V7Z"/><path d="M3.8 9.5h16.4"/></svg>'; }
  function fileSvg(ext, isFolder) {
    if (isFolder) return folderSvg();
    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'heic'].includes(ext)) return '<svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="16" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m4.5 17 5-5 3 3 2.5-2.5 4.5 4.5"/></svg>';
    if (['pdf'].includes(ext)) return '<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M14 3.5v4h4M8 14h8M8 17h5"/></svg>';
    if (['zip', 'rar', '7z', 'gz', 'tar'].includes(ext)) return '<svg viewBox="0 0 24 24"><path d="M7 3.5h10v17H7z"/><path d="M10 3.5v3h4v-3m-4 6h4m-4 3h4m-4 3h4m-4 3h4"/></svg>';
    return '<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M14 3.5v4h4M8 12h8M8 15h8M8 18h5"/></svg>';
  }

  function renderBreadcrumbs() {
    const rootName = state.root?.name || 'Folder';
    const parts = [rootName, ...state.currentPath];
    const html = parts.map((part, index) => {
      const active = index === parts.length - 1;
      return `${index ? '<span class="crumb-sep">/</span>' : ''}<button class="crumb ${active ? 'current' : ''}" data-crumb-index="${index}" type="button" ${active ? 'aria-current="page"' : ''}>${escapeHTML(part)}</button>`;
    }).join('');
    $('#breadcrumbs').innerHTML = html;
    $('#breadcrumbs').querySelectorAll('[data-crumb-index]').forEach((button) => button.addEventListener('click', async () => {
      const index = Number(button.dataset.crumbIndex);
      state.currentPath = state.currentPath.slice(0, Math.max(0, index));
      state.selected.clear();
      await resolveCurrentDirectory();
      $('#search-input').value = '';
      queueSearch('');
      state.view = 'all';
      updateTabs(); render();
    }));
    $('#up-button').disabled = state.currentPath.length === 0 || state.view !== 'all' || Boolean($('#search-input').value.trim());
    $('#refresh-button').disabled = !state.root;
  }

  function getVisibleRecords() {
    const query = $('#search-input').value.trim();
    let results;
    if (query) {
      results = state.searchResultQuery === query ? state.searchResults : [];
    } else if (state.view === 'recent') {
      results = state.recents.map((item) => state.recordMap.get(item.path)).filter(Boolean);
    } else if (state.view === 'favorites') {
      results = [...state.favorites].map((path) => state.recordMap.get(path)).filter(Boolean);
    } else {
      const currentKey = state.currentPath.join('/');
      results = state.records.filter((record) => parentPath(record.path) === currentKey);
    }
    return results.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name));
  }

  function render() {
    if (!state.root) return;
    renderBreadcrumbs();
    const query = $('#search-input').value.trim();
    const records = getVisibleRecords();
    $('#item-count').textContent = `${records.length} ${records.length === 1 ? 'item' : 'items'}`;
    $('#selection-toolbar').hidden = state.selected.size === 0;
    $('#selection-count').textContent = `${state.selected.size} selected`;
    $('#extract-button').hidden = !(state.selected.size === 1 && extOf(basename([...state.selected][0])) === 'zip');
    $('#file-list').classList.toggle('grid-layout', state.grid);
    if (!records.length) {
      let title = 'No files here';
      let message = 'This folder is empty. Try another folder or search term.';
      if (!state.permissionGranted && !state.records.length) {
        title = 'Folder access needed';
        message = 'Reconnect your saved folder to build its local index. No files have been removed.';
      } else if (query && state.searchResultQuery !== query) { title = 'Searching…'; message = 'Checking the local search index.'; }
      else if (query) { title = 'No matches found'; message = `No files or folders match “${query}”. Try a shorter search.`; }
      else if (state.view === 'favorites') { title = 'No favorites yet'; message = 'Use the star beside a file or folder to keep it close.'; }
      else if (state.view === 'recent') { title = 'Nothing recent'; message = 'Files you preview or download will appear here.'; }
      $('#file-list').innerHTML = `<div class="empty-state"><div class="empty-icon">${folderSvg()}</div><h2>${escapeHTML(title)}</h2><p>${escapeHTML(message)}</p></div>`;
      return;
    }
    $('#file-list').innerHTML = records.map((record) => renderRecord(record)).join('');
    wireRows();
  }

  function renderRecord(record) {
    const isFolder = record.kind === 'directory';
    const ext = extOf(record.name);
    const favorite = state.favorites.has(record.path);
    const selected = state.selected.has(record.path);
    const sizeText = isFolder ? 'Folder' : formatSize(record.size);
    const metaText = isFolder ? 'Folder' : `${sizeText} · ${formatDate(record.modified)}`;
    return `<article class="file-row ${selected ? 'selected' : ''}" role="listitem" data-path="${escapeHTML(record.path)}" draggable="${!isFolder && Boolean(record.file)}">
      <input class="file-select" type="checkbox" aria-label="Select ${escapeHTML(record.name)}" ${selected ? 'checked' : ''}>
      <button class="file-open" type="button" aria-label="${isFolder ? 'Open folder' : 'Preview file'} ${escapeHTML(record.name)}">
        <span class="file-icon ${isFolder ? 'folder' : ''}">${fileSvg(ext, isFolder)}</span>
        <span class="file-info"><span class="file-name">${escapeHTML(record.name)}</span><span class="file-sub"><span>${escapeHTML(metaText)}</span></span></span>
      </button>
      <span class="row-actions">
        <button class="row-action favorite-button ${favorite ? 'is-favorite' : ''}" type="button" aria-label="${favorite ? 'Remove from' : 'Add to'} favorites" title="${favorite ? 'Remove favorite' : 'Add favorite'}"><svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg></button>
        ${!isFolder ? `<button class="row-action download-one" type="button" aria-label="Download ${escapeHTML(record.name)}" title="Download"><svg viewBox="0 0 24 24"><path d="M12 3v12m-4-4 4 4 4-4M4 19h16"/></svg></button>` : ''}
      </span>
    </article>`;
  }

  function wireRows() {
    $('#file-list').querySelectorAll('.file-row').forEach((row) => {
      const path = row.dataset.path;
      const record = state.recordMap.get(path);
      row.querySelector('.file-select').addEventListener('change', (event) => {
        if (event.target.checked) state.selected.add(path); else state.selected.delete(path);
        render();
      });
      row.querySelector('.file-open').addEventListener('click', async () => {
        if (record.kind === 'directory') {
          state.currentPath = path.split('/');
          state.selected.clear();
          state.view = 'all'; updateTabs(); $('#search-input').value = '';
          await resolveCurrentDirectory(); render();
        } else await previewRecord(record);
      });
      row.querySelector('.favorite-button').addEventListener('click', async () => {
        if (state.favorites.has(path)) state.favorites.delete(path); else state.favorites.add(path);
        await persistFavorites(); render();
      });
      row.querySelector('.download-one')?.addEventListener('click', () => downloadRecord(record));
      if (record.kind === 'file') {
        row.addEventListener('dragstart', (event) => {
          try {
            // A cached record becomes draggable after reconciliation hydrates its File object.
            if (!record.file) {
              event.preventDefault();
              toast(state.permissionGranted
                ? 'This file is still being checked. Try dragging it again shortly.'
                : 'Reconnect the folder before dragging files.');
              return;
            }
            event.dataTransfer.effectAllowed = 'copy';
            event.dataTransfer.items.add(record.file);
            event.dataTransfer.setData('text/plain', record.name);
            row.classList.add('dragging');
          } catch (error) {
            event.preventDefault(); toast('Could not prepare this file for dragging.');
          }
        });
        row.addEventListener('dragend', () => row.classList.remove('dragging'));
      }
    });
  }

  function updateTabs() {
    const nav = $('.view-tabs');
    const tabs = [...nav.querySelectorAll('.view-tab')];
    let activeTab = null;
    tabs.forEach((button) => {
      const active = button.dataset.view === state.view;
      button.classList.toggle('active', active);
      if (active) activeTab = button;
    });
    if (activeTab) {
      nav.style.setProperty('--tab-indicator-x', `${activeTab.offsetLeft + 10}px`);
      nav.style.setProperty('--tab-indicator-width', `${Math.max(16, activeTab.offsetWidth - 20)}px`);
      nav.classList.add('is-ready');
    }
  }

  async function markRecent(record) {
    state.recents = [{ path: record.path, at: Date.now() }, ...state.recents.filter((item) => item.path !== record.path)].slice(0, 20);
    await persistRecents();
  }

  async function previewRecord(record) {
    if (!state.permissionGranted) {
      toast('Reconnect the folder before opening files. Your saved catalogue is still available.');
      return;
    }
    let file;
    try {
      file = await record.handle.getFile();
    } catch (error) {
      if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
        state.permissionGranted = false;
        setConnected(false, 'Permission needed');
        setFolderActionLabel('Reconnect folder');
        setFooter(`${state.records.length.toLocaleString()} cached items · Reconnect to access files`);
        toast('Folder permission is no longer available. Reconnect the folder and try again.');
      } else {
        console.warn('PocketFiles could not open the selected file:', describeError(error));
        toast('Could not open this file.');
      }
      return;
    }
    await markRecent(record);
    state.activePreview = { record, file };
    $('#preview-name').textContent = file.name;
    $('#preview-meta').textContent = `${formatSize(file.size)} · Modified ${formatDate(file.lastModified)}`;
    $('#preview-type').textContent = (extOf(file.name) || 'FILE').toUpperCase().slice(0, 8);
    const content = $('#preview-content');
    content.innerHTML = '';
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = URL.createObjectURL(file);
    const ext = extOf(file.name);
    if (file.type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(ext)) {
      const image = document.createElement('img'); image.src = state.previewUrl; image.alt = file.name; content.append(image);
    } else if (file.type === 'application/pdf' || ext === 'pdf') {
      const frame = document.createElement('iframe'); frame.src = state.previewUrl; frame.title = `${file.name} preview`; content.append(frame);
    } else if (['txt', 'md', 'json', 'csv', 'js', 'ts', 'css', 'html', 'xml', 'log', 'yaml', 'yml'].includes(ext) && file.size <= 2 * 1024 * 1024) {
      const pre = document.createElement('pre'); pre.textContent = await file.text(); content.append(pre);
    } else {
      content.innerHTML = `<div class="preview-unsupported">Preview is not available for this file type.<br><br>You can still download it or drag it into a supported upload field.</div>`;
    }
    $('#preview-dialog').showModal();
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = filename; anchor.style.display = 'none';
    document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function downloadRecord(record) {
    try {
      if (!state.permissionGranted) {
        toast('Reconnect the folder before downloading files.');
        return;
      }
      const file = await record.handle.getFile();
      saveBlob(file, file.name);
      await markRecent(record);
      toast(`Preparing ${file.name}`);
    } catch (error) {
      console.error(error);
      if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
        state.permissionGranted = false;
        setConnected(false, 'Permission needed');
        setFolderActionLabel('Reconnect folder');
        setFooter(`${state.records.length.toLocaleString()} cached items · Reconnect to access files`);
        toast('Folder permission is no longer available. Reconnect the folder and try again.');
      } else {
        toast('Could not download this file.');
      }
    }
  }

  async function collectFiles(handle, basePath, output) {
    // ZIP collection follows the same iterative, uncapped traversal as indexing.
    const pending = [{ handle, basePath, isRoot: true }];
    while (pending.length) {
      const current = pending.pop();
      try {
        for await (const [name, child] of current.handle.entries()) {
          const path = current.basePath ? `${current.basePath}/${name}` : name;
          if (child.kind === 'directory') {
            pending.push({ handle: child, basePath: path, isRoot: false });
          } else {
            try {
              const file = await child.getFile();
              output.push({ name: path, data: new Uint8Array(await file.arrayBuffer()) });
            } catch (error) {
              console.debug(`PocketFiles skipped unavailable ZIP source ${path}:`, describeError(error));
            }
          }
        }
      } catch (error) {
        if (current.isRoot) throw error;
        console.debug(`PocketFiles skipped unreadable ZIP folder ${current.basePath}:`, describeError(error));
      }
    }
  }

  async function selectedEntries() {
    const output = [];
    const chosen = [...state.selected].map((path) => state.recordMap.get(path)).filter(Boolean);
    for (const record of chosen) {
      if (record.kind === 'directory') {
        const files = [];
        await collectFiles(record.handle, basename(record.path), files);
        output.push(...files);
      } else {
        const file = await record.handle.getFile();
        output.push({ name: record.name, data: new Uint8Array(await file.arrayBuffer()) });
      }
    }
    const seen = new Set();
    return output.filter((entry) => !seen.has(entry.name) && seen.add(entry.name));
  }

  async function collectClipboardEntries(handle, basePath, output) {
    // Preserve folder paths without a hidden depth or item-count cutoff.
    const pending = [{ handle, basePath, isRoot: true }];
    while (pending.length) {
      const current = pending.pop();
      output.push({ name: current.basePath, kind: 'directory' });
      try {
        for await (const [name, child] of current.handle.entries()) {
          const path = current.basePath ? `${current.basePath}/${name}` : name;
          if (child.kind === 'directory') {
            pending.push({ handle: child, basePath: path, isRoot: false });
          } else {
            try {
              const file = await child.getFile();
              output.push({ name: path, kind: 'file', file });
            } catch (error) {
              console.debug(`PocketFiles skipped unavailable clipboard source ${path}:`, describeError(error));
            }
          }
        }
      } catch (error) {
        if (current.isRoot) throw error;
        console.debug(`PocketFiles skipped unreadable clipboard folder ${current.basePath}:`, describeError(error));
      }
    }
  }

  async function selectedClipboardEntries() {
    const output = [];
    const chosen = [...state.selected].map((path) => state.recordMap.get(path)).filter(Boolean);
    for (const record of chosen) {
      if (record.kind === 'directory') {
        await collectClipboardEntries(record.handle, basename(record.path), output);
      } else {
        const file = await record.handle.getFile();
        output.push({ name: record.name, kind: 'file', file, sourcePath: record.path });
      }
    }

    // Keep duplicate file names from separate search results instead of overwriting them.
    const used = new Set();
    for (const entry of output) {
      let candidate = entry.name;
      if (used.has(candidate) && entry.kind === 'file' && entry.sourcePath) {
        const parent = basename(parentPath(entry.sourcePath));
        candidate = parent ? `${parent}/${entry.name}` : entry.name;
      }
      let suffix = 2;
      const original = candidate;
      while (used.has(candidate)) {
        const slash = original.lastIndexOf('/');
        const prefix = slash >= 0 ? original.slice(0, slash + 1) : '';
        const leaf = slash >= 0 ? original.slice(slash + 1) : original;
        const dot = leaf.lastIndexOf('.');
        candidate = dot > 0
          ? `${prefix}${leaf.slice(0, dot)} (${suffix})${leaf.slice(dot)}`
          : `${prefix}${leaf} (${suffix})`;
        suffix++;
      }
      entry.name = candidate;
      used.add(candidate);
    }
    return output;
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const blockSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += blockSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + blockSize));
    }
    return btoa(binary);
  }


  function createNativePortClient(port) {
    let connected = true;
    let disconnectError = null;
    const queuedMessages = [];
    const waitingReaders = [];

    port.onMessage.addListener((message) => {
      const reader = waitingReaders.shift();
      if (reader) {
        if (reader.timer) clearTimeout(reader.timer);
        reader.resolve(message);
      } else queuedMessages.push(message);
    });

    port.onDisconnect.addListener(() => {
      connected = false;
      const lastError = chrome.runtime.lastError;
      disconnectError = new Error(lastError?.message || 'Desktop Bridge disconnected before the copy completed.');
      while (waitingReaders.length) {
        const reader = waitingReaders.shift();
        if (reader.timer) clearTimeout(reader.timer);
        reader.reject(disconnectError);
      }
    });

    function receive(timeoutMs = 0) {
      if (queuedMessages.length) return Promise.resolve(queuedMessages.shift());
      if (!connected || disconnectError) return Promise.reject(disconnectError || new Error('Desktop Bridge is disconnected.'));
      return new Promise((resolve, reject) => {
        const reader = { resolve, reject, timer: null };
        if (timeoutMs) {
          reader.timer = setTimeout(() => {
            const index = waitingReaders.indexOf(reader);
            if (index >= 0) waitingReaders.splice(index, 1);
            reject(new Error('Desktop Bridge did not identify itself. Re-run its installer from the updated PocketFiles folder.'));
          }, timeoutMs);
        }
        waitingReaders.push(reader);
      });
    }

    async function waitForHello() {
      const hello = await receive(12000);
      if (!hello?.ok || hello.action !== 'hello') {
        throw new Error(hello?.error || 'Desktop Bridge is outdated. Re-run its installer from the updated PocketFiles folder.');
      }
      return hello;
    }

    async function send(message, expectedAction) {
      if (!connected || disconnectError) {
        throw disconnectError || new Error('Desktop Bridge is disconnected.');
      }

      const responsePromise = receive();
      try {
        port.postMessage(message);
      } catch (error) {
        connected = false;
        disconnectError = error instanceof Error ? error : new Error(String(error));
        while (waitingReaders.length) waitingReaders.shift().reject(disconnectError);
      }

      const response = await responsePromise;
      if (response?.action === 'error' || response?.ok === false) {
        throw new Error(response.error || 'Desktop Bridge could not copy these files.');
      }
      if (!response?.ok || response.action !== expectedAction) {
        throw new Error(`Unexpected Desktop Bridge response: ${response?.action || 'unknown response'}.`);
      }
      return response;
    }

    function disconnect() {
      if (!connected) return;
      connected = false;
      try { port.disconnect(); } catch (_) { /* The host may have closed between the state check and disconnect. */ }
    }

    return { send, waitForHello, disconnect };
  }

  async function copySelectionToClipboard() {
    if (!state.selected.size) return;
    if (!state.permissionGranted) {
      toast('Reconnect the folder before copying files.');
      return;
    }
    const button = $('#copy-files-button');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    setFooter('Copying files');
    let nativeClient = null;
    let port = null;
    let entries = [];
    try {
      entries = await selectedClipboardEntries();
      const files = entries.filter((entry) => entry.kind === 'file');
      if (!entries.length) {
        toast('There are no available files or folders in this selection.');
        setFooter('Ready');
        return;
      }
      if (!chrome.runtime?.connectNative) {
        throw new Error('Native messaging is unavailable in this browser. Install the PocketFiles Desktop Bridge to copy files.');
      }

      port = chrome.runtime.connectNative('com.pocketfiles.clipboard');
      nativeClient = createNativePortClient(port);
      const copyId = crypto.randomUUID();
      await nativeClient.waitForHello();

      // Wait for a host acknowledgement after every message. This applies
      // back-pressure to large copies and prevents writes to a closed port.
      await nativeClient.send({ action: 'begin', copyId }, 'ready');
      for (const entry of entries) {
        await nativeClient.send({
          action: 'entry', copyId, name: entry.name,
          kind: entry.kind, size: entry.kind === 'file' ? entry.file.size : 0
        }, 'ack');
      }

      // Keep each message below Chrome's native messaging size limit.
      const chunkSize = 320 * 1024;
      for (const entry of files) {
        for (let offset = 0; offset < entry.file.size; offset += chunkSize) {
          const bytes = new Uint8Array(await entry.file.slice(offset, offset + chunkSize).arrayBuffer());
          await nativeClient.send({
            action: 'chunk', copyId, name: entry.name,
            offset, data: bytesToBase64(bytes)
          }, 'ack');
        }
      }

      const result = await nativeClient.send({ action: 'finish', copyId }, 'complete');
      toast(`Copied ${result.itemCount} ${result.itemCount === 1 ? 'item' : 'items'}. Paste with ${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V'}.`);
      setFooter('Files copied');
    } catch (error) {
      const detail = String(error?.message || 'Desktop Bridge unavailable');
      if (/not found|specified native messaging host|cannot find|no such file|native messaging/i.test(detail)) {
        console.info('PocketFiles Desktop Bridge is not installed; native file copy was not performed.');
        toast('Copy needs the Desktop Bridge. Run the installer in native-host, then reload PocketFiles. No ZIP was downloaded.', 7000);
        setFooter('Install Desktop Bridge');
      } else if (/outdated|did not identify itself/i.test(detail)) {
        console.warn('PocketFiles copy operation failed:', detail);
        toast('Update the Desktop Bridge by running its installer again from this PocketFiles folder.');
        setFooter('Copy failed');
      } else if (/disconnect port|disconnected|message port closed/i.test(detail)) {
        console.warn('PocketFiles copy operation failed:', detail);
        toast('Desktop Bridge disconnected. Check its installation and try again.');
        setFooter('Copy failed');
      } else {
        console.warn('PocketFiles copy operation failed:', detail);
        toast(`Could not copy files: ${detail}`);
        setFooter('Copy failed');
      }
    } finally {
      if (nativeClient) nativeClient.disconnect();
      else if (port) { try { port.disconnect(); } catch (_) {} }
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }

  async function compressSelection() {
    if (!state.selected.size) return;
    if (!state.permissionGranted) {
      toast('Reconnect the folder before creating an archive.');
      return;
    }
    const button = $('#compress-button'); button.disabled = true; button.setAttribute('aria-busy', 'true');
    setFooter('Creating ZIP');
    try {
      const entries = await selectedEntries();
      if (!entries.length) { toast('There are no files in this selection.'); return; }
      const result = await window.PocketZip.createZip(entries);
      const selectedNames = [...state.selected].map(basename);
      const zipName = selectedNames.length === 1 ? `${selectedNames[0]}.zip` : 'PocketFiles-selection.zip';
      saveBlob(result.blob, zipName);
      toast(`Created ${zipName} · ${entries.length} files${result.compressionUsed ? '' : ' (store mode)'}`);
      setFooter('ZIP ready');
    } catch (error) {
      console.error(error); toast(`Could not create ZIP: ${error.message || 'unknown error'}`); setFooter('ZIP failed');
    } finally { button.disabled = false; button.removeAttribute('aria-busy'); }
  }

  function safeParts(path) {
    const parts = path.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.');
    if (path.startsWith('/') || parts.some((part) => part === '..' || part.includes('\0'))) throw new Error('Unsafe path in ZIP archive.');
    return parts;
  }
  async function writeZipEntry(root, entry) {
    const parts = safeParts(entry.name);
    if (!parts.length) return;
    let directory = root;
    const endIndex = entry.isDirectory ? parts.length : parts.length - 1;
    for (let i = 0; i < endIndex; i++) directory = await directory.getDirectoryHandle(parts[i], { create: true });
    if (entry.isDirectory) return;
    const fileName = parts[parts.length - 1];
    let exists = false;
    try { await directory.getFileHandle(fileName); exists = true; } catch (_) {}
    if (exists && !confirm(`“${entry.name}” already exists. Replace it?`)) return;
    const handle = await directory.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();
    await writable.write(entry.data);
    await writable.close();
  }
  async function extractSelection() {
    const path = [...state.selected][0];
    const record = state.recordMap.get(path);
    if (!record || record.kind !== 'file') return;
    const button = $('#extract-button'); button.disabled = true; button.setAttribute('aria-busy', 'true');
    try {
      if (!state.permissionGranted) throw new Error('Reconnect the folder before extracting an archive.');
      const file = await record.handle.getFile();
      const entries = await window.PocketZip.readZip(file);
      let extracted = 0;
      for (const entry of entries) {
        await writeZipEntry(state.current, entry);
        if (!entry.isDirectory) extracted++;
      }
      toast(`Extracted ${extracted} files into ${state.current.name}`);
      await refreshIndex();
    } catch (error) { console.error(error); toast(`Could not extract ZIP: ${error.message || 'unknown error'}`); }
    finally { button.disabled = false; button.removeAttribute('aria-busy'); }
  }

  async function saveSelected() {
    if (!state.selected.size) return;
    const chosen = [...state.selected].map((path) => state.recordMap.get(path)).filter(Boolean);
    if (chosen.some((record) => record.kind === 'directory') || chosen.length > 1) {
      await compressSelection();
      return;
    }
    await downloadRecord(chosen[0]);
  }

  async function writeDroppedFiles(files) {
    if (!state.current || !files.length) return;
    if (!state.permissionGranted) { toast('Reconnect the folder before adding files.'); return; }
    let saved = 0;
    for (const file of files) {
      const handle = await state.current.getFileHandle(file.name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(file);
      await writable.close();
      saved++;
    }
    toast(`Added ${saved} ${saved === 1 ? 'file' : 'files'}`);
    await refreshIndex();
  }

  function setupDropTarget() {
    const card = $('.browser-card');
    let dragDepth = 0;
    card.addEventListener('dragenter', (event) => {
      if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
      event.preventDefault(); dragDepth++;
      $('#drop-overlay').hidden = false;
    });
    card.addEventListener('dragover', (event) => {
      if (Array.from(event.dataTransfer?.types || []).includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }
    });
    card.addEventListener('dragleave', (event) => {
      event.preventDefault(); dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) $('#drop-overlay').hidden = true;
    });
    card.addEventListener('drop', async (event) => {
      event.preventDefault(); dragDepth = 0; $('#drop-overlay').hidden = true;
      // File drags that originate inside PocketFiles are for uploading elsewhere, not copying back into this folder.
      if (event.dataTransfer?.files?.length) {
        const files = [...event.dataTransfer.files];
        if (files.length && !state.root) return;
        try { await writeDroppedFiles(files); } catch (error) { console.error(error); toast('Could not add dropped files.'); }
      }
    });
  }

  function bindEvents() {
    $('#connect-button').addEventListener('click', handleFolderAction);
    $('#choose-folder-button')?.addEventListener('click', connectFolder);
    $('#empty-connect-button')?.addEventListener('click', handleFolderAction);
    $('#theme-toggle').addEventListener('click', () => {
      const nextTheme = effectiveTheme() === 'dark' ? 'light' : 'dark';
      setTheme(nextTheme);
    });
    window.addEventListener('resize', updateTabs);
    $('#search-input').addEventListener('input', (event) => {
      state.selected.clear();
      queueSearch(event.currentTarget.value.trim());
      render();
    });
    $('#search-input').addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.currentTarget.value = '';
        queueSearch('');
        render();
      }
    });
    document.querySelectorAll('.view-tab').forEach((button) => button.addEventListener('click', () => { state.view = button.dataset.view; state.selected.clear(); updateTabs(); render(); }));
    $('#up-button').addEventListener('click', async () => {
      if (!state.currentPath.length) return;
      state.currentPath.pop(); state.selected.clear(); $('#search-input').value = ''; queueSearch('');
      await resolveCurrentDirectory(); render();
    });
    $('#refresh-button').addEventListener('click', refreshIndex);
    $('#layout-button').addEventListener('click', () => { state.grid = !state.grid; $('#layout-button').setAttribute('aria-label', state.grid ? 'Switch to list layout' : 'Switch to grid layout'); render(); });
    $('#compress-button').addEventListener('click', compressSelection);
    $('#copy-files-button').addEventListener('click', copySelectionToClipboard);
    $('#extract-button').addEventListener('click', extractSelection);
    $('#download-button').addEventListener('click', saveSelected);
    $('#clear-selection').addEventListener('click', () => { state.selected.clear(); render(); });
    $('#close-preview').addEventListener('click', () => $('#preview-dialog').close());
    $('#preview-close-bottom').addEventListener('click', () => $('#preview-dialog').close());
    $('#preview-dialog').addEventListener('close', () => { if (state.previewUrl) URL.revokeObjectURL(state.previewUrl); state.previewUrl = null; state.activePreview = null; });
    $('#preview-download').addEventListener('click', () => { if (state.activePreview) saveBlob(state.activePreview.file, state.activePreview.file.name); });
    document.addEventListener('keydown', (event) => {
      if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) && !$('#preview-dialog').open) { event.preventDefault(); $('#search-input').focus(); }
      if (event.key === 'Escape' && !$('#preview-dialog').open && $('#search-input').value) { $('#search-input').value = ''; queueSearch(''); render(); }
    });
    setupDropTarget();
  }

  async function init() {
    bindEvents();
    updateTabs();
    await loadPreferences();
    await restoreFolder();
    if (!state.root) setConnected(false, 'Not connected');
  }

  init().catch((error) => { console.error(error); toast('PocketFiles could not start.'); });
})();
