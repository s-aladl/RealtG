// Apply the stored theme before first paint to avoid a flash. A file, not an inline
// script: Chrome extension pages do not run inline scripts.
try {
  var t = localStorage.getItem('realtg.theme');
  var dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) document.documentElement.classList.add('dark');
} catch (e) {}
