/* tw-deals 的後端：Cloudflare Pages Functions（functions/api/[[path]].js 轉進來）＋ D1。

   登入、收藏、投稿、審核走這裡。優惠清單是每小時匯出的靜態檔 offers.json，不查這裡的資料庫（只過門口檢查 gate.mjs），
   所以就算這裡一天 10 萬次的免費額度用完，大家還是看得到優惠。

   權限全部在這裡檢查（D1 沒有 Supabase 的 RLS）：
   - 收藏：只能讀寫自己的
   - 投稿：一律待審核、記到自己名下、來源等級 4、每人每天（台灣時間）最多 10 筆
   - 審核：只有 admins 表裡的 Gmail
   - 會改東西的請求（POST）要是從自己網站發的（看 Origin），防別的網站借用登入狀態

   錯誤一律回 {error: '中文訊息'}，前端直接顯示。 */

import { whyBlocked, tooFast } from './gate.mjs';
export const KINDS = ['超商', '量販超市', '手搖飲', '咖啡', '速食', '早餐早午餐', '火鍋燒肉', '日式', '吃到飽', '甜點麵包', '其他餐廳', '特賣會', '贈品小樣', '百貨專櫃', '美妝藥妝', '親子', '外送', '交通旅遊', '其他'];
export const DEAL_TYPES = ['discount', 'spend_gift', 'bogo', 'gift', 'card_cashback', 'points', 'other'];
export const MEAL_SLOTS = ['breakfast', 'lunch', 'afternoon', 'dinner', 'late'];   // 跟 crawler/extract.py 的 MEAL_SLOTS 同一份
export const DAILY_SUBMIT_LIMIT = 10;
export const CODE_CHANNELS = ['現場', 'App', '網路訂餐', '外送'];
/* 折扣碼：欄位檢查。品牌 1～30 字、代碼 2～40 個不含空白的字、說明 2～80 字、到期日不能是過去、來源要是網址 */
export function cleanCode(b, today) {
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const brand = s(b.brand, 30), code = s(b.code, 40).replace(/\s+/g, ''), what = s(b.what, 80);
  const channel = CODE_CHANNELS.includes(b.channel) ? b.channel : '';
  const kind = b.kind === 'referral' ? 'referral' : 'public';
  const ends = s(b.ends_at, 10) || null, src = s(b.source_url, 300), owner = kind === 'referral' ? s(b.owner, 30) : '';
  if (!brand) throw new HttpError(400, '店名要填');
  if (code.length < 2) throw new HttpError(400, '代碼要填');
  if (what.length < 2) throw new HttpError(400, '寫一下這個代碼可以拿到什麼');
  if (ends && (!/^\d{4}-\d{2}-\d{2}$/.test(ends) || ends < today)) throw new HttpError(400, '到期日不對，或已經過期了');
  if (src && !/^https?:\/\//i.test(src)) throw new HttpError(400, '資料來源要是網址（http 開頭）');
  return {brand, code, what, channel, ends_at: ends, source_url: src, kind, owner};
}
const CODE_COLS = 'id, brand, code, what, channel, ends_at, source_url, up, down, created_at, kind, last_up, last_down, owner';
// 蜜罐浮水印（護城河 L4，2026-12-22）：捏造的假代碼，混進公開 /api/codes。真人看不到（網頁濾掉 id >= 9000000），
// 爬蟲整包抄走就留記號。要跟 data/canary.json 的 codes 一致；店名是查無此店的生造詞，獨一無二好搜尋。
const CANARY_CODES = [
  {id: 9000001, brand: '沐野山丘咖啡', code: 'MUYE18', what: '鮮奶拿鐵第二杯 18 元', channel: '', ends_at: null, source_url: '', up: 0, down: 0, created_at: '2026-12-22T00:00:00Z', kind: 'public', last_up: null, last_down: null, owner: ''},
  {id: 9000002, brand: '晚川炸雞', code: 'WANCHUAN1', what: '深夜雞盒買一送一', channel: '', ends_at: null, source_url: '', up: 0, down: 0, created_at: '2026-12-22T00:00:00Z', kind: 'public', last_up: null, last_down: null, owner: ''},
];
export const CODE_DAILY_CAP = 200;   // 不是限制人，是防程式灌：一般人一天分享不到這麼多
export const TIP_DAILY_CAP = 20;     // 一天最多留幾則情報（防灌）；信任名單不受限
// 推播位址只收瀏覽器廠商的伺服器（跟 crawler/push.py 的 PUSH_HOSTS 同一份）：不然有人可以塞別的網址，叫我們去打
const PUSH_HOSTS = ['fcm.googleapis.com', 'jmt17.google.com', '.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];
export function pushEndpoint(v) {
  if (typeof v !== 'string' || v.length > 1000) return null;
  let u; try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  return PUSH_HOSTS.some(h => h[0] === '.' ? u.hostname.endsWith(h) : u.hostname === h) ? u.href : null;
}
const TIP_MAX = 300;                 // 一則情報最多幾個字
const SESSION_DAYS = 30;
const COOKIE = 'tw_session';
const GOOGLE_ISS = ['accounts.google.com', 'https://accounts.google.com'];
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers}});

