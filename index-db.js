const DATABASE_NAME = 'pocketfiles-handles';
const DATABASE_VERSION = 5;

let databasePromise;

function openDatabase() {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const transaction = request.transaction;

      if (!db.objectStoreNames.contains('handles')) {
        db.createObjectStore('handles');
      }

      let records;
      if (!db.objectStoreNames.contains('records')) {
        records = db.createObjectStore('records', { keyPath: ['rootId', 'path'] });
        records.createIndex('by-root', 'rootId', { unique: false });
      } else {
        records = transaction.objectStore('records');
      }

      if (!db.objectStoreNames.contains('indexMetadata')) {
        db.createObjectStore('indexMetadata', { keyPath: 'rootId' });
      }

      // Version 5 separates browser-provider state from generic handle
      // storage. Keep the legacy keys for rollback/compatibility, but copy them
      // only when the new namespaced value is absent. This makes the migration
      // safe to run again during a future schema upgrade without restoring an
      // obsolete root over a newer browser selection.
      let providerState;
      if (!db.objectStoreNames.contains('providerState')) {
        providerState = db.createObjectStore('providerState', { keyPath: 'key' });
      } else {
        providerState = transaction.objectStore('providerState');
      }

      if (!records.indexNames.contains('by-root')) {
        records.createIndex('by-root', 'rootId', { unique: false });
      }
      // Version 4's compound index supports paging a directory without loading
      // every record for the root. Keep ensuring it exists on fresh databases.
      if (!records.indexNames.contains('by-root-parent-sort')) {
        records.createIndex('by-root-parent-sort', ['rootId', 'parentPath', 'sortKey', 'path'], { unique: false });
      }

      if (event.oldVersion < 5) {
        const handlesStore = transaction.objectStore('handles');
        for (const [legacyKey, providerKey] of [['root', 'browser.root'], ['root-id', 'browser.root-id']]) {
          const legacyRequest = handlesStore.get(legacyKey);
          legacyRequest.onsuccess = () => {
            if (legacyRequest.result === undefined) return;
            const currentRequest = providerState.get(providerKey);
            currentRequest.onsuccess = () => {
              if (currentRequest.result === undefined) {
                providerState.put({ key: providerKey, value: legacyRequest.result });
              }
            };
          };
        }

        const cursorRequest = records.openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const value = cursor.value;
          if (value) {
            let changed = false;
            if (typeof value.parentPath !== 'string') { value.parentPath = parentPathOf(value.path); changed = true; }
            if (typeof value.sortKey !== 'string') { value.sortKey = sortKeyOf(value.kind, value.name); changed = true; }
            if (!value.lastSeenScanId) { value.lastSeenScanId = ''; changed = true; }
            if (value.provider !== 'browser') { value.provider = 'browser'; changed = true; }
            if (changed) cursor.update(value);
          }
          cursor.continue();
        };

        const metadataCursor = transaction.objectStore('indexMetadata').openCursor();
        metadataCursor.onsuccess = () => {
          const cursor = metadataCursor.result;
          if (!cursor) return;
          const value = cursor.value;
          if (value && value.provider !== 'browser') {
            value.provider = 'browser';
            value.schemaVersion = 5;
            cursor.update(value);
          }
          cursor.continue();
        };
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        databasePromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      databasePromise = null;
      reject(request.error || new Error('Could not open the local index database.'));
    };
    request.onblocked = () => {
      console.warn('PocketFiles index database upgrade is waiting for another open tab to close.');
    };
  });

  return databasePromise;
}

function parentPathOf(path) {
  const value = String(path || '');
  const separator = value.lastIndexOf('/');
  return separator < 0 ? '' : value.slice(0, separator);
}

function sortKeyOf(kind, name) {
  return `${kind === 'directory' ? '0' : '1'}${String(name || '').toLocaleLowerCase()}`;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction was aborted.'));
  });
}

function directoryCursorRange(rootId, directoryPath) {
  // Compound index keys are ordered by root, parent, then name. A lower-bound
  // cursor plus an explicit prefix check avoids constructing a fragile upper key.
  return IDBKeyRange.lowerBound([rootId, directoryPath]);
}

export async function getProviderState(key) {
  if (typeof key !== 'string' || !key) return undefined;
  const db = await openDatabase();
  const tx = db.transaction('providerState', 'readonly');
  const done = transactionDone(tx);
  const row = await requestResult(tx.objectStore('providerState').get(key));
  await done;
  return row?.value;
}

export async function setProviderState(key, value) {
  if (typeof key !== 'string' || !key) throw new TypeError('A provider state key is required.');
  const db = await openDatabase();
  const tx = db.transaction('providerState', 'readwrite');
  const done = transactionDone(tx);
  tx.objectStore('providerState').put({ key, value });
  await done;
}

