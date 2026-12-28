// 資料檔的門口（護城河 L2，2026-12-28）。offers.json、stores.json 本來是靜態檔，python-requests 一行就整包抓走；
// Cloudflare 的 Bot Fight Mode、限速規則要有自己的網域才有，pages.dev 用不了，所以在程式裡擋。
//   1. 程式抓的（User-Agent 是 python、scrapy、curl、AI 訓練爬蟲…，或沒有 User-Agent）：403
//   2. 不是從好康地圖網頁裡讀的：403。瀏覽器會自己帶 Sec-Fetch-Site: same-origin；舊瀏覽器沒有的看 Referer
//   3. 讀太快、一天讀太多次：429（同一個 Worker 裡每分鐘算在記憶體，一天的記在 data_reads）
//   4. 放行的那份在假優惠裡加一個券號「月日＋代號」：被整包抄走時，看得出是哪天、哪一次讀走的
// 擋不了開真的瀏覽器慢慢抄的人，那種靠蜜罐浮水印認出來。這裡出錯一律放行，不能讓網站看不到優惠。
import { logBot, whoOf, todayTW } from './api.mjs';

const SCRIPT_UA = /python|scrapy|curl|wget|httpx|aiohttp|go-http-client|okhttp|java\/|libwww|axios|node-fetch|undici|^node|headless|phantomjs|selenium|playwright|puppeteer|colly|httrack|guzzle|postman|insomnia|powershell|gptbot|ccbot|claudebot|bytespider|amazonbot|meta-externalagent|ahrefsbot|semrushbot|mj12bot|dotbot/i;
export const PER_MIN = 20, PER_DAY = 300;

export const isScript = req => { const ua = req.headers.get('User-Agent') || ''; return !ua || SCRIPT_UA.test(ua); };

/* 擋下的原因；空字串＝放行 */
export function whyBlocked(req) {
  if (isScript(req)) return 'script';
  const site = req.headers.get('Sec-Fetch-Site');
  if (site) return site === 'same-origin' ? '' : site === 'none' ? 'direct' : 'offsite';
  try { return new URL(req.headers.get('Referer')).origin === new URL(req.url).origin ? '' : 'offsite'; } catch { return 'offsite'; }
}

const SEEN = new Map();
export function tooFast(key, max = PER_MIN, now = Date.now()) {
  if (SEEN.size > 5000) SEEN.clear();
  const k = key + ':' + Math.floor(now / 60e3), n = (SEEN.get(k) || 0) + 1;
  SEEN.set(k, n);
  return n > max;
}

export const deny = (status, error) => new Response(JSON.stringify({error}), {status,
  headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}});

async function readsToday(db, who) {
  const r = await db.prepare('insert into data_reads(day, who, n) values (?, ?, 1) on conflict(day, who) do update set n = n + 1 returning n').bind(todayTW(), who).first();
  if (Math.random() < 0.02) await db.prepare('delete from data_reads where day < ?').bind(new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)).run();
  return r ? r.n : 0;
}

/* 假優惠（id >= 9000000）第一筆的說明最前面加券號。用字串改，不用整包解析 */
export function stamp(text, code) {
  const m = /"id":9\d{6},/.exec(text);
  const i = m ? text.indexOf('"detail":"', m.index) : -1;
  return i < 0 ? text : text.slice(0, i + 10) + `券號 ${code}。` + text.slice(i + 10);
}

export async function dataFile({request, env, waitUntil}) {
  const log = note => { const p = logBot(env.DB, request, note, env, {waitUntil}); if (waitUntil) waitUntil(p); return p; };
  let who = '';
  try {
    const why = whyBlocked(request);
    who = await whoOf(request);
    if (why) {
      if (!tooFast('log' + who, 3)) await log(why);
      return deny(403, '這份資料只給好康地圖的網頁用。想合作請寫信到 dayscount.tw@gmail.com');
    }
    const name = new URL(request.url).pathname;
    if (tooFast(name + who)) { if (!tooFast('log' + who, 3)) await log('too-fast'); return deny(429, '讀得太快了，等一分鐘再試'); }
  } catch {}
  const [res, n] = await Promise.all([env.ASSETS.fetch(request), who && env.DB ? readsToday(env.DB, who).catch(() => 0) : 0]);
  if (n > PER_DAY) { if (n % 50 === 1) await log('too-many'); return deny(429, '今天讀太多次了，明天再試'); }
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'private, no-cache');
  headers.set('X-Robots-Tag', 'noindex');
  if (res.status !== 200 || !who || !request.url.includes('offers.json')) return new Response(res.body, {status: res.status, headers});
  headers.delete('Content-Length'); headers.delete('Content-Encoding');
  return new Response(stamp(await res.text(), todayTW().slice(5).replace('-', '') + who.toUpperCase()), {status: 200, headers});
}
