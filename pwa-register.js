(function registerStarShotsPwa() {
  if (typeof window === 'undefined') return;

  var RECOVER_KEY = 'ss_pwa_chunk_recover_ts';
  function recoverFromStaleShell() {
    if (navigator.onLine === false) return;
    try {
      var last = Number(sessionStorage.getItem(RECOVER_KEY) || 0);
      if (last && Date.now() - last < 15000) return;
      sessionStorage.setItem(RECOVER_KEY, String(Date.now()));
    } catch {
      return;
    }
    var clearShell = typeof caches !== 'undefined'
      ? caches.keys().then(function (keys) {
          return Promise.all(
            keys
              .filter(function (k) { return k.indexOf('starshots-shell-') === 0; })
              .map(function (k) { return caches.delete(k); })
          );
        }).catch(function () {})
      : Promise.resolve();
    clearShell.finally(function () {
      window.location.reload();
    });
  }

  window.addEventListener('vite:preloadError', function (event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    recoverFromStaleShell();
  });

  window.addEventListener('error', function (event) {
    var target = event && event.target;
    if (!target || (target.tagName !== 'SCRIPT' && target.tagName !== 'LINK')) return;
    var src = target.src || target.href || '';
    if (src.indexOf('/assets/') !== -1) {
      recoverFromStaleShell();
    }
  }, true);

  if (!('serviceWorker' in navigator)) return;
  if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return;
  }
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then(function (reg) {
        if (reg && typeof reg.update === 'function') reg.update().catch(function () {});
      })
      .catch(function () {});
  });
})();
