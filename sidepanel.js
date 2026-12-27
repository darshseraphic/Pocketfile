// Browser indexing modules are deliberately lazy-loaded. A Windows-native
// session must not evaluate the browser catalogue/indexer or open IndexedDB.
let indexDbModulePromise = null;
let indexerModulePromise = null;

function loadIndexDbModule() {
  if (!indexDbModulePromise) indexDbModulePromise = import('./index-db.js');
  return indexDbModulePromise;
}

function loadIndexerModule() {
  if (!indexerModulePromise) indexerModulePromise = import('./indexer.js');
  return indexerModulePromise;
}

function lazyDbOperation(name) {
  return async (...args) => {
    const module = await loadIndexDbModule();
    return module[name](...args);
  };
}

const deleteIndexRoot = lazyDbOperation('deleteIndexRoot');
const getIndexMetadata = lazyDbOperation('getIndexMetadata');
const getIndexRecord = lazyDbOperation('getIndexRecord');
const getIndexRecordsByPaths = lazyDbOperation('getIndexRecordsByPaths');
const getIndexRecordsPage = lazyDbOperation('getIndexRecordsPage');
const getIndexRecordsChunk = lazyDbOperation('getIndexRecordsChunk');
const getIndexPathsForDirectory = lazyDbOperation('getIndexPathsForDirectory');
const countIndexRecords = lazyDbOperation('countIndexRecords');
const deleteUnseenDirectoryRecords = lazyDbOperation('deleteUnseenDirectoryRecords');
const deleteIndexSubtree = lazyDbOperation('deleteIndexSubtree');
const putIndexRecords = lazyDbOperation('putIndexRecords');
const setIndexMetadata = lazyDbOperation('setIndexMetadata');
const getProviderState = lazyDbOperation('getProviderState');
const setProviderState = lazyDbOperation('setProviderState');

const FILE_METADATA_CONCURRENCY = 3;
const VISIBLE_METADATA_HYDRATION_LIMIT = 18;
const DIRECTORY_SCAN_MAX_AGE_MS = 5 * 60 * 1000;
const FILE_METADATA_MAX_AGE_MS = 5 * 60 * 1000;
function metadataNeedsHydration(record, now = Date.now(), maxAgeMs = FILE_METADATA_MAX_AGE_MS) {
  if (!record || record.kind !== 'file') return false;
  const checkedAt = record.metadataCheckedAt;
  return !Number.isFinite(checkedAt) || checkedAt <= 0 || now - checkedAt >= maxAgeMs;
}
async function resolveDirectoryHandle(...args) {
  const module = await loadIndexerModule();
  return module.resolveDirectoryHandle(...args);
}
async function scanDirectorySurfaceBatched(...args) {
  const module = await loadIndexerModule();
  return module.scanDirectorySurfaceBatched(...args);
}
import { calculateVirtualWindow, canLoadMoreDirectoryPage, mergeRecordPage, shouldLoadNextPage } from './list-utils.js';
import { summarizeVisibleSelection, togglePathSelection, updateVisibleSelection } from './selection-utils.js';
import { fileProviders } from './file-provider.js';
import { buildWorkspaceWindowUrl, consumeWorkspaceLaunch, normalizeWorkspaceLaunch, workspaceLaunchStorageKey } from './workspace-mode.js';

const isWorkspaceWindow = new URLSearchParams(window.location.search).get('pfDisplay') === 'workspace';
let workspaceLaunch = null;

