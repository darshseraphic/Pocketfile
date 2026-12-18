(() => {
  const body = document.body;
  const themeToggle = document.getElementById('theme-toggle');
  const menuToggle = document.querySelector('.menu-toggle');
  const nav = document.getElementById('primary-nav');
  const year = document.getElementById('year');
  const themeKey = 'pocketfiles-site-theme';

  if (year) year.textContent = String(new Date().getFullYear());

  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
  const getSavedTheme = () => {
    try { return localStorage.getItem(themeKey) || 'system'; }
    catch { return 'system'; }
  };

  const applyTheme = (theme) => {
    const normalized = ['light', 'dark', 'system'].includes(theme) ? theme : 'system';
    body.dataset.theme = normalized;
    const dark = normalized === 'dark' || (normalized === 'system' && prefersDark?.matches);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = dark ? '#101010' : '#ffffff';
    if (themeToggle) {
      const next = normalized === 'system' ? 'light' : normalized === 'light' ? 'dark' : 'system';
      themeToggle.setAttribute('aria-label', `Theme: ${normalized}. Switch to ${next} theme`);
      themeToggle.setAttribute('title', `Theme: ${normalized[0].toUpperCase()}${normalized.slice(1)} · switch to ${next}`);
    }
  };

  let activeTheme = getSavedTheme();
  applyTheme(activeTheme);
  themeToggle?.addEventListener('click', () => {
    activeTheme = activeTheme === 'system' ? 'light' : activeTheme === 'light' ? 'dark' : 'system';
    try { localStorage.setItem(themeKey, activeTheme); } catch { /* Theme still changes for this visit. */ }
    applyTheme(activeTheme);
  });
  prefersDark?.addEventListener?.('change', () => {
    if (activeTheme === 'system') applyTheme('system');
  });

  const closeMenu = () => {
    if (!menuToggle || !nav) return;
    nav.classList.remove('is-open');
    menuToggle.setAttribute('aria-expanded', 'false');
    menuToggle.setAttribute('aria-label', 'Open navigation');
  };

  if (menuToggle && nav) {
    menuToggle.addEventListener('click', () => {
      const expanded = menuToggle.getAttribute('aria-expanded') === 'true';
      menuToggle.setAttribute('aria-expanded', String(!expanded));
      menuToggle.setAttribute('aria-label', expanded ? 'Open navigation' : 'Close navigation');
      nav.classList.toggle('is-open', !expanded);
    });
    nav.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeMenu));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeMenu();
    });
    document.addEventListener('click', (event) => {
      if (!nav.contains(event.target) && !menuToggle.contains(event.target)) closeMenu();
    });
    window.matchMedia('(min-width: 901px)').addEventListener('change', closeMenu);
  }
})();
