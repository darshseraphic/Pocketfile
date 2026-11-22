const documents = new Map();
const pathTrigrams = new Map();
const trigramPaths = new Map();

function normalize(value) {
  return String(value || '').toLocaleLowerCase();
}

function getTrigrams(value) {
  const characters = [...value];
  const grams = new Set();
  for (let index = 0; index <= characters.length - 3; index++) {
    grams.add(characters.slice(index, index + 3).join(''));
  }
  return [...grams];
}

function removeDocument(path) {
  const previousGrams = pathTrigrams.get(path);
  if (previousGrams) {
    for (const gram of previousGrams) {
      const paths = trigramPaths.get(gram);
      paths?.delete(path);
      if (paths?.size === 0) trigramPaths.delete(gram);
    }
  }
  pathTrigrams.delete(path);
  documents.delete(path);
}

function addDocument(record) {
  if (!record || typeof record.path !== 'string') return;
  removeDocument(record.path);
  const searchableText = normalize(`${record.name || ''} ${record.path}`);
  documents.set(record.path, searchableText);
  const grams = getTrigrams(searchableText);
  pathTrigrams.set(record.path, grams);
  for (const gram of grams) {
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
    const postingLists = grams.map((gram) => trigramPaths.get(gram));
    if (postingLists.some((paths) => !paths?.size)) return [];
    postingLists.sort((a, b) => a.size - b.size);
    candidates = postingLists[0];
    for (let index = 1; index < postingLists.length; index++) {
      const next = postingLists[index];
      candidates = [...candidates].filter((path) => next.has(path));
      if (!candidates.length) return [];
    }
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
    pathTrigrams.clear();
    trigramPaths.clear();
    for (const record of message.records || []) addDocument(record);
    self.postMessage({ type: 'indexed', id: message.id, count: documents.size });
    return;
  }

  if (message.type === 'update') {
    for (const path of message.remove || []) removeDocument(path);
    for (const record of message.upsert || []) addDocument(record);
    self.postMessage({ type: 'updated', id: message.id, count: documents.size });
    return;
  }

  if (message.type === 'search') {
    self.postMessage({ type: 'results', id: message.id, paths: search(message.query) });
  }
});
