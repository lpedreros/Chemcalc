// ChemCalc service worker: a kill-switch, not a cache.
// It uninstalls the caching worker that browsers may still have installed:
// have the old caching worker installed get it cleanly uninstalled:
//   1. skipWaiting() on install takes over now.
//   2. On activate: delete every cache this origin owns, unregister this worker,
//      then force-reload any pages it still controls so they go back to
//      fetching straight from the network.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.map(key => caches.delete(key))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then(clients => {
        clients.forEach(client => client.navigate(client.url));
      })
  );
});
