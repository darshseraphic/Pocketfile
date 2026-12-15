const compareText = (left, right) => left < right ? -1 : left > right ? 1 : 0;

export const compareRecords = (a, b) =>
  Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
  compareText(String(a.name || '').toLocaleLowerCase(), String(b.name || '').toLocaleLowerCase()) ||
  compareText(String(a.path || ''), String(b.path || ''));

/** Merge a fetched page into resident rows without retaining duplicate paths. */
export function mergeRecordPage(existing = [], incoming = []) {
  if (!incoming.length) return existing;
  const incomingByPath = new Map();
  for (const record of incoming) incomingByPath.set(record.path, record);
  const left = existing.filter((record) => !incomingByPath.has(record.path));
  const right = [...incomingByPath.values()].sort(compareRecords);
  const merged = [];
  let leftIndex = 0;
  let rightIndex = 0;

  // Both inputs are ordered. Merge in linear time instead of re-sorting the
  // entire resident list every time another page arrives during scrolling.
  while (leftIndex < left.length && rightIndex < right.length) {
    if (compareRecords(left[leftIndex], right[rightIndex]) <= 0) merged.push(left[leftIndex++]);
    else merged.push(right[rightIndex++]);
  }
  while (leftIndex < left.length) merged.push(left[leftIndex++]);
  while (rightIndex < right.length) merged.push(right[rightIndex++]);
  return merged;
}

/** True when the user is close enough to the loaded tail to fetch another page. */
export function shouldLoadNextPage({ scrollTop = 0, clientHeight = 0, scrollHeight = 0, threshold = 480 } = {}) {
  return scrollTop + clientHeight >= Math.max(0, scrollHeight - threshold);
}

/** Guard directory paging so an exhausted native page cannot be requested again. */
export function canLoadMoreDirectoryPage({ hasMore = false, loading = false, hasQuery = false, view = 'all' } = {}) {
  return Boolean(hasMore && !loading && !hasQuery && view === 'all');
}

/** Build a reusable, sorted parent-directory -> direct-children lookup. */
export function buildDirectoryChildrenIndex(records = []) {
  const childrenByParent = new Map();

  for (const record of records) {
    const path = String(record.path || '');
    const separator = path.lastIndexOf('/');
    const parent = separator < 0 ? '' : path.slice(0, separator);
    let children = childrenByParent.get(parent);
    if (!children) {
      children = [];
      childrenByParent.set(parent, children);
    }
    children.push(record);
  }

  for (const children of childrenByParent.values()) children.sort(compareRecords);
  return childrenByParent;
}

/**
 * Calculate a row-based virtual window. `columns` is 1 for list mode and the
 * responsive tile-column count for grid mode. The returned indices address the
 * flat, already-sorted record array.
 */
export function calculateVirtualWindow({
  count = 0,
  scrollTop = 0,
  viewportHeight = 0,
  itemHeight = 52,
  rowGap = 0,
  columns = 1,
  overscanRows = 4
} = {}) {
  const rawCount = Number(count);
  const rawColumns = Number(columns);
  const rawHeight = Number(itemHeight);
  const rawGap = Number(rowGap);
  const rawOverscan = Number(overscanRows);
  const itemCount = Math.max(0, Number.isFinite(rawCount) ? Math.floor(rawCount) : 0);
  const columnCount = Math.max(1, Number.isFinite(rawColumns) ? Math.floor(rawColumns) : 1);
  const height = Math.max(1, Number.isFinite(rawHeight) ? rawHeight : 1);
  const gap = Math.max(0, Number.isFinite(rawGap) ? rawGap : 0);
  const overscan = Math.max(0, Number.isFinite(rawOverscan) ? Math.floor(rawOverscan) : 0);
  const totalRows = Math.ceil(itemCount / columnCount);
  const stride = height + gap;

  if (!totalRows) {
    return {
      startIndex: 0,
      endIndex: 0,
      startRow: 0,
      endRow: 0,
      totalRows: 0,
      contentHeight: 0
    };
  }

  const rawScrollTop = Number(scrollTop);
  const rawViewportHeight = Number(viewportHeight);
  const safeScrollTop = Math.max(0, Number.isFinite(rawScrollTop) ? rawScrollTop : 0);
  const safeViewportHeight = Math.max(height, Number.isFinite(rawViewportHeight) ? rawViewportHeight : height);
  const firstVisibleRow = Math.min(totalRows - 1, Math.floor(safeScrollTop / stride));
  const visibleRows = Math.max(1, Math.ceil(safeViewportHeight / stride));
  const startRow = Math.max(0, firstVisibleRow - overscan);
  const endRow = Math.min(totalRows, firstVisibleRow + visibleRows + overscan);

  return {
    startIndex: startRow * columnCount,
    endIndex: Math.min(itemCount, endRow * columnCount),
    startRow,
    endRow,
    totalRows,
    contentHeight: totalRows * height + Math.max(0, totalRows - 1) * gap
  };
}
