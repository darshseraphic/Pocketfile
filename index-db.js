const DATABASE_NAME = 'pocketfiles-handles';
const DATABASE_VERSION = 2;

let databasePromise;

function openDatabase() {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      // Keep the existing handle store intact for upgrades from version 1.
      if (!db.objectStoreNames.contains('handles')) {
        db.createObjectStore('handles');
      }

      if (!db.objectStoreNames.contains('records')) {
        const records = db.createObjectStore('records', { keyPath: ['rootId', 'path'] });
        records.createIndex('by-root', 'rootId', { unique: false });
      }

      if (!db.objectStoreNames.contains('indexMetadata')) {
        db.createObjectStore('indexMetadata', { keyPath: 'rootId' });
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

function persistedRecord(rootId, record) {
  return {
    rootId,
    path: record.path,
    name: record.name,
    kind: record.kind,
    size: record.kind === 'file' ? record.size : null,
    modified: record.kind === 'file' ? record.modified : null,
    type: record.kind === 'file' ? (record.type || '') : '',
    metadataCheckedAt: record.kind === 'file' ? (record.metadataCheckedAt || 0) : 0,
    directoryScannedAt: record.kind === 'directory' ? (record.directoryScannedAt || 0) : 0,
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
  tx.objectStore('indexMetadata').put({ rootId, ...metadata });
  await done;
}
