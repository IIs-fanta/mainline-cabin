/* 只缓存不含业务内容的静态外壳。接口、页面数据与实时通道一律直接走网络，绝不写入缓存。 */
const CACHE = 'cabin-shell-v2';
const SHELL = ['/offline.html', '/offline.css', '/icon.svg'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('/offline.html')));
    return;
  }
  // 带内容哈希的代码与字体：先用缓存
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) {
        await c.put(e.request, res.clone());
        const keys = (await c.keys()).filter((r) => new URL(r.url).pathname.startsWith('/assets/'));
        if (keys.length > 40) await c.delete(keys[0]);
      }
      return res;
    }));
    return;
  }
  if (SHELL.includes(url.pathname)) e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