export async function getStoredHandle(key) {
  const db = await openDatabase();
  const tx = db.transaction('handles', 'readonly');
  const done = transactionDone(tx);
  const result = await requestResult(tx.objectStore('handles').get(key));
  await done;
  return result;
}

export async function setStoredHandle(key, value) {
  const db = await openDatabase();
  const tx = db.transaction('handles', 'readwrite');
  const done = transactionDone(tx);
  tx.objectStore('handles').put(value, key);
  await done;
}

// Legacy full-root retrieval remains available for maintenance and tests. The
// side panel uses the paged APIs below for normal startup and browsing.
export async function getIndexRecords(rootId) {
  if (!rootId) return [];
  const db = await openDatabase();
  const tx = db.transaction('records', 'readonly');
  const done = transactionDone(tx);
  const result = await requestResult(tx.objectStore('records').index('by-root').getAll(rootId));
  await done;
  return result || [];
}

export async function getIndexRecord(rootId, path) {
  if (!rootId || typeof path !== 'string') return null;
  const db = await openDatabase();
  const tx = db.transaction('records', 'readonly');
  const done = transactionDone(tx);
  const result = await requestResult(tx.objectStore('records').get([rootId, path]));
  await done;
  return result || null;
}

export async function getIndexRecordsByPaths(rootId, paths = []) {
  if (!rootId || !paths.length) return [];
  const db = await openDatabase();
  const tx = db.transaction('records', 'readonly');
  const done = transactionDone(tx);
  const store = tx.objectStore('records');
  const requests = paths.map((path) => requestResult(store.get([rootId, path])));
  const rows = await Promise.all(requests);
  await done;
  return rows.filter(Boolean);
}

/**
 * Fetch one sorted page of direct children for a directory. `after` is the
 * compound index key returned as `nextCursor` by the previous call.
 */
export async function getIndexRecordsPage(rootId, directoryPath = '', { limit = 100, after = null } = {}) {
  if (!rootId) return { records: [], nextCursor: null, hasMore: false };
  const pageSize = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
  const db = await openDatabase();
  const tx = db.transaction('records', 'readonly');
  const done = transactionDone(tx);
  const index = tx.objectStore('records').index('by-root-parent-sort');
  const range = after ? IDBKeyRange.lowerBound(after, true) : directoryCursorRange(rootId, directoryPath);
  const records = [];
  let nextCursor = null;
  let hasMore = false;

  const cursorRequest = index.openCursor(range, 'next');
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    const key = cursor.key;
    if (key[0] !== rootId || key[1] !== directoryPath) return;

    if (records.length >= pageSize) {
      hasMore = true;
      return;
    }

    records.push(cursor.value);
    nextCursor = key;
    cursor.continue();
  };

  await done;
  return { records, nextCursor, hasMore };
}

/** Fetch a bounded batch across the whole root, ordered by its primary key. */
export async function getIndexRecordsChunk(rootId, afterPath = null, limit = 500) {
  if (!rootId) return { records: [], nextPath: null, hasMore: false };
  const pageSize = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 500)));
  const db = await openDatabase();
  const tx = db.transaction('records', 'readonly');
  const done = transactionDone(tx);
  const store = tx.objectStore('records');
  const range = afterPath == null
    ? IDBKeyRange.lowerBound([rootId, ''])
    : IDBKeyRange.lowerBound([rootId, afterPath], true);
  const records = [];
  let nextPath = null;
  let hasMore = false;

  const cursorRequest = store.openCursor(range, 'next');
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    if (cursor.primaryKey[0] !== rootId) return;
    if (records.length >= pageSize) {
      hasMore = true;
      return;
    }
    records.push(cursor.value);
    nextPath = cursor.value.path;
    cursor.continue();
  };

  await done;
  return { records, nextPath, hasMore };
}

export async function getIndexPathsForDirectory(rootId, directoryPath = '') {
  if (!rootId) return [];
  const db = await openDatabase();
  const tx = db.transaction('records', 'readonly');
  const done = transactionDone(tx);
  const index = tx.objectStore('records').index('by-root-parent-sort');
  const paths = [];
  const cursorRequest = index.openCursor(directoryCursorRange(rootId, directoryPath), 'next');
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    if (cursor.key[0] !== rootId || cursor.key[1] !== directoryPath) return;
    paths.push(cursor.value.path);
    cursor.continue();
  };
  await done;
  return paths;
}

