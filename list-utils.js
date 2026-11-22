const compareRecords = (a, b) =>
  Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
  String(a.name || '').localeCompare(String(b.name || ''));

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
