// Applies the saved theme before the page is drawn. Kept as a separate file (not inline) so the
// site's Content-Security-Policy can forbid inline scripts.
(function () {
  var theme = null;
  try {
    theme = window.localStorage.getItem('payrolllite.theme');
  } catch (error) {
    // Storage can be blocked; the system setting is used instead.
  }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();