export async function countIndexRecords(rootId) {
  if (!rootId) return 0;
  const db = await openDatabase();
  const tx = db.transaction('records', 'readonly');
  const done = transactionDone(tx);
  const count = await requestResult(tx.objectStore('records').index('by-root').count(rootId));
  await done;
  return count || 0;
}

function persistedRecord(rootId, record) {
  return {
    provider: 'browser',
    rootId,
    path: record.path,
    parentPath: typeof record.parentPath === 'string' ? record.parentPath : parentPathOf(record.path),
    sortKey: typeof record.sortKey === 'string' ? record.sortKey : sortKeyOf(record.kind, record.name),
    name: record.name,
    kind: record.kind,
    size: record.kind === 'file' ? record.size : null,
    modified: record.kind === 'file' ? record.modified : null,
    type: record.kind === 'file' ? (record.type || '') : '',
    metadataCheckedAt: record.kind === 'file' ? (record.metadataCheckedAt || 0) : 0,
    directoryScannedAt: record.kind === 'directory' ? (record.directoryScannedAt || 0) : 0,
    lastSeenScanId: record.lastSeenScanId || '',
    handle: record.handle
  };
}

export async function putIndexRecords(rootId, records) {
  if (!rootId || !records?.length) return;
  const db = await openDatabase();
  const tx = db.transaction('records', 'readwrite');
  const done = transactionDone(tx);
  const store = tx.objectStore('records');
  for (const record of records) store.put(persistedRecord(rootId, record));
  await done;
}

export async function deleteIndexRecords(rootId, paths) {
  if (!rootId || !paths?.length) return;
  const db = await openDatabase();
  const tx = db.transaction('records', 'readwrite');
  const done = transactionDone(tx);
  const store = tx.objectStore('records');
  for (const path of paths) store.delete([rootId, path]);
  await done;
}

/**
 * Delete direct children not encountered by the completed directory scan.
 * Returns removed directory paths so their cached descendants can be pruned.
 */
export async function deleteUnseenDirectoryRecords(rootId, directoryPath, scanId) {
  if (!rootId || !scanId) return [];
  const db = await openDatabase();
  const tx = db.transaction('records', 'readwrite');
  const done = transactionDone(tx);
  const store = tx.objectStore('records');
  const index = store.index('by-root-parent-sort');
  const removedDirectories = [];
  const removedPaths = [];
  const cursorRequest = index.openCursor(directoryCursorRange(rootId, directoryPath), 'next');
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    if (cursor.key[0] !== rootId || cursor.key[1] !== directoryPath) return;
    const record = cursor.value;
    if (record.lastSeenScanId !== scanId) {
      removedPaths.push(record.path);
      if (record.kind === 'directory') removedDirectories.push(record.path);
      cursor.delete();
    }
    cursor.continue();
  };
  await done;
  return { removedPaths, removedDirectoryPaths: removedDirectories };
}

/** Remove all cached descendants of a directory without loading them to JS. */
export async function deleteIndexSubtree(rootId, directoryPath) {
  if (!rootId || !directoryPath) return 0;
  const db = await openDatabase();
  const tx = db.transaction('records', 'readwrite');
  const done = transactionDone(tx);
  const store = tx.objectStore('records');
  const lower = [rootId, `${directoryPath}/`];
  const upper = [rootId, `${directoryPath}/\uffff`];
  let deleted = 0;
  const cursorRequest = store.openCursor(IDBKeyRange.bound(lower, upper), 'next');
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    cursor.delete();
    deleted++;
    cursor.continue();
  };
  await done;
  return deleted;
}

export async function deleteIndexRoot(rootId) {
  if (!rootId) return;
  const db = await openDatabase();
  const tx = db.transaction(['records', 'indexMetadata'], 'readwrite');
  const done = transactionDone(tx);
  const records = tx.objectStore('records');
  const cursorRequest = records.index('by-root').openKeyCursor(IDBKeyRange.only(rootId));
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    records.delete(cursor.primaryKey);
    cursor.continue();
  };
  tx.objectStore('indexMetadata').delete(rootId);
  await done;
}

export async function getIndexMetadata(rootId) {
  if (!rootId) return null;
  const db = await openDatabase();
  const tx = db.transaction('indexMetadata', 'readonly');
  const done = transactionDone(tx);
  const result = await requestResult(tx.objectStore('indexMetadata').get(rootId));
  await done;
  return result || null;
}

export async function setIndexMetadata(rootId, metadata) {
  if (!rootId) return;
  const db = await openDatabase();
  const tx = db.transaction('indexMetadata', 'readwrite');
  const done = transactionDone(tx);
  tx.objectStore('indexMetadata').put({ rootId, ...metadata, provider: 'browser', schemaVersion: 5 });
  await done;
}
