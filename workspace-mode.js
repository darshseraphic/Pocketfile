const VALID_VIEWS = new Set(['all', 'recent', 'favorites']);
const MAX_QUERY_LENGTH = 500;
const MAX_PATH_SEGMENTS = 128;

export function workspaceLaunchStorageKey(launchId) {
  if (typeof launchId !== 'string' || !/^[a-f0-9-]{16,64}$/i.test(launchId)) {
    throw new TypeError('Invalid workspace launch identifier.');
  }
  return `pocketFilesWorkspaceLaunch:${launchId}`;
}

function sanitizeRelativePath(value) {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, MAX_PATH_SEGMENTS)
    .filter((segment) => typeof segment === 'string')
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== '.' && segment !== '..'
      && !/[\\/\0:]/.test(segment));
}

export function normalizeWorkspaceLaunch(value = {}, sourceWindowId = null) {
  const provider = value.provider === 'browser' ? 'browser' : 'windows';
  const view = VALID_VIEWS.has(value.view) ? value.view : 'all';
  return {
    provider,
    path: sanitizeRelativePath(value.path),
    view: provider === 'windows' ? 'all' : view,
    grid: Boolean(value.grid),
    query: String(value.query || '').slice(0, MAX_QUERY_LENGTH),
    sourceWindowId: Number.isSafeInteger(sourceWindowId) && sourceWindowId >= 0
      ? sourceWindowId
      : null
  };
}

/** Consume a one-time workspace state payload from extension session storage. */
export async function consumeWorkspaceLaunch(search = '', storageArea) {
  const params = new URLSearchParams(search);
  if (params.get('pfDisplay') !== 'workspace') return null;

  const sourceWindowRaw = params.get('pfSourceWindowId');
  const sourceWindowValue = sourceWindowRaw === null ? Number.NaN : Number(sourceWindowRaw);
  const sourceWindowId = Number.isSafeInteger(sourceWindowValue) && sourceWindowValue >= 0
    ? sourceWindowValue
    : null;
  const launchId = params.get('pfLaunchId');
  if (!storageArea || !launchId) return normalizeWorkspaceLaunch({}, sourceWindowId);

  let key;
  try {
    key = workspaceLaunchStorageKey(launchId);
  } catch {
    return normalizeWorkspaceLaunch({}, sourceWindowId);
  }

  try {
    const stored = await storageArea.get(key);
    await storageArea.remove(key);
    return normalizeWorkspaceLaunch(stored?.[key], sourceWindowId);
  } catch {
    return normalizeWorkspaceLaunch({}, sourceWindowId);
  }
}

/** Build a URL that contains only a short one-time token, not file paths/query text. */
export function buildWorkspaceWindowUrl(extensionPageUrl, launchId, sourceWindowId = null) {
  const url = new URL(extensionPageUrl);
  url.searchParams.set('pfDisplay', 'workspace');
  url.searchParams.set('pfLaunchId', launchId);
  if (Number.isSafeInteger(sourceWindowId) && sourceWindowId >= 0) {
    url.searchParams.set('pfSourceWindowId', String(sourceWindowId));
  }
  return url.href;
}
