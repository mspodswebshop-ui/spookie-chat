self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let m = {}; try { m = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(m.title || 'Spookie', { body: m.body || 'Er is iets nieuws.', tag: m.tag || 'spookie', renotify: true, icon: '/icon.png', badge: '/icon.png', data: { go: m.go || 'chats' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close(); const go = e.notification.data?.go || 'chats';
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0];
    if (open) { open.postMessage({ go }); return open.focus(); }
    return self.clients.openWindow('/?go=' + encodeURIComponent(go));
  })());
});
