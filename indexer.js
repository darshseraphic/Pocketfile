const DEFAULT_BATCH_SIZE = 200;
const FILE_METADATA_CONCURRENCY = 8;

function sameFileMetadata(previous, next) {
  return previous
    && previous.kind === 'file'
    && previous.size === next.size
    && previous.modified === next.modified
    && (previous.type || '') === (next.type || '');
}

async function sameEntry(handle, previousHandle) {
  if (!previousHandle) return false;
  if (handle === previousHandle) return true;
  if (typeof handle.isSameEntry !== 'function') return false;
  try { return await handle.isSameEntry(previousHandle); }
  catch (_) { return false; }
}

function isWithinProtectedPath(path, protectedPaths) {
  return protectedPaths.some((protectedPath) => path === protectedPath || path.startsWith(`${protectedPath}/`));
}

/**
 * Walk the selected directory and reconcile its contents against the cached metadata.
 * File contents are never persisted; `file` is an in-memory value used by drag operations.
 */
export async function reconcileDirectory(rootHandle, cachedRecords = [], options = {}) {
  const {
    onBatch = async () => {},
    onProgress = () => {},
    batchSize = DEFAULT_BATCH_SIZE
  } = options;

  const recordsByPath = new Map(cachedRecords.map((record) => [record.path, { ...record, file: null }]));
  const seenPaths = new Set();
  const protectedPaths = [];
  const changedRecords = [];
  const allChangedRecords = [];
  const pending = [{ directory: rootHandle, relativePath: '', isRoot: true }];
  let skippedDirectories = 0;
  let skippedFiles = 0;
  let visited = 0;
  let reused = 0;
  const fileTasks = new Set();
  let fileTaskError = null;
  let rootScanError = null;

  async function scheduleFileTask(task) {
    if (fileTasks.size >= FILE_METADATA_CONCURRENCY) {
      await Promise.race([...fileTasks].map((pendingTask) => pendingTask.then(() => undefined, () => undefined)));
    }
    if (fileTaskError) throw fileTaskError;

    const fileTask = Promise.resolve().then(task);
    fileTasks.add(fileTask);
    fileTask.then(
      () => fileTasks.delete(fileTask),
      (error) => { fileTaskError ||= error; fileTasks.delete(fileTask); }
    );
  }

  const flushBatch = async () => {
    if (!changedRecords.length) return;
    const batch = changedRecords.splice(0, changedRecords.length);
    allChangedRecords.push(...batch);
    await onBatch(batch);
  };

  while (pending.length) {
    const current = pending.pop();

    try {
      for await (const [name, handle] of current.directory.entries()) {
        const path = current.relativePath ? `${current.relativePath}/${name}` : name;
        const previous = recordsByPath.get(path);
        seenPaths.add(path);
        visited++;

        if (handle.kind === 'directory') {
          const record = { name, path, kind: 'directory', size: null, modified: null, type: '', handle, file: null };
          if (previous?.kind === 'directory' && await sameEntry(handle, previous.handle)) {
            recordsByPath.set(path, { ...previous, handle });
            reused++;
          } else {
            recordsByPath.set(path, record);
            changedRecords.push(record);
          }
          pending.push({ directory: handle, relativePath: path, isRoot: false });
          if (changedRecords.length >= batchSize) await flushBatch();
        } else {
          await scheduleFileTask(async () => {
            let file;
            try {
              file = await handle.getFile();
            } catch (error) {
              skippedFiles++;
              protectedPaths.push(path);
              console.debug(`PocketFiles retained cached metadata for unavailable file ${path}:`, error);
              return;
            }

            const record = {
              name,
              path,
              kind: 'file',
              size: file.size,
              modified: file.lastModified,
              type: file.type || '',
              handle,
              file
            };

            if (sameFileMetadata(previous, record) && await sameEntry(handle, previous.handle)) {
              recordsByPath.set(path, { ...previous, handle, file });
              reused++;
            } else {
              recordsByPath.set(path, record);
              changedRecords.push(record);
            }
            if (changedRecords.length >= batchSize) await flushBatch();
          });
        }

        if (visited % 250 === 0) onProgress(visited);
      }
    } catch (error) {
      if (current.isRoot) {
        rootScanError = error;
        break;
      }
      skippedDirectories++;
      // Do not delete cached descendants when a nested directory cannot be read.
      protectedPaths.push(current.relativePath);
      console.debug(`PocketFiles retained cached entries for unreadable folder ${current.relativePath}:`, error);
    }
  }

  if (fileTasks.size) await Promise.allSettled([...fileTasks]);
  if (rootScanError) throw rootScanError;
  if (fileTaskError) throw fileTaskError;

  const deletedPaths = [];
  for (const path of recordsByPath.keys()) {
    if (!seenPaths.has(path) && !isWithinProtectedPath(path, protectedPaths)) {
      deletedPaths.push(path);
      recordsByPath.delete(path);
    }
  }

  await flushBatch();

  return {
    records: [...recordsByPath.values()],
    changedRecords: allChangedRecords,
    deletedPaths,
    skippedDirectories,
    skippedFiles,
    visited,
    reused
  };
}
