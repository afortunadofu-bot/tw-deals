/* tw-deals 的後端：Cloudflare Pages Functions（functions/api/[[path]].js 轉進來）＋ D1。

   只有登入、收藏、投稿、審核走這裡。優惠清單是每小時匯出的靜態檔 offers.json，不經過這裡，
   所以就算這裡一天 10 萬次的免費額度用完，大家還是看得到優惠。

   權限全部在這裡檢查（D1 沒有 Supabase 的 RLS）：
   - 收藏：只能讀寫自己的
   - 投稿：一律待審核、記到自己名下、來源等級 4、每人每天（台灣時間）最多 10 筆
   - 審核：只有 admins 表裡的 Gmail
   - 會改東西的請求（POST）要是從自己網站發的（看 Origin），防別的網站借用登入狀態

   錯誤一律回 {error: '中文訊息'}，前端直接顯示。 */

export const KINDS = ['超商', '量販超市', '手搖飲', '咖啡', '速食', '早餐早午餐', '火鍋燒肉', '日式', '吃到飽', '甜點麵包', '其他餐廳'];
export const DEAL_TYPES = ['discount', 'spend_gift', 'bogo', 'gift', 'card_cashback', 'points'];
export const MEAL_SLOTS = ['breakfast', 'lunch', 'afternoon', 'dinner', 'late'];   // 跟 crawler/extract.py 的 MEAL_SLOTS 同一份
export const DAILY_SUBMIT_LIMIT = 10;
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
  };
  const regions = Array.isArray(b.regions) ? b.regions.map(r => str(r, 10)).filter(Boolean).slice(0, 25) : [];
  const slots = Array.isArray(b.meal_slots) ? b.meal_slots.filter(s => MEAL_SLOTS.includes(s)) : [];
  const date = /^\d{4}-\d{2}-\d{2}$/, time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!o.brand_name) throw new HttpError(400, '店名要填');
  if (!o.title) throw new HttpError(400, '優惠是什麼要填');
  if (!KINDS.includes(o.category)) throw new HttpError(400, '類型要從清單裡選');
  if (!DEAL_TYPES.includes(o.deal_type)) throw new HttpError(400, '優惠方式要從清單裡選');
  if ((o.starts_at && !date.test(o.starts_at)) || (o.ends_at && !date.test(o.ends_at))) throw new HttpError(400, '日期格式不對');
  if (o.starts_at && o.ends_at && o.starts_at > o.ends_at) throw new HttpError(400, '結束那天比開始那天還早，再看一下日期');
  if (o.ends_at && o.ends_at < today) throw new HttpError(400, '這個優惠已經結束了');
  if (!!o.time_from !== !!o.time_to) throw new HttpError(400, '幾點能用要填開始跟結束，或兩個都不填');
  if ((o.time_from && !time.test(o.time_from)) || (o.time_to && !time.test(o.time_to))) throw new HttpError(400, '時間格式不對');
  if (o.source_url && !/^https?:\/\/\S+\.\S+$/i.test(o.source_url)) throw new HttpError(400, '網址要是 https:// 開頭的完整網址');
  return {...o, regions: JSON.stringify(regions.length ? regions : ['全台']), meal_slots: JSON.stringify(slots)};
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
  };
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
    if (req.method === 'POST') {
      const origin = req.headers.get('Origin');
      if (origin && origin !== url.origin) throw new HttpError(403, '不是從這個網站送出的，擋下來了');
    }
    const user = await currentUser(req, db);
    const needUser = () => { if (!user) throw new HttpError(401, '要先登入'); };
    const needAdmin = async () => { needUser(); if (!(await isAdmin(db, user))) throw new HttpError(403, '只有管理員可以審核'); };

    if (path === 'me' && req.method === 'GET') return json(await me(db, user));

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
      if (n.n >= DAILY_SUBMIT_LIMIT) throw new HttpError(429, '今天投稿太多次了，明天再來');
      // 狀態、投稿人、來源等級由這裡決定，不管前端送什麼
      await db.prepare(`insert into offers(brand_name, category, title, detail, deal_type, payment_req, membership,
          starts_at, ends_at, regions, meal_slots, time_from, time_to, source_url, source_tier, status, submitted_by)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 4, 'pending', ?)`)
        .bind(o.brand_name, o.category, o.title, o.detail, o.deal_type, o.payment_req, o.membership,
          o.starts_at, o.ends_at, o.regions, o.meal_slots, o.time_from, o.time_to, o.source_url, user.id).run();
      return json({ok: true});
    }

    if (path === 'my-submissions' && req.method === 'GET') {
      needUser();
      const r = await db.prepare('select id, title, status, created_at from offers where submitted_by = ? order by created_at desc, id desc limit 5')
        .bind(user.id).all();
      return json({items: r.results});
    }

    if (path === 'review' && req.method === 'GET') {
      await needAdmin();
      const r = await db.prepare("select * from offers where status = 'pending' order by created_at, id limit 300").all();
      return json({items: r.results.map(rowOut)});
    }

    if (path === 'review' && req.method === 'POST') {
      await needAdmin();
      const b = await readBody(req);
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 300);
      if (!['approved', 'rejected'].includes(b.status)) throw new HttpError(400, '只能上架或不要');
      if (!ids.length) throw new HttpError(400, '沒有選要審核的優惠');
      const now = new Date().toISOString();
      await db.batch(ids.map(id => db.prepare("update offers set status = ?, reviewed_at = ? where id = ? and status = 'pending'").bind(b.status, now, id)));
      return json({ok: true, count: ids.length});
    }

    throw new HttpError(404, '找不到這個功能');
  } catch (e) {
    if (e instanceof HttpError) return json({error: e.message}, e.status);
    console.error(e);
    return json({error: '伺服器出了點問題，等一下再試'}, 500);
  }
}
