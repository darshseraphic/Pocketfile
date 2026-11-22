const documents = new Map();
const trigramPaths = new Map();

function normalize(value) {
  return String(value || '').toLocaleLowerCase();
}

function getTrigrams(value) {
  const characters = [...value];
  const grams = new Set();
  for (let index = 0; index <= characters.length - 3; index++) {
    grams.add(characters[index] + characters[index + 1] + characters[index + 2]);
  }
  return grams;
}

function removeDocument(path) {
  const previousText = documents.get(path);
  if (previousText) {
    // Recreate the small gram list only when a document changes or is removed.
    // This avoids storing a second per-document copy of every trigram.
    for (const gram of getTrigrams(previousText)) {
      const paths = trigramPaths.get(gram);
      paths?.delete(path);
      if (paths?.size === 0) trigramPaths.delete(gram);
    }
  }
  documents.delete(path);
}

function addDocument(record) {
  if (!record || typeof record.path !== 'string') return;
  removeDocument(record.path);
  // The relative path already contains the file or directory name. Index it once.
  const searchableText = normalize(record.path || record.name || '');
  documents.set(record.path, searchableText);
  for (const gram of getTrigrams(searchableText)) {
    let paths = trigramPaths.get(gram);
    if (!paths) {
      paths = new Set();
      trigramPaths.set(gram, paths);
    }
    paths.add(record.path);
  }
}

function search(query) {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return [];

  let candidates;
  if ([...normalizedQuery].length < 3) {
    candidates = documents.keys();
  } else {
    const grams = getTrigrams(normalizedQuery);
    const postingLists = [...grams].map((gram) => trigramPaths.get(gram));
    if (postingLists.some((paths) => !paths?.size)) return [];
    postingLists.sort((a, b) => a.size - b.size);
    // Intersect the smallest posting list in place. Avoid allocating a new
    // array for every trigram, which becomes expensive on large catalogues.
    candidates = new Set(postingLists[0]);
    for (let index = 1; index < postingLists.length && candidates.size; index++) {
      const next = postingLists[index];
      for (const path of candidates) {
        if (!next.has(path)) candidates.delete(path);
      }
    }
    if (!candidates.size) return [];
  }

  const matches = [];
  for (const path of candidates) {
    if (documents.get(path)?.includes(normalizedQuery)) matches.push(path);
  }
  return matches;
}

self.addEventListener('message', (event) => {
  const message = event.data || {};

  if (message.type === 'index') {
    documents.clear();
    trigramPaths.clear();
    for (const record of message.records || []) addDocument(record);
    self.postMessage({ type: 'indexed', id: message.id, count: documents.size });
    return;
  }

  // Progressive index construction. The caller streams bounded batches from
  // IndexedDB; each message is a separate worker task, allowing the worker to
  // service newer messages between batches rather than receiving one huge list.
  if (message.type === 'index-start') {
    documents.clear();
    trigramPaths.clear();
    self.postMessage({ type: 'index-started', id: message.id, count: 0 });
    return;
  }

  if (message.type === 'index-batch') {
    for (const record of message.records || []) addDocument(record);
    self.postMessage({ type: 'index-batch-done', id: message.id, count: documents.size });
    return;
  }

  if (message.type === 'index-finish') {
    self.postMessage({ type: 'indexed', id: message.id, count: documents.size });
    return;
  }

  if (message.type === 'update') {
    for (const prefix of message.removePrefixes || []) {
      const root = `${prefix}/`;
      // Map iterators remain valid while the current key is deleted, so avoid
      // allocating a full copy of the catalogue for each removed subtree.
      for (const path of documents.keys()) {
        if (path.startsWith(root)) removeDocument(path);
      }
    }
    for (const path of message.remove || []) removeDocument(path);
    for (const record of message.upsert || []) addDocument(record);
    self.postMessage({ type: 'updated', id: message.id, count: documents.size });
    return;
  }

  if (message.type === 'search') {
    self.postMessage({ type: 'results', id: message.id, paths: search(message.query) });
  }
});
