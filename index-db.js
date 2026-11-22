const DATABASE_NAME = 'pocketfiles-handles';
const DATABASE_VERSION = 3;

let databasePromise;

function parentPathOf(path) {
  const normalized = String(path || '');
  const separator = normalized.lastIndexOf('/');
  return separator < 0 ? '' : normalized.slice(0, separator);
}

function isWithinPath(path, directoryPath, includeSelf) {
  if (includeSelf && path === directoryPath) return true;
  return directoryPath ? path.startsWith(`${directoryPath}/`) : Boolean(path);
}

function openDatabase() {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const tx = request.transaction;

      if (!db.objectStoreNames.contains('handles')) {
        db.createObjectStore('handles');
      }

      let records;
      if (!db.objectStoreNames.contains('records')) {
        records = db.createObjectStore('records', { keyPath: ['rootId', 'path'] });
      } else {
        records = tx.objectStore('records');
      }

      if (!records.indexNames.contains('by-root')) {
        records.createIndex('by-root', 'rootId', { unique: false });
      }
      if (!records.indexNames.contains('by-root-parent')) {
        records.createIndex('by-root-parent', ['rootId', 'parentPath'], { unique: false });
      }

      // Version 3 adds a parentPath index. Backfill older records inside the
      // upgrade transaction so existing full-index caches remain searchable by
      // directory without forcing users to rebuild them.
      if (event.oldVersion < 3) {
        const cursorRequest = records.openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const value = cursor.value;
          const expectedParent = parentPathOf(value.path);
          if (value.parentPath !== expectedParent) {
            value.parentPath = expectedParent;
            cursor.update(value);
          }
          cursor.continue();
        };
      }

      if (!db.objectStoreNames.contains('indexMetadata')) {
        db.createObjectStore('indexMetadata', { keyPath: 'rootId' });
      }

      let directoryMetadata;
      if (!db.objectStoreNames.contains('directoryMetadata')) {
        directoryMetadata = db.createObjectStore('directoryMetadata', { keyPath: ['rootId', 'path'] });
      } else {
        directoryMetadata = tx.objectStore('directoryMetadata');
      }
      if (!directoryMetadata.indexNames.contains('by-root')) {
        directoryMetadata.createIndex('by-root', 'rootId', { unique: false });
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

export async function getIndexRecords(rootId) {
  if (!rootId) return [];
  const db = await openDatabase();
  const tx = db.transaction('records', 'readonly');
  const done = transactionDone(tx);
  const result = await requestResult(tx.objectStore('records').index('by-root').getAll(rootId));
  await done;
  return result || [];
}

export async function getDirectoryRecords(rootId, directoryPath = '') {
  if (!rootId) return [];
  const db = await openDatabase();
  const tx = db.transaction('records', 'readonly');
  const done = transactionDone(tx);
  const result = await requestResult(
    tx.objectStore('records').index('by-root-parent').getAll([rootId, directoryPath])
  );
  await done;
  return result || [];
}

function persistedRecord(rootId, record) {
  return {
    rootId,
    path: record.path,
    parentPath: parentPathOf(record.path),
    name: record.name,
    kind: record.kind,
    size: record.kind === 'file' ? record.size : null,
    modified: record.kind === 'file' ? record.modified : null,
    type: record.kind === 'file' ? (record.type || '') : '',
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
 * Remove a cached directory subtree. With includeSelf=false, the directory
 * entry itself is retained but all previously discovered descendants and its
 * per-directory freshness record are invalidated.
 */
export async function deleteDirectorySubtree(rootId, directoryPath, { includeSelf = false } = {}) {
  if (!rootId || !directoryPath) return [];
  const db = await openDatabase();
  const tx = db.transaction(['records', 'directoryMetadata'], 'readwrite');
  const done = transactionDone(tx);
  const removedPaths = [];

  const records = tx.objectStore('records');
  const recordCursor = records.index('by-root').openCursor(IDBKeyRange.only(rootId));
  recordCursor.onsuccess = () => {
    const cursor = recordCursor.result;
    if (!cursor) return;
    const path = cursor.value.path;
    if (isWithinPath(path, directoryPath, includeSelf)) {
      removedPaths.push(path);
      cursor.delete();
    }
    cursor.continue();
  };

  const metadata = tx.objectStore('directoryMetadata');
  const metadataCursor = metadata.index('by-root').openCursor(IDBKeyRange.only(rootId));
  metadataCursor.onsuccess = () => {
    const cursor = metadataCursor.result;
    if (!cursor) return;
    if (isWithinPath(cursor.value.path, directoryPath, true)) cursor.delete();
    cursor.continue();
  };

  await done;
  return removedPaths;
}

export async function deleteIndexRoot(rootId) {
  if (!rootId) return;
  const db = await openDatabase();
  const tx = db.transaction(['records', 'indexMetadata', 'directoryMetadata'], 'readwrite');
  const done = transactionDone(tx);
  const records = tx.objectStore('records');
  const cursorRequest = records.index('by-root').openKeyCursor(IDBKeyRange.only(rootId));

  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    records.delete(cursor.primaryKey);
    cursor.continue();
  };

  const directoryMetadata = tx.objectStore('directoryMetadata');
  const metadataCursor = directoryMetadata.index('by-root').openKeyCursor(IDBKeyRange.only(rootId));
  metadataCursor.onsuccess = () => {
    const cursor = metadataCursor.result;
    if (!cursor) return;
    directoryMetadata.delete(cursor.primaryKey);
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
  tx.objectStore('indexMetadata').put({ rootId, ...metadata });
  await done;
}

export async function getDirectoryMetadata(rootId, directoryPath = '') {
  if (!rootId) return null;
  const db = await openDatabase();
  const tx = db.transaction('directoryMetadata', 'readonly');
  const done = transactionDone(tx);
  const result = await requestResult(tx.objectStore('directoryMetadata').get([rootId, directoryPath]));
  await done;
  return result || null;
}

export async function setDirectoryMetadata(rootId, directoryPath = '', metadata = {}) {
  if (!rootId) return;
  const db = await openDatabase();
  const tx = db.transaction('directoryMetadata', 'readwrite');
  const done = transactionDone(tx);
  tx.objectStore('directoryMetadata').put({ rootId, path: directoryPath, ...metadata });
  await done;
}
