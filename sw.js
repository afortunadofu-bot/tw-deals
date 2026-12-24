/* 好康地圖的 service worker：只為了讓手機能「加到主畫面」，像 App 一樣打開。
   不快取任何東西——優惠每小時更新，快取反而會讓人看到舊的。
   做兩件事：完全沒網路時打開網站，給一頁中文說明，不要出現瀏覽器的恐龍；收每天一則的好康通知（crawler/push.py 發的）。 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>連不上網路｜好康地圖</title><body style="font-family:system-ui,sans-serif;background:#f7f5f2;color:#1c1c1e;' +
    'display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;text-align:center">' +
    '<div><h1 style="font-size:20px">連不上網路</h1><p>確認網路之後，重新整理一次就好。</p>' +
    '<button onclick="location.reload()" style="height:44px;padding:0 20px;border-radius:999px;border:0;background:#ff5a36;color:#fff;font-size:16px">重新整理</button></div>',
    {headers: {'Content-Type': 'text/html; charset=utf-8'}})));
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json() || {}; } catch {}
  // 收到就一定要顯示一則，不然瀏覽器會自己跳「網站在背景更新」
  e.waitUntil(self.registration.showNotification(d.title || '好康地圖有新的好康', {
    body: d.body || '點開看看今天有什麼', icon: '/icon-192.png', tag: 'daily', lang: 'zh-Hant-TW', data: {url: d.url || '/'}}));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  let url = new URL((e.notification.data || {}).url || '/', self.location.origin);
  if (url.origin !== self.location.origin) url = new URL('/', self.location.origin);   // 只開自己的網站
  e.waitUntil(self.clients.openWindow(url.href));
});
