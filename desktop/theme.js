(() => {
  const storageKey = 'gameforge.theme';
  const root = document.documentElement;

  try {
    if (localStorage.getItem(storageKey) === 'dark') root.dataset.theme = 'dark';
  } catch {}

  document.addEventListener('DOMContentLoaded', () => {
    const choice = document.getElementById('page-theme');
    choice.value = root.dataset.theme || 'light';
    choice.addEventListener('change', () => {
      root.dataset.theme = choice.value;
      try {
        localStorage.setItem(storageKey, choice.value);
      } catch {}
    });
  }, { once: true });
})();
