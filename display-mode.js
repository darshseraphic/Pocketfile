// Apply the workspace layout before the stylesheet is evaluated to avoid a
// compact-panel flash when PocketFiles opens in its dedicated full-screen window.
(() => {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('pfDisplay') === 'workspace' ? 'workspace' : 'panel';
  document.documentElement.dataset.displayMode = mode;
})();
