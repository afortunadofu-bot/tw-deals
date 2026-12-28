// 分享一個優惠用的網址：/o/<編號>。
// LINE、Threads、FB 抓預覽時讀這頁的標題、說明、圖（這個優惠的 og/<編號>.png），一般人打開馬上跳到 /?o=<編號>。
// 為什麼不直接分享 /?o=：首頁是靜態檔，預覽永遠是首頁那張圖，看不出分享的是什麼好康（2026-11-17 誘因不夠）。
// 只有點分享連結才會跑到這裡，不會吃掉一般瀏覽的 Functions 額度。
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const md = d => d ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : '';

import { isScript, tooFast, deny } from '../../worker/gate.mjs';
import { whoOf } from '../../worker/api.mjs';

export async function onRequest({request, env, params}) {
  // 編號是連號，擋掉用程式一個一個抓的；LINE、FB 這些抓預覽的不受影響
  try {
    if (request.headers.get('User-Agent') && isScript(request)) return deny(403, '這頁給人看的，不給程式抓');
    if (tooFast('o' + await whoOf(request), 40)) return deny(429, '開得太快了，等一分鐘再試');
  } catch {}
  const url = new URL(request.url);
  const site = url.origin + '/';
  const id = String(params.id || '').replace(/\D/g, '');
  let o = null, img = `${site}og.png`;
  try {
    const r = await env.ASSETS.fetch(new URL('/offers.json', url));
    o = ((await r.json()).offers || []).find(x => String(x.id) === id && x.id < 9000000) || null;
    if (o && (await env.ASSETS.fetch(new URL(`/og/${id}.png`, url))).ok) img = `${site}og/${id}.png`;
  } catch {}
  const go = o ? `${site}?o=${id}` : site;
  const title = o ? `${o.brand_name}：${o.title}｜好康地圖` : '好康地圖－全台優惠整理';
  const when = o ? (o.ends_at ? `${md(o.ends_at)} 結束` : '現在就能用') : '';
  const where = o ? ((o.regions || []).includes('全台') || !(o.regions || []).length ? '全台' : o.regions.slice(0, 3).join('、')) : '';
  // 說明太長就在標點切，不要切在數字中間（「美式咖啡雙杯組11。」）
  const cut = s => { s = String(s || '').trim(); if (s.length <= 60) return s.replace(/[。，、；\s]*$/, '') + '。';
    const k = Math.max(...['。', '，', '；', '、'].map(c => s.lastIndexOf(c, 60)));
    return (k > 20 ? s.slice(0, k) : s.slice(0, 58)) + '…'; };
  const desc = o ? `${when}・${where}。${o.detail ? cut(o.detail) : ''}好康地圖每天整理全台限時優惠。`
    : '這個優惠已經結束了，看看今天其他的好康。';
  const page = `<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,follow">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="好康地圖">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url.origin + url.pathname)}"><meta property="og:image" content="${esc(img)}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:locale" content="zh_TW">
<meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="${esc(go)}">
<meta http-equiv="refresh" content="0;url=${esc(go)}"><script>location.replace(${JSON.stringify(go)})</script>
</head><body><p><a href="${esc(go)}">${esc(title)}</a></p></body></html>`;
  return new Response(page, {headers: {'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300'}});
}
