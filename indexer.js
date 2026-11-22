// Each visit inspects one directory surface only. Child directories are not
// traversed until the user opens them.
export const FILE_METADATA_CONCURRENCY = 4;
export const DEFAULT_DIRECTORY_RECONCILE_COOLDOWN_MS = 5 * 60 * 1000;

export function shouldReconcileDirectory(
  metadata,
  now = Date.now(),
  cooldownMs = DEFAULT_DIRECTORY_RECONCILE_COOLDOWN_MS
) {
  if (!metadata?.complete) return true;
  const lastScannedAt = metadata.lastScannedAt;
  if (!Number.isFinite(lastScannedAt) || lastScannedAt <= 0) return true;
  const age = now - lastScannedAt;
  return age < 0 || age >= cooldownMs;
}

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

/**
 * Discover and reconcile only the immediate children of one directory.
 *
 * `relativePath` is the directory's path relative to the selected root.
 * Returned records contain lightweight metadata and FileSystem handles only;
 * nested directory handles are recorded but never enumerated here.
 */
export async function indexDirectorySurface(
  directoryHandle,
  relativePath = '',
  cachedRecords = [],
  options = {}
) {
  const {
    onProgress = () => {},
    concurrency = FILE_METADATA_CONCURRENCY
  } = options;

  if (!directoryHandle || directoryHandle.kind !== 'directory') {
    throw new TypeError('A directory handle is required to index a directory surface.');
  }

  const cachedByPath = new Map(cachedRecords.map((record) => [record.path, record]));
  const recordsByPath = new Map();
  const seenPaths = new Set();
  const changedRecords = [];
  const deletedPaths = [];
  const subtreeDeletes = [];
  const fileTasks = new Set();
  let taskError = null;
  let skippedFiles = 0;
  let visited = 0;
  let reused = 0;

  const limit = Math.max(
    1,
    Math.min(16, Number.isFinite(concurrency) ? Math.floor(concurrency) : FILE_METADATA_CONCURRENCY)
  );

  async function scheduleFile(task) {
    while (fileTasks.size >= limit) {
      await Promise.race(fileTasks);
      if (taskError) throw taskError;
    }

    let wrapped;
    wrapped = (async () => {
      try {
        await task();
      } catch (error) {
        taskError ||= error;
      } finally {
        fileTasks.delete(wrapped);
      }
    })();
    fileTasks.add(wrapped);
  }

  let directoryReadError = null;
  try {
    for await (const [name, handle] of directoryHandle.entries()) {
      const path = relativePath ? `${relativePath}/${name}` : name;
      const previous = cachedByPath.get(path);
      seenPaths.add(path);
      visited++;

      if (handle.kind === 'directory') {
        const sameDirectory = previous?.kind === 'directory'
          && await sameEntry(handle, previous.handle);

        if (previous && !sameDirectory) {
          // The directory at this path was replaced or changed type. Its
          // cached descendants cannot safely be associated with the new handle.
          subtreeDeletes.push({ path, includeSelf: false });
        }

        const record = sameDirectory
          ? { ...previous, handle }
          : { name, path, kind: 'directory', size: null, modified: null, type: '', handle };

        recordsByPath.set(path, record);
        if (sameDirectory) reused++;
        else changedRecords.push(record);
      } else {
        await scheduleFile(async () => {
          let file;
          try {
            file = await handle.getFile();
          } catch (error) {
            skippedFiles++;
            if (previous?.kind === 'directory') {
              subtreeDeletes.push({ path, includeSelf: false });
            }

            // Preserve a prior record on a transient per-file read failure. For
            // a new entry, keep a name-only row so the directory surface still
            // reflects the item returned by the directory iterator.
            const fallback = previous?.kind === 'file'
              ? { ...previous, handle }
              : { name, path, kind: 'file', size: null, modified: null, type: '', handle };
            recordsByPath.set(path, fallback);
            if (!previous || previous.kind !== 'file') changedRecords.push(fallback);
            console.debug(`PocketFiles retained limited metadata for ${path}:`, error);
            return;
          }

          const next = {
            name,
            path,
            kind: 'file',
            size: file.size,
            modified: file.lastModified,
            type: file.type || '',
            handle
          };
          const unchanged = sameFileMetadata(previous, next)
            && await sameEntry(handle, previous.handle);

          if (previous?.kind === 'directory') {
            subtreeDeletes.push({ path, includeSelf: false });
          }

          const record = unchanged ? { ...previous, handle } : next;
          recordsByPath.set(path, record);
          if (unchanged) reused++;
          else changedRecords.push(record);
        });
      }

      if (visited % 100 === 0) onProgress(visited);
    }
  } catch (error) {
    directoryReadError = error;
  }

  // Finish already-started metadata reads before returning or rejecting. A
  // failed directory iterator must never turn a partial listing into deletions.
  if (fileTasks.size) await Promise.all([...fileTasks]);
  if (taskError) throw taskError;
  if (directoryReadError) throw directoryReadError;

  for (const [path, previous] of cachedByPath) {
    if (seenPaths.has(path)) continue;
    deletedPaths.push(path);
    if (previous.kind === 'directory') subtreeDeletes.push({ path, includeSelf: true });
  }

  onProgress(visited);

  return {
    directoryPath: relativePath,
    records: [...recordsByPath.values()],
    changedRecords,
    deletedPaths,
    subtreeDeletes,
    visited,
    reused,
    skippedFiles,
    complete: skippedFiles === 0
  };
}
