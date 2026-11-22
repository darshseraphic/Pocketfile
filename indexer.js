const DEFAULT_BATCH_SIZE = 200;

export const FILE_METADATA_CONCURRENCY = 3;
export const DIRECTORY_SCAN_MAX_AGE_MS = 5 * 60 * 1000;
export const FILE_METADATA_MAX_AGE_MS = 5 * 60 * 1000;
export const VISIBLE_METADATA_HYDRATION_LIMIT = 18;

export function metadataNeedsHydration(record, now = Date.now(), maxAgeMs = FILE_METADATA_MAX_AGE_MS) {
  if (!record || record.kind !== 'file') return false;
  const checkedAt = record.metadataCheckedAt;
  return !Number.isFinite(checkedAt) || checkedAt <= 0 || now - checkedAt >= maxAgeMs;
}

function parentPath(path) {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

/**
 * Resolve a directory path using the cached directory handles when available.
 * This avoids re-walking every ancestor from the root when the user opens a
 * directory that already has a live FileSystemDirectoryHandle in the index.
 * Set useCachedHandles=false to force a fresh lookup from the root handle.
 */
export async function resolveDirectoryHandle(rootHandle, relativePath = '', cachedRecords = [], { useCachedHandles = true } = {}) {
  if (!rootHandle) throw new TypeError('A root directory handle is required.');
  const parts = String(relativePath).split('/').filter(Boolean);
  if (!parts.length) return rootHandle;

  const cachedByPath = useCachedHandles
    ? new Map(cachedRecords.filter((record) => record.kind === 'directory' && record.handle).map((record) => [record.path, record.handle]))
    : null;

  let current = rootHandle;
  let path = '';
  for (const part of parts) {
    path = path ? `${path}/${part}` : part;
    const cachedHandle = cachedByPath?.get(path);
    current = cachedHandle || await current.getDirectoryHandle(part);
  }
  return current;
}

async function sameEntry(handle, previousHandle) {
  if (!previousHandle) return false;
  if (handle === previousHandle) return true;
  if (typeof handle.isSameEntry !== 'function') return false;
  try { return await handle.isSameEntry(previousHandle); }
  catch (_) { return false; }
}

/**
 * Discover only the immediate children of one directory. This is the only
 * discovery path used by normal browsing and entire-folder search. It never
 * calls getFile(), so file bytes and detailed metadata are not read here.
 */
export async function indexDirectorySurface(directoryHandle, relativePath = '', cachedRecords = [], options = {}) {
  const { onBatch = async () => {}, onProgress = () => {}, batchSize = DEFAULT_BATCH_SIZE } = options;
  const cachedDirect = cachedRecords.filter((record) => parentPath(record.path) === relativePath);
  const previousByPath = new Map(cachedDirect.map((record) => [record.path, record]));
  const directRecords = [];
  const pendingWrites = [];
  const allChangedRecords = [];
  const seenPaths = new Set();
  const deletedPaths = [];
  const replacedDirectoryRoots = new Set();
  let visited = 0;
  let reused = 0;

  const flush = async () => {
    while (pendingWrites.length) {
      const batch = pendingWrites.splice(0, batchSize);
      await onBatch(batch);
    }
  };
  const queueWrite = (record) => {
    pendingWrites.push(record);
    allChangedRecords.push(record);
  };

  for await (const [name, handle] of directoryHandle.entries()) {
    const path = relativePath ? `${relativePath}/${name}` : name;
    const previous = previousByPath.get(path);
    const base = { name, path, kind: handle.kind, handle };
    seenPaths.add(path);
    visited++;

    if (handle.kind === 'directory') {
      let record;
      if (previous?.kind === 'directory' && await sameEntry(handle, previous.handle)) {
        record = { ...previous, ...base, directoryScannedAt: previous.directoryScannedAt || 0 };
        reused++;
      } else {
        if (previous?.kind === 'directory') replacedDirectoryRoots.add(path);
        record = { ...base, size: null, modified: null, type: '', directoryScannedAt: 0 };
        queueWrite(record);
      }
      directRecords.push(record);
    } else {
      let record;
      if (previous?.kind === 'file' && await sameEntry(handle, previous.handle)) {
        // Keep existing display values, but refresh them lazily when a visible
        // row is next hydrated after this directory surface has been checked.
        record = { ...previous, ...base, metadataCheckedAt: 0 };
        reused++;
        if (previous.metadataCheckedAt !== 0) queueWrite(record);
      } else {
        if (previous?.kind === 'directory') replacedDirectoryRoots.add(path);
        record = { ...base, size: null, modified: null, type: '', metadataCheckedAt: 0 };
        queueWrite(record);
      }
      directRecords.push(record);
    }

    if (visited % 250 === 0) onProgress(visited);
  }

  // Removed direct child directories and replaced directory handles invalidate
  // their previously cached descendants. Unreadable directories throw before
  // this point, so cached descendants remain intact on permission failures.
  for (const previous of cachedDirect) {
    if (!seenPaths.has(previous.path) && previous.kind === 'directory') {
      replacedDirectoryRoots.add(previous.path);
    }
    if (!seenPaths.has(previous.path)) deletedPaths.push(previous.path);
  }

  const isRemovedSubtreePath = (path) => [...replacedDirectoryRoots].some((root) => path.startsWith(`${root}/`));
  for (const record of cachedRecords) {
    if (isRemovedSubtreePath(record.path) && !deletedPaths.includes(record.path)) deletedPaths.push(record.path);
  }

  await flush();

  const directPathSet = new Set(cachedDirect.map((record) => record.path));
  const deletedPathSet = new Set(deletedPaths);
  const records = cachedRecords.filter((record) => !directPathSet.has(record.path) && !deletedPathSet.has(record.path));
  records.push(...directRecords);

  return { records, directRecords, changedRecords: allChangedRecords, deletedPaths, visited, reused };
}

/**
 * Stream one directory surface into bounded batches. Unlike the compatibility
 * helper above, this function never builds a root-wide in-memory catalogue and
 * asks IndexedDB only for the previous versions of paths in the current batch.
 *
 * `onBatch(records, changedRecords, childDirectories)` must persist the batch.
 * `onComplete(scanId, replacedDirectoryPaths)` runs only after a full scan and
 * is the safe point to remove records that were not seen in this scan.
 */
export async function scanDirectorySurfaceBatched(directoryHandle, relativePath = '', options = {}) {
  const {
    getCachedRecords = async () => [],
    onBatch = async () => {},
    onProgress = () => {},
    onComplete = async () => [],
    shouldCancel = () => false,
    batchSize = DEFAULT_BATCH_SIZE,
    progressInterval = 250,
    scanId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`
  } = options;

  const pending = [];
  const replacedDirectoryPaths = new Set();
  let visited = 0;
  let reused = 0;
  let batches = 0;
  let cancelled = false;

  const flush = async () => {
    if (!pending.length) return;
    const entries = pending.splice(0, pending.length);
    const previousRows = await getCachedRecords(entries.map((entry) => entry.path));
    const previousByPath = new Map(previousRows.map((record) => [record.path, record]));
    const records = [];
    const changedRecords = [];
    const childDirectories = [];

    for (const entry of entries) {
      const previous = previousByPath.get(entry.path);
      const base = {
        name: entry.name,
        path: entry.path,
        kind: entry.handle.kind,
        handle: entry.handle
      };
      let record;

      if (previous?.kind === entry.handle.kind && await sameEntry(entry.handle, previous.handle)) {
        record = { ...previous, ...base, lastSeenScanId: scanId };
        reused++;
        if (record.kind === 'file') record.metadataCheckedAt = 0;
      } else {
        if (previous?.kind === 'directory') replacedDirectoryPaths.add(entry.path);
        record = {
          ...base,
          size: null,
          modified: null,
          type: '',
          metadataCheckedAt: 0,
          directoryScannedAt: 0,
          lastSeenScanId: scanId
        };
        changedRecords.push(record);
      }

      records.push(record);
      if (record.kind === 'directory') childDirectories.push(record);
    }

    await onBatch(records, changedRecords, childDirectories);
    batches++;
    // Explicitly yield between IndexedDB batches so painting, input and cancel
    // events can run during very large directory enumerations.
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  for await (const [name, handle] of directoryHandle.entries()) {
    if (shouldCancel()) {
      cancelled = true;
      break;
    }
    const path = relativePath ? `${relativePath}/${name}` : name;
    pending.push({ name, path, handle });
    visited++;

    if (pending.length >= batchSize) await flush();
    if (visited % progressInterval === 0) onProgress(visited);
  }

  if (!cancelled && pending.length) await flush();
  if (!cancelled && shouldCancel()) cancelled = true;

  let removedDirectoryPaths = [];
  let deletedPaths = [];
  if (!cancelled) {
    const cleanup = await onComplete(scanId, [...replacedDirectoryPaths]);
    removedDirectoryPaths = cleanup?.removedDirectoryPaths || [];
    deletedPaths = cleanup?.deletedPaths || [];
  }

  return {
    scanId,
    visited,
    reused,
    batches,
    cancelled,
    deletedPaths,
    removedDirectoryPaths,
    replacedDirectoryPaths: [...replacedDirectoryPaths]
  };
}