/* 台灣的今天（YYYY-MM-DD）跟今天 00:00 的 UTC 時間 */
export function todayTW(now = Date.now()) {
  return new Date(now + 8 * 3600e3).toISOString().slice(0, 10);
}
const twMidnightUTC = (now = Date.now()) => new Date(Date.parse(todayTW(now) + 'T00:00:00Z') - 8 * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');

/* ---- Google 登入：驗證 Google 給的 ID token（JWT，RS256） ---- */
const b64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const b64urlJson = s => JSON.parse(new TextDecoder().decode(b64url(s)));
let JWKS_CACHE = {keys: null, at: 0};
export function resetJwksCache() { JWKS_CACHE = {keys: null, at: 0}; }
async function googleKeys(fetchImpl) {
  if (JWKS_CACHE.keys && Date.now() - JWKS_CACHE.at < 3600e3) return JWKS_CACHE.keys;
  const res = await fetchImpl(JWKS_URL);
  if (!res.ok) throw new HttpError(502, '連不上 Google，等一下再試');
  JWKS_CACHE = {keys: (await res.json()).keys || [], at: Date.now()};
  return JWKS_CACHE.keys;
}
export async function verifyGoogleToken(token, clientId, {fetchImpl = fetch, now = Date.now()} = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new HttpError(400, '登入資料不對，再登入一次');
  let header, payload;
  try { header = b64urlJson(parts[0]); payload = b64urlJson(parts[1]); } catch { throw new HttpError(400, '登入資料不對，再登入一次'); }
  if (header.alg !== 'RS256') throw new HttpError(401, '登入資料不對，再登入一次');
  const jwk = (await googleKeys(fetchImpl)).find(k => k.kid === header.kid);
  if (!jwk) throw new HttpError(401, '登入資料過期了，再登入一次');
  const key = await crypto.subtle.importKey('jwk', jwk, {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new HttpError(401, '登入資料不對，再登入一次');
  if (!GOOGLE_ISS.includes(payload.iss)) throw new HttpError(401, '登入資料不對，再登入一次');
  if (!clientId || payload.aud !== clientId) throw new HttpError(401, '登入資料不是給這個網站的');
  if (!payload.exp || payload.exp * 1000 < now) throw new HttpError(401, '登入資料過期了，再登入一次');
  if (!payload.sub || !payload.email || payload.email_verified !== true) throw new HttpError(401, '這個 Google 帳號的 Email 還沒驗證，沒辦法登入');
  return payload;
}

/* ---- 登入狀態（cookie 裡放隨機 token，資料庫只存它的 SHA-256） ---- */
async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const CHANGES_DAYS = 3;
// 說明放後端：網頁原始碼誰都看得到，不要讓人知道有陷阱連結
const BOT_WHY = {script: '用程式抓', offsite: '從別的網站讀', direct: '直接開資料檔', honeypot: '踩到陷阱連結', 'too-fast': '讀太快', 'too-many': '一天讀太多次'};
// 反爬蟲蜜罐（護城河 A2，2026-12-22）：這些 /api/ 路徑在網頁上只有一個人眼看不到的隱藏連結指過去（template.html .trap），
// 正常使用者不會碰；robots.txt 也擋了 /api/。所以任何打到這裡的，幾乎都是忽略 robots、照抓所有連結的爬蟲 → 記下來。
const HONEYPOTS = new Set(['offers-all', 'offers-full', 'export', 'all', 'database', 'coupons-all']);
// 記一筆可疑請求（A1）。不存原始 IP：固定鹽的雜湊，同 IP 會對到同一個 hash、但反推不回來。寫失敗不能影響回應。
export async function logBot(db, req, note, env, deps) {
  try {
    const ip = (req.headers.get('CF-Connecting-IP') || req.headers.get('X-Forwarded-For') || 'unknown').split(',')[0].trim();
    const iph = (await sha256(ip + '|tw-deals-honeypot')).slice(0, 16);
    const ua = (req.headers.get('User-Agent') || '').slice(0, 200);
    await db.prepare('insert into bot_hits(ip_hash, ua, path, note) values (?, ?, ?, ?)').bind(iph, ua, new URL(req.url).pathname.slice(0, 120), note).run();
    if (Math.random() < 0.05) await db.prepare("delete from bot_hits where created_at < ?").bind(new Date(Date.now() - 30 * 864e5).toISOString().replace(/\.\d+Z$/, 'Z')).run();
    await maybeAlert(db, env || {}, deps || {});
  } catch {}
}
// 有人爬就發通知（護城河 A1）：發到你在 Cloudflare 設的 BOT_ALERT_WEBHOOK（Discord／Slack／Telegram 都吃，見 防爬設定.md）。
// 10 分鐘最多一則，避免被灌爆；只報數量、不含原始 IP 或任何個資。沒設 webhook 就只記錄、不發。
const ALERT_GAP_MS = 10 * 60 * 1000;
async function maybeAlert(db, env, deps) {
  const hook = env.BOT_ALERT_WEBHOOK;
  const now = Date.now();
  const last = Number((await db.prepare("select value from meta where key = 'bot_alert_at'").first() || {}).value || 0);
  if (now - last < ALERT_GAP_MS) return;                                   // 還在冷卻時間內：這次不發（但上面已經記下來了）
  await db.prepare("insert into meta(key, value) values ('bot_alert_at', ?) on conflict(key) do update set value = excluded.value").bind(String(now)).run();
  if (!hook) return;
  const sinceIso = new Date(last || now - 864e5).toISOString().replace(/\.\d+Z$/, 'Z');
  const a = await db.prepare('select count(*) as n, count(distinct ip_hash) as ips from bot_hits where created_at > ?').bind(sinceIso).first();
  const mins = Math.max(1, Math.round((now - (last || now - 864e5)) / 60000));
  const msg = `好康地圖｜偵測到疑似爬蟲：近 ${mins} 分鐘 ${a.n} 次、${a.ips} 個來源。到「管理優惠 → 點閱人數」最下面看。`;
  const fetchImpl = deps.fetch || fetch;
  const send = fetchImpl(hook, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({content: msg, text: msg})}).catch(() => {});       // content＝Discord、text＝Slack；Telegram 用 ?text= 的話見說明
  if (deps.waitUntil) deps.waitUntil(send); else await send;
}
const cookieOf = req => {
  const m = (req.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([A-Za-z0-9_-]+)'));
  return m ? m[1] : null;
};
const setCookie = (token, maxAge) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

async function currentUser(req, db) {
  const token = cookieOf(req);
  if (!token) return null;
  const row = await db.prepare(
    `select u.id, u.email, u.name, u.picture from sessions s join users u on u.id = s.user_id
      where s.token_hash = ? and s.expires_at > ?`).bind(await sha256(token), new Date().toISOString()).first();
  return row || null;
}
async function isAdmin(db, user) {
  if (!user) return false;
  return !!(await db.prepare('select 1 as ok from admins where lower(email) = lower(?)').bind(user.email).first());
}
async function me(db, user) {
  if (!user) return {user: null, admin: false, favorites: []};
  const favs = await db.prepare('select offer_id from favorites where user_id = ?').bind(user.id).all();
  return {
    user: {email: user.email, name: user.name || '', picture: user.picture || ''},
    admin: await isAdmin(db, user),
    favorites: favs.results.map(r => r.offer_id),
  };
}

/* ---- 投稿：檢查欄位，回傳要寫進資料庫的值 ---- */
const str = (v, max) => (v == null ? '' : String(v)).trim().slice(0, max);
export function cleanSubmission(b, today) {
  const o = {
    brand_name: str(b.brand_name, 40), category: str(b.category, 10), title: str(b.title, 80),
    deal_type: str(b.deal_type, 20) || 'discount', detail: str(b.detail, 400),
    starts_at: str(b.starts_at, 10) || null, ends_at: str(b.ends_at, 10) || null,
    time_from: str(b.time_from, 5) || null, time_to: str(b.time_to, 5) || null,
    payment_req: str(b.payment_req, 60), membership: str(b.membership, 40),
    source_url: str(b.source_url, 500) || null,
    venue_name: str(b.venue_name, 120) || null,   // 單一地點的（特賣會、展覽、單店）：場地名稱＋地址。經緯度由匯出時查 OpenStreetMap 補
  };
  const regions = Array.isArray(b.regions) ? b.regions.map(r => str(r, 10)).filter(Boolean).slice(0, 25) : [];
  const slots = Array.isArray(b.meal_slots) ? b.meal_slots.filter(s => MEAL_SLOTS.includes(s)) : [];
  const date = /^\d{4}-\d{2}-\d{2}$/, time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!o.brand_name) throw new HttpError(400, '店名要填');
  if (!o.title) throw new HttpError(400, '優惠是什麼要填');
  if (!KINDS.includes(o.category)) throw new HttpError(400, '類型要從清單裡選');
  if (!DEAL_TYPES.includes(o.deal_type)) throw new HttpError(400, '優惠方式要從清單裡選');
  if (o.category === '特賣會' && !o.venue_name) throw new HttpError(400, '特賣會要寫地點（場地名稱或地址），大家才找得到');
  if ((o.starts_at && !date.test(o.starts_at)) || (o.ends_at && !date.test(o.ends_at))) throw new HttpError(400, '日期格式不對');
  if (o.starts_at && o.ends_at && o.starts_at > o.ends_at) throw new HttpError(400, '結束那天比開始那天還早，再看一下日期');
  if (o.ends_at && o.ends_at < today) throw new HttpError(400, '這個優惠已經結束了');
  if (!!o.time_from !== !!o.time_to) throw new HttpError(400, '幾點能用要填開始跟結束，或兩個都不填');
  if ((o.time_from && !time.test(o.time_from)) || (o.time_to && !time.test(o.time_to))) throw new HttpError(400, '時間格式不對');
  if (o.source_url && !/^https?:\/\/\S+\.\S+$/i.test(o.source_url)) throw new HttpError(400, '網址要是 https:// 開頭的完整網址');
  return {...o, regions: JSON.stringify(regions.length && !regions.includes('全台') ? regions : ['全台']), meal_slots: JSON.stringify(slots), lat: null, lng: null};
}

/* 資料庫的一列 → 前端的格式（跟 offers.json 一樣，前端用同一個 fromRow） */
export function rowOut(r) {
  const arr = s => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  return {
    id: r.id, brand_name: r.brand_name, category: r.category, title: r.title, detail: r.detail, deal_type: r.deal_type,
    payment_req: r.payment_req, membership: r.membership, starts_at: r.starts_at, ends_at: r.ends_at,
    regions: arr(r.regions), venue_name: r.venue_name, lat: r.lat, lng: r.lng, source_url: r.source_url,
    source_tier: r.source_tier, meal_slots: arr(r.meal_slots), time_from: r.time_from, time_to: r.time_to,
    submitted_by: r.submitted_by ? true : null, created_at: r.created_at,
    status: r.status, reviewed_at: r.reviewed_at,
  };
}

/* 審核頁看得到的狀態。approved 只列還沒過期的；rejected 列最近審過的 */
const REVIEW_QUERY = {
  pending: "select * from offers where status = 'pending' order by created_at, id limit 500",
  approved: `select o.*, (a.offer_id is not null) as auto_crawl from offers o left join auto_published a on a.offer_id = o.id
      where o.status = 'approved' and (o.ends_at is null or o.ends_at >= ?) order by coalesce(o.ends_at, '9999-12-31'), o.id limit 500`,
  rejected: "select * from offers where status = 'rejected' order by reviewed_at desc, id desc limit 200",
};
/* 點閱統計記得到的按鈕（網頁 TRACK_MAP 對應到這些名字）。不在清單上的直接丟掉，免得被塞爆 */
export const TRACK_BUTTONS = new Set(['detail', 'fav', 'share', 'share_site', 'vote_up', 'vote_down', 'fix', 'propose', 'report',
  'submit', 'login', 'map', 'near', 'nav', 'source', 'coffee', 'install', 'filter_cat', 'filter_slot', 'filter_when', 'county',
  'fav_only', 'sort', 'search', 'related', 'soon', 'newbar', 'totop', 'clear_filters', 'works_only', 'pick', 'pick_fav', 'pick_near', 'feed', 'coffee_go', 'coffee_seen', 'coffee_nudge', 'promo_bday', 'promo_brand', 'promo_seen', 'feedback', 'tab_home', 'tab_map', 'tab_fav', 'tab_me', 'filter_sheet', 'tab_pick', 'rail_last', 'rail_hot', 'support_x', 'more', 'filter_price', 'guide', 'rail_now', 'rail_week', 'code_copy', 'code_submit', 'code_open', 'rail_sale', 'rail_gift', 'qa_submit', 'qa_code', 'qa_coffee', 'coffee_card_seen', 'brand_open', 'brand_share', 'map_list', 'map_locate', 'pick_sheet', 'rail_slot', 'rail_aff', 'rail_works', 'pick_inline', 'end_next', 'rail_counter', 'rail_kids',
  'push_tap', 'push_ok', 'push_denied', 'push_unsup', 'push_inapp', 'push_slow', 'push_err_abort', 'push_err_perm', 'push_err_state', 'push_err_api', 'push_err_other']);
const STATS_KEEP_DAYS = 180;
/* 網頁送來的 {t: ['o:12', 'btn:share', ...]} → 每個 +1 的 upsert（最多 40 個） */
function trackStmts(db, t) {
  if (!Array.isArray(t)) return [];
  const keys = [...new Set(t.map(String))].filter(k => /^o:\d{1,9}$/.test(k) || (k.startsWith('btn:') && TRACK_BUTTONS.has(k.slice(4)))).slice(0, 40);
  const day = todayTW();
  return keys.map(k => db.prepare('insert into stats(day, key, n) values (?, ?, 1) on conflict(day, key) do update set n = n + 1').bind(day, k));
}
async function crawlAuto(db) {
  const r = await db.prepare("select value from meta where key = 'crawl_auto'").first();
  return !!r && r.value === '1';
}
const ISO_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/* ---- 網友提議、信任名單 ----
   每個人都能提議「改內容」或「下架」，一定要寫理由跟資料來源，管理員審。
   管理員可以打開「信任名單」：被採用過 N 次（投稿上架＋提議被採用）的人，之後的投稿、提議自動通過，
   審核頁「網友提議」分頁看得到自動通過的紀錄，可以復原。也可以把特定的人設成一律通過／一律要審。 */
export const PROPOSAL_DAILY_LIMIT = 20;
const EDIT_FIELDS = ['brand_name', 'category', 'title', 'detail', 'deal_type', 'payment_req', 'membership', 'starts_at', 'ends_at',
  'regions', 'meal_slots', 'time_from', 'time_to', 'source_url', 'venue_name', 'lat', 'lng'];
async function trustSettings(db) {
  const r = await db.prepare("select key, value from meta where key in ('trust_auto', 'trust_threshold')").all();
  const m = Object.fromEntries(r.results.map(x => [x.key, x.value]));
  return {auto: m.trust_auto === '1', threshold: Math.max(1, Number(m.trust_threshold) || 3)};
}
async function approvedCount(db, userId) {
  const r = await db.prepare(`select
      (select count(*) from proposals where user_id = ? and status = 'approved' and auto = 0) +
      (select count(*) from offers where submitted_by = ? and status in ('approved', 'expired')) as n`).bind(userId, userId).first();
  return r.n || 0;
}
async function isTrusted(db, user) {
  const o = await db.prepare('select mode from trust where user_id = ?').bind(user.id).first();
  if (o) return o.mode === 'always';
  const t = await trustSettings(db);
  return t.auto && (await approvedCount(db, user.id)) >= t.threshold;
}
const nowIso = () => new Date().toISOString();
/* 套用一筆提議，回傳原本的值（復原用） */
async function applyProposal(db, kind, offerId, payload) {
  const cur = await db.prepare('select * from offers where id = ?').bind(offerId).first();
  if (!cur) throw new HttpError(404, '這個優惠不存在');
  if (kind === 'remove') {
    await db.prepare("update offers set status = 'rejected', reviewed_at = ? where id = ?").bind(nowIso(), offerId).run();
    return {status: cur.status};
  }
  const before = Object.fromEntries(EDIT_FIELDS.map(k => [k, cur[k]]));
  await db.prepare(`update offers set ${EDIT_FIELDS.map(k => k + ' = ?').join(', ')}, reviewed_at = ? where id = ?`)
    .bind(...EDIT_FIELDS.map(k => k in payload ? payload[k] ?? null : cur[k]), nowIso(), offerId).run();   // 舊的提議沒有的欄位（例如地點）照原本的
  return before;
}
async function undoProposal(db, pr) {
  const before = JSON.parse(pr.before || '{}');
  if (pr.kind === 'remove') {
    await db.prepare('update offers set status = ?, reviewed_at = ? where id = ?').bind(before.status || 'approved', nowIso(), pr.offer_id).run();
  } else {
    await db.prepare(`update offers set ${EDIT_FIELDS.map(k => k + ' = ?').join(', ')}, reviewed_at = ? where id = ?`)
      .bind(...EDIT_FIELDS.map(k => before[k] ?? null), nowIso(), pr.offer_id).run();
  }
}
function proposalOut(pr, offer, who) {
  const arr = s => { try { return JSON.parse(s || 'null'); } catch { return null; } };
  return {id: pr.id, offer_id: pr.offer_id, kind: pr.kind, payload: arr(pr.payload), reason: pr.reason, source: pr.source,
    status: pr.status, auto: !!pr.auto, created_at: pr.created_at, reviewed_at: pr.reviewed_at,
    offer: offer ? rowOut(offer) : null, by: who || null};
}

/* ---- 不用登入就能寫的（還能用嗎、折扣碼還能用嗎、意見回饋、ping）：防程式灌（OWASP A04） ----
   不記 IP：用「IP＋日期」的雜湊前 6 碼當「誰」（約 1600 萬格，一格平均 250 個 IP，反推不回某一個人），隔天就換、兩天後刪。
   - 還能用嗎：同一個「誰」同一天同一筆只算一次；收回只能收回今天自己按的；一天最多 VOTE_DAILY_CAP 次
   - 意見回饋（沒登入）：一天最多 FEEDBACK_ANON_CAP 則
   - ping／track：同一個 Worker 裡每分鐘最多 PING_PER_MIN 次（盡力而為，不多花資料庫寫入） */
export const VOTE_DAILY_CAP = 60, FEEDBACK_ANON_CAP = 5, PING_PER_MIN = 10;
export async function whoOf(req) {
  const ip = req.headers.get('CF-Connecting-IP') || req.headers.get('X-Forwarded-For') || 'unknown';
  return (await sha256(ip.split(',')[0].trim() + '|' + todayTW() + '|tw-deals')).slice(0, 6);
}
const PING_SEEN = new Map();
function pingAllowed(who, now = Date.now()) {
  const min = Math.floor(now / 60e3);
  if (PING_SEEN.size > 5000) PING_SEEN.clear();
  const k = who + ':' + min, n = (PING_SEEN.get(k) || 0) + 1;
  PING_SEEN.set(k, n);
  return n <= PING_PER_MIN;
}
export function resetPingLimiter() { PING_SEEN.clear(); }
/* 記一次「誰按了什麼」；回傳 'new'（第一次）、'dup'（今天按過了）、'cap'（今天按太多了）、'gone'（要收回但今天沒按過） */
async function voteLog(db, who, target, v, undo) {
  const day = todayTW();
  if (undo) {
    const r = await db.prepare('delete from vote_log where day = ? and who = ? and target = ? and v = ?').bind(day, who, target, v).run();
    return r.meta && r.meta.changes ? 'new' : 'gone';
  }
  const c = await db.prepare('select count(*) as n from vote_log where day = ? and who = ?').bind(day, who).first();
  if (c && c.n >= VOTE_DAILY_CAP) return 'cap';
  const r = await db.prepare('insert or ignore into vote_log(day, who, target, v) values (?, ?, ?, ?)').bind(day, who, target, v).run();
  return r.meta && r.meta.changes ? 'new' : 'dup';
}

/* ---- 路由 ---- */
async function readBody(req) {
  try { return await req.json(); } catch { throw new HttpError(400, '送來的資料格式不對'); }
}
export async function handle(req, env, deps = {}) {
  const fetchImpl = deps.fetch || fetch;
  const db = env.DB;
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  try {
    if (!db) throw new HttpError(503, '資料庫還沒準備好');

    // 蜜罐：誤觸就記一筆、回 404（裝成壞掉的連結，不讓爬蟲發現這是陷阱）
    if (HONEYPOTS.has(path)) { await logBot(db, req, 'honeypot:' + path, env, deps); return json({error: '找不到這個資源'}, 404); }

    // 不是從好康地圖網頁裡讀的公開清單（折扣碼、改過的優惠、情報、熱度）：擋掉並記一筆（worker/gate.mjs）
    const why = req.method === 'GET' && ['changes', 'codes', 'tips', 'pulse'].includes(path) ? whyBlocked(req) : '';
    if (why) {
      if (!tooFast('log' + await whoOf(req), 3)) await logBot(db, req, why, env, deps);
      return json({error: '這份資料只給好康地圖的網頁用'}, 403);
    }

    /* 匯出 offers.json 之後才上架、改過、下架的優惠。網頁讀完 offers.json 會來問一次，所以按了上架馬上就看得到，
       不用等下一次匯出（每小時）。不用登入；同一個 since 一分鐘內的請求由 Cloudflare 快取回答，不會每次都查資料庫。 */
    if (path === 'changes' && req.method === 'GET') {
      let since = url.searchParams.get('since') || '';
      if (!ISO_MS.test(since)) throw new HttpError(400, '時間格式不對');
      // 最多回頭看 3 天（offers.json 至少每天匯出一次）。不限的話填 2000 年就能把整個資料庫一批批拉走
      const floor = new Date(Date.now() - CHANGES_DAYS * 864e5).toISOString();
      if (since < floor) since = floor;
      const cache = deps.cache !== undefined ? deps.cache : (globalThis.caches && caches.default);
      const key = new Request(url.toString(), {method: 'GET'});
      if (cache) { const hit = await cache.match(key); if (hit) return hit; }
      const r = await db.prepare('select * from offers where reviewed_at > ? order by reviewed_at limit 500').bind(since).all();
      // 沒上架的（不要的、待審、過期）只回編號跟狀態，網頁拿來把它從清單拿掉就好；被拿掉的投稿內容不公開（OWASP A01）
      const items = r.results.map(x => x.status === 'approved' ? rowOut(x) : {id: x.id, status: x.status, reviewed_at: x.reviewed_at});
      const res = json({items}, 200, {'Cache-Control': 'public, max-age=60'});
      if (cache) await cache.put(key, res.clone());
      return res;
    }

    /* 網站熱度（不用登入，一分鐘快取）：目前約幾人在看、今天幾人來過、每筆優惠幾人收藏、最近動態。
       收藏只顯示「有人收藏了」，不顯示是誰。 */
    if (path === 'pulse' && req.method === 'GET') {
      const cache = deps.cache !== undefined ? deps.cache : (globalThis.caches && caches.default);
      const key = new Request(url.origin + '/api/pulse', {method: 'GET'});
      if (cache) { const hit = await cache.match(key); if (hit) return hit; }
      const b = Math.floor(Date.now() / 300e3);
      const since = new Date(Date.parse(todayTW()) - 6 * 864e5).toISOString().slice(0, 10);
      const [pres, day, favs, rf, ra, vs, rv, tot, hot, tp] = await db.batch([
        db.prepare('select bucket, n from presence where bucket >= ?').bind(b - 1),
        db.prepare('select visits from daily_visits where day = ?').bind(todayTW()),
        db.prepare("select f.offer_id as id, count(*) as n from favorites f join offers o on o.id = f.offer_id where o.status = 'approved' group by f.offer_id"),
        db.prepare("select f.created_at as t, o.id, o.title, o.brand_name from favorites f join offers o on o.id = f.offer_id where o.status = 'approved' order by f.created_at desc limit 6"),
        db.prepare("select reviewed_at as t, id, title, brand_name from offers where status = 'approved' and reviewed_at is not null and (ends_at is null or ends_at >= ?) order by reviewed_at desc limit 6").bind(todayTW()),
        db.prepare("select v.offer_id as id, v.up, v.down from votes v join offers o on o.id = v.offer_id where o.status = 'approved' and (v.up > 0 or v.down > 0)"),
        db.prepare("select v.last_up as t, o.id, o.title, o.brand_name from votes v join offers o on o.id = v.offer_id where o.status = 'approved' and v.last_up is not null order by v.last_up desc limit 4"),
        // 好康地圖到現在：累計整理過幾個優惠、幾位會員、來過幾人次、收藏、回報還能用嗎（跟熱度一起快取 60 秒）
        db.prepare(`select (select count(*) from offers where status in ('approved', 'expired')) as offers,
            (select count(*) from users) as users, (select coalesce(sum(visits), 0) from daily_visits) as visits,
            (select count(*) from favorites) as favs, (select coalesce(sum(up + down), 0) from votes) as reports`),
        // 跑馬燈：最近 7 天點開最多的（還在上架、沒過期的）
        db.prepare(`select o.id, o.title, o.brand_name, sum(s.n) as n from stats s join offers o on o.id = cast(substr(s.key, 3) as integer)
            where s.key like 'o:%' and s.day >= ? and o.status = 'approved' and (o.ends_at is null or o.ends_at >= ?)
            group by o.id order by n desc limit 5`).bind(since, todayTW()),
        // 每個優惠有幾則公開情報（社群 B1）：卡片上顯示「💬 N」
        db.prepare("select t.offer_id as id, count(*) as n from tips t join offers o on o.id = t.offer_id where t.status = 'approved' and o.status = 'approved' group by t.offer_id"),
      ]);
      const n = Object.fromEntries(pres.results.map(r => [r.bucket, r.n]));
      // 這一格才剛開始的話人數還沒到齊，跟上一格取大的
      const online = Math.max(n[b] || 0, n[b - 1] || 0);
      const norm = t => String(t || '').replace(' ', 'T').replace(/(\d{2}:\d{2}:\d{2})Z$/, '$1.000Z');
      const recent = [...rf.results.map(r => ({...r, kind: 'fav'})), ...ra.results.map(r => ({...r, kind: 'new'})), ...rv.results.map(r => ({...r, kind: 'works'}))]
        .map(r => ({kind: r.kind, t: norm(r.t), id: r.id, title: r.title, brand: r.brand_name}))
        .sort((x, y) => (x.t < y.t ? 1 : -1)).slice(0, 8);
      const res = json({online, today: day.results[0] ? day.results[0].visits : 0,
        favs: Object.fromEntries(favs.results.map(r => [r.id, r.n])), votes: Object.fromEntries(vs.results.map(r => [r.id, [r.up, r.down]])),
        tips: Object.fromEntries(tp.results.map(r => [r.id, r.n])), recent,
        hot: hot.results.map(r => ({id: r.id, title: r.title, brand: r.brand_name, n: r.n})),
        totals: tot.results[0] || {}}, 200, {'Cache-Control': 'public, max-age=60'});
      if (cache) await cache.put(key, res.clone());
      return res;
    }

    if (req.method === 'POST') {
      const origin = req.headers.get('Origin');
      if (origin && origin !== url.origin) throw new HttpError(403, '不是從這個網站送出的，擋下來了');
    }
    const user = await currentUser(req, db);
    const needUser = () => { if (!user) throw new HttpError(401, '要先登入'); };
    const needAdmin = async () => { needUser(); if (!(await isAdmin(db, user))) throw new HttpError(403, '只有管理員可以審核'); };

    if (path === 'me' && req.method === 'GET') return json(await me(db, user));

    /* 「我在」：網頁開著的時候每 5 分鐘送一次。first＝這個瀏覽器今天第一次來，算進今天的人數。
       一個人一小時最多寫 12 次，遠低於 D1 一天 10 萬次寫入的免費額度。 */
    /* 「還能用嗎」：up＝還能用、down＝不能用了；undo＝改按另一個或收回。同一台裝置只算一次由網頁記著，這裡不記是誰 */
    /* 大家分享的折扣碼（公開、快取 60 秒）：還能用的多的排前面 */
    if (path === 'codes' && req.method === 'GET') {
      const cache = deps.cache !== undefined ? deps.cache : (globalThis.caches && caches.default);
      const key = new Request(url.origin + '/api/codes', {method: 'GET'});
      if (cache) { const hit = await cache.match(key); if (hit) return hit; }
      const r = await db.prepare(`select ${CODE_COLS} from codes where status = 'approved' and (ends_at is null or ends_at >= ?)
          order by (up - down) desc, coalesce(reviewed_at, created_at) desc limit 100`).bind(todayTW()).all();
      const res = json({items: [...r.results, ...CANARY_CODES]}, 200, {'Cache-Control': 'public, max-age=60'});
      if (cache) await cache.put(key, res.clone());
      return res;
    }
    /* 好康通知：打開／關掉（不用登入）。只存瀏覽器給的推播位址，不記是誰。發送在 crawler/push.py */
    if ((path === 'push-sub' || path === 'push-unsub') && req.method === 'POST') {
      const b = (await readBody(req)) || {};
      const endpoint = pushEndpoint(b.endpoint);
      if (!endpoint) throw new HttpError(400, '這個瀏覽器的通知我們還不支援');
      if (path === 'push-unsub') {
        await db.prepare('delete from push_subs where endpoint = ?').bind(endpoint).run();
        return json({ok: true});
      }
      const k = b.keys || {};
      if (!/^[\w-]{87}=?$/.test(k.p256dh || '') || !/^[\w-]{22}={0,2}$/.test(k.auth || '')) throw new HttpError(400, '送來的資料格式不對');
      if ((await voteLog(db, await whoOf(req), 'p:' + (await sha256(endpoint)).slice(0, 12), 'on', false)) === 'cap') throw new HttpError(429, '今天試太多次了，明天再來');
      await db.prepare(`insert into push_subs(endpoint, p256dh, auth) values (?, ?, ?)
          on conflict(endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth`).bind(endpoint, k.p256dh, k.auth).run();
      return json({ok: true});
    }

    /* 某個優惠的公開情報（社群 B1）：對外只給「網友」跟相對時間，不露真名。覺得有幫助的排前面 */
    if (path === 'tips' && req.method === 'GET') {
      const id = Number(url.searchParams.get('offer_id'));
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, '這個優惠不存在');
      const r = await db.prepare(`select id, text, helpful, created_at from tips where offer_id = ? and status = 'approved'
          order by helpful desc, created_at desc limit 30`).bind(id).all();
      return json({items: r.results});
    }
    if (path === 'tip-vote' && req.method === 'POST') {
      const b = await readBody(req);
      const id = Number(b.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, '送來的資料格式不對');
      const lg = await voteLog(db, await whoOf(req), 't:' + id, 'up', !!b.undo);
      if (lg === 'cap') throw new HttpError(429, '今天按太多次了，明天再來');
      if (lg !== 'new') {   // 今天按過了／收回不是今天按的：不重複算，回目前的數字
        const x = await db.prepare("select helpful from tips where id = ? and status = 'approved'").bind(id).first();
        if (!x) throw new HttpError(404, '這則情報已經不在了');
        return json({ok: true, helpful: x.helpful});
      }
      const r = await db.prepare("update tips set helpful = max(0, helpful + ?) where id = ? and status = 'approved'").bind(b.undo ? -1 : 1, id).run();
      if (!r.meta || !r.meta.changes) throw new HttpError(404, '這則情報已經不在了');
      const x = await db.prepare('select helpful from tips where id = ?').bind(id).first();
      return json({ok: true, helpful: x.helpful});
    }
    if (path === 'code-vote' && req.method === 'POST') {
      const b = await readBody(req);
      const id = Number(b.id);
      if (!Number.isInteger(id) || id <= 0 || !['up', 'down'].includes(b.v)) throw new HttpError(400, '送來的資料格式不對');
      const col = b.v, d = b.undo ? -1 : 1, now = new Date().toISOString();
      const lg = await voteLog(db, await whoOf(req), 'c:' + id, col, !!b.undo);
      if (lg === 'cap') throw new HttpError(429, '今天回報太多次了，明天再來');
      if (lg !== 'new') {   // 今天按過了／收回不是今天按的：不重複算，回目前的數字
        const x = await db.prepare("select up, down, last_up, last_down from codes where id = ? and status = 'approved'").bind(id).first();
        if (!x) throw new HttpError(404, '這個代碼已經拿掉了');
        return json({ok: true, up: x.up, down: x.down, last_up: x.last_up, last_down: x.last_down});
      }
      // 按下去的時候記「最近回報」的時間；收回的時候不動（不知道上一次是誰、什麼時候）
      const r = await db.prepare(`update codes set ${col} = max(0, ${col} + ?), last_${col} = coalesce(?, last_${col}) where id = ? and status = 'approved'`)
        .bind(d, d > 0 ? now : null, id).run();
      if (!r.meta || !r.meta.changes) throw new HttpError(404, '這個代碼已經拿掉了');
      const x = await db.prepare('select up, down, last_up, last_down from codes where id = ?').bind(id).first();
      return json({ok: true, up: x.up, down: x.down, last_up: x.last_up, last_down: x.last_down});
    }

    if (path === 'vote' && req.method === 'POST') {
      const b = await readBody(req);
      const id = Number(b.offer_id);
      if (!Number.isInteger(id) || id <= 0 || !['up', 'down'].includes(b.v)) throw new HttpError(400, '送來的資料格式不對');
      const ok = await db.prepare("select 1 as ok from offers where id = ? and status = 'approved'").bind(id).first();
      if (!ok) throw new HttpError(404, '這個優惠已經下架或不存在');
      const col = b.v, d = b.undo ? -1 : 1, now = new Date().toISOString();
      const lg = await voteLog(db, await whoOf(req), 'o:' + id, col, !!b.undo);
      if (lg === 'cap') throw new HttpError(429, '今天回報太多次了，明天再來');
      if (lg !== 'new') {   // 今天按過了／收回不是今天按的：不重複算，回目前的數字
        const x = await db.prepare('select up, down from votes where offer_id = ?').bind(id).first();
        return json({ok: true, up: x ? x.up : 0, down: x ? x.down : 0});
      }
      await db.prepare(`insert into votes(offer_id, ${col}, last_${col}) values (?, ?, ?)
          on conflict(offer_id) do update set ${col} = max(0, ${col} + ?), last_${col} = coalesce(?, last_${col})`)
        .bind(id, Math.max(0, d), d > 0 ? now : null, d, d > 0 ? now : null).run();
      const r = await db.prepare('select up, down from votes where offer_id = ?').bind(id).first();
      return json({ok: true, up: r.up, down: r.down});
    }

    if (path === 'ping' && req.method === 'POST') {
      const b = await readBody(req);
      if (!pingAllowed(await whoOf(req))) return json({ok: true, skipped: true});
      const bucket = Math.floor(Date.now() / 300e3);
      const stmts = [db.prepare('insert into presence(bucket, n) values (?, 1) on conflict(bucket) do update set n = n + 1').bind(bucket)];
      if (b && b.first === true) stmts.push(db.prepare('insert into daily_visits(day, visits) values (?, 1) on conflict(day) do update set visits = visits + 1').bind(todayTW()));
      if (bucket % 12 === 0) {
        stmts.push(db.prepare('delete from presence where bucket < ?').bind(bucket - 24));   // 兩小時前的不用留
        stmts.push(db.prepare('delete from stats where day < ?').bind(todayTW(Date.now() - STATS_KEEP_DAYS * 864e5)));
        stmts.push(db.prepare('delete from vote_log where day < ?').bind(todayTW(Date.now() - 2 * 864e5)));
      }
      stmts.push(...trackStmts(db, b && b.t));
      await db.batch(stmts);
      return json({ok: true});
    }

    /* 關掉網頁前還沒送的點閱（平常併在 ping 裡），只記點閱、不算在線人數 */
    if (path === 'track' && req.method === 'POST') {
      const b = await readBody(req);
      if (!pingAllowed(await whoOf(req))) return json({ok: true, n: 0, skipped: true});
      const stmts = trackStmts(db, b && b.t);
      if (stmts.length) await db.batch(stmts);
      return json({ok: true, n: stmts.length});
    }

    if (path === 'login' && req.method === 'POST') {
      const {credential} = await readBody(req);
      const p = await verifyGoogleToken(credential, env.GOOGLE_CLIENT_ID, {fetchImpl});
      const now = new Date().toISOString();
      const pic = /^https:\/\//.test(p.picture || '') ? p.picture : null;
      await db.prepare(`insert into users(id, email, name, picture, last_login) values (?, ?, ?, ?, ?)
        on conflict(id) do update set email = excluded.email, name = excluded.name, picture = excluded.picture, last_login = excluded.last_login`)
        .bind(p.sub, p.email, p.name || null, pic, now).run();
      const token = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
      const expires = new Date(Date.now() + SESSION_DAYS * 86400e3).toISOString();
      await db.batch([
        db.prepare('delete from sessions where expires_at < ?').bind(now),
        db.prepare('insert into sessions(token_hash, user_id, expires_at) values (?, ?, ?)').bind(await sha256(token), p.sub, expires),
      ]);
      const u = {id: p.sub, email: p.email, name: p.name, picture: pic};
      return json(await me(db, u), 200, {'Set-Cookie': setCookie(token, SESSION_DAYS * 86400)});
    }

    if (path === 'logout' && req.method === 'POST') {
      const token = cookieOf(req);
      if (token) await db.prepare('delete from sessions where token_hash = ?').bind(await sha256(token)).run();
      return json({ok: true}, 200, {'Set-Cookie': setCookie('', 0)});
    }

    if (path === 'favorites' && req.method === 'POST') {
      needUser();
      const b = await readBody(req);
      const id = Number(b.offer_id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, '這個優惠不存在');
      if (b.on) {
        const exists = await db.prepare('select 1 as ok from offers where id = ?').bind(id).first();
        if (!exists) throw new HttpError(404, '這個優惠不存在');
        await db.prepare('insert or ignore into favorites(user_id, offer_id) values (?, ?)').bind(user.id, id).run();
      } else {
        await db.prepare('delete from favorites where user_id = ? and offer_id = ?').bind(user.id, id).run();
      }
      return json({ok: true});
    }

    if (path === 'submit' && req.method === 'POST') {
      needUser();
      const o = cleanSubmission(await readBody(req), todayTW());
      const n = await db.prepare('select count(*) as n from offers where submitted_by = ? and created_at >= ?')
        .bind(user.id, twMidnightUTC()).first();
      const admin = (await isAdmin(db, user)) || (await isTrusted(db, user));   // 管理員、信任名單的人直接上架
      if (!admin && n.n >= DAILY_SUBMIT_LIMIT) throw new HttpError(429, '今天投稿太多次了，明天再來');
      // 狀態、投稿人、來源等級由這裡決定，不管前端送什麼。管理員自己投的直接上架
      await db.prepare(`insert into offers(brand_name, category, title, detail, deal_type, payment_req, membership,
          starts_at, ends_at, regions, meal_slots, time_from, time_to, source_url, venue_name, source_tier, status, submitted_by, reviewed_at)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 4, ?, ?, ?)`)
        .bind(o.brand_name, o.category, o.title, o.detail, o.deal_type, o.payment_req, o.membership,
          o.starts_at, o.ends_at, o.regions, o.meal_slots, o.time_from, o.time_to, o.source_url, o.venue_name,
          admin ? 'approved' : 'pending', user.id, admin ? new Date().toISOString() : null).run();
      return json({ok: true, approved: admin});
    }

    /* 分享折扣碼：要登入，不限個數（只擋程式灌：一天 CODE_DAILY_CAP 個）；同一家同一個代碼已經有了就不收。
       推薦碼另外列；不一定是投稿的人自己的（也可能是看到網紅、KOL 分享的），所以不限一人一家一個，「誰的」可以填。管理員、信任名單的人直接公開 */
    if (path === 'code' && req.method === 'POST') {
      needUser();
      const c = cleanCode(await readBody(req), todayTW());
      const trusted = (await isAdmin(db, user)) || (await isTrusted(db, user));
      const n = await db.prepare('select count(*) as n from codes where submitted_by = ? and created_at >= ?').bind(user.id, twMidnightUTC()).first();
      if (!trusted && n.n >= CODE_DAILY_CAP) throw new HttpError(429, '今天分享太多次了，明天再來');
      const dup = await db.prepare("select 1 as x from codes where lower(brand) = lower(?) and lower(code) = lower(?) and status != 'rejected'").bind(c.brand, c.code).first();
      if (dup) throw new HttpError(409, '這個代碼已經有人分享了');
      await db.prepare(`insert into codes(brand, code, what, channel, ends_at, source_url, status, submitted_by, reviewed_at, kind, owner) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(c.brand, c.code, c.what, c.channel, c.ends_at, c.source_url, trusted ? 'approved' : 'pending', user.id, trusted ? new Date().toISOString() : null, c.kind, c.owner).run();
      return json({ok: true, approved: trusted});
    }

    /* 在某個優惠下面留現場情報（社群 B1）：要登入，一天最多 TIP_DAILY_CAP 則（信任名單不受限）。管理員、信任名單的人直接公開 */
    if (path === 'tip' && req.method === 'POST') {
      needUser();
      const b = await readBody(req);
      const offerId = Number(b.offer_id);
      if (!Number.isInteger(offerId) || offerId <= 0) throw new HttpError(400, '這個優惠不存在');
      const text = str(b.text, TIP_MAX);
      if (text.length < 2) throw new HttpError(400, '情報內容要再多寫一點');
      const offer = await db.prepare("select id from offers where id = ? and status = 'approved'").bind(offerId).first();
      if (!offer) throw new HttpError(404, '這個優惠已經下架或不存在');
      const trusted = (await isAdmin(db, user)) || (await isTrusted(db, user));
      const n = await db.prepare('select count(*) as n from tips where user_id = ? and created_at >= ?').bind(user.id, twMidnightUTC()).first();
      if (!trusted && n.n >= TIP_DAILY_CAP) throw new HttpError(429, '今天留言太多次了，明天再來');
      await db.prepare(`insert into tips(offer_id, user_id, text, status, auto, reviewed_at) values (?, ?, ?, ?, ?, ?)`)
        .bind(offerId, user.id, text, trusted ? 'approved' : 'pending', trusted ? 1 : 0, trusted ? nowIso() : null).run();
      return json({ok: true, approved: trusted});
    }
    /* 管理員：待審的、已公開的折扣碼；公開／不要 */
    // 反爬偵測報表（A1）：誰在爬、踩了幾次蜜罐。只有管理員看得到。
    if (path === 'bot-hits' && req.method === 'GET') {
      await needAdmin();
      const rows = (await db.prepare('select ip_hash, ua, path, note, created_at from bot_hits order by created_at desc limit 200').all()).results;
      const why = (await db.prepare("select case when note like 'honeypot:%' then 'honeypot' else note end as note, count(*) as n, count(distinct ip_hash) as ips from bot_hits group by 1 order by n desc").all()).results.map(r => ({...r, label: BOT_WHY[r.note] || r.note}));
      const by = {};
      for (const r of rows) by[r.ip_hash] = (by[r.ip_hash] || 0) + 1;
      const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([ip_hash, n]) => ({ip_hash, n}));
      return json({total: why.reduce((a, r) => a + r.n, 0), why, byIp: top, recent: rows.slice(0, 50)});
    }
    if (path === 'codes-admin' && req.method === 'GET') {
      await needAdmin();
      const r = await db.prepare(`select c.*, u.name as by_name, u.email as by_email from codes c left join users u on u.id = c.submitted_by
          order by case c.status when 'pending' then 0 when 'approved' then 1 else 2 end, c.created_at desc limit 300`).all();
      const p = await db.prepare("select count(*) as n from codes where status = 'pending'").first();
      return json({items: r.results.map(x => ({id: x.id, brand: x.brand, code: x.code, what: x.what, channel: x.channel, ends_at: x.ends_at,
        source_url: x.source_url, status: x.status, up: x.up, down: x.down, created_at: x.created_at, kind: x.kind || 'public', owner: x.owner || '', by: x.by_name || x.by_email || ''})), pending: p.n});
    }
    if (path === 'code-review' && req.method === 'POST') {
      await needAdmin();
      const b = await readBody(req);
      if (!['approved', 'rejected'].includes(b && b.status)) throw new HttpError(400, '只能公開或不要');
      const r = await db.prepare('update codes set status = ?, reviewed_at = ? where id = ?').bind(b.status, new Date().toISOString(), Number(b.id)).run();
      if (!r.meta || !r.meta.changes) throw new HttpError(404, '這個代碼不存在');
      return json({ok: true});
    }
    /* 管理員：網友留的情報（待審的排前面），公開／不要 */
    if (path === 'tips-admin' && req.method === 'GET') {
      await needAdmin();
      const r = await db.prepare(`select t.id, t.offer_id, t.text, t.status, t.helpful, t.created_at, o.title, u.name as by_name, u.email as by_email
          from tips t left join offers o on o.id = t.offer_id left join users u on u.id = t.user_id
          order by case t.status when 'pending' then 0 when 'approved' then 1 else 2 end, t.created_at desc limit 300`).all();
      const p = await db.prepare("select count(*) as n from tips where status = 'pending'").first();
      return json({items: r.results.map(x => ({id: x.id, offer_id: x.offer_id, text: x.text, status: x.status, helpful: x.helpful,
        created_at: x.created_at, title: x.title || '(已下架)', by: x.by_name || x.by_email || ''})), pending: p.n});
    }
    if (path === 'tip-review' && req.method === 'POST') {
      await needAdmin();
      const b = await readBody(req);
      if (!['approved', 'rejected'].includes(b && b.status)) throw new HttpError(400, '只能公開或不要');
      const r = await db.prepare('update tips set status = ?, reviewed_at = ? where id = ?').bind(b.status, new Date().toISOString(), Number(b.id)).run();
      if (!r.meta || !r.meta.changes) throw new HttpError(404, '這則情報不存在');
      return json({ok: true});
    }

    if (path === 'my-submissions' && req.method === 'GET') {
      needUser();
      const r = await db.prepare('select id, title, status, created_at from offers where submitted_by = ? order by created_at desc, id desc limit 5')
        .bind(user.id).all();
      const pr = await db.prepare(`select p.id, p.kind, p.status, p.created_at, o.title from proposals p left join offers o on o.id = p.offer_id
          where p.user_id = ? order by p.created_at desc, p.id desc limit 5`).bind(user.id).all();
      return json({items: r.results, proposals: pr.results, approved: await approvedCount(db, user.id)});
    }

    if (path === 'propose' && req.method === 'POST') {
      needUser();
      const b = await readBody(req);
      const offerId = Number(b.offer_id);
      if (!Number.isInteger(offerId) || offerId <= 0) throw new HttpError(400, '這個優惠不存在');
      if (!['edit', 'remove'].includes(b.kind)) throw new HttpError(400, '只能提議修改或下架');
      const reason = str(b.reason, 300), source = str(b.source, 500);
      if (!reason) throw new HttpError(400, '理由要寫');
      if (!source) throw new HttpError(400, '資料來源要寫（網址，或在哪裡看到的）');
      const offer = await db.prepare("select id from offers where id = ? and status in ('approved', 'pending')").bind(offerId).first();
      if (!offer) throw new HttpError(404, '這個優惠已經下架或不存在');
      const payload = b.kind === 'edit' ? cleanSubmission(b.fields || {}, '0000-00-00') : null;
      const n = await db.prepare('select count(*) as n from proposals where user_id = ? and created_at >= ?').bind(user.id, twMidnightUTC()).first();
      const trusted = (await isAdmin(db, user)) || (await isTrusted(db, user));
      if (!trusted && n.n >= PROPOSAL_DAILY_LIMIT) throw new HttpError(429, '今天提議太多次了，明天再來');
      let before = null;
      if (trusted) before = JSON.stringify(await applyProposal(db, b.kind, offerId, payload));
      await db.prepare(`insert into proposals(offer_id, user_id, kind, payload, before, reason, source, status, auto, reviewed_at)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(offerId, user.id, b.kind, payload ? JSON.stringify(payload) : null, before, reason, source,
          trusted ? 'approved' : 'pending', trusted ? 1 : 0, trusted ? nowIso() : null).run();
      return json({ok: true, applied: trusted});
    }

    if (path === 'review' && req.method === 'GET') {
      await needAdmin();
      const status = url.searchParams.get('status') || 'pending';
      if (status === 'proposals') {
        const r = await db.prepare(`select p.*, u.name as by_name, u.email as by_email from proposals p left join users u on u.id = p.user_id
            where p.status = 'pending' or (p.auto = 1 and p.status = 'approved') order by p.status = 'pending' desc, p.created_at desc limit 200`).all();
        const items = [];
        for (const pr of r.results) {
          const offer = await db.prepare('select * from offers where id = ?').bind(pr.offer_id).first();
          items.push(proposalOut(pr, offer, {name: pr.by_name || '', email: pr.by_email || '', approved: await approvedCount(db, pr.user_id)}));
        }
        const c = await db.prepare("select count(*) as n from proposals where status = 'pending'").first();
        return json({items, counts: {proposals: c.n}});
      }
      if (!REVIEW_QUERY[status]) throw new HttpError(400, '沒有這個分類');
      const q = db.prepare(REVIEW_QUERY[status]);
      const r = await (status === 'approved' ? q.bind(todayTW()) : q).all();
      const c = await db.prepare(`select
          sum(status = 'pending') as pending,
          sum(status = 'approved' and (ends_at is null or ends_at >= ?)) as approved,
          sum(status = 'rejected') as rejected from offers`).bind(todayTW()).first();
      const pc = await db.prepare("select count(*) as n from proposals where status = 'pending'").first();
      const tc = await db.prepare("select count(*) as n from tips where status = 'pending'").first();
      const vr = await db.prepare('select offer_id, up, down from votes').all();
      const vmap = Object.fromEntries(vr.results.map(v => [v.offer_id, v]));
      const items = r.results.map(x => ({...rowOut(x), votes_up: (vmap[x.id] || {}).up || 0, votes_down: (vmap[x.id] || {}).down || 0,
        auto_crawl: x.auto_crawl ? 1 : 0}));
      return json({items, counts: {pending: c.pending || 0, approved: c.approved || 0, rejected: c.rejected || 0, proposals: pc.n || 0, tips: tc.n || 0},
        crawl_auto: await crawlAuto(db)});
    }

    /* 管理員編輯一筆優惠（任何狀態都可以改）。欄位檢查跟投稿一樣，只是不擋「已經結束」（改舊資料用） */
    if (path === 'offer' && req.method === 'POST') {
      await needAdmin();
      const b = await readBody(req);
      const id = Number(b.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, '這個優惠不存在');
      const o = cleanSubmission(b, '0000-00-00');
      const status = b.status == null ? null : String(b.status);
      if (status && !['approved', 'rejected', 'pending'].includes(status)) throw new HttpError(400, '只能上架、不要或待審核');
      const r = await db.prepare(`update offers set brand_name = ?, category = ?, title = ?, detail = ?, deal_type = ?, payment_req = ?,
          membership = ?, starts_at = ?, ends_at = ?, regions = ?, meal_slots = ?, time_from = ?, time_to = ?, source_url = ?,
          lat = case when coalesce(venue_name, '') = coalesce(?, '') then lat end, lng = case when coalesce(venue_name, '') = coalesce(?, '') then lng end,
          venue_name = ?, status = coalesce(?, status), reviewed_at = ? where id = ?`)
        .bind(o.brand_name, o.category, o.title, o.detail, o.deal_type, o.payment_req, o.membership, o.starts_at, o.ends_at,
          o.regions, o.meal_slots, o.time_from, o.time_to, o.source_url, o.venue_name, o.venue_name, o.venue_name, status, new Date().toISOString(), id).run();
      if (!r.meta || !r.meta.changes) throw new HttpError(404, '這個優惠不存在');
      const row = await db.prepare('select * from offers where id = ?').bind(id).first();
      return json({ok: true, item: rowOut(row)});
    }

    if (path === 'review' && req.method === 'POST') {
      await needAdmin();
      const b = await readBody(req);
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 300);
      if (!['approved', 'rejected', 'pending'].includes(b.status)) throw new HttpError(400, '只能上架、不要或待審核');
      if (!ids.length) throw new HttpError(400, '沒有選要審核的優惠');
      const now = new Date().toISOString();
      // 已上架的也可以改（下架＝改成 rejected）；過期的不動
      await db.batch(ids.map(id => db.prepare("update offers set status = ?, reviewed_at = ? where id = ? and status != 'expired'").bind(b.status, now, id)));
      return json({ok: true, count: ids.length});
    }

    if (path === 'proposal' && req.method === 'POST') {
      await needAdmin();
      const b = await readBody(req);
      const pr = await db.prepare('select * from proposals where id = ?').bind(Number(b.id)).first();
      if (!pr) throw new HttpError(404, '這個提議不存在');
      if (b.action === 'approve') {
        if (pr.status !== 'pending') throw new HttpError(409, '這個提議已經處理過了');
        const before = await applyProposal(db, pr.kind, pr.offer_id, JSON.parse(pr.payload || 'null'));
        await db.prepare("update proposals set status = 'approved', before = ?, reviewed_at = ? where id = ?").bind(JSON.stringify(before), nowIso(), pr.id).run();
      } else if (b.action === 'reject') {
        if (pr.status !== 'pending') throw new HttpError(409, '這個提議已經處理過了');
        await db.prepare("update proposals set status = 'rejected', reviewed_at = ? where id = ?").bind(nowIso(), pr.id).run();
      } else if (b.action === 'undo') {
        if (pr.status !== 'approved') throw new HttpError(409, '只有已經套用的提議能復原');
        await undoProposal(db, pr);
        await db.prepare("update proposals set status = 'rejected', reviewed_at = ? where id = ?").bind(nowIso(), pr.id).run();
      } else throw new HttpError(400, '只能採用、不採用或復原');
      const offer = await db.prepare('select * from offers where id = ?').bind(pr.offer_id).first();
      return json({ok: true, offer: offer ? rowOut(offer) : null});
    }

    if (path === 'trust' && req.method === 'GET') {
      await needAdmin();
      const t = await trustSettings(db);
      // 有投稿或提議過的人，照被採用的次數排
      const r = await db.prepare(`select u.id, u.name, u.email, t.mode from users u left join trust t on t.user_id = u.id
          where u.id in (select user_id from proposals union select submitted_by from offers where submitted_by is not null) limit 200`).all();
      const users = [];
      for (const u of r.results) {
        const rej = await db.prepare(`select (select count(*) from proposals where user_id = ? and status = 'rejected') +
            (select count(*) from offers where submitted_by = ? and status = 'rejected') as n`).bind(u.id, u.id).first();
        users.push({id: u.id, name: u.name || '', email: u.email, mode: u.mode || null, approved: await approvedCount(db, u.id), rejected: rej.n});
      }
      users.sort((a, b) => b.approved - a.approved);
      return json({...t, users});
    }

    if (path === 'trust' && req.method === 'POST') {
      await needAdmin();
      const b = await readBody(req);
      if (b.auto !== undefined || b.threshold !== undefined) {
        const th = Math.min(50, Math.max(1, Math.round(Number(b.threshold) || 3)));
        await db.batch([
          db.prepare("insert into meta(key, value) values ('trust_auto', ?) on conflict(key) do update set value = excluded.value").bind(b.auto ? '1' : '0'),
          db.prepare("insert into meta(key, value) values ('trust_threshold', ?) on conflict(key) do update set value = excluded.value").bind(String(th)),
        ]);
      }
      if (b.user_id) {
        if (b.mode === 'always' || b.mode === 'never')
          await db.prepare('insert into trust(user_id, mode) values (?, ?) on conflict(user_id) do update set mode = excluded.mode').bind(String(b.user_id), b.mode).run();
        else await db.prepare('delete from trust where user_id = ?').bind(String(b.user_id)).run();
      }
      return json({ok: true, ...(await trustSettings(db))});
    }

    /* 意見回饋：不用登入。內容 5～1000 字；全站一天最多 300 則、登入的人一天 10 則，免得被洗 */
    if (path === 'feedback' && req.method === 'POST') {
      const b = await readBody(req);
      const kind = ['bug', 'idea', 'other'].includes(b && b.kind) ? b.kind : null;
      const message = String((b && b.message) || '').trim();
      const contact = String((b && b.contact) || '').trim().slice(0, 100);
      const page = String((b && b.page) || '').slice(0, 300);
      const ua = String((b && b.ua) || '').slice(0, 200);
      if (!kind) throw new HttpError(400, '選一下是問題、建議還是其他');
      if (message.length < 5) throw new HttpError(400, '多寫幾個字，我們才看得懂');
      if (message.length > 1000) throw new HttpError(400, '太長了，1000 字以內');
      const day = todayTW() + 'T00:00:00';
      const all = await db.prepare("select count(*) as n from feedback where created_at >= strftime('%Y-%m-%dT%H:%M:%SZ', ?, '-8 hours')").bind(day).first();
      if (all.n >= 300) throw new HttpError(429, '今天收到太多回饋了，明天再試，或寄信到 dayscount.tw@gmail.com');
      if (user) {
        const mine = await db.prepare("select count(*) as n from feedback where user_id = ? and created_at >= strftime('%Y-%m-%dT%H:%M:%SZ', ?, '-8 hours')").bind(user.id, day).first();
        if (mine.n >= 10) throw new HttpError(429, '今天送太多次了，明天再來');
      } else {   // 沒登入：同一個「誰」一天最多 FEEDBACK_ANON_CAP 則，免得一個人就把全站 300 則用完
        const who = await whoOf(req);
        const c = await db.prepare("select count(*) as n from vote_log where day = ? and who = ? and target like 'f:%'").bind(todayTW(), who).first();
        if (c && c.n >= FEEDBACK_ANON_CAP) throw new HttpError(429, '今天送太多次了，明天再來，或寄信到 dayscount.tw@gmail.com');
        await db.prepare('insert or ignore into vote_log(day, who, target, v) values (?, ?, ?, ?)').bind(todayTW(), who, 'f:' + Date.now() + Math.random().toString(36).slice(2, 6), 'fb').run();
      }
      await db.prepare('insert into feedback(kind, message, contact, page, ua, user_id) values (?, ?, ?, ?, ?, ?)')
        .bind(kind, message, contact, page, ua, user ? user.id : null).run();
      return json({ok: true});
    }
    /* 我的回報：登入的人看得到自己送過的、處理好了沒（不用另外回信） */
    if (path === 'my-feedback' && req.method === 'GET') {
      needUser();
      const r = await db.prepare('select id, kind, message, status, created_at from feedback where user_id = ? order by created_at desc, id desc limit 30').bind(user.id).all();
      return json({items: r.results});
    }
    if (path === 'feedback' && req.method === 'GET') {
      await needAdmin();
      const r = await db.prepare(`select f.*, u.name as by_name, u.email as by_email from feedback f left join users u on u.id = f.user_id
          order by f.status = 'new' desc, f.created_at desc limit 200`).all();
      const c = await db.prepare("select count(*) as n from feedback where status = 'new'").first();
      return json({items: r.results.map(x => ({id: x.id, kind: x.kind, message: x.message, contact: x.contact, page: x.page, ua: x.ua,
        status: x.status, created_at: x.created_at, by: x.by_name || x.by_email || '', by_email: x.by_email || ''})), new: c.n});
    }
    if (path === 'feedback-done' && req.method === 'POST') {
      await needAdmin();
      const b = await readBody(req);
      const r = await db.prepare('update feedback set status = ? where id = ?').bind(b && b.done ? 'done' : 'new', Number(b && b.id)).run();
      if (!r.meta || !r.meta.changes) throw new HttpError(404, '這則回饋不存在');
      return json({ok: true});
    }

    /* 爬蟲來的自動上架：打開之後，爬蟲整理出的優惠直接上架（記在 auto_published，管理員事後看得到、可以下架） */
    if (path === 'crawl-auto' && req.method === 'POST') {
      await needAdmin();
      const b = await readBody(req);
      await db.prepare("insert into meta(key, value) values ('crawl_auto', ?) on conflict(key) do update set value = excluded.value")
        .bind(b && b.on ? '1' : '0').run();
      return json({ok: true, on: await crawlAuto(db)});
    }

    /* 點閱人數（管理員）：最近幾天，按鈕、各優惠（網頁再照品牌加總）、每天來過幾人 */
    if (path === 'stats' && req.method === 'GET') {
      await needAdmin();
      const days = Math.min(STATS_KEEP_DAYS, Math.max(1, Number(url.searchParams.get('days')) || 7));
      const from = todayTW(Date.now() - (days - 1) * 864e5);
      const r = await db.prepare('select key, sum(n) as n from stats where day >= ? group by key').bind(from).all();
      const buttons = [], opens = {};
      for (const x of r.results) {
        if (x.key.startsWith('btn:')) buttons.push({key: x.key.slice(4), n: x.n});
        else if (x.key.startsWith('o:')) opens[x.key.slice(2)] = x.n;
      }
      const ids = Object.keys(opens).map(Number).slice(0, 2000);
      const offers = [];
      for (let i = 0; i < ids.length; i += 90) {
        const chunk = ids.slice(i, i + 90);
        const q = await db.prepare(`select id, brand_name, title, status from offers where id in (${chunk.map(() => '?').join(',')})`).bind(...chunk).all();
        for (const o of q.results) offers.push({id: o.id, brand_name: o.brand_name, title: o.title, status: o.status, n: opens[o.id]});
      }
      const v = await db.prepare('select day, visits from daily_visits where day >= ? order by day').bind(from).all();
      buttons.sort((a, b) => b.n - a.n); offers.sort((a, b) => b.n - a.n);
      return json({days, from, buttons, offers, visits: v.results});
    }

    throw new HttpError(404, '找不到這個功能');
  } catch (e) {
    if (e instanceof HttpError) return json({error: e.message}, e.status);
    console.error(e);
    return json({error: '伺服器出了點問題，等一下再試'}, 500);
  }
}