(() => {
  const $ = (selector) => document.querySelector(selector);
  const MAX_DRAG_FILE_CACHE = 8;
  const state = {
    root: null,
    current: null,
    nativeMode: false,
    nativeRoot: null,
    currentPath: [],
    records: [],
    recordMap: new Map(),
    visibleRecords: [],
    lastRenderContext: null,
    virtualContent: null,
    virtualRangeKey: null,
    listResizeObserver: null,
    rootId: null,
    permissionGranted: false,
    reconnecting: false,
    folderSelectionActive: false,
    indexingPromise: null,
    indexingRootId: null,
    directoryScanPromises: new Map(),
    activeDirectoryScans: new Set(),
    directorySurfaceLocks: new Map(),
    metadataHydrationInFlight: new Set(),
    fullFolderScanPromise: null,
    fullFolderScanCancelled: false,
    fullFolderScanRootId: null,
    dragFileCache: new Map(),
    dragFileLoads: new Map(),
    dragFileCacheVersion: 0,
    searchWorker: null,
    searchWorkerIndexed: false,
    searchWorkerRootId: null,
    searchWorkerIndexingPromise: null,
    searchWorkerMessageId: 0,
    searchWorkerPending: new Map(),
    searchRequestId: 0,
    searchQuery: '',
    searchScope: 'discovered',
    nativeSearchMode: 'filename',
    searchResultQuery: null,
    searchResults: [],
    searchResultPaths: [],
    searchResultOffset: 0,
    searchResultLoading: false,
    searchHasMore: false,
    searchResultError: null,
    searchAbortController: null,
    searchResultRequestId: 0,
    directoryPageRequestId: 0,
    directoryPagePath: null,
    directoryPageCursor: null,
    directoryHasMore: false,
    directoryPageLoading: false,
    directoryPageSize: 100,
    specialViewRecords: [],
    searchDebounceTimer: null,
    selected: new Set(),
    favorites: new Set(),
    recents: [],
    browserFavorites: new Set(),
    browserRecents: [],
    windowsFavorites: new Set(),
    windowsRecents: [],
    view: 'all',
    grid: false,
    sortBy: 'name',
    sortDir: 'asc',
    activePreview: null,
    previewUrl: null,
    toastTimer: null,
    themePreference: 'system',
    folderTreeNodes: new Map(),
    folderTreeRequestVersion: 0,
    folderTreeSyncedPath: null,
    workspacePreviewOpen: false
  };

  const workspaceModel = { tabs: [], activeId: null, nextId: 1, rootId: undefined, restoring: false };

  async function idbGet(key) { return getProviderState(`browser.${key}`); }
  async function idbSet(key, value) { return setProviderState(`browser.${key}`, value); }

  const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const basename = (path) => path.split('/').filter(Boolean).pop() || path;
  const parentPath = (path) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const extOf = (name) => name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  const RUNNABLE_EXECUTABLE_EXTENSIONS = new Set(['exe', 'com', 'scr', 'bat', 'cmd']);
  const isRunnableExecutablePath = (path) => RUNNABLE_EXECUTABLE_EXTENSIONS.has(extOf(basename(path)));
  const formatSize = (bytes) => {
    if (bytes == null) return 'Folder';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  };
  const formatDate = (value) => value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  const formatDateTime = (value) => value ? new Date(value).toLocaleString(undefined, { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';

  function toast(message, duration = 2500) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('visible'), duration);
  }
  function setFooter(message) { $('#footer-status').textContent = message; }

  function setupWorkspaceLayout() {
    if (!isWorkspaceWindow) return;
    const workspaceBody = $('#workspace-body');
    const viewTabs = $('.view-tabs');
    const browserCard = $('.browser-card');
    const searchSection = $('.search-section');
    const searchMetaControls = $('.search-meta-controls');
    const folderActions = $('.folder-actions');
    const browserToolbar = $('.browser-toolbar');
    const browserTools = $('.browser-tools');

    $('#workspace-tabbar').hidden = false;
    $('#workspace-navigation').hidden = false;
    $('#workspace-commandbar').hidden = false;
    workspaceBody.hidden = false;

    // Reuse the real controls and live renderers; this is a layout transformation,
    // not a second demo filesystem or a parallel set of fake UI actions.
    $('#workspace-search-slot').hidden = false;
    $('#workspace-search-slot').append(searchSection);
    $('.workspace-command-end').prepend(searchMetaControls);
    $('#search-input').placeholder = 'Search this folder';
    $('#workspace-address-slot').append($('#breadcrumbs'));
    $('#workspace-connect-slot').append(folderActions);
    $('#workspace-file-tools-slot').append($('#new-folder-button'), $('#paste-files-button'), $('#layout-button'));
    $('#workspace-selection-slot').append($('#selection-toolbar'));
    $('#workspace-sidebar').append(viewTabs);
    $('#workspace-content').append(browserCard);
    $('#workspace-navigation .workspace-history-controls').append($('#up-button'), $('#refresh-button'));

    if (browserToolbar) browserToolbar.hidden = true;
    $('.intro-row').hidden = true;
    $('.quick-note').hidden = true;
    $('#workspace-body').classList.add('is-ready');

    const quickAccessLabel = viewTabs?.querySelector('.workspace-nav-label');
    if (quickAccessLabel) quickAccessLabel.textContent = 'Quick access';
    const allFilesTab = viewTabs?.querySelector('[data-view="all"]');
    if (allFilesTab) allFilesTab.textContent = 'Connected folder';

    // A disconnected workspace still shows the real folder connection action.
    const sidebarHint = document.createElement('div');
    sidebarHint.className = 'workspace-sidebar-hint';
    sidebarHint.innerHTML = '<span class="workspace-sidebar-hint-icon" aria-hidden="true">⌂</span><span><strong>Folder navigation</strong><small>Only folders from your connected location appear here.</small></span>';
    $('#workspace-sidebar').prepend(sidebarHint);

    // Reparenting the existing elements preserves all their original event handlers.
    if (browserTools) browserTools.replaceChildren();
    renderWorkspaceTabs();
    updateWorkspaceNavigation();
  }

  function makeWorkspaceTab(snapshot = {}) {
    const id = `workspace-tab-${workspaceModel.nextId++}`;
    const path = Array.isArray(snapshot.path) ? [...snapshot.path] : [...state.currentPath];
    const view = ['all', 'recent', 'favorites'].includes(snapshot.view) ? snapshot.view : 'all';
    return {
      id,
      title: path.at(-1) || state.root?.name || 'Connected folder',
      path,
      view,
      query: String(snapshot.query || ''),
      grid: Boolean(snapshot.grid),
      sortBy: ['name', 'date', 'type', 'size'].includes(snapshot.sortBy) ? snapshot.sortBy : state.sortBy,
      sortDir: snapshot.sortDir === 'desc' ? 'desc' : 'asc',
      history: [{ path: [...path], view }],
      historyIndex: 0,
      locationKey: `${view}:${path.join('/')}`
    };
  }

  function activeWorkspaceTab() {
    return workspaceModel.tabs.find((tab) => tab.id === workspaceModel.activeId) || null;
  }

  function workspaceLocationKey(path = state.currentPath, view = state.view) {
    return `${view}:${path.join('/')}`;
  }

  function syncWorkspaceTabState() {
    if (!isWorkspaceWindow) return;
    if (workspaceModel.rootId !== state.rootId) {
      workspaceModel.rootId = state.rootId;
      const replacement = makeWorkspaceTab({ path: state.currentPath, view: state.view, query: $('#search-input').value, grid: state.grid });
      workspaceModel.tabs = [replacement];
      workspaceModel.activeId = replacement.id;
    }
    if (!workspaceModel.tabs.length) {
      const tab = makeWorkspaceTab({ path: state.currentPath, view: state.view });
      workspaceModel.tabs.push(tab);
      workspaceModel.activeId = tab.id;
    }

    const tab = activeWorkspaceTab();
    if (!tab) return;
    const key = workspaceLocationKey();
    if (key !== tab.locationKey) {
      clearWorkspacePreview();
      if (!workspaceModel.restoring) {
        tab.history = tab.history.slice(0, tab.historyIndex + 1);
        const last = tab.history.at(-1);
        if (!last || workspaceLocationKey(last.path, last.view) !== key) {
          tab.history.push({ path: [...state.currentPath], view: state.view });
          tab.historyIndex = tab.history.length - 1;
        }
      } else {
        const matchIndex = tab.history.findIndex((entry) => workspaceLocationKey(entry.path, entry.view) === key);
        if (matchIndex >= 0) tab.historyIndex = matchIndex;
      }
      tab.locationKey = key;
    }
    tab.path = [...state.currentPath];
    tab.view = state.view;
    tab.query = $('#search-input').value;
    tab.grid = state.grid;
    tab.sortBy = state.sortBy;
    tab.sortDir = state.sortDir;
    tab.title = state.currentPath.at(-1) || state.root?.name || 'Connected folder';
    renderWorkspaceTabs();
    updateWorkspaceNavigation();
  }

  function renderWorkspaceTabs() {
    const bar = $('#workspace-tab-list');
    if (!bar || !isWorkspaceWindow) return;
    if (!workspaceModel.tabs.length) {
      bar.innerHTML = '<span class="workspace-tab-empty">PocketFiles</span>';
      return;
    }
    bar.innerHTML = workspaceModel.tabs.map((tab) => {
      const active = tab.id === workspaceModel.activeId;
      return `<div class="workspace-tab ${active ? 'active' : ''}" role="presentation">
        <button class="workspace-tab-select" type="button" role="tab" data-workspace-tab="${escapeHTML(tab.id)}" aria-selected="${active}" title="${escapeHTML(tab.title)}">
          <span class="workspace-tab-folder" aria-hidden="true">${folderSvg()}</span><span class="workspace-tab-title">${escapeHTML(tab.title)}</span>
        </button>
        ${workspaceModel.tabs.length > 1 ? `<button class="workspace-tab-close" type="button" data-workspace-close="${escapeHTML(tab.id)}" aria-label="Close ${escapeHTML(tab.title)} tab" title="Close tab">×</button>` : ''}
      </div>`;
    }).join('');
  }

  function updateWorkspaceNavigation() {
    if (!isWorkspaceWindow) return;
    const tab = activeWorkspaceTab();
    $('#workspace-back').disabled = !tab || tab.historyIndex <= 0;
    $('#workspace-forward').disabled = !tab || tab.historyIndex >= tab.history.length - 1;
    $('#up-button').disabled = !state.root || state.currentPath.length === 0 || state.view !== 'all' || Boolean($('#search-input').value.trim());
    $('#workspace-preview-toggle').setAttribute('aria-pressed', String(state.workspacePreviewOpen));
    $('#workspace-preview-toggle').classList.toggle('active', state.workspacePreviewOpen);
  }

  async function restoreWorkspaceTab(tab) {
    if (!tab) return;
    clearWorkspacePreview();
    workspaceModel.restoring = true;
    state.currentPath = [...tab.path];
    state.view = state.nativeMode ? 'all' : tab.view;
    state.grid = tab.grid;
    state.sortBy = tab.sortBy || 'name';
    state.sortDir = tab.sortDir || 'asc';
    state.selected.clear();
    $('#search-input').value = tab.query;
    updateTabs();
    try {
      if (state.root) {
        if (state.nativeMode) {
          state.current = { name: state.currentPath.at(-1) || state.nativeRoot.name, native: true };
          await loadCurrentDirectoryPage({ reset: true, quiet: true });
        } else {
          await resolveCurrentDirectory();
          await loadDirectorySurface({ force: true, quiet: true });
        }
        await syncFolderTreeToCurrentPath();
        if (tab.query) queueSearch(tab.query);
        else if (state.view === 'recent' || state.view === 'favorites') await loadSpecialViewRecords();
      }
    } catch (error) {
      console.warn('PocketFiles could not restore a workspace tab:', error);
      toast(error?.message || 'Could not restore this tab location.');
    } finally {
      tab.locationKey = workspaceLocationKey();
      render();
      workspaceModel.restoring = false;
    }
  }

  async function activateWorkspaceTab(id) {
    if (id === workspaceModel.activeId) return;
    const target = workspaceModel.tabs.find((tab) => tab.id === id);
    if (!target) return;
    syncWorkspaceTabState();
    workspaceModel.activeId = target.id;
    await restoreWorkspaceTab(target);
  }

  async function createWorkspaceTab() {
    syncWorkspaceTabState();
    const tab = makeWorkspaceTab({ path: [], view: 'all', query: '', grid: false });
    workspaceModel.tabs.push(tab);
    workspaceModel.activeId = tab.id;
    await restoreWorkspaceTab(tab);
  }

  async function closeWorkspaceTab(id) {
    if (workspaceModel.tabs.length <= 1) return;
    const index = workspaceModel.tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const wasActive = workspaceModel.activeId === id;
    workspaceModel.tabs.splice(index, 1);
    if (wasActive) {
      const target = workspaceModel.tabs[Math.max(0, index - 1)];
      workspaceModel.activeId = target.id;
      await restoreWorkspaceTab(target);
    } else {
      renderWorkspaceTabs();
    }
  }

  async function moveWorkspaceHistory(delta) {
    const tab = activeWorkspaceTab();
    if (!tab) return;
    const nextIndex = tab.historyIndex + delta;
    if (nextIndex < 0 || nextIndex >= tab.history.length) return;
    tab.historyIndex = nextIndex;
    const target = tab.history[nextIndex];
    tab.path = [...target.path];
    tab.view = target.view;
    tab.query = '';
    await restoreWorkspaceTab(tab);
  }

  function clearWorkspacePreview() {
    if (!isWorkspaceWindow) return;
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = null;
    state.activePreview = null;
    const previewContent = $('#preview-content');
    if (previewContent) previewContent.replaceChildren();
    const previewDialog = $('#preview-dialog');
    if (previewDialog?.open) previewDialog.close();
    if (state.workspacePreviewOpen) updateWorkspacePreviewPane();
  }

  function updateWorkspacePreviewPane() {
    if (!isWorkspaceWindow) return;
    const pane = $('#workspace-preview-pane');
    pane.hidden = !state.workspacePreviewOpen;
    $('#workspace-body').classList.toggle('has-preview', state.workspacePreviewOpen);
    if (!state.workspacePreviewOpen) return;
    const active = state.activePreview;
    $('#workspace-preview-name').textContent = active?.metadata?.name || active?.file?.name || active?.record?.name || 'No item selected';
    const size = active?.metadata?.size ?? active?.file?.size ?? active?.record?.size;
    const modified = active?.metadata?.modified ?? active?.file?.lastModified ?? active?.record?.modified;
    $('#workspace-preview-meta').textContent = active ? `${size == null ? 'Size unavailable' : formatSize(size)} · Modified ${formatDateTime(modified)}` : 'Select a file to preview it.';
    const target = $('#workspace-preview-content');
    target.replaceChildren();
    if (active) {
      const source = $('#preview-content');
      for (const child of [...source.childNodes]) target.append(child.cloneNode(true));
    } else {
      const placeholder = document.createElement('p');
      placeholder.className = 'workspace-preview-placeholder';
      placeholder.textContent = 'Select a file and choose Preview to inspect its contents here.';
      target.append(placeholder);
    }
    $('#workspace-preview-open').hidden = !state.nativeMode || !active;
    $('#workspace-preview-download').hidden = !active;
  }

  function toggleWorkspacePreview(force) {
    if (!isWorkspaceWindow) return;
    state.workspacePreviewOpen = typeof force === 'boolean' ? force : !state.workspacePreviewOpen;
    if (state.workspacePreviewOpen) {
      const previewDialog = $('#preview-dialog');
      if (previewDialog?.open) previewDialog.close();
    }
    updateWorkspacePreviewPane();
    updateWorkspaceNavigation();
  }

  function setBrowserPickerFallback(visible) {
    const button = $('#browser-folder-button');
    if (button) button.hidden = !visible;
  }

  function describeFolderPickerError(error) {
    const name = String(error?.name || error?.constructor?.name || 'Error');
    const code = error?.code ? ` [${error.code}]` : '';
    const message = typeof error?.message === 'string' ? error.message.trim() : '';
    if (name === 'SecurityError' || name === 'NotAllowedError') {
      return `The browser blocked the folder picker (${name}). Click “Use browser picker” directly, or check the native host connection.`;
    }
    if (name === 'AbortError') return 'Folder selection was cancelled.';
    return message ? `${message}${code} (${name})` : `Folder selection failed (${name})${code}.`;
  }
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

  function getNativeSearchMode() {
    return state.nativeSearchMode === 'content' ? 'content' : 'filename';
  }

  function setNativeSearchMode(mode, { runSearch = true } = {}) {
    if (!['filename', 'content'].includes(mode)) return;
    if (mode === state.nativeSearchMode) return;
    state.nativeSearchMode = mode;
    for (const button of document.querySelectorAll('[data-search-mode]')) {
      const selected = button.dataset.searchMode === mode;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    updateSearchScopeUI();
    const query = $('#search-input').value.trim();
    if (runSearch && query) queueSearch(query);
  }

  function updateSearchScopeUI() {
    const button = $('#scope-toggle-button');
    const currentLabel = state.searchScope === 'entire' ? 'Entire folder' : 'Discover';
    const nextLabel = state.searchScope === 'entire' ? 'Discover' : 'Entire folder';
    button.textContent = currentLabel;
    button.setAttribute('aria-pressed', String(state.searchScope === 'entire'));
    button.setAttribute('aria-label', `Current search scope: ${currentLabel}. Switch to ${nextLabel}`);
    button.title = `Switch to ${nextLabel}`;
    if (state.nativeMode) {
      const mode = getNativeSearchMode() === 'content' ? 'filenames and indexed content' : 'file names';
      $('#search-hint').textContent = `${mode === 'file names' ? 'Windows Search + live check for unindexed names' : 'Windows Search'} · ${mode} · ${state.nativeRoot?.name || 'connected folder'}`;
    } else {
      $('#search-hint').textContent = state.searchScope === 'entire'
        ? 'Search all nested folders'
        : `Search discovered items in ${state.root?.name || 'this folder'}`;
    }
  }

  function toggleSearchScope() {
    changeSearchScope(state.searchScope === 'discovered' ? 'entire' : 'discovered');
  }

  function changeSearchScope(scope) {
    if (!['discovered', 'entire'].includes(scope) || scope === state.searchScope) return;
    state.searchScope = scope;
    if (scope === 'discovered') cancelEntireFolderScan();
    updateSearchScopeUI();
    const query = $('#search-input').value.trim();
    if (query) queueSearch(query);
    else render();
  }

  function setReconnectBusy(active) {
    for (const selector of ['#connect-button', '#empty-connect-button', '#choose-folder-button', '#browser-folder-button']) {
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

  function setNativeModeUI(active) {
    document.documentElement.dataset.provider = active ? 'windows' : 'browser';
    const search = $('#search-input');
    search.disabled = false;
    search.placeholder = active ? 'Search Windows index...' : 'Search files and folders...';
    $('#scope-toggle-button').hidden = active;
    $('#search-mode').hidden = !active;
    for (const button of document.querySelectorAll('[data-search-mode]')) {
      const selected = button.dataset.searchMode === getNativeSearchMode();
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    updateSearchScopeUI();
    for (const button of document.querySelectorAll('.view-tab')) {
      button.hidden = active && button.dataset.view !== 'all';
    }
    // Native-only management actions are available only while the Windows provider is active.
    $('#new-folder-button').hidden = !active;
    $('#paste-files-button').hidden = !active;
    $('#reveal-button').hidden = !active || state.selected.size !== 1;
    $('#copy-files-button').title = active ? 'Copy selected items to the Windows file clipboard (Ctrl+C)' : 'Copy selected files';
    if (active) {
      state.view = 'all';
      state.searchQuery = '';
      search.value = '';
      updateTabs();
    }
  }

  function handleFolderAction() {
    // Always offer a new folder selection first. A stale browser-managed root
    // must not intercept this action and send the user into the old permission
    // reconnect path instead of the Windows-native folder picker.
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

  function updateWorkspaceToggleUI() {
    const button = $('#workspace-toggle');
    if (!button) return;
    if (isWorkspaceWindow) {
      button.title = 'Return to the PocketFiles side panel';
      button.setAttribute('aria-label', 'Return to the PocketFiles side panel');
      button.dataset.mode = 'workspace';
    } else {
      button.title = 'Open full-screen workspace';
      button.setAttribute('aria-label', 'Open PocketFiles in a full-screen workspace');
      button.dataset.mode = 'panel';
    }
  }

  async function openFullWorkspace() {
    if (!chrome.windows?.create || !chrome.windows?.getCurrent) {
      toast('Full-screen workspace windows are not available in this browser.');
      return;
    }
    if (typeof chrome.sidePanel?.close !== 'function') {
      toast('Update Chrome to version 141 or newer to open the workspace without leaving the side panel behind.', 5000);
      return;
    }

    let storageKey = null;
    let workspaceWindowId = null;
    try {
      const sourceWindow = await chrome.windows.getCurrent();
      if (!Number.isSafeInteger(sourceWindow?.id) || sourceWindow.id < 0) {
        throw new Error('Could not identify the browser window containing the PocketFiles side panel.');
      }
      const launchId = crypto.randomUUID();
      const launchState = normalizeWorkspaceLaunch({
        provider: state.nativeMode ? 'windows' : 'browser',
        path: state.currentPath,
        query: $('#search-input').value.trim(),
        view: state.view,
        grid: false
      }, sourceWindow.id);
      storageKey = workspaceLaunchStorageKey(launchId);
      await chrome.storage.session.set({ [storageKey]: launchState });
      const url = buildWorkspaceWindowUrl(chrome.runtime.getURL('sidepanel.html'), launchId, sourceWindow.id);
      const created = await chrome.windows.create({
        url,
        type: 'popup',
        state: 'fullscreen',
        focused: true
      });
      workspaceWindowId = created?.id ?? null;

      // Chrome 141+ exposes sidePanel.close(). Close the source panel after the
      // dedicated workspace exists so it cannot remain visible behind it.
      await chrome.sidePanel.close({ windowId: sourceWindow.id });
    } catch (error) {
      if (storageKey) await chrome.storage.session.remove(storageKey).catch(() => {});
      if (Number.isSafeInteger(workspaceWindowId) && workspaceWindowId >= 0) {
        await chrome.windows.remove(workspaceWindowId).catch(() => {});
      }
      console.error('PocketFiles could not open the full-screen workspace:', error);
      toast(error?.message || 'Could not open the full-screen workspace. Check Chrome window permissions and try again.', 5000);
    }
  }

  function exitFullWorkspace() {
    const sourceWindowId = workspaceLaunch?.sourceWindowId;
    if (!Number.isSafeInteger(sourceWindowId) || sourceWindowId < 0 || !chrome.sidePanel?.open) {
      void leaveWorkspaceAsMaximizedWindow();
      return;
    }

    // Call sidePanel.open synchronously from this click handler so Chrome sees
    // the required user gesture. Close this workspace only after the panel has
    // successfully reopened in the original browser window.
    let openPanelPromise;
    try {
      openPanelPromise = chrome.sidePanel.open({ windowId: sourceWindowId });
    } catch (error) {
      console.warn('PocketFiles could not reopen the original side panel:', error);
      void leaveWorkspaceAsMaximizedWindow();
      return;
    }

    Promise.resolve(openPanelPromise).then(async () => {
      await chrome.storage.local.set({ pocketFilesWorkspaceReturnAt: Date.now() });
      const currentWindow = await chrome.windows.getCurrent();
      if (Number.isSafeInteger(currentWindow?.id) && currentWindow.id >= 0) {
        await chrome.windows.remove(currentWindow.id);
      }
    }).catch((error) => {
      console.warn('PocketFiles could not return to the original side panel:', error);
      toast('The side panel could not be reopened. The full-screen workspace will remain available.');
    });
  }

  async function leaveWorkspaceAsMaximizedWindow() {
    try {
      const currentWindow = await chrome.windows.getCurrent();
      if (Number.isSafeInteger(currentWindow?.id) && currentWindow.id >= 0) {
        await chrome.windows.update(currentWindow.id, { state: 'maximized', focused: true });
        toast('Full-screen mode exited. Close this window to return to Chrome.');
      }
    } catch (error) {
      console.warn('PocketFiles could not exit full-screen mode:', error);
      toast('Press Alt+F4 to close the full-screen workspace.');
    }
  }

  async function restoreWorkspaceContext(launch) {
    if (!launch || !state.root) return;
    state.grid = launch.grid;
    state.view = state.nativeMode ? 'all' : launch.view;
    updateTabs();

    if (launch.path.length) {
      state.currentPath = [...launch.path];
      try {
        if (state.nativeMode) {
          state.current = { name: state.currentPath.at(-1) || state.nativeRoot.name, native: true };
          await loadCurrentDirectoryPage({ reset: true, quiet: true });
        } else {
          await resolveCurrentDirectory();
          await loadDirectorySurface({ force: true, quiet: true });
        }
      } catch (error) {
        console.warn('PocketFiles could not restore the current workspace folder:', error);
        state.currentPath = [];
        if (state.nativeMode) {
          state.current = { name: state.nativeRoot.name, native: true };
          await loadCurrentDirectoryPage({ reset: true, quiet: true }).catch(() => {});
        } else {
          state.current = state.root;
          await loadDirectorySurface({ force: true, quiet: true }).catch(() => {});
        }
        toast('The previous folder was unavailable. Opened the connected root instead.');
      }
    }

    if (!state.nativeMode && (state.view === 'recent' || state.view === 'favorites')) {
      await loadSpecialViewRecords().catch((error) => console.warn('Could not restore the selected file view:', error));
    }

    if (launch.query) {
      $('#search-input').value = launch.query;
      queueSearch(launch.query);
    } else {
      $('#search-input').value = '';
      queueSearch('');
      render();
    }
  }

  async function loadPreferences() {
    const saved = await chrome.storage.local.get([
      'theme', 'themePreferenceVersion', 'favorites', 'recents',
      'browserFavorites', 'browserRecents', 'windowsFavorites', 'windowsRecents', 'providerPreferencesMigratedV1'
    ]);
    // System is the new default. Preserve explicit preferences from this version onward.
    const theme = saved.themePreferenceVersion === 3 && ['system', 'light', 'dark'].includes(saved.theme)
      ? saved.theme
      : 'system';
    applyTheme(theme);
    if (saved.themePreferenceVersion !== 3 || saved.theme !== theme) {
      await chrome.storage.local.set({ theme, themePreferenceVersion: 3 });
    }
    // Older releases used one shared key and did not record which provider
    // created each entry. Copy legacy values into both provider scopes once so
    // a user's last active provider does not lose its Favorites or Recents.
    const migration = {};
    if (!saved.providerPreferencesMigratedV1) {
      if (Array.isArray(saved.favorites)) {
        if (!Array.isArray(saved.browserFavorites)) migration.browserFavorites = saved.favorites;
        if (!Array.isArray(saved.windowsFavorites)) migration.windowsFavorites = saved.favorites;
      }
      if (Array.isArray(saved.recents)) {
        if (!Array.isArray(saved.browserRecents)) migration.browserRecents = saved.recents;
        if (!Array.isArray(saved.windowsRecents)) migration.windowsRecents = saved.recents;
      }
      migration.providerPreferencesMigratedV1 = true;
    }
    if (Object.keys(migration).length) await chrome.storage.local.set(migration);
    state.browserFavorites = new Set(migration.browserFavorites ?? saved.browserFavorites ?? []);
    state.browserRecents = migration.browserRecents ?? saved.browserRecents ?? [];
    state.windowsFavorites = new Set(migration.windowsFavorites ?? saved.windowsFavorites ?? []);
    state.windowsRecents = migration.windowsRecents ?? saved.windowsRecents ?? [];
    applyProviderPreferences();
  }

  function applyProviderPreferences() {
    state.favorites = new Set(state.nativeMode ? state.windowsFavorites : state.browserFavorites);
    state.recents = [...(state.nativeMode ? state.windowsRecents : state.browserRecents)];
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
    if (state.nativeMode) {
      state.windowsFavorites = new Set(state.favorites);
      await chrome.storage.local.set({ windowsFavorites: [...state.windowsFavorites] });
    } else {
      state.browserFavorites = new Set(state.favorites);
      await chrome.storage.local.set({ browserFavorites: [...state.browserFavorites] });
    }
  }
  async function persistRecents() {
    if (state.nativeMode) {
      state.windowsRecents = state.recents.slice(0, 20);
      await chrome.storage.local.set({ windowsRecents: state.windowsRecents });
    } else {
      state.browserRecents = state.recents.slice(0, 20);
      await chrome.storage.local.set({ browserRecents: state.browserRecents });
    }
  }

  async function ensurePermission(handle, mode = 'readwrite', ask = false) {
    if (!handle) return false;
    let permission = await handle.queryPermission({ mode });
    if (permission === 'granted') return true;
    if (ask) permission = await handle.requestPermission({ mode });
    return permission === 'granted';
  }

  async function connectFolder() {
    if (state.folderSelectionActive) return;
    state.folderSelectionActive = true;
    cancelEntireFolderScan();
    setReconnectBusy(true);
    setFolderActionLabel('Connecting…');
    setConnected(false, 'Connecting…');
    setFooter('Connecting to the Windows filesystem…');

    try {
      // Native Messaging can be awaited safely here because the Windows host
      // owns its picker. Do not fall through to showDirectoryPicker() after an
      // asynchronous handshake: Chromium requires a fresh user gesture for
      // the browser picker, and doing so here causes a DOMException.
      let windows;
      try {
        windows = await fileProviders.connectWindows();
      } catch (nativeError) {
        console.warn('PocketFiles could not connect to its optional Windows native host:', nativeError);
        setBrowserPickerFallback(true);
        setConnected(Boolean(state.root), state.root ? (state.nativeMode ? 'Windows connected' : state.root.name) : 'Browser picker available');
        setFooter('Windows Native Host unavailable · click Use browser picker to choose a folder');
        const hostUnavailable = nativeError?.code === 'host_unavailable' || nativeError?.code === 'unsupported';
        toast(hostUnavailable
          ? 'The optional Windows Native Host is not installed. Click “Use browser picker” to select a folder.'
          : describeFolderPickerError(nativeError), 5500);
        return;
      }

      setScan(true, 'Waiting for the Windows folder picker…');
      setFooter('Choose a folder in the Windows dialog');
      const nativeRoot = await windows.selectRoot();
      setScan(false);
      if (!nativeRoot) {
        // Cancellation preserves the previously connected folder.
        setBrowserPickerFallback(!state.root || state.nativeMode);
        if (state.root) {
          setConnected(true, state.nativeMode ? 'Windows connected' : state.root.name);
          setFooter(state.nativeMode ? 'Windows filesystem · live directory listing' : 'Folder selection cancelled');
        } else {
          setConnected(true, 'Windows ready');
          setFooter('Windows native host connected');
        }
        return;
      }
      await activateNativeRoot(nativeRoot);
    } catch (error) {
      setScan(false);
      console.error('PocketFiles native folder selection failed:', {
        error,
        name: error?.name,
        message: error?.message,
        code: error?.code,
        stack: error?.stack
      });
      setBrowserPickerFallback(true);
      if (state.root) {
        setConnected(true, state.nativeMode ? 'Windows connected' : state.root.name);
      } else {
        setConnected(false, 'Folder selection failed');
      }
      setFooter('Windows folder selection failed · browser picker is available');
      toast(describeFolderPickerError(error), 5500);
    } finally {
      setScan(false);
      state.folderSelectionActive = false;
      setReconnectBusy(false);
      setFolderActionLabel(state.root ? 'Change folder' : 'Connect folder');
    }
  }

  async function connectBrowserFolder() {
    if (state.folderSelectionActive) return;
    if (!('showDirectoryPicker' in window)) {
      toast('This browser does not support the File System Access folder picker.', 5000);
      return;
    }

    state.folderSelectionActive = true;
    cancelEntireFolderScan();
    setReconnectBusy(true);
    setFooter('Choose a folder in the browser dialog');

    // IMPORTANT: invoke the picker before the first await so this call remains
    // inside the click's transient user activation. Never place a native-host
    // handshake or storage operation before this line.
    let pickerPromise;
    try {
      pickerPromise = window.showDirectoryPicker({ id: 'pocketfiles-root', mode: 'readwrite' });
    } catch (error) {
      state.folderSelectionActive = false;
      setReconnectBusy(false);
      setFooter('Browser folder picker failed');
      toast(describeFolderPickerError(error), 5500);
      return;
    }

    try {
      const handle = await pickerPromise;
      // Browser persistence/indexing modules are loaded only after the user
      // explicitly chooses browser mode.
      await Promise.all([loadIndexDbModule(), loadIndexerModule()]);
      state.nativeMode = false;
      state.nativeRoot = null;
      fileProviders.useBrowser();
      applyProviderPreferences();
      setNativeModeUI(false);
      setBrowserPickerFallback(false);

      const granted = await ensurePermission(handle, 'readwrite', true);
      if (!granted) {
        toast('Folder permission was not granted.');
        return;
      }

      const previousHandle = await idbGet('root');
      const previousRootId = await idbGet('root-id');
      let sameRoot = false;
      if (previousHandle && previousRootId && typeof handle.isSameEntry === 'function') {
        try { sameRoot = await handle.isSameEntry(previousHandle); } catch (_) {}
      }
      state.rootId = sameRoot ? previousRootId : crypto.randomUUID();
      clearDragFileCache();
      state.permissionGranted = true;
      state.root = handle;
      state.current = handle;
      state.currentPath = [];
      state.selected.clear();
      resetFolderTree();
      if (!sameRoot) {
        $('#cancel-scan-button').hidden = true;
        $('#cancel-scan-button').disabled = false;
        state.records = [];
        state.recordMap.clear();
        state.directoryPageCursor = null;
        state.directoryHasMore = false;
        state.searchResultPaths = [];
        state.searchResultOffset = 0;
        state.specialViewRecords = [];
        resetSearchIndex();
        state.directoryScanPromises.clear();
        state.metadataHydrationInFlight.clear();
        state.visibleRecords = [];
        state.virtualContent = null;
        state.virtualRangeKey = null;
        state.lastRenderContext = null;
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
        console.error('PocketFiles browser folder selection failed:', {
          error,
          name: error?.name,
          message: error?.message,
          stack: error?.stack
        });
        setFooter('Browser folder selection failed');
        toast(describeFolderPickerError(error), 5500);
      } else {
        setFooter('Folder selection cancelled');
      }
    } finally {
      setScan(false);
      state.folderSelectionActive = false;
      setReconnectBusy(false);
      setFolderActionLabel(state.root ? 'Change folder' : 'Connect folder');
    }
  }

  async function activateNativeRoot(nativeRoot, { announce = true } = {}) {
    if (!nativeRoot?.id) throw new Error('The Windows provider returned an invalid folder.');
    cancelEntireFolderScan();
    state.nativeMode = true;
    state.nativeRoot = nativeRoot;
    fileProviders.useWindows();
    applyProviderPreferences();
    state.rootId = nativeRoot.id;
    state.root = { id: nativeRoot.id, name: nativeRoot.name, path: nativeRoot.path, native: true };
    state.current = { name: nativeRoot.name, path: nativeRoot.path, native: true };
    state.currentPath = [];
    resetFolderTree();
    state.permissionGranted = true;
    state.selected.clear();
    state.records = [];
    state.recordMap.clear();
    state.directoryPageCursor = null;
    state.directoryHasMore = false;
    state.specialViewRecords = [];
    state.visibleRecords = [];
    state.virtualContent = null;
    state.virtualRangeKey = null;
    state.lastRenderContext = null;
    state.searchAbortController?.abort();
    state.searchAbortController = null;
    state.searchResults = [];
    state.searchResultPaths = [];
    state.searchResultOffset = 0;
    state.searchResultQuery = '';
    state.searchHasMore = false;
    state.searchResultError = null;
    state.searchQuery = '';
    state.view = 'all';
    resetSearchIndex();
    clearDragFileCache();
    setNativeModeUI(true);
    setBrowserPickerFallback(true);
    setConnected(true, 'Windows connected');
    setFolderActionLabel('Change folder');
    setFooter('Windows filesystem · live directory listing');
    setScan(true, `Reading ${nativeRoot.name}…`);
    await chrome.storage.local.set({ nativeRootId: nativeRoot.id });
    try {
      await loadCurrentDirectoryPage({ reset: true, quiet: true });
      setScan(false);
      render();
      if (announce) toast(`Connected to ${nativeRoot.name} through Windows`);
    } catch (error) {
      setScan(false);
      setConnected(false, 'Folder unavailable');
      setFooter('Windows could not read this registered folder');
      render();
      if (announce) toast(error?.message || `Could not read ${nativeRoot.name}.`);
    }
  }

  async function initializeNativeProvider() {
    try {
      const windows = await fileProviders.connectWindows();
      setConnected(true, 'Windows ready');
      // Keep the browser provider explicitly selectable even when the native
      // host is installed; users may choose either backend for a session.
      setBrowserPickerFallback(true);
      const [roots, saved] = await Promise.all([
        windows.listRoots(),
        chrome.storage.local.get('nativeRootId')
      ]);
      const savedRoot = roots.find((root) => root.id === saved.nativeRootId);
      if (savedRoot) await activateNativeRoot(savedRoot, { announce: false });
      else setFooter('Windows native host connected');
      return true;
    } catch (error) {
      setConnected(false, 'Native host unavailable');
      setBrowserPickerFallback(true);
      console.debug('PocketFiles native host is not available:', error);
      return false;
    }
  }

  async function restoreFolder() {
    try {
      // The database is needed to check for a saved browser root, but the
      // recursive indexer is loaded only if there is actually a root to restore.
      await loadIndexDbModule();
      const handle = await idbGet('root');
      if (!handle) return;
      await loadIndexerModule();

      state.rootId = await idbGet('root-id');
      if (!state.rootId) {
        state.rootId = crypto.randomUUID();
        await idbSet('root-id', state.rootId);
      }

      // Restore the saved handle and let indexRoot hydrate IndexedDB before it
      // checks permission. A permission prompt must never hide the cached index.
      state.root = handle;
      state.current = handle;
      resetFolderTree();
      setBrowserPickerFallback(false);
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
    if (isWorkspaceWindow) void syncFolderTreeToCurrentPath();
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
      clearDragFileCache();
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
    const compareText = (left, right) => left < right ? -1 : left > right ? 1 : 0;
    return records.sort((a, b) =>
      Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
      compareText(String(a.name || '').toLocaleLowerCase(), String(b.name || '').toLocaleLowerCase()) ||
      compareText(String(a.path || ''), String(b.path || ''))
    );
  }

  function replaceResidentRecords(records, parent = state.currentPath.join('/')) {
    state.records = sortRecords([...records]);
    state.recordMap = new Map(state.records.map((record) => [record.path, record]));
  }

  function cacheResidentRecords(records) {
    for (const record of records || []) state.recordMap.set(record.path, record);
  }

  function workerRecord(record) {
    return { path: record.path };
  }

  function nextWorkerMessageId() {
    state.searchWorkerMessageId += 1;
    return state.searchWorkerMessageId;
  }

  function postSearchWorkerTask(worker, type, payload = {}) {
    const id = nextWorkerMessageId();
    return new Promise((resolve, reject) => {
      state.searchWorkerPending.set(id, { resolve, reject });
      try { worker.postMessage({ type, ...payload, id }); }
      catch (error) {
        state.searchWorkerPending.delete(id);
        reject(error);
      }
    });
  }

  function ensureSearchWorker() {
    if (state.nativeMode) return null;
    if (state.searchWorker) return state.searchWorker;
    if (typeof Worker === 'undefined') return null;

    try {
      const worker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
      worker.addEventListener('message', (event) => {
        const message = event.data || {};
        if (['index-started', 'index-batch-done', 'indexed', 'updated'].includes(message.type)) {
          const pending = state.searchWorkerPending.get(message.id);
          if (pending) {
            state.searchWorkerPending.delete(message.id);
            pending.resolve(message);
          }
          return;
        }
        if (message.type !== 'results' || message.id !== state.searchRequestId) return;
        state.searchResultPaths = message.paths || [];
        state.searchResultOffset = 0;
        state.searchResults = [];
        state.searchResultQuery = state.searchQuery;
        state.searchResultRequestId = message.id;
        void loadSearchResultPage(true, message.id);
      });
      worker.addEventListener('error', (error) => {
        console.warn('PocketFiles search worker failed; using the local fallback:', error);
        try { worker.terminate(); } catch (_) {}
        if (state.searchWorker === worker) {
          state.searchWorker = null;
          state.searchWorkerIndexed = false;
          state.searchWorkerRootId = null;
        }
        for (const [id, pending] of state.searchWorkerPending) {
          state.searchWorkerPending.delete(id);
          pending.reject(error instanceof Error ? error : new Error('Search worker failed.'));
        }
        if (state.searchQuery) void runSearchFallback(state.searchQuery, state.searchRequestId);
      });
      state.searchWorker = worker;
      state.searchWorkerIndexed = false;
      state.searchWorkerRootId = null;
      return worker;
    } catch (error) {
      console.warn('PocketFiles could not start its search worker:', error);
      return null;
    }
  }

  async function ensureSearchWorkerIndexed(worker) {
    if (state.nativeMode) return false;
    if (state.searchWorkerIndexed && state.searchWorkerRootId === state.rootId) return true;
    if (state.searchWorkerIndexingPromise) return state.searchWorkerIndexingPromise;

    const rootId = state.rootId;
    const operation = (async () => {
      await postSearchWorkerTask(worker, 'index-start');
      let afterPath = null;
      let total = 0;
      while (state.rootId === rootId && state.searchWorker === worker) {
        // A cleared query should not keep rebuilding a large catalogue in the
        // background. A newer non-empty query can reuse this in-flight build.
        if (!state.searchQuery) return false;
        const page = await getIndexRecordsChunk(rootId, afterPath, 500);
        if (!page.records.length) break;
        await postSearchWorkerTask(worker, 'index-batch', {
          records: page.records.map(workerRecord)
        });
        total += page.records.length;
        afterPath = page.nextPath;
        if (!page.hasMore) break;
      }
      if (state.rootId !== rootId || state.searchWorker !== worker || !state.searchQuery) return false;
      await postSearchWorkerTask(worker, 'index-finish');
      state.searchWorkerIndexed = true;
      state.searchWorkerRootId = rootId;
      console.debug(`PocketFiles search index restored in batches (${total.toLocaleString()} paths).`);
      return true;
    })();

    state.searchWorkerIndexingPromise = operation;
    try { return await operation; }
    finally {
      if (state.searchWorkerIndexingPromise === operation) state.searchWorkerIndexingPromise = null;
    }
  }

  function resetSearchIndex() {
    state.searchResults = [];
    state.searchResultPaths = [];
    state.searchResultOffset = 0;
    state.searchResultQuery = null;
    state.specialViewRecords = [];
    // A root change invalidates the previous worker's entire catalogue.
    if (state.searchWorker) {
      try { state.searchWorker.terminate(); } catch (_) {}
      state.searchWorker = null;
    }
    for (const [id, pending] of state.searchWorkerPending) {
      state.searchWorkerPending.delete(id);
      pending.reject(new Error('Search index was reset.'));
    }
    state.searchWorkerIndexed = false;
    state.searchWorkerRootId = null;
    state.searchWorkerIndexingPromise = null;
  }

  function updateSearchIndex(upsert = [], remove = [], removePrefixes = []) {
    if (!state.searchWorker || !state.searchWorkerIndexed || state.searchWorkerRootId !== state.rootId) return;
    state.searchWorker.postMessage({
      type: 'update',
      upsert: upsert.map(workerRecord),
      remove,
      removePrefixes
    });
  }

  async function loadSearchResultPage(reset = false, requestId = state.searchRequestId) {
    if (state.nativeMode) return;
    if (requestId !== state.searchRequestId) return;
    if (state.searchResultLoading) return;
    if (reset) {
      state.searchResults = [];
      state.searchResultOffset = 0;
    }
    const start = state.searchResultOffset;
    if (start >= state.searchResultPaths.length) {
      state.searchResultQuery = state.searchQuery;
      state.searchResultRequestId = requestId;
      render();
      return;
    }

    state.searchResultLoading = true;
    const rootId = state.rootId;
    const query = state.searchQuery;
    const paths = state.searchResultPaths.slice(start, start + state.directoryPageSize);
    try {
      const records = await getIndexRecordsByPaths(rootId, paths);
      if (requestId !== state.searchRequestId || rootId !== state.rootId) return;
      cacheResidentRecords(records);
      state.searchResults = mergeRecordPage(state.searchResults, records);
      state.searchResultOffset = start + paths.length;
      state.searchResultQuery = query;
      state.searchResultRequestId = requestId;
      render();
    } catch (error) {
      if (requestId === state.searchRequestId) {
        console.warn('PocketFiles could not load a search result page:', error);
        toast('Could not load more search results.');
      }
    } finally {
      state.searchResultLoading = false;
      // A newer query may have received results while this older page request
      // was still in flight. Start the current query's first page now.
      if (requestId !== state.searchRequestId &&
          state.searchResultRequestId === state.searchRequestId &&
          state.searchResultOffset === 0 && state.searchResultPaths.length) {
        void loadSearchResultPage(true, state.searchRequestId);
      }
    }
  }

  async function runSearchFallback(query, requestId) {
    if (state.nativeMode) return;
    const normalized = query.toLocaleLowerCase();
    const paths = [];
    let afterPath = null;
    try {
      while (state.rootId && requestId === state.searchRequestId && state.searchQuery) {
        const page = await getIndexRecordsChunk(state.rootId, afterPath, 500);
        for (const record of page.records) {
          if (String(record.path || record.name || '').toLocaleLowerCase().includes(normalized)) paths.push(record.path);
        }
        afterPath = page.nextPath;
        if (!page.hasMore || !page.records.length) break;
      }
      if (requestId !== state.searchRequestId || !state.searchQuery) return;
      state.searchResultPaths = paths;
      state.searchResultOffset = 0;
      state.searchResults = [];
      state.searchResultQuery = query;
      state.searchResultRequestId = requestId;
      await loadSearchResultPage(true, requestId);
    } catch (error) {
      if (requestId === state.searchRequestId) {
        console.warn('PocketFiles local search fallback failed:', error);
        toast('Search could not read the saved index.');
      }
    }
  }

  function cancelEntireFolderScan() {
    if (state.fullFolderScanPromise) state.fullFolderScanCancelled = true;
  }

  function nativeSearchSourceLabel(source) {
    switch (source) {
      case 'filesystem-fallback': return 'Live filesystem fallback';
      case 'filesystem-fallback-partial': return 'Live filesystem fallback (partial scan)';
      case 'windows-search+filesystem': return 'Windows Search + live filesystem check';
      case 'windows-search+filesystem-partial': return 'Windows Search + live filesystem check (partial scan)';
      default: return 'Windows Search';
    }
  }

  function queueSearch(query) {
    state.searchQuery = query;
    if (state.searchDebounceTimer) clearTimeout(state.searchDebounceTimer);

    if (state.nativeMode) {
      const requestId = ++state.searchRequestId;
      state.searchAbortController?.abort();
      state.searchAbortController = null;
      state.searchResults = [];
      state.searchResultPaths = [];
      state.searchResultOffset = 0;
      state.searchHasMore = false;
      state.searchResultLoading = false;
      state.searchResultError = null;
      state.searchResultQuery = query ? null : '';
      if (!query) {
        render();
        return;
      }

      const mode = getNativeSearchMode();
      state.searchDebounceTimer = setTimeout(async () => {
        if (requestId !== state.searchRequestId || !state.searchQuery) return;
        const controller = new AbortController();
        state.searchAbortController = controller;
        state.searchResultLoading = true;
        render();
        try {
          const page = await fileProviders.windows.search(query, {
            rootId: state.rootId,
            mode,
            offset: 0,
            limit: state.directoryPageSize,
            signal: controller.signal
          });
          if (requestId !== state.searchRequestId || controller.signal.aborted) return;
          state.searchResults = page.results;
          state.searchResultPaths = page.results.map((record) => record.path);
          state.searchResultOffset = page.offset + page.results.length;
          state.searchHasMore = page.hasMore && state.searchResultOffset < page.maximumResults;
          state.searchResultQuery = query;
          cacheResidentRecords(page.results);
          setFooter(`${nativeSearchSourceLabel(page.searchSource)} · ${page.results.length.toLocaleString()} results${state.searchHasMore ? ' · more available' : ''}`);
        } catch (error) {
          if (error?.code !== 'aborted' && !controller.signal.aborted && requestId === state.searchRequestId) {
            console.warn('PocketFiles Windows Search failed:', error);
            state.searchResultError = error?.message || 'Windows Search could not complete this query.';
            state.searchResultQuery = query;
            toast(state.searchResultError);
          }
        } finally {
          if (requestId === state.searchRequestId) {
            state.searchResultLoading = false;
            render();
          }
        }
      }, 220);
      render();
      return;
    }

    const requestId = ++state.searchRequestId;
    state.searchResults = [];
    state.searchResultPaths = [];
    state.searchResultOffset = 0;
    state.searchResultQuery = query ? null : '';
    state.searchResultRequestId = requestId;
    if (!query) {
      cancelEntireFolderScan();
      return;
    }

    state.searchDebounceTimer = setTimeout(async () => {
      const scope = state.searchScope;
      if (scope !== 'entire' && state.fullFolderScanPromise) {
        cancelEntireFolderScan();
        await state.fullFolderScanPromise;
      }
      if (requestId !== state.searchRequestId || !state.searchQuery) return;
      if (scope === 'entire') {
        try {
          const scanResult = await discoverEntireFolder();
          if (scanResult?.unavailable && requestId === state.searchRequestId) {
            toast('Reconnect the folder to search entries that have not been discovered yet.');
          } else if (scanResult?.skippedDirectories > 0 && requestId === state.searchRequestId) {
            toast(`${scanResult.skippedDirectories} folders could not be read. Searching the discovered entries.`);
          }
        } catch (error) {
          console.warn('PocketFiles could not complete entire-folder discovery:', error);
          if (requestId === state.searchRequestId) toast('Entire-folder discovery was interrupted. Searching discovered entries.');
        }
      }
      if (requestId !== state.searchRequestId) return;

      const worker = ensureSearchWorker();
      if (!worker) {
        await runSearchFallback(query, requestId);
        return;
      }

      try {
        const indexed = await ensureSearchWorkerIndexed(worker);
        if (!indexed || requestId !== state.searchRequestId || state.searchWorker !== worker) return;
        worker.postMessage({ type: 'search', id: requestId, query });
      } catch (error) {
        console.warn('PocketFiles could not build the search index:', error);
        await runSearchFallback(query, requestId);
      }
    }, 45);
  }

  function clearDragFileCache() {
    state.dragFileCacheVersion++;
    state.dragFileCache.clear();
    state.dragFileLoads.clear();
  }

  async function prefetchDragFile(record) {
    if (!record || record.kind !== 'file' || !state.permissionGranted) return null;
    if (state.dragFileCache.has(record.path)) {
      const cached = state.dragFileCache.get(record.path);
      state.dragFileCache.delete(record.path);
      state.dragFileCache.set(record.path, cached);
      return cached;
    }
    if (state.dragFileLoads.has(record.path)) return state.dragFileLoads.get(record.path);

    const cacheVersion = state.dragFileCacheVersion;
    let load;
    load = (async () => {
      try {
        const file = await record.handle.getFile();
        const currentRecord = state.recordMap.get(record.path);
        if (cacheVersion !== state.dragFileCacheVersion || currentRecord?.handle !== record.handle) return null;
        state.dragFileCache.set(record.path, file);
        while (state.dragFileCache.size > MAX_DRAG_FILE_CACHE) {
          const oldestPath = state.dragFileCache.keys().next().value;
          state.dragFileCache.delete(oldestPath);
        }
        return file;
      } catch (error) {
        console.debug(`PocketFiles could not prepare ${record.path} for dragging:`, error);
        if ((error?.name === 'NotAllowedError' || error?.name === 'SecurityError') && state.permissionGranted) {
          state.permissionGranted = false;
          clearDragFileCache();
          setConnected(false, 'Permission needed');
          setFolderActionLabel('Reconnect folder');
          setFooter(`${state.records.length.toLocaleString()} cached items · Reconnect to access files`);
          toast('Folder permission is no longer available. Reconnect the folder and try again.');
        }
        return null;
      } finally {
        if (state.dragFileLoads.get(record.path) === load) state.dragFileLoads.delete(record.path);
      }
    })();
    state.dragFileLoads.set(record.path, load);
    return load;
  }

  async function loadCurrentDirectoryPage({ reset = false, quiet = false } = {}) {
    if (!state.rootId) return { records: [], hasMore: false };
    if (state.nativeMode && state.nativeRoot) {
      const path = state.currentPath.join('/');
      const requestId = reset ? ++state.directoryPageRequestId : state.directoryPageRequestId;
      const rootId = state.rootId;
      if (reset) {
        const previousCursor = state.directoryPageCursor;
        state.directoryPageCursor = null;
        state.directoryHasMore = false;
        if (previousCursor) void fileProviders.windows.closeDirectoryCursor(previousCursor);
        replaceResidentRecords([], path);
      }
      if (!reset && state.directoryPageLoading && state.directoryPagePath === path) {
        return { records: state.records, hasMore: state.directoryHasMore };
      }
      state.directoryPageLoading = true;
      state.directoryPagePath = path;
      try {
        const page = await fileProviders.windows.listDirectory(rootId, path, {
          limit: state.directoryPageSize,
          cursor: state.directoryPageCursor
        });
        if (requestId !== state.directoryPageRequestId || rootId !== state.rootId || !state.nativeMode || state.currentPath.join('/') !== path) return page;
        const records = page.records.map((record) => ({ ...record, native: true, rootId }));
        if (reset) replaceResidentRecords(records, path);
        else {
          state.records = mergeRecordPage(state.records, records);
          cacheResidentRecords(records);
        }
        state.directoryPageCursor = page.nextCursor;
        state.directoryHasMore = page.hasMore;
        if (!quiet) render();
        setFooter(page.totalCountKnown
          ? `${page.totalCount.toLocaleString()} items · Windows filesystem`
          : `${state.records.length.toLocaleString()} loaded · Windows filesystem`);
        return { records, hasMore: page.hasMore, nextCursor: page.nextCursor };
      } catch (error) {
        console.warn('PocketFiles could not list this Windows folder:', error);
        if (!quiet) toast(error?.message || 'Windows could not read this folder.');
        throw error;
      } finally {
        if (requestId === state.directoryPageRequestId) {
          state.directoryPageLoading = false;
          state.directoryPagePath = null;
        }
      }
    }
    const path = state.currentPath.join('/');
    if (!reset && state.directoryPageLoading && state.directoryPagePath === path) {
      return { records: state.records, hasMore: state.directoryHasMore };
    }

    const requestId = reset ? ++state.directoryPageRequestId : state.directoryPageRequestId;
    const rootId = state.rootId;
    if (reset) {
      state.directoryPageCursor = null;
      state.directoryHasMore = false;
      replaceResidentRecords([], path);
    }
    state.directoryPageLoading = true;
    state.directoryPagePath = path;
    try {
      const page = await getIndexRecordsPage(rootId, path, {
        limit: state.directoryPageSize,
        after: state.directoryPageCursor
      });
      if (requestId !== state.directoryPageRequestId || rootId !== state.rootId || state.currentPath.join('/') !== path) return page;
      if (reset) replaceResidentRecords(page.records, path);
      else {
        state.records = mergeRecordPage(state.records, page.records);
        cacheResidentRecords(page.records);
      }
      state.directoryPageCursor = page.nextCursor;
      state.directoryHasMore = page.hasMore;
      if (!quiet) render();
      return page;
    } finally {
      if (requestId === state.directoryPageRequestId) {
        state.directoryPageLoading = false;
        state.directoryPagePath = null;
      }
    }
  }

  async function loadMoreDirectoryPage() {
    // The native provider marks the final page with hasMore=false and clears
    // its cursor. Without this guard, a scroll event at the bottom could turn
    // a null cursor into offset 0 and repeatedly reload the first page.
    if (!canLoadMoreDirectoryPage({
      hasMore: state.directoryHasMore,
      loading: state.directoryPageLoading,
      hasQuery: Boolean($('#search-input').value.trim()),
      view: state.view
    })) return;

    if (state.nativeMode) {
      try { await loadCurrentDirectoryPage({ reset: false, quiet: true }); render(); }
      catch (_) {}
      return;
    }
    const currentPath = state.currentPath.join('/');
    const surfaceLockKey = `${state.rootId}\u0000${currentPath}`;
    if (state.activeDirectoryScans.has(currentPath) || state.directoryScanPromises.has(currentPath) || state.directorySurfaceLocks.has(surfaceLockKey)) return;
    const requestId = state.directoryPageRequestId;
    const rootId = state.rootId;
    state.directoryPageLoading = true;
    state.directoryPagePath = currentPath;
    try {
      const page = await getIndexRecordsPage(rootId, currentPath, {
        limit: state.directoryPageSize,
        after: state.directoryPageCursor
      });
      if (requestId !== state.directoryPageRequestId || rootId !== state.rootId || state.currentPath.join('/') !== currentPath) return;
      state.directoryPageCursor = page.nextCursor;
      state.directoryHasMore = page.hasMore;
      if (!page.records.length) return;
      state.records = mergeRecordPage(state.records, page.records);
      cacheResidentRecords(page.records);
      render();
    } catch (error) {
      console.warn('PocketFiles could not load the next directory page:', error);
      toast('Could not load more items.');
    } finally {
      if (requestId === state.directoryPageRequestId) {
        state.directoryPageLoading = false;
        state.directoryPagePath = null;
      }
    }
  }

  async function loadMoreSearchResults() {
    if (state.nativeMode) {
      if (state.searchResultLoading || !state.searchHasMore || !state.searchQuery) return;
      const requestId = state.searchRequestId;
      const query = state.searchQuery;
      const rootId = state.rootId;
      const mode = getNativeSearchMode();
      const controller = new AbortController();
      state.searchAbortController = controller;
      state.searchResultLoading = true;
      try {
        const page = await fileProviders.windows.search(query, {
          rootId,
          mode,
          offset: state.searchResultOffset,
          limit: state.directoryPageSize,
          signal: controller.signal
        });
        if (requestId !== state.searchRequestId || rootId !== state.rootId || controller.signal.aborted) return;
        const known = new Set(state.searchResults.map((record) => record.path));
        const incoming = page.results.filter((record) => !known.has(record.path));
        state.searchResults = [...state.searchResults, ...incoming];
        cacheResidentRecords(incoming);
        state.searchResultPaths = state.searchResults.map((record) => record.path);
        state.searchResultOffset = page.offset + page.results.length;
        state.searchHasMore = page.hasMore && state.searchResultOffset < page.maximumResults;
        setFooter(`${nativeSearchSourceLabel(page.searchSource)} · ${state.searchResults.length.toLocaleString()} results${state.searchHasMore ? ' · more available' : ''}`);
      } catch (error) {
        if (error?.code !== 'aborted' && !controller.signal.aborted && requestId === state.searchRequestId) {
          console.warn('PocketFiles Windows Search could not load the next result page:', error);
          state.searchResultError = error?.message || 'Windows Search could not load more results.';
          toast(state.searchResultError);
        }
      } finally {
        if (requestId === state.searchRequestId) {
          state.searchResultLoading = false;
          render();
        }
      }
      return;
    }
    if (state.searchResultLoading || state.searchResultOffset >= state.searchResultPaths.length) return;
    await loadSearchResultPage(false);
  }

  async function persistDirectorySurfaceUnlocked(handle, path, {
    fullScan = false,
    onProgress = null,
    onDiscoveredDirectories = null,
    onWorkerUpdate = null,
    shouldCancel = () => false
  } = {}) {
    if (state.nativeMode) return null;
    const rootId = state.rootId;
    if (!rootId || !state.permissionGranted) return null;

    state.activeDirectoryScans.add(path);
    try {
      let firstBatchDisplayed = false;
      const scan = await scanDirectorySurfaceBatched(handle, path, {
        batchSize: 200,
        getCachedRecords: (paths) => getIndexRecordsByPaths(rootId, paths),
        onBatch: async (records, changedRecords, childDirectories) => {
          if (state.rootId !== rootId) return;
          if (fullScan) {
            for (const record of records) {
              if (record.kind === 'directory') record.directoryScannedAt = 0;
            }
          }
          await putIndexRecords(rootId, records);
          for (const record of changedRecords) state.dragFileCache.delete(record.path);
          if (!fullScan) updateSearchIndex(changedRecords, []);
          else if (changedRecords.length) await onWorkerUpdate?.({ upsert: changedRecords });
          onDiscoveredDirectories?.(childDirectories);

          // Reveal a cached/first discovered page while a very large surface is
          // still being enumerated. The final refresh re-anchors paging after the
          // scan is complete, so no late insertions are skipped by the cursor.
          if (!firstBatchDisplayed && path === state.currentPath.join('/')) {
            firstBatchDisplayed = true;
            await loadCurrentDirectoryPage({ reset: true, quiet: true });
            render();
          }
        },
        onProgress: (visited) => onProgress?.(visited),
        shouldCancel: () => state.rootId !== rootId || shouldCancel()
      });

      if (state.rootId !== rootId || scan.cancelled) return scan;

      const cleanup = await deleteUnseenDirectoryRecords(rootId, path, scan.scanId);
      const removePrefixes = [...new Set([
        ...cleanup.removedDirectoryPaths,
        ...scan.replacedDirectoryPaths
      ])];
      for (const directoryPath of removePrefixes) await deleteIndexSubtree(rootId, directoryPath);

      if (cleanup.removedPaths.length || removePrefixes.length) {
        if (fullScan) await onWorkerUpdate?.({ remove: cleanup.removedPaths, removePrefixes });
        else updateSearchIndex([], cleanup.removedPaths, removePrefixes);
        for (const removedPath of cleanup.removedPaths) state.dragFileCache.delete(removedPath);
        for (const prefix of removePrefixes) {
          for (const cachedPath of [...state.dragFileCache.keys()]) {
            if (cachedPath === prefix || cachedPath.startsWith(`${prefix}/`)) state.dragFileCache.delete(cachedPath);
          }
        }
      }

      const scannedAt = Date.now();
      if (!fullScan) {
        if (path) {
          const directoryRecord = await getIndexRecord(rootId, path);
          if (directoryRecord?.kind === 'directory') {
            directoryRecord.directoryScannedAt = scannedAt;
            await putIndexRecords(rootId, [directoryRecord]);
          }
        }

        const currentMetadata = await getIndexMetadata(rootId) || {};
        const metadataUpdate = { ...currentMetadata, schemaVersion: 4, entireFolderScannedAt: 0 };
        if (!path) metadataUpdate.rootDirectoryScannedAt = scannedAt;
        await setIndexMetadata(rootId, metadataUpdate);
      }

      return {
        ...scan,
        deletedPaths: cleanup.removedPaths,
        removedDirectoryPaths: cleanup.removedDirectoryPaths
      };
    } finally {
      state.activeDirectoryScans.delete(path);
    }
  }

  // Serialize scans for the same root/directory. A normal browse refresh and
  // an explicit Entire folder traversal can overlap; allowing both to stamp
  // lastSeenScanId would make one scan mistake the other's records for deletions.
  async function persistDirectorySurface(handle, path, options = {}) {
    if (state.nativeMode) return null;
    const rootId = state.rootId;
    if (!rootId) return null;
    const lockKey = `${rootId}\u0000${path}`;
    const previous = state.directorySurfaceLocks.get(lockKey);
    let release;
    const lock = new Promise((resolve) => { release = resolve; });
    state.directorySurfaceLocks.set(lockKey, lock);
    if (previous) await previous.catch(() => {});
    try {
      if (state.rootId !== rootId) return null;
      return await persistDirectorySurfaceUnlocked(handle, path, options);
    } finally {
      release();
      if (state.directorySurfaceLocks.get(lockKey) === lock) {
        state.directorySurfaceLocks.delete(lockKey);
      }
    }
  }

  async function loadDirectorySurface({ force = false, quiet = false } = {}) {
    // Windows mode lists directories directly through the native provider.
    if (state.nativeMode) return null;
    if (!state.root || !state.current || !state.permissionGranted) return null;
    if (state.fullFolderScanPromise) await state.fullFolderScanPromise;
    const path = state.currentPath.join('/');
    const existing = state.directoryScanPromises.get(path);
    if (existing) return existing;

    // Cached records are paged into the UI before checking the filesystem. This
    // keeps extension startup/navigation responsive even with a large catalogue.
    await loadCurrentDirectoryPage({ reset: true, quiet: true });
    if (!quiet) render();

    const rootMetadata = await getIndexMetadata(state.rootId) || {};
    let scannedAt = rootMetadata.rootDirectoryScannedAt || 0;
    if (path) scannedAt = (await getIndexRecord(state.rootId, path))?.directoryScannedAt || 0;
    const entireTreeFresh = rootMetadata.entireFolderScannedAt > 0 && Date.now() - rootMetadata.entireFolderScannedAt < DIRECTORY_SCAN_MAX_AGE_MS;
    if (!force && (entireTreeFresh || (Number.isFinite(scannedAt) && scannedAt > 0 && Date.now() - scannedAt < DIRECTORY_SCAN_MAX_AGE_MS))) {
      if (!quiet) render();
      return null;
    }

    const rootId = state.rootId;
    const directoryHandle = state.current;
    const operation = (async () => {
      if (!quiet) setScan(true, `Reading ${path ? basename(path) : state.root.name}…`);
      try {
        const summary = await persistDirectorySurface(directoryHandle, path, {
          onProgress: (visited) => setScan(true, `Reading ${path ? basename(path) : state.root.name}… ${visited.toLocaleString()} entries`)
        });
        if (state.rootId !== rootId || !summary || summary.cancelled) return null;
        await loadCurrentDirectoryPage({ reset: true, quiet: true });
        const count = await countIndexRecords(rootId);
        setFooter(`${count.toLocaleString()} discovered items`);
        if (!quiet) render();
        if ($('#search-input').value.trim() && state.searchScope === 'discovered') {
          queueSearch($('#search-input').value.trim());
        }
        return summary;
      } finally {
        if (!quiet && state.rootId === rootId) setScan(false);
      }
    })();
    state.directoryScanPromises.set(path, operation);
    try { return await operation; }
    finally { if (state.directoryScanPromises.get(path) === operation) state.directoryScanPromises.delete(path); }
  }

  async function hydrateVisibleMetadata(records) {
    if (state.nativeMode || !state.permissionGranted || !records?.length) return;
    const candidates = records
      .filter((record) => record.kind === 'file' && metadataNeedsHydration(record) && !state.metadataHydrationInFlight.has(record.path))
      .slice(0, VISIBLE_METADATA_HYDRATION_LIMIT);
    if (!candidates.length) return;

    candidates.forEach((record) => state.metadataHydrationInFlight.add(record.path));
    let cursor = 0;
    const workers = Array.from({ length: Math.min(FILE_METADATA_CONCURRENCY, candidates.length) }, async () => {
      while (cursor < candidates.length) {
        const record = candidates[cursor++];
        try {
          const file = await prefetchDragFile(record);
          const current = state.recordMap.get(record.path);
          if (!current || current.handle !== record.handle) continue;
          current.metadataCheckedAt = Date.now();
          if (file) {
            current.size = file.size;
            current.modified = file.lastModified;
            current.type = file.type || '';
          }
          await putIndexRecords(state.rootId, [current]);
        } catch (error) {
          console.debug(`PocketFiles could not hydrate metadata for ${record.path}:`, error);
          const current = state.recordMap.get(record.path);
          if (current?.handle === record.handle) {
            current.metadataCheckedAt = Date.now();
            try { await putIndexRecords(state.rootId, [current]); } catch (_) {}
          }
        } finally {
          state.metadataHydrationInFlight.delete(record.path);
        }
      }
    });
    await Promise.all(workers);
    renderVirtualWindow(true);
  }

  async function discoverEntireFolder() {
    if (state.nativeMode) return { cancelled: false, unavailable: true, skipped: true };
    if (!state.root || !state.permissionGranted) return { cancelled: false, unavailable: true };
    if (state.fullFolderScanPromise) return state.fullFolderScanPromise;

    const rootId = state.rootId;
    const metadata = await getIndexMetadata(rootId) || {};
    const completedAt = metadata.entireFolderScannedAt || 0;
    if (completedAt > 0 && Date.now() - completedAt < DIRECTORY_SCAN_MAX_AGE_MS) return { cached: true, cancelled: false };

    state.fullFolderScanCancelled = false;
    state.fullFolderScanRootId = rootId;
    // If the search worker already has this root, merge discovery changes in
    // larger acknowledged batches. Otherwise it will be built from IndexedDB
    // once the explicit search asks for it.
    let workerForScan = state.searchWorkerIndexed && state.searchWorkerRootId === rootId && !state.searchWorkerIndexingPromise
      ? state.searchWorker
      : null;
    if (!workerForScan) {
      state.searchWorkerIndexed = false;
      state.searchWorkerRootId = null;
    }
    const pendingWorkerUpdates = { upsert: [], remove: [], removePrefixes: [] };
    const flushWorkerUpdates = async () => {
      if (!workerForScan || state.rootId !== rootId || state.searchWorker !== workerForScan) {
        pendingWorkerUpdates.upsert.length = 0;
        pendingWorkerUpdates.remove.length = 0;
        pendingWorkerUpdates.removePrefixes.length = 0;
        return;
      }
      if (!pendingWorkerUpdates.upsert.length && !pendingWorkerUpdates.remove.length && !pendingWorkerUpdates.removePrefixes.length) return;
      const batch = {
        upsert: pendingWorkerUpdates.upsert.splice(0).map(workerRecord),
        remove: pendingWorkerUpdates.remove.splice(0),
        removePrefixes: pendingWorkerUpdates.removePrefixes.splice(0)
      };
      try {
        await postSearchWorkerTask(workerForScan, 'update', batch);
      } catch (error) {
        console.warn('PocketFiles will rebuild its search index after a worker update failed:', error);
        state.searchWorkerIndexed = false;
        state.searchWorkerRootId = null;
        workerForScan = null;
      }
    };
    const queueWorkerUpdate = async ({ upsert = [], remove = [], removePrefixes = [] } = {}) => {
      if (!workerForScan) return;
      pendingWorkerUpdates.upsert.push(...upsert);
      pendingWorkerUpdates.remove.push(...remove);
      pendingWorkerUpdates.removePrefixes.push(...removePrefixes);
      const queued = pendingWorkerUpdates.upsert.length + pendingWorkerUpdates.remove.length + pendingWorkerUpdates.removePrefixes.length;
      if (queued >= 1000) await flushWorkerUpdates();
    };

    const operation = (async () => {
      const pending = [''];
      const visitedDirectories = new Set();
      let foldersVisited = 0;
      let entriesVisited = 0;
      let skippedDirectories = 0;
      let cancelled = false;
      let lastProgressAt = 0;
      setScan(true, 'Scanning entire folder… 0 folders · 0 entries');
      $('#cancel-scan-button').hidden = false;
      $('#cancel-scan-button').disabled = false;
      try {
        await setIndexMetadata(rootId, { ...metadata, entireFolderScannedAt: 0, rootDirectoryScannedAt: 0, schemaVersion: 4 });
        while (pending.length) {
          if (state.fullFolderScanCancelled || state.rootId !== rootId) { cancelled = true; break; }
          const path = pending.pop();
          if (visitedDirectories.has(path)) continue;
          visitedDirectories.add(path);

          try {
            let directoryHandle = state.root;
            if (path) {
              const stored = await getIndexRecord(rootId, path);
              directoryHandle = stored?.kind === 'directory' ? stored.handle : null;
              if (!directoryHandle) {
                directoryHandle = await resolveDirectoryHandle(state.root, path, [], { useCachedHandles: false });
              }
            }

            const summary = await persistDirectorySurface(directoryHandle, path, {
              fullScan: true,
              onWorkerUpdate: queueWorkerUpdate,
              shouldCancel: () => state.fullFolderScanCancelled || state.rootId !== rootId,
              onDiscoveredDirectories: (directories) => {
                for (const directory of directories) pending.push(directory.path);
              },
              onProgress: (visited) => {
                const now = performance.now();
                if (now - lastProgressAt < 300) return;
                lastProgressAt = now;
                setScan(true, `Scanning entire folder… ${foldersVisited.toLocaleString()} folders · ${entriesVisited.toLocaleString()} entries discovered · ${visited.toLocaleString()} in current folder`);
              }
            });
            if (summary?.cancelled) cancelled = true;
            if (state.rootId !== rootId) { cancelled = true; break; }
            foldersVisited++;
            entriesVisited += summary?.visited || 0;
          } catch (error) {
            skippedDirectories++;
            console.debug(`PocketFiles could not discover ${path || state.root.name}:`, error);
          }

          if (state.fullFolderScanCancelled || state.rootId !== rootId) cancelled = true;
          if (cancelled) break;
          const progressNow = performance.now();
          if (progressNow - lastProgressAt >= 300) {
            lastProgressAt = progressNow;
            setScan(true, `Scanning entire folder… ${foldersVisited.toLocaleString()} folders · ${entriesVisited.toLocaleString()} entries discovered`);
          }
        }

        await flushWorkerUpdates();
        if (!workerForScan) {
          // A worker that was still building at scan start may have completed
          // against a partial snapshot. Force the next search to restore from DB.
          state.searchWorkerIndexed = false;
          state.searchWorkerRootId = null;
        }
        if (state.rootId === rootId) {
          const total = await countIndexRecords(rootId);
          if (!cancelled && !state.fullFolderScanCancelled && skippedDirectories === 0) {
            const latest = await getIndexMetadata(rootId) || {};
            const completedAt = Date.now();
            await setIndexMetadata(rootId, { ...latest, entireFolderScannedAt: completedAt, rootDirectoryScannedAt: completedAt, schemaVersion: 4 });
            setFooter(`${total.toLocaleString()} items discovered · Entire folder checked`);
          } else if (cancelled || state.fullFolderScanCancelled) {
            setFooter(`${total.toLocaleString()} items discovered · Partial scan saved`);
          } else {
            setFooter(`${total.toLocaleString()} items discovered · ${skippedDirectories} folders unavailable`);
          }
          // Re-anchor the current page in case the scan discovered or removed
          // direct children while the user was searching.
          if (!$('#search-input').value.trim()) await loadCurrentDirectoryPage({ reset: true, quiet: true });
          render();
        }
        return { cancelled, skippedDirectories, foldersVisited, entriesVisited };
      } finally {
        if (state.rootId === rootId) {
          $('#cancel-scan-button').hidden = true;
          $('#cancel-scan-button').disabled = false;
          setScan(false);
        }
        if (state.fullFolderScanRootId === rootId) state.fullFolderScanRootId = null;
      }
    })();

    state.fullFolderScanPromise = operation;
    try { return await operation; }
    finally {
      if (state.fullFolderScanPromise === operation) state.fullFolderScanPromise = null;
      if (state.fullFolderScanRootId === rootId) state.fullFolderScanRootId = null;
    }
  }

  async function indexRoot({ force = false } = {}) {
    // Hard boundary: native sessions must never invoke browser catalogue work.
    if (state.nativeMode) return;
    if (!state.root) return;
    if (state.fullFolderScanPromise) {
      cancelEntireFolderScan();
      await state.fullFolderScanPromise;
    }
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
        // Startup restores only the first page of the active directory. The
        // remainder stays in IndexedDB until the user scrolls for it.
        await loadCurrentDirectoryPage({ reset: true, quiet: true });
        if (!isCurrentRoot()) return;
        const cachedCount = await countIndexRecords(rootId);
        if (!isCurrentRoot()) return;
        render();
        setFooter(cachedCount
          ? `${cachedCount.toLocaleString()} cached items · Loading current folder`
          : 'Building local index');

        let permission = 'denied';
        try { permission = await rootHandle.queryPermission({ mode: 'readwrite' }); }
        catch (permissionError) { console.debug('PocketFiles could not query the saved folder permission:', permissionError); }
        if (!isCurrentRoot()) return;

        if (permission !== 'granted') {
          state.permissionGranted = false;
          clearDragFileCache();
          setConnected(false, 'Permission needed');
          setFolderActionLabel('Reconnect folder');
          setScan(false);
          $('#cancel-scan-button').hidden = true;
          setFooter(cachedCount
            ? `${cachedCount.toLocaleString()} cached items · Reconnect to discover more`
            : 'Folder permission required to build the index');
          if ($('#search-input').value.trim()) queueSearch($('#search-input').value.trim());
          if (!state.records.length) render();
          return;
        }

        state.permissionGranted = true;
        setConnected(true, rootHandle.name);
        if (!state.reconnecting) setFolderActionLabel('Change folder');
        await resolveCurrentDirectory();
        if (!isCurrentRoot()) return;
        await loadDirectorySurface({ force });
        if (!isCurrentRoot()) return;
        setScan(false);
        const total = await countIndexRecords(rootId);
        setFooter(`${total.toLocaleString()} cached items`);
        $('#search-hint').textContent = `Search discovered items in ${rootHandle.name}`;
        render();
        if ($('#search-input').value.trim()) queueSearch($('#search-input').value.trim());
      } catch (error) {
        if (!isCurrentRoot()) return;
        console.error('PocketFiles could not load the selected folder:', describeError(error), error);
        setScan(false);
        $('#cancel-scan-button').hidden = true;
        setFooter('Folder discovery failed');
        if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
          state.permissionGranted = false;
          clearDragFileCache();
          setConnected(false, 'Permission needed');
          setFolderActionLabel('Reconnect folder');
          toast('Folder access was denied. Reconnect the folder and grant permission.');
        } else {
          toast(`Could not read this folder (${error?.name || 'filesystem error'}). Cached entries were preserved.`);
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
    if (!state.root) return;
    const query = $('#search-input').value.trim();

    if (state.nativeMode) {
      state.searchAbortController?.abort();
      await loadCurrentDirectoryPage({ reset: true, quiet: true });
      if (isWorkspaceWindow) {
        resetFolderTree();
        await syncFolderTreeToCurrentPath();
      }
      if (query) queueSearch(query);
      render();
      toast('Folder refreshed');
      return;
    }

    const activeIndexing = state.indexingPromise;
    if (activeIndexing) await activeIndexing;
    if (state.fullFolderScanPromise) cancelEntireFolderScan();
    if (state.fullFolderScanPromise) await state.fullFolderScanPromise;
    await loadDirectorySurface({ force: true });
    await loadCurrentDirectoryPage({ reset: true, quiet: true });
    if (isWorkspaceWindow) {
      resetFolderTree();
      await syncFolderTreeToCurrentPath();
    }
    if (state.view === 'recent' || state.view === 'favorites') await loadSpecialViewRecords();
    if (query) queueSearch(query);
    render();
    toast('Folder refreshed');
  }

  async function resolveCurrentDirectory({ useCachedHandles = true } = {}) {
    if (!state.root) return;
    if (state.nativeMode) {
      state.current = { name: state.currentPath.at(-1) || state.nativeRoot.name, native: true };
      return;
    }
    const path = state.currentPath.join('/');
    if (!path) {
      state.current = state.root;
      return;
    }

    const cachedDirectory = await getIndexRecord(state.rootId, path);
    if (cachedDirectory?.kind === 'directory' && cachedDirectory.handle && (useCachedHandles || !state.permissionGranted)) {
      state.current = cachedDirectory.handle;
      return;
    }

    state.current = await resolveDirectoryHandle(
      state.root,
      path,
      [],
      { useCachedHandles: false }
    );
  }

  async function openDirectoryRecord(record) {
    if (state.nativeMode) {
      if (record.isReparsePoint) {
        toast('PocketFiles does not follow symbolic links or junctions in this phase.');
        return;
      }
      state.currentPath = record.path.split('/').filter(Boolean);
      state.current = { name: record.name, native: true };
      state.selected.clear();
      state.view = 'all';
      updateTabs();
      await loadCurrentDirectoryPage({ reset: true, quiet: true });
      await syncFolderTreeToCurrentPath();
      render();
      return;
    }
    const previousPath = state.currentPath;
    const previousHandle = state.current;
    const nextPath = record.path.split('/').filter(Boolean);
    state.currentPath = nextPath;
    state.current = record.handle;
    state.selected.clear();
    state.view = 'all';
    updateTabs();
    $('#search-input').value = '';
    queueSearch('');

    try {
      // Use the directory handle discovered for this row directly. Re-resolving
      // the full path from the root can fail for stale ancestor entries even
      // though the selected row already carries the correct handle.
      await loadDirectorySurface();
      await syncFolderTreeToCurrentPath();
    } catch (directError) {
      console.warn(`PocketFiles could not open ${record.path} through its cached handle:`, describeError(directError));
      try {
        // A cached handle can become stale after a directory is moved or
        // replaced. Retry by looking up the path afresh from the selected root.
        await resolveCurrentDirectory({ useCachedHandles: false });
        await loadDirectorySurface({ force: true });
        await syncFolderTreeToCurrentPath();
      } catch (fallbackError) {
        state.currentPath = previousPath;
        state.current = previousHandle;
        console.warn(`PocketFiles could not reopen ${record.path} from the root:`, describeError(fallbackError));
        if (fallbackError?.name === 'NotAllowedError' || fallbackError?.name === 'SecurityError') {
          state.permissionGranted = false;
          clearDragFileCache();
          setConnected(false, 'Permission needed');
          setFolderActionLabel('Reconnect folder');
          setFooter(`${state.records.length.toLocaleString()} cached items · Reconnect to access folders`);
          toast('Folder permission is no longer available. Reconnect the folder and try again.');
        } else {
          toast(`Could not open this folder (${fallbackError?.name || 'filesystem error'}).`);
        }
        render();
        return;
      }
    }
    render();
  }

  function folderSvg() { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7A2.5 2.5 0 0 1 6 4.5h4l2 2h6A2.5 2.5 0 0 1 20.5 9v8A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17V7Z"/><path d="M3.8 9.5h16.4"/></svg>'; }
  function fileSvg(ext, isFolder) {
    if (isFolder) return folderSvg();
    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'heic'].includes(ext)) return '<svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="16" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m4.5 17 5-5 3 3 2.5-2.5 4.5 4.5"/></svg>';
    if (['pdf'].includes(ext)) return '<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M14 3.5v4h4M8 14h8M8 17h5"/></svg>';
    if (['zip', 'rar', '7z', 'gz', 'tar'].includes(ext)) return '<svg viewBox="0 0 24 24"><path d="M7 3.5h10v17H7z"/><path d="M10 3.5v3h4v-3m-4 6h4m-4 3h4m-4 3h4m-4 3h4"/></svg>';
    return '<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M14 3.5v4h4M8 12h8M8 15h8M8 18h5"/></svg>';
  }

  // Large grid-view artwork follows the supplied Explorer demo. The dedicated
  // workspace uses monochrome versions; the browser side-panel keeps its
  // existing colorful artwork and compact extension icons unchanged.
  const GRID_ARCHIVE_EXTENSIONS = new Set(['zip', 'rar', '7z', 'gz', 'tar', 'tgz', 'bz2', 'xz']);
  const GRID_FILE_ICON_STYLES = {
    html: ['#EA580C', 'HTML'], css: ['#2563EB', 'CSS'], js: ['#CA8A04', 'JS'],
    json: ['#4F46E5', 'JSON'], md: ['#475569', 'MD'], txt: ['#64748B', 'TXT'],
    png: ['#DB2777', 'PNG'], jpg: ['#DB2777', 'JPG'], jpeg: ['#DB2777', 'JPEG'],
    gif: ['#DB2777', 'GIF'], webp: ['#DB2777', 'WEBP'], svg: ['#DB2777', 'SVG'],
    pdf: ['#DC2626', 'PDF'], doc: ['#2563EB', 'DOC'], docx: ['#2563EB', 'DOCX'],
    xls: ['#15803D', 'XLS'], xlsx: ['#15803D', 'XLSX'], ppt: ['#EA580C', 'PPT'],
    pptx: ['#EA580C', 'PPTX'], exe: ['#4338CA', 'EXE'], msi: ['#4338CA', 'MSI'],
    dll: ['#6366F1', 'DLL'], py: ['#0F766E', 'PY'], cs: ['#7C3AED', 'CS'],
    ts: ['#2563EB', 'TS'], tsx: ['#2563EB', 'TSX'], xml: ['#D97706', 'XML'],
    yaml: ['#64748B', 'YAML'], yml: ['#64748B', 'YML'], csv: ['#15803D', 'CSV']
  };

  function workspaceFolderIconSvg(size = 'grid') {
    const className = size === 'list'
      ? 'workspace-mono-icon workspace-list-icon workspace-list-folder-icon'
      : 'workspace-mono-icon grid-large-icon grid-folder-icon';
    return `<svg class="${className}" viewBox="0 0 64 56" aria-hidden="true" focusable="false">
      <path d="M4 11C4 8.23858 6.23858 6 9 6H23.2C24.8 6 26.3 6.76 27.24 8.05L29.6 11.2H55C57.7614 11.2 60 13.4386 60 16.2V45C60 47.7614 57.7614 50 55 50H9C6.23858 50 4 47.7614 4 45V11Z" fill="currentColor"/>
      <path d="M4 19C4 16.7909 5.79086 15 8 15H56C58.2091 15 60 16.7909 60 19V45C60 47.7614 57.7614 50 55 50H9C6.23858 50 4 47.7614 4 45V19Z" fill="currentColor" fill-opacity=".88"/>
      <path d="M4 19C4 16.7909 5.79086 15 8 15H56C58.2091 15 60 16.7909 60 19V20.5H4V19Z" fill="var(--surface)" fill-opacity=".2"/>
    </svg>`;
  }

  function workspaceArchiveIconSvg(ext = 'zip', size = 'grid') {
    const className = size === 'list'
      ? 'workspace-mono-icon workspace-list-icon workspace-list-archive-icon'
      : 'workspace-mono-icon grid-large-icon grid-archive-icon';
    const label = escapeHTML((ext || 'zip').toUpperCase().slice(0, 4));
    return `<svg class="${className}" viewBox="0 0 56 56" aria-hidden="true" focusable="false">
      <rect x="6" y="4" width="44" height="48" rx="9" fill="currentColor"/>
      <rect x="25" y="4" width="6" height="48" fill="var(--surface)" fill-opacity=".2"/>
      <rect x="26" y="8" width="4" height="3" rx=".8" fill="var(--surface)"/>
      <rect x="26" y="13" width="4" height="3" rx=".8" fill="var(--surface)"/>
      <rect x="26" y="18" width="4" height="3" rx=".8" fill="var(--surface)"/>
      <rect x="24" y="23" width="8" height="10" rx="2" fill="var(--surface)"/>
      <rect x="26.5" y="25.5" width="3" height="5" rx="1" fill="currentColor"/>
      <text x="28" y="46" text-anchor="middle" fill="var(--surface)" font-size="8.5" font-weight="700">${label}</text>
    </svg>`;
  }

  function workspaceFileIconSvg(ext, size = 'grid') {
    const known = GRID_FILE_ICON_STYLES[ext];
    const label = escapeHTML(known?.[1] || (ext ? ext.toUpperCase().slice(0, 4) : 'FILE'));
    const className = size === 'list'
      ? 'workspace-mono-icon workspace-list-icon workspace-list-file-icon'
      : 'workspace-mono-icon grid-large-icon grid-file-icon';
    return `<svg class="${className}" viewBox="0 0 48 56" aria-hidden="true" focusable="false">
      <path d="M8 4C5.79 4 4 5.79 4 8V48C4 50.21 5.79 52 8 52H40C42.21 52 44 50.21 44 48V16L32 4H8Z" fill="var(--surface)" stroke="currentColor" stroke-width="1.8"/>
      <path d="M32 4V14C32 15.1 32.9 16 34 16H44L32 4Z" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width=".8"/>
      <rect x="8" y="31" width="32" height="12" rx="3" fill="currentColor"/>
      <text x="24" y="39.5" text-anchor="middle" fill="var(--surface)" font-size="8" font-weight="700">${label}</text>
    </svg>`;
  }

  function workspaceListIconSvg(record) {
    const ext = extOf(record.name);
    if (record.kind === 'directory') return workspaceFolderIconSvg('list');
    return GRID_ARCHIVE_EXTENSIONS.has(ext)
      ? workspaceArchiveIconSvg(ext, 'list')
      : workspaceFileIconSvg(ext, 'list');
  }

  function gridFolderIconSvg(index) {
    const suffix = Number.isInteger(index) ? index : 0;
    return `<svg class="grid-large-icon grid-folder-icon" viewBox="0 0 64 56" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="pf-folder-back-${suffix}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#0284C7"/></linearGradient>
        <linearGradient id="pf-folder-front-${suffix}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#7DD3FC"/><stop offset="45%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#0EA5E9"/></linearGradient>
      </defs>
      <path d="M4 11C4 8.23858 6.23858 6 9 6H23.2C24.8 6 26.3 6.76 27.24 8.05L29.6 11.2H55C57.7614 11.2 60 13.4386 60 16.2V45C60 47.7614 57.7614 50 55 50H9C6.23858 50 4 47.7614 4 45V11Z" fill="url(#pf-folder-back-${suffix})"/>
      <path d="M4 19C4 16.7909 5.79086 15 8 15H56C58.2091 15 60 16.7909 60 19V45C60 47.7614 57.7614 50 55 50H9C6.23858 50 4 47.7614 4 45V19Z" fill="url(#pf-folder-front-${suffix})"/>
      <path d="M4 19C4 16.7909 5.79086 15 8 15H56C58.2091 15 60 16.7909 60 19V20.5H4V19Z" fill="white" fill-opacity=".35"/>
    </svg>`;
  }

  function gridArchiveIconSvg(ext, index) {
    const suffix = Number.isInteger(index) ? index : 0;
    const label = escapeHTML((ext || 'zip').toUpperCase().slice(0, 4));
    return `<svg class="grid-large-icon grid-archive-icon" viewBox="0 0 56 56" aria-hidden="true" focusable="false">
      <defs><linearGradient id="pf-archive-gradient-${suffix}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#4ADE80"/><stop offset="100%" stop-color="#16A34A"/></linearGradient></defs>
      <rect x="6" y="4" width="44" height="48" rx="9" fill="url(#pf-archive-gradient-${suffix})"/>
      <rect x="25" y="4" width="6" height="48" fill="#15803D" fill-opacity=".28"/>
      <rect x="26" y="8" width="4" height="3" rx=".8" fill="white"/><rect x="26" y="13" width="4" height="3" rx=".8" fill="white"/><rect x="26" y="18" width="4" height="3" rx=".8" fill="white"/>
      <rect x="24" y="23" width="8" height="10" rx="2" fill="white"/><rect x="26.5" y="25.5" width="3" height="5" rx="1" fill="#16A34A"/>
      <text x="28" y="46" text-anchor="middle" fill="white" font-size="8.5" font-weight="700">${label}</text>
    </svg>`;
  }

  function gridFileIconSvg(ext) {
    const known = GRID_FILE_ICON_STYLES[ext];
    const color = known?.[0] || '#64748B';
    const label = escapeHTML(known?.[1] || (ext ? ext.toUpperCase().slice(0, 4) : 'FILE'));
    return `<svg class="grid-large-icon grid-file-icon" viewBox="0 0 48 56" aria-hidden="true" focusable="false">
      <path d="M8 4C5.79 4 4 5.79 4 8V48C4 50.21 5.79 52 8 52H40C42.21 52 44 50.21 44 48V16L32 4H8Z" fill="white" stroke="#D4D4D4" stroke-width="1.6"/>
      <path d="M32 4V14C32 15.1 32.9 16 34 16H44L32 4Z" fill="#EAEAEA"/>
      <rect x="8" y="31" width="32" height="12" rx="3" fill="${color}"/>
      <text x="24" y="39.5" text-anchor="middle" fill="white" font-size="8" font-weight="700">${label}</text>
    </svg>`;
  }

  function gridIconSvg(record, absoluteIndex) {
    if (isWorkspaceWindow) {
      if (record.kind === 'directory') return workspaceFolderIconSvg('grid');
      const ext = extOf(record.name);
      return GRID_ARCHIVE_EXTENSIONS.has(ext)
        ? workspaceArchiveIconSvg(ext, 'grid')
        : workspaceFileIconSvg(ext, 'grid');
    }
    if (record.kind === 'directory') return gridFolderIconSvg(absoluteIndex);
    const ext = extOf(record.name);
    return GRID_ARCHIVE_EXTENSIONS.has(ext) ? gridArchiveIconSvg(ext, absoluteIndex) : gridFileIconSvg(ext);
  }

  function renderBreadcrumbs() {
    const rootName = state.root?.name || 'Folder';
    const parts = [rootName, ...state.currentPath];
    const html = parts.map((part, index) => {
      const active = index === parts.length - 1;
      return `${index ? '<span class="crumb-sep">/</span>' : ''}<button class="crumb ${active ? 'current' : ''}" data-crumb-index="${index}" type="button" ${active ? 'aria-current="page"' : ''}>${escapeHTML(part)}</button>`;
    }).join('');
    $('#breadcrumbs').innerHTML = html;
    $('#up-button').disabled = state.currentPath.length === 0 || state.view !== 'all' || Boolean($('#search-input').value.trim());
    $('#refresh-button').disabled = !state.root;
  }

  function createFolderTreeNode(path, name, extra = {}) {
    return {
      path,
      name,
      children: [],
      expanded: path === '',
      loaded: false,
      loading: false,
      hasMore: false,
      cursor: null,
      error: null,
      isReparsePoint: Boolean(extra.isReparsePoint)
    };
  }

  function resetFolderTree() {
    state.folderTreeRequestVersion++;
    for (const node of state.folderTreeNodes.values()) {
      if (node.cursor && fileProviders.windows.connected) void fileProviders.windows.closeDirectoryCursor(node.cursor);
    }
    state.folderTreeNodes.clear();
    state.folderTreeSyncedPath = null;
    if (state.root) {
      state.folderTreeNodes.set('', createFolderTreeNode('', state.root.name || 'Connected folder'));
    }
    renderFolderTree();
    if (isWorkspaceWindow && state.root && ((state.nativeMode && state.nativeRoot) || (!state.nativeMode && state.permissionGranted))) {
      void loadFolderTreeChildren('', { quiet: true });
    }
  }

  function renderFolderTreeNode(path, depth = 0) {
    const node = state.folderTreeNodes.get(path);
    if (!node) return '';
    const selected = state.currentPath.join('/') === path && state.view === 'all' && !$('#search-input').value.trim();
    const canExpand = node.loading || node.error || node.hasMore || !node.loaded || node.children.length > 0;
    const toggle = canExpand
      ? `<button class="folder-tree-toggle ${node.expanded ? 'is-expanded' : ''}" type="button" data-tree-toggle="${escapeHTML(path)}" aria-label="${node.expanded ? 'Collapse' : 'Expand'} ${escapeHTML(node.name)}" aria-expanded="${node.expanded}"><span aria-hidden="true">${node.expanded ? '▾' : '▸'}</span></button>`
      : '<span class="folder-tree-toggle-spacer" aria-hidden="true"></span>';
    const treeIconMarkup = isWorkspaceWindow ? workspaceFolderIconSvg('list') : folderSvg();
    const treeIconClass = isWorkspaceWindow
      ? 'folder-tree-icon workspace-folder-tree-icon'
      : 'folder-tree-icon';
    const row = `<div class="folder-tree-row ${selected ? 'selected' : ''}" style="--tree-depth:${depth}">
      ${toggle}
      <button class="folder-tree-select" type="button" data-tree-select="${escapeHTML(path)}" ${selected ? 'aria-current="location"' : ''} title="${escapeHTML(node.name)}">
        <span class="${treeIconClass}">${treeIconMarkup}</span><span class="folder-tree-name">${escapeHTML(node.name)}</span>
      </button>
    </div>`;
    if (!node.expanded) return `<div class="folder-tree-node" role="treeitem" aria-expanded="false">${row}</div>`;
    const children = node.children
      .map((childPath) => state.folderTreeNodes.get(childPath))
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    let childMarkup = children.map((child) => renderFolderTreeNode(child.path, depth + 1)).join('');
    if (node.loading) childMarkup += `<div class="folder-tree-status" role="status" style="--tree-depth:${depth + 1}">Loading folders…</div>`;
    if (node.error) childMarkup += `<button class="folder-tree-status folder-tree-retry" type="button" data-tree-retry="${escapeHTML(path)}" style="--tree-depth:${depth + 1}">Couldn't read folders · Retry</button>`;
    if (node.hasMore && !node.loading) childMarkup += `<button class="folder-tree-more" type="button" data-tree-more="${escapeHTML(path)}" style="--tree-depth:${depth + 1}">Show more folders…</button>`;
    if (node.loaded && children.length === 0 && !node.loading && !node.error) childMarkup += `<div class="folder-tree-status" style="--tree-depth:${depth + 1}">No subfolders</div>`;
    return `<div class="folder-tree-node" role="treeitem" aria-expanded="true">${row}<div class="folder-tree-children" role="group">${childMarkup}</div></div>`;
  }

  function renderFolderTree() {
    const section = $('#folder-tree-section');
    const container = $('#folder-tree');
    if (!section || !container) return;
    const visible = isWorkspaceWindow && Boolean(state.root);
    section.hidden = !visible;
    if (!visible) return;
    if (!state.folderTreeNodes.has('')) {
      state.folderTreeNodes.set('', createFolderTreeNode('', state.root.name || 'Connected folder'));
    }
    container.innerHTML = renderFolderTreeNode('');
  }

  async function getBrowserDirectoryHandle(relativePath) {
    let directory = state.root;
    for (const segment of relativePath.split('/').filter(Boolean)) {
      directory = await directory.getDirectoryHandle(segment);
    }
    return directory;
  }

  async function loadFolderTreeChildren(path, { append = false, quiet = false } = {}) {
    const node = state.folderTreeNodes.get(path);
    if (!node || node.loading || !state.root) return;
    const version = state.folderTreeRequestVersion;
    node.loading = true;
    node.error = null;
    renderFolderTree();
    try {
      let folderEntries = [];
      let hasMore = false;
      let nextCursor = null;
      if (state.nativeMode) {
        const page = await fileProviders.windows.listDirectory(state.rootId, path, {
          limit: 250,
          cursor: append ? node.cursor : null
        });
        folderEntries = page.records.filter((record) => record.kind === 'directory' && !record.isReparsePoint);
        hasMore = page.hasMore;
        nextCursor = page.nextCursor;
      } else {
        if (!state.permissionGranted) throw new Error('Reconnect the browser folder to view its folder tree.');
        const directory = await getBrowserDirectoryHandle(path);
        for await (const [name, handle] of directory.entries()) {
          if (handle?.kind === 'directory') {
            folderEntries.push({ name, path: path ? `${path}/${name}` : name, kind: 'directory', isReparsePoint: false });
          }
        }
      }
      if (version !== state.folderTreeRequestVersion || !state.root || !state.folderTreeNodes.has(path)) {
        if (nextCursor && state.nativeMode) void fileProviders.windows.closeDirectoryCursor(nextCursor);
        return;
      }
      if (!append) node.children = [];
      for (const entry of folderEntries) {
        const childPath = entry.path;
        let child = state.folderTreeNodes.get(childPath);
        if (!child) {
          child = createFolderTreeNode(childPath, entry.name, entry);
          state.folderTreeNodes.set(childPath, child);
        } else {
          child.name = entry.name;
          child.isReparsePoint = Boolean(entry.isReparsePoint);
        }
        if (!node.children.includes(childPath)) node.children.push(childPath);
      }
      if (node.cursor && state.nativeMode && node.cursor !== nextCursor && !append) {
        void fileProviders.windows.closeDirectoryCursor(node.cursor);
      }
      node.cursor = nextCursor;
      node.hasMore = hasMore;
      node.loaded = true;
      node.error = null;
    } catch (error) {
      if (version === state.folderTreeRequestVersion) {
        node.error = error?.message || 'Folder listing failed.';
        if (!quiet) toast(`Could not load the folder tree: ${node.error}`);
      }
    } finally {
      if (version === state.folderTreeRequestVersion) {
        node.loading = false;
        renderFolderTree();
      }
    }
  }

  async function syncFolderTreeToCurrentPath() {
    if (!isWorkspaceWindow || !state.root) return;
    if (!state.folderTreeNodes.has('')) resetFolderTree();
    const rootNode = state.folderTreeNodes.get('');
    if (rootNode?.loading) {
      while (rootNode.loading) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (rootNode && !rootNode.loaded && (state.nativeMode || state.permissionGranted)) {
      await loadFolderTreeChildren('', { quiet: true });
    }

    let parentPath = '';
    for (const segment of state.currentPath) {
      const parent = state.folderTreeNodes.get(parentPath);
      if (!parent) break;
      parent.expanded = true;
      if (parent.loading) {
        while (parent.loading) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!parent.loaded && (state.nativeMode || state.permissionGranted)) {
        await loadFolderTreeChildren(parentPath, { quiet: true });
      }
      const childPath = parentPath ? `${parentPath}/${segment}` : segment;
      if (!state.folderTreeNodes.has(childPath)) {
        state.folderTreeNodes.set(childPath, createFolderTreeNode(childPath, segment));
      }
      if (!parent.children.includes(childPath)) parent.children.push(childPath);
      parentPath = childPath;
      const child = state.folderTreeNodes.get(childPath);
      if (child) child.expanded = true;
    }
    state.folderTreeSyncedPath = state.currentPath.join('/');
    renderFolderTree();
  }

  async function navigateToFolderTreePath(path) {
    const safePath = String(path || '').split('/').filter((part) => part && part !== '.' && part !== '..');
    state.currentPath = safePath;
    state.selected.clear();
    state.view = 'all';
    $('#search-input').value = '';
    queueSearch('');
    updateTabs();
    try {
      if (state.nativeMode) {
        await loadCurrentDirectoryPage({ reset: true, quiet: true });
      } else {
        await resolveCurrentDirectory();
        await loadDirectorySurface({ force: true });
      }
      await syncFolderTreeToCurrentPath();
      render();
    } catch (error) {
      toast(error?.message || 'Could not open this folder.');
    }
  }

  function handleFolderTreeClick(event) {
    const toggle = event.target.closest?.('[data-tree-toggle]');
    const select = event.target.closest?.('[data-tree-select]');
    const more = event.target.closest?.('[data-tree-more]');
    const retry = event.target.closest?.('[data-tree-retry]');
    if (toggle) {
      const path = toggle.dataset.treeToggle;
      const node = state.folderTreeNodes.get(path);
      if (!node) return;
      node.expanded = !node.expanded;
      if (node.expanded && !node.loaded && !node.loading) void loadFolderTreeChildren(path);
      renderFolderTree();
      return;
    }
    if (select) {
      void navigateToFolderTreePath(select.dataset.treeSelect || '');
      return;
    }
    if (more) {
      const path = more.dataset.treeMore;
      void loadFolderTreeChildren(path, { append: true });
      return;
    }
    if (retry) {
      const path = retry.dataset.treeRetry;
      void loadFolderTreeChildren(path, { append: Boolean(state.folderTreeNodes.get(path)?.cursor) });
    }
  }

  function getVisibleRecords() {
    const query = $('#search-input').value.trim();
    if (query) return state.searchResultQuery === query ? state.searchResults.slice() : [];
    if (state.view === 'recent' || state.view === 'favorites') return state.specialViewRecords.slice();
    return state.records;
  }

  function sortVisibleRecords(records) {
    const direction = state.sortDir === 'desc' ? -1 : 1;
    const compareText = (left, right) => String(left || '').localeCompare(String(right || ''), undefined, { numeric: true, sensitivity: 'base' });
    return records.slice().sort((left, right) => {
      const folderOrder = Number(right.kind === 'directory') - Number(left.kind === 'directory');
      if (folderOrder) return folderOrder;
      let comparison = 0;
      if (state.sortBy === 'date') comparison = (Number(left.modified) || 0) - (Number(right.modified) || 0);
      else if (state.sortBy === 'size') comparison = (Number(left.size) || 0) - (Number(right.size) || 0);
      else if (state.sortBy === 'type') comparison = compareText(left.kind === 'directory' ? 'folder' : extOf(left.name), right.kind === 'directory' ? 'folder' : extOf(right.name));
      else comparison = compareText(left.name, right.name);
      if (!comparison) comparison = compareText(left.name, right.name);
      return comparison * direction;
    });
  }

  function updateWorkspaceSortHeaders() {
    if (!isWorkspaceWindow) return;
    for (const button of document.querySelectorAll('[data-workspace-sort]')) {
      const active = button.dataset.workspaceSort === state.sortBy;
      const direction = active ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
      button.setAttribute('aria-sort', direction);
      button.setAttribute('aria-label', `${button.textContent.replace(/[↑↓]/g, '').trim()}, ${active ? `${direction} order` : 'not sorted'}`);
      const indicator = button.querySelector('.sort-indicator');
      if (indicator) indicator.textContent = active ? (state.sortDir === 'asc' ? '↑' : '↓') : '';
    }
  }

  async function loadSpecialViewRecords() {
    const paths = state.view === 'recent'
      ? state.recents.map((item) => item.path)
      : [...state.favorites];
    const records = await getRecordsForPaths(paths);
    state.specialViewRecords = sortRecords(records);
    cacheResidentRecords(records);
  }

  function getGridColumnCount(list) {
    const availableWidth = Math.max(0, list.clientWidth - 18);
    return Math.max(1, Math.floor((availableWidth + 7) / (145 + 7)));
  }

  function renderVirtualWindow(force = false) {
    const list = $('#file-list');
    const content = state.virtualContent;
    const records = state.visibleRecords;
    if (!content || !content.isConnected || !records.length) return;

    const grid = state.grid;
    const columns = grid ? getGridColumnCount(list) : 1;
    const itemHeight = grid ? 116 : (isWorkspaceWindow ? 43 : 52);
    const rowGap = grid ? 7 : 0;
    const window = calculateVirtualWindow({
      count: records.length,
      scrollTop: list.scrollTop,
      viewportHeight: list.clientHeight,
      itemHeight,
      rowGap,
      columns,
      overscanRows: 4
    });
    const rangeKey = `${window.startIndex}:${window.endIndex}:${columns}:${grid}:${records.length}`;
    if (!force && state.virtualRangeKey === rangeKey) return;
    state.virtualRangeKey = rangeKey;

    content.style.height = `${window.contentHeight}px`;
    if (grid) {
      content.style.display = 'grid';
      content.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
      content.style.gridAutoRows = `${itemHeight}px`;
      content.style.columnGap = `${rowGap}px`;
      content.style.rowGap = `${rowGap}px`;
    } else {
      content.style.display = 'block';
      content.style.gridTemplateColumns = '';
      content.style.gridAutoRows = '';
      content.style.columnGap = '';
      content.style.rowGap = '';
    }

    const rows = [];
    for (let index = window.startIndex; index < window.endIndex; index++) {
      const record = records[index];
      const row = renderRecord(record, index, records.length, grid, columns, itemHeight, rowGap);
      rows.push(row);
    }
    content.innerHTML = rows.join('');
    void hydrateVisibleMetadata(records.slice(window.startIndex, window.endIndex));
  }

  function render() {
    if (isWorkspaceWindow) syncWorkspaceTabState();
    if (!state.root) { renderFolderTree(); updateWorkspacePreviewPane(); return; }
    renderBreadcrumbs();
    renderFolderTree();
    if (isWorkspaceWindow && state.folderTreeSyncedPath !== state.currentPath.join('/')) {
      void syncFolderTreeToCurrentPath();
    }
    const query = $('#search-input').value.trim();
    const records = sortVisibleRecords(getVisibleRecords());
    updateWorkspaceSortHeaders();
    const list = $('#file-list');
    const detailsMode = isWorkspaceWindow && !state.grid;
    list.classList.toggle('details-list-mode', detailsMode);
    $('#details-header').hidden = !detailsMode;
    $('#details-header').setAttribute('aria-hidden', String(!detailsMode));
    const renderContext = `${state.rootId || ''}|${state.view}|${state.currentPath.join('/')}|${query}|${state.grid ? 'grid' : 'list'}|${detailsMode ? 'details' : 'cards'}`;
    if (state.lastRenderContext !== renderContext) {
      list.scrollTop = 0;
      state.lastRenderContext = renderContext;
      state.virtualRangeKey = null;
    }
    state.visibleRecords = records;
    const queryActive = Boolean(query);
    $('#item-count').textContent = queryActive
      ? (state.nativeMode
          ? `${records.length.toLocaleString()}${state.searchHasMore ? '+' : ''} results`
          : `${records.length.toLocaleString()} of ${state.searchResultPaths.length.toLocaleString()} results`)
      : `${records.length.toLocaleString()}${state.directoryHasMore && state.view === 'all' ? '+' : ''} ${records.length === 1 ? 'item' : 'items'}`;
    const selectionToolbar = $('#selection-toolbar');
    const selectionActive = state.selected.size > 0;
    selectionToolbar.classList.toggle('is-visible', selectionActive);
    selectionToolbar.inert = !selectionActive;
    selectionToolbar.setAttribute('aria-hidden', String(!selectionActive));
    $('#selection-count').textContent = `${state.selected.size} selected`;
    const visibleSelection = state.selected.size > 0
      ? summarizeVisibleSelection(records, state.selected)
      : { total: records.length, selected: 0, checked: false, indeterminate: false };
    const selectVisible = $('#select-visible-checkbox');
    selectVisible.checked = visibleSelection.checked;
    selectVisible.indeterminate = visibleSelection.indeterminate;
    selectVisible.disabled = visibleSelection.total === 0;
    selectVisible.setAttribute('aria-label', queryActive || state.view !== 'all'
      ? `Select all ${visibleSelection.total} loaded items`
      : 'Select all files and folders in this directory');
    const selectedPaths = [...state.selected];
    const selectedRecord = selectedPaths.length === 1 ? state.recordMap.get(selectedPaths[0]) : null;
    const nativeSingle = state.nativeMode && selectedPaths.length === 1;
    $('#extract-button').hidden = !(selectedPaths.length === 1 && extOf(basename(selectedPaths[0])) === 'zip');
    $('#reveal-button').hidden = !nativeSingle;
    const runCapabilityAvailable = fileProviders.windows.capabilities?.runExecutable === true;
    const runnableSelection = nativeSingle && runCapabilityAvailable && selectedRecord?.kind === 'file' && isRunnableExecutablePath(selectedPaths[0]);
    $('#run-executable-button').hidden = !runnableSelection;
    $('#open-native-button').hidden = !(nativeSingle && selectedRecord?.kind === 'file' && !runnableSelection);
    $('#properties-button').hidden = !nativeSingle;
    $('#rename-button').hidden = !nativeSingle;
    $('#move-button').hidden = !(state.nativeMode && selectedPaths.length > 0);
    $('#delete-button').hidden = !(state.nativeMode && selectedPaths.length > 0);
    $('#new-folder-button').hidden = !state.nativeMode;
    list.classList.toggle('grid-layout', state.grid);
    if (!records.length) {
      let title = 'No files here';
      let message = 'This folder is empty. Try another folder or search term.';
      if (state.nativeMode && query && state.searchResultError) {
        title = 'Windows Search unavailable';
        message = state.searchResultError;
      } else if (!state.nativeMode && !state.permissionGranted && !state.records.length) {
        title = 'Folder access needed';
        message = 'Reconnect your saved folder to build its local index. No files have been removed.';
      } else if (query && state.searchResultQuery !== query) {
        title = 'Searching…';
        message = state.nativeMode ? 'Querying the Windows Search index.' : 'Checking the local search index.';
      } else if (query) {
        title = 'No matches found';
        message = `No files or folders match “${query}”. Try a shorter search.`;
      }
      else if (state.view === 'favorites') { title = 'No favorites yet'; message = 'Use the star beside a file or folder to keep it close.'; }
      else if (state.view === 'recent') { title = 'Nothing recent'; message = 'Files you preview or download will appear here.'; }
      list.innerHTML = `<div class="empty-state"><div class="empty-icon">${folderSvg()}</div><h2>${escapeHTML(title)}</h2><p>${escapeHTML(message)}</p></div>`;
      state.virtualContent = null;
      state.virtualRangeKey = null;
      return;
    }

    if (!state.virtualContent || !state.virtualContent.isConnected) {
      list.innerHTML = '<div id="file-list-content" class="file-list-content" role="presentation"></div>';
      state.virtualContent = $('#file-list-content');
      state.virtualRangeKey = null;
    }
    renderVirtualWindow(true);
    if (isWorkspaceWindow) updateWorkspacePreviewPane();
  }

  function renderRecord(record, absoluteIndex, totalCount, grid, columns, itemHeight, rowGap) {
    const isFolder = record.kind === 'directory';
    const ext = extOf(record.name);
    const favorite = state.favorites.has(record.path);
    const selected = state.selected.has(record.path);
    const sizeText = isFolder ? '' : (record.size == null ? (record.metadataCheckedAt ? '—' : 'Loading…') : formatSize(record.size));
    const metaText = isFolder ? 'Folder' : `${sizeText} · ${formatDate(record.modified)}`;
    const positionStyle = grid
      ? `grid-row:${Math.floor(absoluteIndex / columns) + 1};grid-column:${(absoluteIndex % columns) + 1}`
      : `top:${absoluteIndex * (itemHeight + rowGap)}px`;
    const selectionActive = state.selected.size > 0;
    const openLabel = selectionActive
      ? `${selected ? 'Deselect' : 'Select'} ${isFolder ? 'folder' : 'file'} ${record.name}`
      : `${isFolder ? 'Open folder' : 'Preview file'} ${record.name}`;
    if (grid) {
      const icon = gridIconSvg(record, absoluteIndex);
      return `<article class="file-row grid-card ${selected ? 'selected' : ''}" role="listitem" aria-setsize="${totalCount}" aria-posinset="${absoluteIndex + 1}" data-path="${escapeHTML(record.path)}" style="${positionStyle}" draggable="${!isFolder && !selectionActive}">
        <input class="file-select grid-card-select" type="checkbox" aria-label="Select ${escapeHTML(record.name)}" ${selected ? 'checked' : ''}>
        <button class="file-open grid-card-open" type="button" aria-label="${escapeHTML(openLabel)}" title="${escapeHTML(record.name)}">
          <span class="grid-card-icon">${icon}</span>
          <span class="grid-card-name">${escapeHTML(record.name)}</span>
        </button>
        <span class="grid-card-actions">
          <button class="row-action favorite-button ${favorite ? 'is-favorite' : ''}" type="button" aria-label="${favorite ? 'Remove from' : 'Add to'} favorites" title="${favorite ? 'Remove favorite' : 'Add favorite'}"><svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg></button>
          ${!isFolder && !state.nativeMode ? `<button class="row-action download-one" type="button" aria-label="Download ${escapeHTML(record.name)}" title="Download"><svg viewBox="0 0 24 24"><path d="M12 3v12m-4-4 4 4 4-4M4 19h16"/></svg></button>` : ''}
        </span>
      </article>`;
    }
    if (isWorkspaceWindow && !grid) {
      const typeText = isFolder ? 'File folder' : (ext ? `${ext.toUpperCase()} file` : 'File');
      return `<article class="file-row details-row ${selected ? 'selected' : ''}" role="listitem" aria-setsize="${totalCount}" aria-posinset="${absoluteIndex + 1}" data-path="${escapeHTML(record.path)}" style="${positionStyle}" draggable="${!isFolder && !selectionActive}">
        <div class="details-name-cell">
          <input class="file-select" type="checkbox" aria-label="Select ${escapeHTML(record.name)}" ${selected ? 'checked' : ''}>
          <button class="file-open" type="button" aria-label="${escapeHTML(openLabel)}">
            <span class="file-icon ${isFolder ? 'folder' : ''}">${workspaceListIconSvg(record)}</span>
            <span class="file-info"><span class="file-name">${escapeHTML(record.name)}</span></span>
          </button>
        </div>
        <span class="details-cell details-date" title="${escapeHTML(record.modified ? new Date(record.modified).toLocaleString() : 'Date unavailable')}">${escapeHTML(formatDateTime(record.modified))}</span>
        <span class="details-cell details-type">${escapeHTML(typeText)}</span>
        <span class="details-cell details-size">${escapeHTML(sizeText)}</span>
        <span class="row-actions details-row-actions"><button class="row-action favorite-button ${favorite ? 'is-favorite' : ''}" type="button" aria-label="${favorite ? 'Remove from' : 'Add to'} favorites" title="${favorite ? 'Remove favorite' : 'Add favorite'}"><svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg></button></span>
      </article>`;
    }
    return `<article class="file-row ${selected ? 'selected' : ''}" role="listitem" aria-setsize="${totalCount}" aria-posinset="${absoluteIndex + 1}" data-path="${escapeHTML(record.path)}" style="${positionStyle}" draggable="${!isFolder && !selectionActive}">
      <input class="file-select" type="checkbox" aria-label="Select ${escapeHTML(record.name)}" ${selected ? 'checked' : ''}>
      <button class="file-open" type="button" aria-label="${escapeHTML(openLabel)}">
        <span class="file-icon ${isFolder ? 'folder' : ''}">${fileSvg(ext, isFolder)}</span>
        <span class="file-info"><span class="file-name">${escapeHTML(record.name)}</span><span class="file-sub"><span>${escapeHTML(metaText)}</span></span></span>
      </button>
      <span class="row-actions">
        <button class="row-action favorite-button ${favorite ? 'is-favorite' : ''}" type="button" aria-label="${favorite ? 'Remove from' : 'Add to'} favorites" title="${favorite ? 'Remove favorite' : 'Add favorite'}"><svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg></button>
        ${!isFolder && !state.nativeMode ? `<button class="row-action download-one" type="button" aria-label="Download ${escapeHTML(record.name)}" title="Download"><svg viewBox="0 0 24 24"><path d="M12 3v12m-4-4 4 4 4-4M4 19h16"/></svg></button>` : ''}
      </span>
    </article>`;
  }

  function handleFileListChange(event) {
    const checkbox = event.target.closest?.('.file-select');
    if (!checkbox) return;
    const row = checkbox.closest('.file-row');
    const path = row?.dataset.path;
    if (!path) return;
    if (checkbox.checked) state.selected.add(path);
    else state.selected.delete(path);
    render();
  }

  async function handleSelectVisibleChange(event) {
    const checked = event.currentTarget.checked;
    if (state.nativeMode) {
      for (const record of state.records) {
        if (checked) state.selected.add(record.path);
        else state.selected.delete(record.path);
      }
      render();
      return;
    }
    const queryActive = Boolean($('#search-input').value.trim());
    if (!queryActive && state.view === 'all') {
      // The master checkbox represents the whole current directory, not only
      // the rows fetched so far. The explicit user action may materialize the
      // path set, while ordinary browsing remains paged.
      const paths = await getIndexPathsForDirectory(state.rootId, state.currentPath.join('/'));
      if (checked) for (const path of paths) state.selected.add(path);
      else for (const path of paths) state.selected.delete(path);
    } else {
      state.selected = updateVisibleSelection(state.selected, state.visibleRecords, checked);
    }
    render();
  }

  async function handleFileListClick(event) {
    const target = event.target.closest?.('button');
    if (!target) return;
    const row = target.closest('.file-row');
    const path = row?.dataset.path;
    if (!path) return;
    const record = state.recordMap.get(path);
    if (!record) return;

    if (target.matches('.file-open')) {
      if (state.selected.size > 0) {
        state.selected = togglePathSelection(state.selected, path);
        render();
      } else if (record.kind === 'directory') {
        await openDirectoryRecord(record);
      } else {
        await previewRecord(record);
      }
      return;
    }

    if (target.matches('.favorite-button')) {
      if (state.favorites.has(path)) state.favorites.delete(path);
      else state.favorites.add(path);
      await persistFavorites();
      render();
      return;
    }

    if (target.matches('.download-one')) await downloadRecord(record);
  }

  function handleFileListPointerOver(event) {
    if (state.nativeMode) return;
    const row = event.target.closest?.('.file-row');
    if (!row || row.contains(event.relatedTarget)) return;
    const record = state.recordMap.get(row.dataset.path);
    if (state.selected.size === 0 && record?.kind === 'file' && state.permissionGranted) void prefetchDragFile(record);
  }

  function handleFileListDragStart(event) {
    if (state.nativeMode) { event.preventDefault(); return; }
    const row = event.target.closest?.('.file-row');
    if (!row || !row.draggable || state.selected.size > 0) { event.preventDefault(); return; }
    const path = row.dataset.path;
    // dragstart must stay synchronous: browsers only permit setting drag data
    // during the trusted event dispatch. Rendered rows are already backed by
    // the resident record map, so no IndexedDB lookup is needed here.
    const record = state.recordMap.get(path);
    if (!record || record.kind !== 'file') {
      event.preventDefault();
      return;
    }
    try {
      const file = state.dragFileCache.get(path);
      if (!file) {
        event.preventDefault();
        if (state.permissionGranted) {
          void prefetchDragFile(record);
          toast('Preparing this file. Hover over it briefly, then try dragging again.');
        } else {
          toast('Reconnect the folder before dragging files.');
        }
        return;
      }
      state.dragFileCache.delete(path);
      state.dragFileCache.set(path, file);
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.items.add(file);
      event.dataTransfer.setData('text/plain', record.name);
      row.classList.add('dragging');
    } catch (error) {
      event.preventDefault();
      toast('Could not prepare this file for dragging.');
    }
  }

  function handleBreadcrumbClick(event) {
    const button = event.target.closest?.('[data-crumb-index]');
    if (!button) return;
    const index = Number(button.dataset.crumbIndex);
    if (!Number.isInteger(index)) return;
    state.currentPath = state.currentPath.slice(0, Math.max(0, index));
    state.selected.clear();
    void (async () => {
      $('#search-input').value = '';
      queueSearch('');
      state.view = 'all';
      updateTabs();
      if (state.nativeMode) await loadCurrentDirectoryPage({ reset: true, quiet: true });
      else {
        await resolveCurrentDirectory();
        await loadDirectorySurface();
      }
      await syncFolderTreeToCurrentPath();
      render();
    })();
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
    let file = null;
    let metadata = null;
    if (state.nativeMode) {
      try {
        metadata = await fileProviders.windows.getMetadata(state.rootId, record.path);
        await markRecent({ ...record, name: metadata.name });
        const extension = extOf(metadata.name);
        const isImage = metadata.contentType?.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(extension);
        const isPdf = metadata.contentType === 'application/pdf' || extension === 'pdf';
        const isText = ['txt', 'md', 'json', 'csv', 'js', 'ts', 'css', 'html', 'xml', 'log', 'yaml', 'yml'].includes(extension);
        const previewLimit = isText ? 2 * 1024 * 1024 : 40 * 1024 * 1024;
        if ((isImage || isPdf || isText) && metadata.size <= previewLimit) {
          file = await fileProviders.windows.readFile(state.rootId, record.path, { maxBytes: previewLimit });
        }
      } catch (error) {
        console.warn('PocketFiles could not read this Windows file:', error);
        toast(error?.message || 'Could not read this file from Windows.');
        return;
      }
    } else {
      if (!state.permissionGranted) {
        toast('Reconnect the folder before opening files. Your saved catalogue is still available.');
        return;
      }
      try {
        file = await record.handle.getFile();
      } catch (error) {
        if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
          state.permissionGranted = false;
          clearDragFileCache();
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
    }

    state.activePreview = { record, file, metadata };
    const displayName = metadata?.name || file?.name || record.name;
    const displaySize = metadata?.size ?? file?.size ?? record.size;
    const displayModified = metadata?.modified ?? file?.lastModified ?? record.modified;
    $('#preview-name').textContent = displayName;
    $('#preview-meta').textContent = `${formatSize(displaySize)} · Modified ${formatDate(displayModified)}`;
    $('#preview-type').textContent = (extOf(displayName) || 'FILE').toUpperCase().slice(0, 8);
    const previewIsRunnable = state.nativeMode && fileProviders.windows.capabilities?.runExecutable === true && isRunnableExecutablePath(record.path);
    $('#preview-open-native').hidden = !state.nativeMode;
    $('#preview-open-native').textContent = previewIsRunnable ? 'Run in Windows' : 'Open in Windows';
    const content = $('#preview-content');
    content.innerHTML = '';
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = null;

    if (file) {
      state.previewUrl = URL.createObjectURL(file);
      const ext = extOf(displayName);
      if (file.type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(ext)) {
        const image = document.createElement('img'); image.src = state.previewUrl; image.alt = displayName; content.append(image);
      } else if (file.type === 'application/pdf' || ext === 'pdf') {
        const frame = document.createElement('iframe'); frame.src = state.previewUrl; frame.title = `${displayName} preview`; content.append(frame);
      } else if (['txt', 'md', 'json', 'csv', 'js', 'ts', 'css', 'html', 'xml', 'log', 'yaml', 'yml'].includes(ext) && file.size <= 2 * 1024 * 1024) {
        const pre = document.createElement('pre'); pre.textContent = await file.text(); content.append(pre);
      } else {
        content.innerHTML = '<div class="preview-unsupported">Preview is not available for this file type. You can still open it in Windows or download it.</div>';
      }
    } else {
      const reason = state.nativeMode && displaySize > 40 * 1024 * 1024
        ? 'This file is too large to preview inside PocketFiles.'
        : 'Preview is not available for this file type.';
      content.innerHTML = `<div class="preview-unsupported">${escapeHTML(reason)}<br><br>You can open it in Windows or download it.</div>`;
    }
    if (isWorkspaceWindow && state.workspacePreviewOpen) updateWorkspacePreviewPane();
    else $('#preview-dialog').showModal();
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = filename; anchor.style.display = 'none';
    document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function downloadRecord(record) {
    if (state.nativeMode) {
      try {
        const metadata = await fileProviders.windows.getMetadata(state.rootId, record.path);
        if (metadata.kind !== 'file') { toast('Select a file to download.'); return; }
        const file = await fileProviders.windows.readFile(state.rootId, record.path, { maxBytes: 256 * 1024 * 1024 });
        saveBlob(file, metadata.name);
        await markRecent({ ...record, name: metadata.name });
        toast(`Preparing ${metadata.name}`);
      } catch (error) {
        console.warn('PocketFiles could not download this Windows file:', error);
        toast(error?.message || 'Could not read this file from Windows.');
      }
      return;
    }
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
        clearDragFileCache();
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

  async function getRecordsForPaths(paths = []) {
    const uniquePaths = [...new Set(paths)].filter(Boolean);
    if (state.nativeMode) {
      const output = [];
      for (const path of uniquePaths) {
        const resident = state.recordMap.get(path);
        if (resident) {
          output.push(resident);
          continue;
        }
        try {
          const metadata = await fileProviders.windows.getMetadata(state.rootId, path);
          output.push({ ...metadata, native: true, rootId: state.rootId });
        } catch (error) {
          // Recent/Favorite entries can become stale after external deletion.
          console.debug(`PocketFiles skipped unavailable native item ${path}:`, describeError(error));
        }
      }
      return output;
    }

    const output = [];
    for (let offset = 0; offset < uniquePaths.length; offset += 250) {
      const batch = await getIndexRecordsByPaths(state.rootId, uniquePaths.slice(offset, offset + 250));
      output.push(...batch);
    }
    return output;
  }

  async function getSelectedRecords() {
    return getRecordsForPaths([...state.selected]);
  }

  async function selectedEntries() {
    const output = [];
    const chosen = await getSelectedRecords();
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
    const chosen = await getSelectedRecords();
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
    if (state.nativeMode) {
      const button = $('#copy-files-button');
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      setFooter('Copying to Windows clipboard');
      try {
        const result = await fileProviders.windows.copyToClipboard(state.rootId, [...state.selected]);
        if (!result?.verified) throw new Error('Windows did not verify the file list on the clipboard. Try copying again.');
        toast(`Copied ${result.itemCount} ${result.itemCount === 1 ? 'item' : 'items'}. Paste in File Explorer, or use Ctrl+V / Paste in PocketFiles.`);
        setFooter(`Windows file clipboard ready · ${result.clipboardFormats?.join(', ') || 'CF_HDROP'}`);
      } catch (error) {
        console.warn('PocketFiles could not copy native files:', error);
        toast(error?.message || 'Could not copy the selected items.');
        setFooter('Copy failed');
      } finally {
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
      return;
    }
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
    if (state.nativeMode) {
      const button = $('#compress-button'); button.disabled = true; button.setAttribute('aria-busy', 'true');
      setFooter('Creating ZIP in Windows');
      try {
        const result = await fileProviders.windows.createZip(state.rootId, [...state.selected], state.currentPath.join('/'));
        state.selected.clear();
        await loadCurrentDirectoryPage({ reset: true, quiet: true });
        render();
        toast(`Created ${result.name} in ${state.currentPath.at(-1) || state.nativeRoot.name}.`);
        setFooter('ZIP created · Windows filesystem');
      } catch (error) {
        console.warn('PocketFiles could not create a native ZIP:', error);
        toast(error?.message || 'Could not create the ZIP archive.');
        setFooter('ZIP failed');
      } finally { button.disabled = false; button.removeAttribute('aria-busy'); }
      return;
    }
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
    if (!path) return;
    const button = $('#extract-button'); button.disabled = true; button.setAttribute('aria-busy', 'true');
    if (state.nativeMode) {
      try {
        const result = await fileProviders.windows.extractZip(state.rootId, path, state.currentPath.join('/'));
        state.currentPath = result.targetRelativePath.split('/').filter(Boolean);
        state.selected.clear();
        await loadCurrentDirectoryPage({ reset: true, quiet: true });
        render();
        toast(`Extracted ${result.extractedFiles} files into ${result.targetName}.`);
      } catch (error) {
        console.warn('PocketFiles could not extract a native ZIP:', error);
        toast(error?.message || 'Could not extract this ZIP archive.');
      } finally { button.disabled = false; button.removeAttribute('aria-busy'); }
      return;
    }
    const record = (await getRecordsForPaths([path]))[0];
    if (!record || record.kind !== 'file') { button.disabled = false; button.removeAttribute('aria-busy'); return; }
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
    if (state.nativeMode) {
      const paths = [...state.selected];
      const chosen = paths.map((path) => state.recordMap.get(path)).filter(Boolean);
      if (paths.length > 1 || chosen.some((record) => record.kind === 'directory')) {
        await compressSelection();
        return;
      }
      if (paths[0]) await downloadRecord(chosen[0] || { path: paths[0], name: basename(paths[0]) });
      return;
    }
    const chosen = await getSelectedRecords();
    if (chosen.some((record) => record.kind === 'directory') || chosen.length > 1) {
      await compressSelection();
      return;
    }
    if (chosen[0]) await downloadRecord(chosen[0]);
  }

  async function revealSelectedInExplorer() {
    if (!state.nativeMode || state.selected.size !== 1) return;
    const path = [...state.selected][0];
    try {
      await fileProviders.windows.revealInExplorer(state.rootId, path);
      toast('Showing item in File Explorer.');
    } catch (error) {
      console.warn('PocketFiles could not reveal the item in Explorer:', error);
      toast(error?.message || 'Could not show this item in File Explorer.');
    }
  }

  async function confirmAndRunExecutable(path) {
    if (!state.nativeMode || fileProviders.windows.capabilities?.runExecutable !== true || !isRunnableExecutablePath(path)) return false;
    const name = basename(path);
    const extension = extOf(name).toUpperCase();
    const confirmation = await showActionDialog({
      title: 'Run this file?',
      message: `Windows will launch “${name}” (${extension}) using the current Windows account.\n\nOnly run programs or command scripts you trust. PocketFiles does not request administrator privileges; Windows may still display its own UAC prompt if the program requires elevation.`,
      confirmLabel: 'Run file',
      input: false,
      danger: false
    });
    if (confirmation !== true) return false;

    try {
      await fileProviders.windows.runExecutable(state.rootId, path);
      toast(`Started ${name} in Windows.`);
      setFooter('Launched with Windows');
      return true;
    } catch (error) {
      console.warn('PocketFiles could not run the selected file:', error);
      toast(error?.message || 'Windows could not run this file.');
      setFooter('Run failed');
      return false;
    }
  }

  async function runSelectedExecutable() {
    if (!state.nativeMode || state.selected.size !== 1) return;
    const path = [...state.selected][0];
    const record = state.recordMap.get(path);
    if (record?.kind !== 'file' || !isRunnableExecutablePath(path)) return;
    await confirmAndRunExecutable(path);
  }

  async function openActiveNativeFile() {
    const active = state.activePreview;
    if (!state.nativeMode || !active?.record) return;
    if (isRunnableExecutablePath(active.record.path)) {
      await confirmAndRunExecutable(active.record.path);
      return;
    }
    try {
      await fileProviders.windows.openFile(state.rootId, active.record.path);
      toast(`Opened ${active.metadata?.name || active.record.name} in Windows.`);
    } catch (error) {
      console.warn('PocketFiles could not open the native file:', error);
      toast(error?.message || 'Windows could not open this file.');
    }
  }

  function showActionDialog({ title, message, label = '', value = '', placeholder = '', confirmLabel = 'Continue', input = true, required = true, danger = false }) {
    const dialog = $('#action-dialog');
    const form = $('#action-dialog-form');
    const inputWrap = $('#action-dialog-input-wrap');
    const inputElement = $('#action-dialog-input');
    const confirmButton = $('#action-dialog-confirm');
    $('#action-dialog-title').textContent = title;
    $('#action-dialog-message').textContent = message;
    $('#action-dialog-label').textContent = label;
    $('#action-dialog-subtitle').textContent = state.nativeRoot?.path || 'Windows filesystem operation';
    const hasInput = Boolean(input);
    const inputIsRequired = hasInput && Boolean(required);
    inputWrap.hidden = !hasInput;
    // A hidden required control still participates in native form validation and
    // causes Chrome's "invalid form control is not focusable" error. Disable it
    // whenever the dialog is a confirmation-only prompt.
    inputElement.disabled = !hasInput;
    inputElement.required = inputIsRequired;
    inputElement.setAttribute('aria-required', String(inputIsRequired));
    inputElement.setCustomValidity('');
    inputElement.value = value;
    inputElement.placeholder = placeholder;
    confirmButton.textContent = confirmLabel;
    confirmButton.classList.toggle('button-danger', danger);

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        form.removeEventListener('submit', onSubmit);
        $('#action-dialog-cancel').removeEventListener('click', onCancelClick);
        $('#action-dialog-close').removeEventListener('click', onCancelClick);
        dialog.removeEventListener('cancel', onCancel);
        dialog.close();
        resolve(result);
      };
      const onSubmit = (event) => {
        event.preventDefault();
        finish(input ? inputElement.value : true);
      };
      const onCancelClick = () => finish(null);
      const onCancel = (event) => { event.preventDefault(); finish(null); };
      form.addEventListener('submit', onSubmit);
      $('#action-dialog-cancel').addEventListener('click', onCancelClick);
      $('#action-dialog-close').addEventListener('click', onCancelClick);
      dialog.addEventListener('cancel', onCancel);
      dialog.showModal();
      (input ? inputElement : confirmButton).focus();
      if (input) inputElement.select();
    });
  }

  function formatPropertyDate(value) {
    return value ? new Date(value).toLocaleString() : '—';
  }

  async function showSelectedProperties() {
    if (!state.nativeMode || state.selected.size !== 1) return;
    const path = [...state.selected][0];
    try {
      setFooter('Reading Windows properties');
      const metadata = await fileProviders.windows.getMetadata(state.rootId, path);
      const fullPath = `${state.nativeRoot.path.replace(/[\\/]$/, '')}\\${path.replace(/\//g, '\\')}`;
      const rows = [
        ['Name', metadata.name],
        ['Type', metadata.kind === 'directory' ? 'Folder' : (metadata.extension || 'File').toUpperCase()],
        ['Location', fullPath],
        ['Size', metadata.kind === 'directory' ? '—' : formatSize(metadata.size)],
        ['Modified', formatPropertyDate(metadata.modified)],
        ['Created', formatPropertyDate(metadata.created)],
        ['Last accessed', formatPropertyDate(metadata.accessed)],
        ['Content type', metadata.contentType || '—'],
        ['Hidden', metadata.isHidden ? 'Yes' : 'No'],
        ['Read-only', metadata.isReadOnly ? 'Yes' : 'No'],
        ['Linked item', metadata.isReparsePoint ? 'Yes' : 'No']
      ];
      $('#properties-title').textContent = metadata.name;
      $('#properties-subtitle').textContent = 'Windows file metadata';
      $('#properties-content').innerHTML = `<dl class="properties-grid">${rows.map(([label, value]) => `<dt>${escapeHTML(label)}</dt><dd>${escapeHTML(value ?? '—')}</dd>`).join('')}</dl>`;
      $('#properties-dialog').showModal();
      setFooter('Windows metadata loaded');
    } catch (error) {
      console.warn('PocketFiles could not read Windows properties:', error);
      toast(error?.message || 'Could not read this item’s properties.');
      setFooter('Properties unavailable');
    }
  }

  async function openSelectedInWindows() {
    if (!state.nativeMode || state.selected.size !== 1) return;
    const path = [...state.selected][0];
    try {
      const result = await fileProviders.windows.openFile(state.rootId, path);
      toast(`Opened ${basename(path)} in Windows.`);
      setFooter('Opened with Windows');
    } catch (error) {
      console.warn('PocketFiles could not open the selected item:', error);
      toast(error?.message || 'Windows could not open this item.');
      setFooter('Open failed');
    }
  }

  async function refreshNativeDirectoryAfterMutation() {
    $('#search-input').value = '';
    queueSearch('');
    state.view = 'all';
    state.selected.clear();
    updateTabs();
    await loadCurrentDirectoryPage({ reset: true, quiet: true });
    render();
  }

  async function updateStoredPaths(mappings = [], removedPaths = []) {
    const mapPath = (path) => {
      for (const mapping of mappings) {
        if (path === mapping.oldPath) return mapping.path;
        if (path.startsWith(`${mapping.oldPath}/`)) return `${mapping.path}${path.slice(mapping.oldPath.length)}`;
      }
      return path;
    };
    const isRemoved = (path) => removedPaths.some((removed) => path === removed || path.startsWith(`${removed}/`));
    const currentRelative = state.currentPath.join('/');
    const remappedCurrent = mapPath(currentRelative);
    if (remappedCurrent !== currentRelative) {
      state.currentPath = remappedCurrent.split('/').filter(Boolean);
    } else {
      const removedAncestor = removedPaths
        .filter((removed) => currentRelative === removed || currentRelative.startsWith(`${removed}/`))
        .sort((left, right) => right.length - left.length)[0];
      if (removedAncestor) state.currentPath = parentPath(removedAncestor).split('/').filter(Boolean);
    }
    const oldFavorites = [...state.favorites];
    state.favorites = new Set(oldFavorites.filter((path) => !isRemoved(path)).map(mapPath));
    const oldRecents = state.recents;
    state.recents = oldRecents.filter((item) => !isRemoved(item.path)).map((item) => ({ ...item, path: mapPath(item.path) }));
    if (oldFavorites.length !== state.favorites.size || oldFavorites.some((path) => !state.favorites.has(path))) await persistFavorites();
    if (JSON.stringify(oldRecents) !== JSON.stringify(state.recents)) await persistRecents();
  }

  async function createNativeFolder() {
    if (!state.nativeMode || !state.rootId) return;
    const name = await showActionDialog({
      title: 'Create folder',
      message: `Create a new folder inside ${state.currentPath.join('/') || state.nativeRoot.name}.`,
      label: 'Folder name',
      placeholder: 'New folder',
      confirmLabel: 'Create'
    });
    if (name == null) return;
    try {
      const result = await fileProviders.windows.createFolder(state.rootId, state.currentPath.join('/'), String(name).trim());
      await refreshNativeDirectoryAfterMutation();
      toast(`Created folder ${result.name}.`);
      setFooter('Folder created · Windows filesystem');
    } catch (error) {
      console.warn('PocketFiles could not create a Windows folder:', error);
      toast(error?.message || 'Could not create the folder.');
      setFooter('Create folder failed');
    }
  }

  async function renameSelectedNative() {
    if (!state.nativeMode || state.selected.size !== 1) return;
    const oldPath = [...state.selected][0];
    const record = state.recordMap.get(oldPath);
    if (!record) return;
    const newName = await showActionDialog({
      title: 'Rename item',
      message: 'Enter a new name. The item will stay in its current folder.',
      label: 'New name',
      value: record.name,
      confirmLabel: 'Rename'
    });
    if (newName == null) return;
    try {
      const result = await fileProviders.windows.renameItem(state.rootId, oldPath, String(newName).trim());
      if (result.renamed && result.path) await updateStoredPaths([{ oldPath: result.oldPath || oldPath, path: result.path }]);
      await refreshNativeDirectoryAfterMutation();
      toast(result.renamed ? `Renamed to ${result.name}.` : 'The item already has that name.');
      setFooter('Rename complete · Windows filesystem');
    } catch (error) {
      console.warn('PocketFiles could not rename this Windows item:', error);
      toast(error?.message || 'Could not rename this item.');
      setFooter('Rename failed');
    }
  }

  async function moveSelectedNative() {
    if (!state.nativeMode || !state.selected.size) return;
    const paths = [...state.selected];
    const destination = await showActionDialog({
      title: 'Move selected items',
      message: `Enter a destination folder relative to ${state.nativeRoot.name}. Leave it empty to move to the approved root folder. Existing items will never be overwritten.`,
      label: 'Destination folder path',
      value: state.currentPath.join('/'),
      placeholder: 'e.g. Documents/Archive',
      confirmLabel: 'Move',
      required: false
    });
    if (destination == null) return;
    try {
      setFooter(`Moving ${paths.length} ${paths.length === 1 ? 'item' : 'items'} in Windows`);
      const result = await fileProviders.windows.moveItems(state.rootId, paths, String(destination).trim());
      if (result.items?.length) await updateStoredPaths(result.items);
      await refreshNativeDirectoryAfterMutation();
      const moved = Number(result.movedCount) || 0;
      const unchanged = Number(result.unchangedCount) || 0;
      toast(`Moved ${moved} ${moved === 1 ? 'item' : 'items'}${unchanged ? ` · ${unchanged} already in that folder` : ''}.`);
      setFooter('Move complete · Windows filesystem');
    } catch (error) {
      console.warn('PocketFiles could not move Windows items:', error);
      toast(error?.message || 'Could not move the selected items.');
      setFooter('Move failed');
    }
  }

  async function deleteSelectedNative() {
    if (!state.nativeMode || !state.selected.size) return;
    const paths = [...state.selected];
    const names = paths.slice(0, 4).map((path) => basename(path));
    const extra = paths.length > names.length ? `\n…and ${paths.length - names.length} more.` : '';
    const confirmed = await showActionDialog({
      title: 'Move to Recycle Bin?',
      message: `Windows will move ${paths.length} selected ${paths.length === 1 ? 'item' : 'items'} to the Recycle Bin.\n\n${names.join('\n')}${extra}\n\nYou can restore them from the Recycle Bin.`,
      confirmLabel: 'Move to Recycle Bin',
      input: false,
      danger: true
    });
    if (!confirmed) return;
    try {
      setFooter(`Moving ${paths.length} ${paths.length === 1 ? 'item' : 'items'} to Recycle Bin`);
      const result = await fileProviders.windows.deleteItems(state.rootId, paths);
      const failedPaths = new Set((result.failures || []).map((failure) => failure.path));
      const deletedPaths = paths.filter((path) => !failedPaths.has(path));
      await updateStoredPaths([], deletedPaths);
      await refreshNativeDirectoryAfterMutation();
      if (result.failedCount) {
        toast(`Moved ${result.deletedCount} item(s) to Recycle Bin. ${result.failedCount} could not be deleted.`, 6000);
      } else {
        toast(`Moved ${result.deletedCount} ${result.deletedCount === 1 ? 'item' : 'items'} to Recycle Bin.`);
      }
      setFooter('Delete complete · Windows Recycle Bin');
    } catch (error) {
      console.warn('PocketFiles could not delete Windows items:', error);
      toast(error?.message || 'Could not move the selected items to Recycle Bin.');
      setFooter('Delete failed');
    }
  }

  async function pasteClipboardIntoCurrentFolder() {
    if (!state.nativeMode || !state.rootId) return;
    const button = $('#paste-files-button');
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
    }
    setFooter('Pasting files from the Windows clipboard');
    try {
      const result = await fileProviders.windows.pasteFromClipboard(state.rootId, state.currentPath.join('/'));
      await refreshNativeDirectoryAfterMutation();
      const count = Number(result.itemCount) || 0;
      toast(`Pasted ${count} ${count === 1 ? 'item' : 'items'} into this folder.`);
      setFooter('Paste complete · Windows filesystem');
    } catch (error) {
      console.warn('PocketFiles could not paste Windows clipboard items:', error);
      toast(error?.message || 'Could not paste files from the Windows clipboard.', 6500);
      setFooter('Paste failed');
    } finally {
      if (button) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
    }
  }

  async function writeDroppedFiles(files) {
    if (state.nativeMode) {
      if (!state.rootId || !files.length) return;
      if (files.length > 100) { toast('Drop no more than 100 files at once.'); return; }
      let added = 0;
      setFooter(`Adding ${files.length} ${files.length === 1 ? 'file' : 'files'} to Windows`);
      try {
        for (let index = 0; index < files.length; index++) {
          const file = files[index];
          setFooter(`Adding ${index + 1}/${files.length}: ${file.name}`);
          await fileProviders.windows.uploadFile(state.rootId, state.currentPath.join('/'), file, {
            onProgress: ({ loaded, total }) => setFooter(`Adding ${index + 1}/${files.length}: ${formatSize(loaded)} / ${formatSize(total)}`)
          });
          added++;
        }
        await loadCurrentDirectoryPage({ reset: true, quiet: true });
        render();
        toast(`Added ${added} ${added === 1 ? 'file' : 'files'} to this Windows folder.`);
        setFooter('Files added · Windows filesystem');
      } catch (error) {
        console.warn('PocketFiles could not add dropped files to Windows:', error);
        toast(`${error?.message || 'Could not add dropped files.'} Added ${added} of ${files.length}.`, 6000);
        await loadCurrentDirectoryPage({ reset: true, quiet: true }).catch(() => {});
        render();
        setFooter('File transfer incomplete');
      }
      return;
    }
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
    $('#browser-folder-button')?.addEventListener('click', connectBrowserFolder);
    $('#empty-connect-button')?.addEventListener('click', handleFolderAction);
    $('#theme-toggle').addEventListener('click', () => {
      const nextTheme = effectiveTheme() === 'dark' ? 'light' : 'dark';
      setTheme(nextTheme);
    });
    updateWorkspaceToggleUI();
    $('#workspace-toggle').addEventListener('click', () => {
      if (isWorkspaceWindow) exitFullWorkspace();
      else void openFullWorkspace();
    });
    if (isWorkspaceWindow) {
      $('#workspace-new-tab').addEventListener('click', () => void createWorkspaceTab());
      $('#workspace-tab-list').addEventListener('click', (event) => {
        const close = event.target.closest?.('[data-workspace-close]');
        if (close) { void closeWorkspaceTab(close.dataset.workspaceClose); return; }
        const tab = event.target.closest?.('[data-workspace-tab]');
        if (tab) void activateWorkspaceTab(tab.dataset.workspaceTab);
      });
      $('#workspace-back').addEventListener('click', () => void moveWorkspaceHistory(-1));
      $('#workspace-forward').addEventListener('click', () => void moveWorkspaceHistory(1));
      $('#workspace-preview-toggle').addEventListener('click', () => toggleWorkspacePreview());
      $('#workspace-preview-close').addEventListener('click', () => toggleWorkspacePreview(false));
      $('#workspace-preview-open').addEventListener('click', openActiveNativeFile);
      $('#workspace-preview-download').addEventListener('click', () => {
        if (!state.activePreview) return;
        if (state.activePreview.file) saveBlob(state.activePreview.file, state.activePreview.file.name);
        else void downloadRecord(state.activePreview.record);
      });
      $('#details-header').addEventListener('click', (event) => {
        const button = event.target.closest?.('[data-workspace-sort]');
        if (!button) return;
        const sort = button.dataset.workspaceSort;
        if (!['name', 'date', 'type', 'size'].includes(sort)) return;
        if (state.sortBy === sort) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        else { state.sortBy = sort; state.sortDir = 'asc'; }
        render();
      });
    }
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.theme && ['system', 'light', 'dark'].includes(changes.theme.newValue)) {
        applyTheme(changes.theme.newValue);
      }
      if (isWorkspaceWindow || !changes.pocketFilesWorkspaceReturnAt || !state.root) return;
      void refreshIndex().catch((error) => console.warn('PocketFiles could not refresh after the full-screen workspace closed:', error));
    });
    window.addEventListener('resize', updateTabs);
    const fileList = $('#file-list');
    let fileListScrollFrame = 0;
    fileList.addEventListener('scroll', () => {
      // Coalesce high-frequency wheel/touch events into one virtual render per
      // animation frame. Paging is initiated only here (not during rendering),
      // so one scroll position cannot schedule duplicate native requests.
      if (fileListScrollFrame) return;
      fileListScrollFrame = requestAnimationFrame(() => {
        fileListScrollFrame = 0;
        renderVirtualWindow(false);
        if (!shouldLoadNextPage({
          scrollTop: fileList.scrollTop,
          clientHeight: fileList.clientHeight,
          scrollHeight: fileList.scrollHeight
        })) return;
        if ($('#search-input').value.trim()) void loadMoreSearchResults();
        else if (state.view === 'all') void loadMoreDirectoryPage();
      });
    }, { passive: true });
    fileList.addEventListener('change', handleFileListChange);
    fileList.addEventListener('click', handleFileListClick);
    fileList.addEventListener('pointerover', handleFileListPointerOver);
    fileList.addEventListener('dragstart', handleFileListDragStart);
    fileList.addEventListener('dragend', (event) => event.target.closest?.('.file-row')?.classList.remove('dragging'));
    $('#breadcrumbs').addEventListener('click', handleBreadcrumbClick);
    if (typeof ResizeObserver !== 'undefined') {
      state.listResizeObserver = new ResizeObserver(() => renderVirtualWindow(true));
      state.listResizeObserver.observe(fileList);
    }
    $('#search-input').addEventListener('input', (event) => {
      state.selected.clear();
      queueSearch(event.currentTarget.value.trim());
      render();
    });
    $('#search-mode').addEventListener('click', (event) => {
      const button = event.target.closest('[data-search-mode]');
      if (!button || !event.currentTarget.contains(button)) return;
      setNativeSearchMode(button.dataset.searchMode);
    });
    $('#scope-toggle-button').addEventListener('click', toggleSearchScope);
    updateSearchScopeUI();
    $('#cancel-scan-button').addEventListener('click', () => {
      cancelEntireFolderScan();
      $('#cancel-scan-button').disabled = true;
      $('#scan-status-text').textContent = 'Cancelling after the current folder…';
    });
    $('#search-input').addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.currentTarget.value = '';
        queueSearch('');
        render();
      }
    });
    $('#folder-tree')?.addEventListener('click', handleFolderTreeClick);
    document.querySelectorAll('.view-tab').forEach((button) => button.addEventListener('click', () => {
      state.view = button.dataset.view;
      state.selected.clear();
      updateTabs();
      if (state.view === 'recent' || state.view === 'favorites') {
        void loadSpecialViewRecords().then(render).catch((error) => { console.warn('PocketFiles could not load this view:', error); render(); });
      } else render();
    }));
    $('#up-button').addEventListener('click', async () => {
      if (!state.currentPath.length) return;
      state.currentPath.pop(); state.selected.clear(); $('#search-input').value = ''; queueSearch('');
      if (state.nativeMode) await loadCurrentDirectoryPage({ reset: true, quiet: true });
      else { await resolveCurrentDirectory(); await loadDirectorySurface(); }
      await syncFolderTreeToCurrentPath();
      render();
    });
    $('#refresh-button').addEventListener('click', refreshIndex);
    $('#layout-button').addEventListener('click', () => { state.grid = !state.grid; $('#layout-button').setAttribute('aria-label', state.grid ? 'Switch to list layout' : 'Switch to grid layout'); render(); });
    $('#compress-button').addEventListener('click', compressSelection);
    $('#copy-files-button').addEventListener('click', copySelectionToClipboard);
    $('#extract-button').addEventListener('click', extractSelection);
    $('#download-button').addEventListener('click', saveSelected);
    $('#reveal-button').addEventListener('click', revealSelectedInExplorer);
    $('#open-native-button').addEventListener('click', openSelectedInWindows);
    $('#run-executable-button').addEventListener('click', runSelectedExecutable);
    $('#properties-button').addEventListener('click', showSelectedProperties);
    $('#rename-button').addEventListener('click', renameSelectedNative);
    $('#move-button').addEventListener('click', moveSelectedNative);
    $('#delete-button').addEventListener('click', deleteSelectedNative);
    $('#new-folder-button').addEventListener('click', createNativeFolder);
    $('#paste-files-button').addEventListener('click', pasteClipboardIntoCurrentFolder);
    $('#select-visible-checkbox').addEventListener('change', handleSelectVisibleChange);
    $('#clear-selection').addEventListener('click', () => { state.selected.clear(); render(); });
    $('#close-preview').addEventListener('click', () => $('#preview-dialog').close());
    $('#preview-close-bottom').addEventListener('click', () => $('#preview-dialog').close());
    $('#preview-dialog').addEventListener('close', () => { if (state.previewUrl) URL.revokeObjectURL(state.previewUrl); state.previewUrl = null; state.activePreview = null; });
    $('#preview-download').addEventListener('click', () => {
      if (!state.activePreview) return;
      if (state.activePreview.file) saveBlob(state.activePreview.file, state.activePreview.file.name);
      else void downloadRecord(state.activePreview.record);
    });
    $('#preview-open-native').addEventListener('click', openActiveNativeFile);
    $('#close-properties').addEventListener('click', () => $('#properties-dialog').close());
    $('#properties-done').addEventListener('click', () => $('#properties-dialog').close());
    document.addEventListener('keydown', (event) => {
      const key = String(event.key || '').toLowerCase();
      const target = event.target;
      const isEditable = Boolean(target?.isContentEditable || target?.closest?.('input, textarea, select, [contenteditable="true"]'));
      const dialogOpen = $('#preview-dialog').open || $('#properties-dialog').open || $('#action-dialog').open;
      if ((event.ctrlKey || event.metaKey) && key === 'c' && state.nativeMode && state.selected.size > 0 && !isEditable && !dialogOpen) {
        event.preventDefault();
        void copySelectionToClipboard();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'v' && state.nativeMode && !isEditable && !dialogOpen) {
        event.preventDefault();
        void pasteClipboardIntoCurrentFolder();
        return;
      }
      if (isWorkspaceWindow && !isEditable && !dialogOpen && (event.ctrlKey || event.metaKey) && key === 't') {
        event.preventDefault();
        void createWorkspaceTab();
        return;
      }
      if (isWorkspaceWindow && !isEditable && !dialogOpen && (event.ctrlKey || event.metaKey) && key === 'w' && workspaceModel.tabs.length > 1) {
        event.preventDefault();
        void closeWorkspaceTab(workspaceModel.activeId);
        return;
      }
      if (isWorkspaceWindow && !isEditable && !dialogOpen && event.altKey && key === 'arrowleft') {
        event.preventDefault();
        void moveWorkspaceHistory(-1);
        return;
      }
      if (isWorkspaceWindow && !isEditable && !dialogOpen && event.altKey && key === 'arrowright') {
        event.preventDefault();
        void moveWorkspaceHistory(1);
        return;
      }
      if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) && !$('#preview-dialog').open) { event.preventDefault(); $('#search-input').focus(); }
      if (event.key === 'Escape' && !$('#preview-dialog').open && $('#search-input').value) { $('#search-input').value = ''; queueSearch(''); render(); }
    });
    setupDropTarget();
  }

  async function init() {
    if (isWorkspaceWindow) {
      workspaceLaunch = await consumeWorkspaceLaunch(window.location.search, chrome.storage.session);
    }
    setupWorkspaceLayout();
    bindEvents();
    updateTabs();
    await loadPreferences();

    let nativeAvailable = false;
    if (workspaceLaunch?.provider === 'browser') {
      // A full-screen launch must keep the provider selected in the side panel;
      // do not silently switch back to Windows just because the host is present.
      fileProviders.useBrowser();
      await restoreFolder();
    } else {
      nativeAvailable = await initializeNativeProvider();
      // If the Windows host is available, remain on the native-first landing
      // screen. Do not load the browser database/indexer just to restore an old
      // browser root; users can explicitly select the separate browser picker.
      if (!nativeAvailable && !state.nativeMode && !workspaceLaunch) await restoreFolder();
    }

    if (!state.root) setConnected(nativeAvailable, nativeAvailable ? 'Windows ready' : 'Not connected');
    if (!state.nativeMode) setNativeModeUI(false);
    if (workspaceLaunch) await restoreWorkspaceContext(workspaceLaunch);
    if (isWorkspaceWindow) {
      workspaceModel.rootId = state.rootId;
      if (!workspaceModel.tabs.length) {
        const initialTab = makeWorkspaceTab({ path: state.currentPath, view: state.view, query: $('#search-input').value, grid: state.grid });
        workspaceModel.tabs = [initialTab];
        workspaceModel.activeId = initialTab.id;
      }
      renderWorkspaceTabs();
      updateWorkspaceNavigation();
      updateWorkspacePreviewPane();
    }
  }

  init().catch((error) => { console.error(error); toast('PocketFiles could not start.'); });
})();
