/** Selection helpers shared by the file-list UI and its regression tests. */
export function summarizeVisibleSelection(visibleRecords, selectedPaths) {
  const total = visibleRecords.length;
  let selected = 0;
  for (const record of visibleRecords) {
    if (selectedPaths.has(record.path)) selected++;
  }
  return {
    total,
    selected,
    checked: total > 0 && selected === total,
    indeterminate: selected > 0 && selected < total
  };
}

/** Adds/removes only visible records, retaining selections outside this view. */
export function updateVisibleSelection(selectedPaths, visibleRecords, shouldSelect) {
  const next = new Set(selectedPaths);
  for (const record of visibleRecords) {
    if (shouldSelect) next.add(record.path);
    else next.delete(record.path);
  }
  return next;
}

export function togglePathSelection(selectedPaths, path) {
  const next = new Set(selectedPaths);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  return next;
}
