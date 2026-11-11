/* 好康地圖的 service worker：只為了讓手機能「加到主畫面」，像 App 一樣打開。
   不快取任何東西——優惠每小時更新，快取反而會讓人看到舊的。
   只有一件事：完全沒網路時打開網站，給一頁中文說明，不要出現瀏覽器的恐龍。 */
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
