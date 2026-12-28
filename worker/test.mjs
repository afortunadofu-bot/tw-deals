/* worker/api.mjs 的測試：用 Node 內建的 SQLite 模擬 D1，真的跑 schema.sql；Google 登入用自己產的 RSA 金鑰簽假 token。
   跑法：node worker/test.mjs（Node 22.13 以上，不用 npm install） */
import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { handle, resetJwksCache, todayTW, KINDS, DEAL_TYPES, MEAL_SLOTS, VOTE_DAILY_CAP, FEEDBACK_ANON_CAP } from './api.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log(`${cond ? '  ✓' : '  ✗'} ${name}${cond ? '' : '  → ' + JSON.stringify(extra)}`); };

/* ---- 迷你 D1：prepare/bind/first/all/run/batch，跟 Cloudflare 的介面一樣 ---- */
function d1(raw) {
  const stmt = (sql, args = []) => ({
    sql, args,
    bind: (...a) => stmt(sql, a),
    first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: raw.prepare(sql).run(...args).changes } }),
  });
  return {
    prepare: sql => stmt(sql),
    batch: async list => {
      raw.exec('begin');
      // 跟真的 D1 一樣：batch 每一句都回 {results, meta}，select 的 results 有資料
      try { const out = []; for (const s of list) out.push(/^\s*select/i.test(s.sql) ? await s.all() : await s.run()); raw.exec('commit'); return out; }
      catch (e) { raw.exec('rollback'); throw e; }
    },
  };
}
const raw = new DatabaseSync(':memory:');
const schema = fs.readFileSync(path.join(ROOT, 'schema.sql'), 'utf8');
for (const round of [1, 2]) {
  let err = null; try { raw.exec(schema); } catch (e) { err = e.message; }
  ok(`schema.sql 第 ${round} 次執行（可重複執行）`, !err, err);
}
const DB = d1(raw);
const q = (sql, ...a) => raw.prepare(sql).all(...a);

/* ---- 假的 Google：產一組 RSA 金鑰，公開的那半當 Google 的 JWKS ---- */
const CLIENT = 'test-client.apps.googleusercontent.com';
const enc = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
async function keypair(kid) {
  const k = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  return { kid, priv: k.privateKey, jwk: { ...(await crypto.subtle.exportKey('jwk', k.publicKey)), kid, alg: 'RS256', use: 'sig' } };
}
const google = await keypair('k1');
const stranger = await keypair('k1');   // 同一個 kid、不同金鑰：簽出來的要被擋
async function token(claims = {}, key = google) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: 'https://accounts.google.com', aud: CLIENT, sub: 'g-111', email: 'Me@Example.com', email_verified: true,
    name: '小明', picture: 'https://lh3.googleusercontent.com/a/x', iat: now, exp: now + 3600, ...claims };
  const head = enc({ alg: 'RS256', kid: key.kid, typ: 'JWT' }) + '.' + enc(payload);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.priv, new TextEncoder().encode(head));
  return head + '.' + Buffer.from(sig).toString('base64url');
}
let jwksCalls = 0;
const fakeFetch = async url => { jwksCalls++; return { ok: true, json: async () => ({ keys: [google.jwk] }) }; };

const ENV = { DB, GOOGLE_CLIENT_ID: CLIENT };
const ORIGIN = 'https://tw-deals.pages.dev';
const UA = 'Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile Safari/537.36';
async function call(method, p, { body, cookie, origin = ORIGIN, env = ENV, ip } = {}) {
  const headers = { 'Content-Type': 'application/json', 'User-Agent': UA, 'Sec-Fetch-Site': 'same-origin' };
  if (ip) headers['CF-Connecting-IP'] = ip;
  if (cookie) headers.Cookie = cookie;
  if (origin && method === 'POST') headers.Origin = origin;
  const res = await handle(new Request(ORIGIN + '/api/' + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, { fetch: fakeFetch });
  const data = await res.json();
  return { status: res.status, data, setCookie: res.headers.get('Set-Cookie') };
}
const cookieFrom = r => (r.setCookie || '').split(';')[0];
async function loginAs(claims) {
  const r = await call('POST', 'login', { body: { credential: await token(claims) } });
  return { r, cookie: cookieFrom(r) };
}

// 分類、優惠方式、時段要跟爬蟲（crawler/kinds.py、crawler/extract.py）同一份，不然投稿、上架會對不起來
import { execFileSync } from 'child_process';
const py = JSON.parse(execFileSync('python', ['-c',
  'import json; from crawler.kinds import KINDS; from crawler.extract import DEAL_TYPES, MEAL_SLOTS; print(json.dumps([list(KINDS), list(DEAL_TYPES), list(MEAL_SLOTS)]))'],
  { cwd: ROOT, encoding: 'utf8' }));
ok('分類跟爬蟲同一份', JSON.stringify(KINDS) === JSON.stringify(py[0]), [KINDS, py[0]]);
ok('優惠方式跟爬蟲同一份', JSON.stringify(DEAL_TYPES) === JSON.stringify(py[1]), [DEAL_TYPES, py[1]]);
ok('時段跟爬蟲同一份', JSON.stringify(MEAL_SLOTS) === JSON.stringify(py[2]), [MEAL_SLOTS, py[2]]);
let bad = null; try { raw.exec("insert into offers(brand_name, category, title) values ('x', '餐飲', 'y')"); } catch (e) { bad = e.message; }
ok('資料庫擋掉不認得的分類', !!bad);

console.log('worker：登入');
let r = await call('GET', 'me');
ok('沒登入：/api/me 回 user null', r.status === 200 && r.data.user === null && r.data.admin === false);
const A = await loginAs();
ok('Google token 對：登入成功、回名字', A.r.status === 200 && A.r.data.user.name === '小明' && A.r.data.user.email === 'Me@Example.com', A.r.data);
ok('cookie：HttpOnly、Secure、SameSite=Lax、30 天', /HttpOnly/.test(A.r.setCookie) && /Secure/.test(A.r.setCookie) && /SameSite=Lax/.test(A.r.setCookie) && /Max-Age=2592000/.test(A.r.setCookie), A.r.setCookie);
const rawToken = A.cookie.split('=')[1];
ok('資料庫只存 token 的雜湊，不存 token 本身', q('select token_hash from sessions').every(s => s.token_hash !== rawToken) && q('select * from sessions').length === 1);
r = await call('GET', 'me', { cookie: A.cookie });
ok('帶 cookie：/api/me 認得我', r.data.user && r.data.user.name === '小明' && r.data.admin === false);
await loginAs();
ok('Google 金鑰有快取，不會每次登入都去抓', jwksCalls === 1, jwksCalls);

for (const [name, claims, key, msg] of [
  ['別的網站的 token（aud 不對）', { aud: 'other.apps.googleusercontent.com' }, google, /不是給這個網站/],
  ['過期的 token', { exp: Math.floor(Date.now() / 1000) - 10 }, google, /過期/],
  ['Email 沒驗證', { email_verified: false }, google, /還沒驗證/],
  ['發行者不是 Google', { iss: 'https://evil.example.com' }, google, /不對/],
  ['別人的金鑰簽的', {}, stranger, /不對/],
]) {
  const res = await call('POST', 'login', { body: { credential: await token(claims, key) } });
  ok(`${name}：擋下來、中文訊息`, res.status === 401 && msg.test(res.data.error) && !res.setCookie, res);
}
r = await call('POST', 'login', { body: { credential: 'abc' } });
ok('亂填的 token：400 中文', r.status === 400 && /登入資料不對/.test(r.data.error));
r = await call('POST', 'login', { body: { credential: await token() }, env: { DB, GOOGLE_CLIENT_ID: '' } });
ok('還沒設定 GOOGLE_CLIENT_ID：登不進去', r.status === 401);
r = await call('POST', 'login', { body: { credential: await token() }, origin: 'https://evil.example.com' });
ok('別的網站發的 POST：403', r.status === 403 && /不是從這個網站/.test(r.data.error));
r = await call('GET', 'me', { cookie: 'tw_session=deadbeef' });
ok('亂編的 cookie：當成沒登入', r.data.user === null);
raw.prepare("insert into sessions(token_hash, user_id, expires_at) values ('x', 'g-111', '2000-01-01T00:00:00Z')").run();
ok('過期的登入狀態下次登入時清掉', (await loginAs(), q("select * from sessions where token_hash = 'x'").length === 0));

console.log('worker：收藏');
raw.exec(`insert into offers(id, brand_name, category, title, status) values (1, '全家', '超商', '拿鐵第二杯半價', 'approved'), (2, '7-11', '超商', '美式買一送一', 'approved')`);
r = await call('POST', 'favorites', { body: { offer_id: 1, on: true } });
ok('沒登入不能收藏：401 要先登入', r.status === 401 && r.data.error === '要先登入');
r = await call('POST', 'favorites', { body: { offer_id: 1, on: true }, cookie: A.cookie });
ok('收藏成功', r.status === 200 && q('select * from favorites where user_id = ?', 'g-111').length === 1);
await call('POST', 'favorites', { body: { offer_id: 1, on: true }, cookie: A.cookie });
ok('重複收藏不會出錯也不會多一筆', q('select * from favorites').length === 1);
r = await call('POST', 'favorites', { body: { offer_id: 999, on: true }, cookie: A.cookie });
ok('收藏不存在的優惠：404 中文', r.status === 404 && /不存在/.test(r.data.error));
const B = await loginAs({ sub: 'g-222', email: 'other@example.com', name: '小華' });
await call('POST', 'favorites', { body: { offer_id: 2, on: true }, cookie: B.cookie });
r = await call('GET', 'me', { cookie: A.cookie });
ok('只看得到自己的收藏', JSON.stringify(r.data.favorites) === '[1]', r.data.favorites);
await call('POST', 'favorites', { body: { offer_id: 1, on: false }, cookie: A.cookie });
ok('取消收藏', q('select * from favorites where user_id = ?', 'g-111').length === 0 && q('select * from favorites').length === 1);

console.log('worker：投稿');
const sub = { brand_name: '迷客夏', category: '手搖飲', title: '珍珠鮮奶第二杯半價', deal_type: 'discount', detail: '',
  starts_at: todayTW(), ends_at: null, time_from: '17:00', time_to: '20:00', regions: ['台北市'], meal_slots: ['dinner', 'brunch'],
  payment_req: '限 LINE Pay', membership: '', source_url: 'https://www.instagram.com/p/abc' };
r = await call('POST', 'submit', { body: sub });
ok('沒登入不能投稿', r.status === 401);
r = await call('POST', 'submit', { body: { ...sub, status: 'approved', source_tier: 1, submitted_by: 'g-222', content_hash: 'h' }, cookie: A.cookie });
const mine = q("select * from offers where title = '珍珠鮮奶第二杯半價'")[0];
ok('投稿成功', r.status === 200 && !!mine, r);
ok('投稿一律待審核、記到自己名下、等級 4、沒有 content_hash（前端送什麼都沒用）',
  mine && mine.status === 'pending' && mine.submitted_by === 'g-111' && mine.source_tier === 4 && mine.content_hash === null, mine);
ok('不認得的時段丟掉、地區存成 JSON', mine && mine.meal_slots === '["dinner"]' && mine.regions === '["台北市"]', mine);
for (const [name, patch, msg] of [
  ['沒填店名', { brand_name: ' ' }, /店名要填/],
  ['分類亂填', { category: '餐飲' }, /類型要從清單裡選/],
  ['日期顛倒', { starts_at: '2099-12-10', ends_at: '2099-12-01' }, /結束那天比開始那天還早/],
  ['已經結束', { starts_at: null, ends_at: '2000-01-01' }, /已經結束/],
  ['時間只填一半', { time_to: null }, /開始跟結束/],
  ['網址不對', { source_url: 'javascript:alert(1)' }, /https:\/\//],
]) {
  const res = await call('POST', 'submit', { body: { ...sub, ...patch }, cookie: A.cookie });
  ok(`投稿${name}：400、${msg.source}`, res.status === 400 && msg.test(res.data.error), res.data);
}
for (let i = 0; i < 9; i++) await call('POST', 'submit', { body: { ...sub, title: '第' + i + '筆' }, cookie: A.cookie });
r = await call('POST', 'submit', { body: { ...sub, title: '第 11 筆' }, cookie: A.cookie });
ok('一天第 11 筆：擋下來，中文', r.status === 429 && r.data.error === '今天投稿太多次了，明天再來', r);
raw.prepare("update offers set created_at = '2000-01-01T00:00:00Z' where submitted_by = 'g-111'").run();
r = await call('POST', 'submit', { body: { ...sub, title: '隔天又能投' }, cookie: A.cookie });
ok('昨天投的不算今天的額度', r.status === 200);
r = await call('POST', 'submit', { body: { ...sub, title: '小華投的' }, cookie: B.cookie });
ok('別人不受我的額度影響', r.status === 200);
r = await call('POST', 'submit', { body: { ...sub, category: '特賣會', title: '沒地點的特賣會' }, cookie: B.cookie });
ok('特賣會沒寫地點：400、中文', r.status === 400 && /特賣會要寫地點/.test(r.data.error), r.data);
r = await call('POST', 'submit', { body: { ...sub, category: '特賣會', title: '有地點的特賣會', regions: ['台北市', '新北市'], venue_name: '台北世貿一館（台北市信義路五段 5 號）' }, cookie: B.cookie });
{ const x = q("select * from offers where title = '有地點的特賣會'")[0];
  ok('特賣會寫了地點：存地點、哪裡可以複選、經緯度先空著（匯出時查）', r.status === 200 && x.venue_name === '台北世貿一館（台北市信義路五段 5 號）' &&
    x.regions === '["台北市","新北市"]' && x.lat === null, x); }
r = await call('POST', 'submit', { body: { ...sub, category: '其他', deal_type: 'other', title: '寵物店買三送一', regions: ['全台', '台北市'] }, cookie: B.cookie });
{ const x = q("select * from offers where title = '寵物店買三送一'")[0];
  ok('類型、優惠種類都可以選「其他」；選了全台就只存全台', r.status === 200 && x.category === '其他' && x.deal_type === 'other' && x.regions === '["全台"]', x); }
r = await call('GET', 'my-submissions', { cookie: A.cookie });
ok('我投過的：最多 5 筆、只有自己的、最新的在前', r.data.items.length === 5 && r.data.items[0].title === '隔天又能投' &&
  !r.data.items.some(x => x.title === '小華投的'), r.data.items.map(x => x.title));

console.log('worker：審核');
r = await call('GET', 'review', { cookie: A.cookie });
ok('不是管理員：403 中文', r.status === 403 && /只有管理員/.test(r.data.error));
raw.exec("insert into admins(email) values ('me@example.com')");
r = await call('GET', 'me', { cookie: A.cookie });
ok('admins 表有我的 Gmail（大小寫不同也算）：admin true', r.data.admin === true);
r = await call('GET', 'review', { cookie: A.cookie });
const pend = r.data.items;
ok('管理員看得到全部待審核（含別人投的、特賣會、其他）', r.status === 200 && pend.length === 14 && pend.some(x => x.title === '小華投的'), pend.length);
ok('待審核的格式跟 offers.json 一樣（地區是陣列、投稿人不露出帳號）', Array.isArray(pend[0].regions) && pend[0].submitted_by === true, pend[0]);
const idA = pend.find(x => x.title === '隔天又能投').id, idB = pend.find(x => x.title === '小華投的').id;
r = await call('POST', 'review', { body: { ids: [idA], status: 'approved' }, cookie: A.cookie });
ok('上架', r.status === 200 && q('select status from offers where id = ?', idA)[0].status === 'approved');
const st = id => q('select status from offers where id = ?', id)[0].status;
ok('上架時記下時間（網頁靠這個馬上看到新上架的）', /^\d{4}-.*\.\d{3}Z$/.test(q('select reviewed_at from offers where id = ?', idA)[0].reviewed_at));
r = await call('POST', 'review', { body: { ids: [idB], status: 'rejected' }, cookie: A.cookie });
ok('不要', st(idB) === 'rejected');
r = await call('POST', 'review', { body: { ids: [idA], status: 'rejected' }, cookie: A.cookie });
ok('已上架的可以下架', r.status === 200 && st(idA) === 'rejected');
r = await call('POST', 'review', { body: { ids: [idA], status: 'approved' }, cookie: A.cookie });
ok('不要的可以改回上架', st(idA) === 'approved');
raw.exec("update offers set status = 'expired' where id = 1");
await call('POST', 'review', { body: { ids: [1], status: 'approved' }, cookie: A.cookie });
ok('過期的不會被改回上架', st(1) === 'expired');
r = await call('POST', 'review', { body: { ids: [idA], status: 'bogus' }, cookie: A.cookie });
ok('不認得的狀態：400', r.status === 400);
r = await call('POST', 'review', { body: { ids: [2], status: 'approved' }, cookie: B.cookie });
ok('一般人不能審核', r.status === 403);

console.log('worker：審核分頁、編輯');
r = await call('GET', 'review?status=approved', { cookie: A.cookie });
ok('已上架分頁：列出上架中的、附上各分頁數量', r.status === 200 && r.data.items.some(x => x.id === idA) &&
  r.data.items.every(x => x.status === 'approved') && r.data.counts.approved === r.data.items.length && r.data.counts.rejected === 1, r.data.counts);
r = await call('GET', 'review?status=rejected', { cookie: A.cookie });
ok('不要的分頁', r.data.items.length === 1 && r.data.items[0].id === idB);
r = await call('GET', 'review?status=hack', { cookie: A.cookie });
ok('不存在的分頁：400', r.status === 400);
r = await call('POST', 'offer', { body: { ...sub, id: idB, title: '改過的標題', starts_at: '2000-01-01', ends_at: '2000-01-02', status: 'approved' }, cookie: A.cookie });
const edited = q('select * from offers where id = ?', idB)[0];
ok('管理員編輯：欄位改了、可以順便上架、舊日期也能存', r.status === 200 && edited.title === '改過的標題' && edited.status === 'approved' &&
  edited.ends_at === '2000-01-02' && r.data.item.title === '改過的標題', r.data);
ok('編輯不會改到投稿人跟來源等級', edited.submitted_by === 'g-222' && edited.source_tier === 4);
r = await call('POST', 'offer', { body: { ...sub, id: idB, category: '亂填' }, cookie: A.cookie });
ok('編輯也檢查欄位', r.status === 400 && /類型/.test(r.data.error));
r = await call('POST', 'offer', { body: { ...sub, id: 99999 }, cookie: A.cookie });
ok('編輯不存在的：404', r.status === 404);
r = await call('POST', 'offer', { body: { ...sub, id: idB }, cookie: B.cookie });
ok('一般人不能編輯', r.status === 403);
const before = q("select count(*) n from offers where submitted_by = 'g-111' and status = 'approved'")[0].n;
for (let i = 0; i < 11; i++) r = await call('POST', 'submit', { body: { ...sub, title: '管理員自己投 ' + i }, cookie: A.cookie });
ok('管理員投稿直接上架、不受每天 10 筆限制', r.status === 200 && r.data.approved === true &&
  q("select count(*) n from offers where submitted_by = 'g-111' and status = 'approved'")[0].n === before + 11);

console.log('worker：意見回饋');
r = await call('POST', 'feedback', { body: { kind: 'bug', message: '選日期按了會跳掉', contact: 'me@ig', page: '/?o=1', ua: 'iPhone' } });
ok('不用登入就能送回饋', r.status === 200 && q('select kind, message, contact, page, user_id, status from feedback').length === 1 &&
  q('select user_id from feedback')[0].user_id === null && q('select status from feedback')[0].status === 'new');
r = await call('POST', 'feedback', { body: { kind: 'idea', message: '好' } });
ok('太短：400 中文', r.status === 400 && /多寫幾個字/.test(r.data.error));
r = await call('POST', 'feedback', { body: { kind: 'hack', message: '這是一則建議喔' } });
ok('類型不對：400', r.status === 400);
r = await call('POST', 'feedback', { body: { kind: 'idea', message: 'x'.repeat(1001) } });
ok('太長：400', r.status === 400 && /1000/.test(r.data.error));
r = await call('POST', 'feedback', { body: { kind: 'idea', message: '別的網站送來的' }, origin: 'https://evil.example.com' });
ok('別的網站不能送', r.status === 403);
r = await call('POST', 'feedback', { cookie: A.cookie, body: { kind: 'idea', message: '想要可以篩捷運站' } });
ok('登入的人送：記是誰', r.status === 200 && q("select user_id from feedback where message = '想要可以篩捷運站'")[0].user_id !== null);
for (let i = 0; i < 9; i++) await call('POST', 'feedback', { cookie: A.cookie, body: { kind: 'other', message: `第 ${i} 則回饋內容` } });
r = await call('POST', 'feedback', { cookie: A.cookie, body: { kind: 'other', message: '第 11 則回饋內容' } });
ok('同一個人一天最多 10 則', r.status === 429);
raw.exec("insert into feedback(kind, message, created_at) values ('idea', '昨天的', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'))");
r = await call('GET', 'feedback');
ok('沒登入看不到回饋', r.status === 401);
r = await call('GET', 'my-feedback', { cookie: A.cookie });
ok('我的回報：只看得到自己送的、有處理狀態', r.status === 200 && r.data.items.length === 10 && r.data.items.every(x => x.status === 'new') && !('user_id' in r.data.items[0]));
r = await call('GET', 'my-feedback');
ok('沒登入看不到我的回報', r.status === 401);

console.log('worker：大家分享的折扣碼');
r = await call('POST', 'code', { body: { brand: '肯德基', code: '26851', what: '炸雞兩塊＋薯餅 100 元' } });
ok('沒登入不能分享折扣碼', r.status === 401);
const B2 = await loginAs({ sub: 'g-code', email: 'coder@example.com', name: '分享王' });
r = await call('POST', 'code', { cookie: B2.cookie, body: { brand: '肯德基', code: ' 268 51 ', what: '炸雞兩塊＋薯餅 100 元', channel: '現場', ends_at: '2099-12-31', source_url: 'https://www.kfcclub.com.tw/Coupon' } });
ok('登入的人分享：待審、代碼去掉空白', r.status === 200 && r.data.approved === false && q("select code, status, channel from codes")[0].code === '26851' && q('select status from codes')[0].status === 'pending');
r = await call('POST', 'code', { cookie: B2.cookie, body: { brand: '肯德基', code: '26851', what: '重複的' } });
ok('同一家同一個代碼：409 中文', r.status === 409 && /已經有人分享/.test(r.data.error));
for (const [b, why] of [[{ brand: '', code: 'AB', what: '好' + '康' }, '店名'], [{ brand: '肯德基', code: 'A', what: '好康' }, '代碼'], [{ brand: '肯德基', code: 'AB12', what: '' }, '拿到什麼'],
  [{ brand: '肯德基', code: 'AB13', what: '好康', ends_at: '2000-01-01' }, '過期'], [{ brand: '肯德基', code: 'AB14', what: '好康', source_url: 'javascript:alert(1)' }, '網址']]) {
  r = await call('POST', 'code', { cookie: B2.cookie, body: b });
  ok(`欄位不對（${why}）：400 中文`, r.status === 400 && r.data.error.includes(why), r.data);
}
r = await call('GET', 'codes');
const real = x => (x.data.items || []).filter(c => c.id < 9000000);          // 蜜罐浮水印 id >= 9000000，算數時排掉
const canary = x => (x.data.items || []).filter(c => c.id >= 9000000);
ok('還沒審的不公開', r.status === 200 && real(r).length === 0);
ok('公開代碼一律帶兩個蜜罐浮水印（護城河 L4）', canary(r).length === 2 && canary(r).some(c => c.code === 'MUYE18'));
r = await call('GET', 'codes-admin', { cookie: B2.cookie });
ok('不是管理員看不到待審的代碼', r.status === 403);
r = await call('GET', 'codes-admin', { cookie: A.cookie });
const codeId = r.data.items[0].id;
ok('管理員看得到待審、誰分享的', r.data.pending === 1 && r.data.items[0].by === '分享王' && r.data.items[0].status === 'pending');
r = await call('POST', 'code-review', { cookie: A.cookie, body: { id: codeId, status: 'approved' } });
r = await call('GET', 'codes');
ok('公開之後大家看得到（不露出分享人）', real(r).length === 1 && real(r)[0].code === '26851' && !('submitted_by' in real(r)[0]));
r = await call('POST', 'code-vote', { body: { id: codeId, v: 'up' }, ip: '1.1.1.1' });
await call('POST', 'code-vote', { body: { id: codeId, v: 'down' }, ip: '2.2.2.2' });
await call('POST', 'code-vote', { body: { id: codeId, v: 'down', undo: true }, ip: '2.2.2.2' });
await call('POST', 'code-vote', { body: { id: codeId, v: 'up' }, ip: '1.1.1.1' });
ok('還能用／不能用了：不用登入、可以收回', r.status === 200 && JSON.stringify(q(`select up, down from codes where id = ${codeId}`)[0]) === '{"up":1,"down":0}');
r = await call('POST', 'code-vote', { body: { id: codeId, v: 'up' }, origin: 'https://evil.example.com' });
ok('別的網站不能灌票', r.status === 403);
ok('按還能用：記下最近回報的時間', !!q(`select last_up from codes where id = ${codeId}`)[0].last_up && q(`select last_down from codes where id = ${codeId}`)[0].last_down !== null);
for (let i = 0; i < 12; i++) await call('POST', 'code', { cookie: B2.cookie, body: { brand: `店${i}`, code: `CODE${i}`, what: '測試用的代碼' } });
ok('一般人一天分享超過 10 個也可以（只擋程式灌）', q("select count(*) as n from codes where code like 'CODE%'")[0].n === 12);
r = await call('POST', 'code', { cookie: B2.cookie, body: { brand: 'Uber Eats', code: 'REF-ME', what: '用我的碼首單折 100', kind: 'referral' } });
ok('個人推薦碼：記成 referral', r.status === 200 && q("select kind from codes where code = 'REF-ME'")[0].kind === 'referral');
r = await call('POST', 'code', { cookie: B2.cookie, body: { brand: 'uber eats', code: 'REF-KOL', what: '某 YouTuber 的推薦碼', kind: 'referral', owner: '某 YouTuber' } });
ok('推薦碼不一定是自己的：同一家可以再分享別人的、記下是誰的', r.status === 200 && q("select owner from codes where code = 'REF-KOL'")[0].owner === '某 YouTuber');
r = await call('POST', 'code', { cookie: B2.cookie, body: { brand: 'foodpanda', code: 'PUB-OWN', what: '大家都能用的', owner: '亂填' } });
ok('大家都能用的代碼不記「誰的」', q("select owner from codes where code = 'PUB-OWN'")[0].owner === '');
r = await call('GET', 'codes-admin', { cookie: A.cookie });
ok('管理員看得到哪個是推薦碼', r.data.items.find(x => x.code === 'REF-ME').kind === 'referral');
r = await call('POST', 'code', { cookie: A.cookie, body: { brand: 'foodpanda', code: 'PANDA100', what: '新用戶首單折 100', channel: '外送' } });
ok('管理員分享：直接公開', r.data.approved === true && q("select status from codes where code = 'PANDA100'")[0].status === 'approved');
r = await call('POST', 'code-review', { cookie: A.cookie, body: { id: codeId, status: 'rejected' } });
r = await call('GET', 'codes');
ok('管理員拿掉：大家就看不到', r.data.items.every(x => x.id !== codeId));

console.log('worker：剛上架的馬上看得到');
const since = '2000-01-01T00:00:00.000Z';
r = await call('GET', 'changes?since=' + since);
ok('不用登入就能問「這之後改過哪些」', r.status === 200 && r.data.items.some(x => x.id === idA && x.status === 'approved') &&
  r.data.items.some(x => x.id === idB), r.data.items.length);
const future = new Date(Date.now() + 60e3).toISOString();
r = await call('GET', 'changes?since=' + future);
ok('之後沒改過：空的', r.data.items.length === 0);
r = await call('GET', 'changes?since=yesterday');
ok('時間格式不對：400', r.status === 400);
const store = new Map();
const fakeCache = { match: async k => store.get(k.url), put: async (k, v) => { store.set(k.url, v); } };
const viaCache = async () => handle(new Request(ORIGIN + '/api/changes?since=' + since, { headers: { 'User-Agent': UA, 'Sec-Fetch-Site': 'same-origin' } }), ENV, { fetch: fakeFetch, cache: fakeCache });
const first = await viaCache();
raw.exec(`update offers set reviewed_at = '${new Date().toISOString()}', title = '快取之後才改' where id = ${idA}`);
const second = await (await viaCache()).json();
ok('同一個時間點一分鐘內走快取，不重查資料庫', first.headers.get('Cache-Control') === 'public, max-age=60' &&
  !second.items.some(x => x.title === '快取之後才改'));

console.log('worker：在線人數、熱度');
r = await call('POST', 'ping', { body: { first: true } });
await call('POST', 'ping', { body: { first: false } });
await call('POST', 'ping', { body: {} });
r = await call('GET', 'pulse');
ok('不用登入就能看熱度', r.status === 200 && typeof r.data.online === 'number');
ok('目前約幾人：這 5 分鐘送了 3 次「我在」', r.data.online === 3, r.data);
ok('今天幾人來過：只算 first 的那一次', r.data.today === 1, r.data);
ok('每筆幾人收藏（只算上架中的）', r.data.favs[2] === 1 && Object.keys(r.data.favs).every(id => q('select status from offers where id = ?', Number(id))[0].status === 'approved'), r.data.favs);
ok('最近動態：有收藏也有新上架，新的在前、不露出是誰', r.data.recent.some(x => x.kind === 'fav') && r.data.recent.some(x => x.kind === 'new') &&
  r.data.recent.every((x, i, a) => i === 0 || a[i - 1].t >= x.t) && !JSON.stringify(r.data.recent).includes('g-111'), r.data.recent);
ok('熱度快取一分鐘', r.status === 200);
r = await call('POST', 'ping', { body: { first: true }, origin: 'https://evil.example.com' });
ok('別的網站不能灌在線人數', r.status === 403);

console.log('worker：網友提議、信任名單');
const tA = () => q('select * from offers where id = ?', idA)[0];
const edit = { ...sub, title: '網友說標題要這樣改', starts_at: '2026-01-01', ends_at: null, time_from: null, time_to: null };
r = await call('POST', 'propose', { body: { offer_id: idA, kind: 'edit', fields: edit, reason: '', source: 'https://x.com/1' }, cookie: B.cookie });
ok('提議沒寫理由：擋下來', r.status === 400 && /理由/.test(r.data.error));
r = await call('POST', 'propose', { body: { offer_id: idA, kind: 'edit', fields: edit, reason: '標題寫錯', source: ' ' }, cookie: B.cookie });
ok('提議沒寫資料來源：擋下來', r.status === 400 && /資料來源/.test(r.data.error));
r = await call('POST', 'propose', { body: { offer_id: 99999, kind: 'remove', reason: 'x', source: 'y' }, cookie: B.cookie });
ok('提議不存在的優惠：404', r.status === 404);
r = await call('POST', 'propose', { body: { offer_id: idA, kind: 'edit', fields: edit, reason: '標題寫錯', source: '全家門市海報' } });
ok('沒登入不能提議', r.status === 401);
const titleBefore = tA().title;
r = await call('POST', 'propose', { body: { offer_id: idA, kind: 'edit', fields: edit, reason: '標題寫錯', source: '全家門市海報' }, cookie: B.cookie });
ok('提議修改：送出、還沒套用', r.status === 200 && r.data.applied === false && tA().title === titleBefore, r.data);
r = await call('GET', 'review?status=proposals', { cookie: B.cookie });
ok('一般人看不到提議清單', r.status === 403);
r = await call('GET', 'review?status=proposals', { cookie: A.cookie });
const prop = r.data.items.find(x => x.offer_id === idA && x.status === 'pending');
ok('管理員看得到提議：原本的、想改成的、理由、來源、誰提的、被採用過幾次', prop && prop.offer.title === titleBefore &&
  prop.payload.title === '網友說標題要這樣改' && prop.reason === '標題寫錯' && prop.source === '全家門市海報' && prop.by.name === '小華' &&
  typeof prop.by.approved === 'number' && r.data.counts.proposals >= 1, prop);
r = await call('POST', 'proposal', { body: { id: prop.id, action: 'approve' }, cookie: A.cookie });
ok('採用：優惠改了、時間更新（網站一分鐘內看得到）', r.status === 200 && tA().title === '網友說標題要這樣改' && tA().reviewed_at > '2026' && r.data.offer.title === '網友說標題要這樣改');
r = await call('POST', 'proposal', { body: { id: prop.id, action: 'approve' }, cookie: A.cookie });
ok('同一個提議不能採用兩次', r.status === 409);
r = await call('POST', 'propose', { body: { offer_id: idA, kind: 'remove', reason: '活動已經結束', source: 'https://example.com/end' }, cookie: B.cookie });
r = await call('GET', 'review?status=proposals', { cookie: A.cookie });
const rm = r.data.items.find(x => x.kind === 'remove' && x.status === 'pending');
r = await call('POST', 'proposal', { body: { id: rm.id, action: 'reject' }, cookie: A.cookie });
ok('不採用下架提議：優惠還在', r.status === 200 && tA().status === 'approved');
r = await call('POST', 'proposal', { body: { id: rm.id, action: 'approve' }, cookie: B.cookie });
ok('一般人不能審提議', r.status === 403);

r = await call('GET', 'trust', { cookie: A.cookie });
ok('信任名單預設關著、門檻 3 次', r.status === 200 && r.data.auto === false && r.data.threshold === 3);
const bInfo = r.data.users.find(u => u.name === '小華');
ok('名單列出投稿、提議過的人跟被採用、沒被採用的次數', bInfo && bInfo.approved >= 1 && bInfo.rejected >= 1, r.data.users);
r = await call('POST', 'trust', { body: { auto: true, threshold: 1 }, cookie: A.cookie });
ok('打開信任名單、門檻 1 次', r.data.auto === true && r.data.threshold === 1);
r = await call('POST', 'propose', { body: { offer_id: idA, kind: 'edit', fields: { ...edit, title: '信任的人直接改' }, reason: '補資訊', source: 'https://example.com/2' }, cookie: B.cookie });
ok('被採用過 1 次以上：提議直接套用', r.data.applied === true && tA().title === '信任的人直接改');
r = await call('GET', 'review?status=proposals', { cookie: A.cookie });
const autoP = r.data.items.find(x => x.auto && x.payload && x.payload.title === '信任的人直接改');
ok('自動通過的看得到', !!autoP && autoP.status === 'approved');
r = await call('POST', 'proposal', { body: { id: autoP.id, action: 'undo' }, cookie: A.cookie });
ok('復原：改回原本的', r.status === 200 && tA().title === '網友說標題要這樣改');
await call('POST', 'trust', { body: { user_id: 'g-222', mode: 'never' }, cookie: A.cookie });
r = await call('POST', 'propose', { body: { offer_id: idA, kind: 'remove', reason: '重複了', source: '同一頁上面' }, cookie: B.cookie });
ok('設成「一律要審」：就算通過很多次也要審', r.data.applied === false && tA().status === 'approved');
await call('POST', 'trust', { body: { user_id: 'g-222', mode: 'always' }, cookie: A.cookie });
await call('POST', 'trust', { body: { auto: false, threshold: 3 }, cookie: A.cookie });
r = await call('POST', 'submit', { body: { ...sub, title: '一律通過的人投的' }, cookie: B.cookie });
ok('設成「一律通過」：信任名單關著也直接上架', r.data.approved === true && q("select status from offers where title = '一律通過的人投的'")[0].status === 'approved');
await call('POST', 'trust', { body: { user_id: 'g-222', mode: null }, cookie: A.cookie });
r = await call('POST', 'trust', { body: { auto: true }, cookie: B.cookie });
ok('一般人不能改信任名單', r.status === 403);
r = await call('GET', 'my-submissions', { cookie: B.cookie });
ok('我投過的也列出提議跟被採用幾次', Array.isArray(r.data.proposals) && r.data.proposals.length > 0 && r.data.approved >= 1, r.data);

console.log('worker：還能用嗎');
const okId = q("select id from offers where status = 'approved' order by id limit 1")[0].id;
r = await call('POST', 'vote', { body: { offer_id: okId, v: 'up' }, ip: '1.1.1.1' });
ok('不用登入就能按「還能用」', r.status === 200 && r.data.up === 1 && r.data.down === 0, r.data);
await call('POST', 'vote', { body: { offer_id: okId, v: 'down' }, ip: '2.2.2.2' });
await call('POST', 'vote', { body: { offer_id: okId, v: 'down' }, ip: '3.3.3.3' });
r = await call('POST', 'vote', { body: { offer_id: okId, v: 'down', undo: true }, ip: '3.3.3.3' });
ok('「不能用了」也算、可以收回', r.data.down === 1 && r.data.up === 1, r.data);
r = await call('POST', 'vote', { body: { offer_id: okId, v: 'down' }, ip: '2.2.2.2' });
ok('同一個人一天按好幾次只算一次（防灌票）', r.status === 200 && r.data.down === 1, r.data);
r = await call('POST', 'vote', { body: { offer_id: okId, v: 'up', undo: true }, ip: '9.9.9.9' });
ok('不能收回別人按的', r.data.up === 1, r.data);
r = await call('POST', 'vote', { body: { offer_id: okId, v: 'up', undo: true }, ip: '1.1.1.1' });
r = await call('POST', 'vote', { body: { offer_id: okId, v: 'up', undo: true }, ip: '1.1.1.1' });
ok('收回不會變成負的', r.data.up === 0, r.data);
await call('POST', 'vote', { body: { offer_id: okId, v: 'up' }, ip: '1.1.1.1' });
// 一天回報上限（VOTE_DAILY_CAP）：會改到其他優惠的票數、影響後面的測試，這裡不測
r = await call('POST', 'vote', { body: { offer_id: okId, v: 'meh' } });
ok('亂送：400', r.status === 400);
const pendId = q("select id from offers where status = 'pending' limit 1")[0];
if (pendId) { r = await call('POST', 'vote', { body: { offer_id: pendId.id, v: 'up' } }); ok('還沒上架的不能投', r.status === 404); }
r = await call('POST', 'vote', { body: { offer_id: okId, v: 'up' }, origin: 'https://evil.example.com' });
ok('別的網站不能灌票', r.status === 403);
r = await call('GET', 'pulse');
ok('熱度裡有總數：累計優惠、會員、來過人次、收藏、回報', r.data.totals && r.data.totals.offers >= 1 && r.data.totals.users >= 1 && typeof r.data.totals.visits === 'number' && typeof r.data.totals.favs === 'number' && r.data.totals.reports >= 1, r.data.totals);
ok('熱度裡有每筆的票數、最近動態有「有人說還能用」', r.data.votes && JSON.stringify(r.data.votes[okId]) === '[1,1]' && r.data.recent.some(x => x.kind === 'works'), r.data.votes);
r = await call('GET', 'review?status=approved', { cookie: A.cookie });
ok('管理員已上架分頁看得到票數', r.data.items.find(x => x.id === okId).votes_down === 1);

console.log('worker：點閱人數、爬蟲自動上架');
r = await call('POST', 'ping', { body: { t: [`o:${okId}`, 'btn:share', 'btn:share', 'btn:亂塞的', 'x:1', `o:${okId}`] } });
await call('POST', 'track', { body: { t: [`o:${okId}`, 'btn:fav'] } });
{ const p = await call('GET', 'pulse');
  ok('熱度裡有「最近 7 天點開最多」給跑馬燈', Array.isArray(p.data.hot) && p.data.hot[0] && p.data.hot[0].id === okId && p.data.hot[0].n >= 2, p.data.hot); }
ok('點閱併在 ping 裡送、關網頁前另外送；不在清單上的丟掉', r.status === 200 &&
  JSON.stringify(q('select key, n from stats order by key')) === JSON.stringify([{ key: 'btn:fav', n: 1 }, { key: 'btn:share', n: 1 }, { key: `o:${okId}`, n: 2 }]),
  q('select key, n from stats'));
r = await call('POST', 'track', { body: { t: Array.from({ length: 100 }, (_, i) => `o:${100000 + i}`) } });
ok('一次最多記 40 個', r.data.n === 40);
r = await call('POST', 'track', { body: { t: ['btn:fav'] }, origin: 'https://evil.example.com' });
ok('別的網站不能灌點閱', r.status === 403);
r = await call('GET', 'stats?days=7');
ok('沒登入看不到點閱', r.status === 401 || r.status === 403);
r = await call('GET', 'stats?days=7', { cookie: A.cookie });
ok('管理員看點閱：按鈕、各優惠（帶品牌）、每天來過幾人', r.status === 200 && r.data.buttons.map(b => b.key).sort().join() === 'fav,share' &&
  r.data.offers[0].id === okId && r.data.offers[0].n === 2 && !!r.data.offers[0].brand_name && Array.isArray(r.data.visits), r.data);
r = await call('GET', 'review?status=pending', { cookie: A.cookie });
ok('審核頁帶出爬蟲自動上架的設定（預設關）', r.data.crawl_auto === false);
r = await call('POST', 'crawl-auto', { body: { on: true } });
ok('不是管理員不能改', r.status === 401 || r.status === 403);
r = await call('POST', 'crawl-auto', { body: { on: true }, cookie: A.cookie });
ok('管理員打開爬蟲自動上架', r.data.on === true && q("select value from meta where key = 'crawl_auto'")[0].value === '1');
raw.exec(`insert into auto_published(offer_id, at) values (${okId}, '2026-11-11T00:00:00.000Z')`);
r = await call('GET', 'review?status=approved', { cookie: A.cookie });
ok('已上架標出哪些是爬蟲自動上架的', r.data.crawl_auto === true && r.data.items.find(x => x.id === okId).auto_crawl === 1);
r = await call('POST', 'crawl-auto', { body: { on: false }, cookie: A.cookie });
ok('關掉', r.data.on === false);
r = await call('GET', 'feedback', { cookie: A.cookie });
ok('管理員看回饋：新的排前面、寫出幾則新的、誰送的', r.status === 200 && r.data.new === 12 && r.data.items[0].status === 'new' &&
  r.data.items.some(x => x.message === '選日期按了會跳掉' && x.contact === 'me@ig' && x.page === '/?o=1' && x.by === '') &&
  r.data.items.some(x => x.message === '想要可以篩捷運站' && x.by === '小明'), r.data.new);
const fbId = r.data.items.find(x => x.message === '選日期按了會跳掉').id;
r = await call('POST', 'feedback-done', { body: { id: fbId, done: true }, cookie: A.cookie });
ok('標成處理好了', r.status === 200 && q(`select status from feedback where id = ${fbId}`)[0].status === 'done');
r = await call('POST', 'feedback-done', { body: { id: 99999, done: true }, cookie: A.cookie });
ok('不存在的：404', r.status === 404);

console.log('worker：登出、其他');
r = await call('POST', 'logout', { cookie: A.cookie });
ok('登出：清掉 cookie', r.status === 200 && /Max-Age=0/.test(r.setCookie));
r = await call('GET', 'me', { cookie: A.cookie });
ok('登出後舊 cookie 沒用了', r.data.user === null);
r = await call('GET', 'nope');
ok('不存在的功能：404 中文', r.status === 404 && /找不到/.test(r.data.error));
r = await handle(new Request(ORIGIN + '/api/me'), { GOOGLE_CLIENT_ID: CLIENT }, { fetch: fakeFetch });
ok('資料庫沒綁上：503 中文', r.status === 503 && /資料庫還沒準備好/.test((await r.json()).error));
resetJwksCache();

console.log('分享頁 /o/<編號>：預覽是這個優惠');
{
  const { onRequest } = await import('../functions/o/[id].js');
  const assets = { fetch: async u => { const p = new URL(u).pathname;
    if (p === '/offers.json') return new Response(JSON.stringify({ offers: [{ id: 7, brand_name: '星巴克', title: '大杯<買一送一>', ends_at: '2026-11-20', regions: ['全台'], detail: '' }] }));
    return new Response('', { status: p === '/og/7.png' ? 200 : 404 }); } };
  const page = async id => (await onRequest({ request: new Request(ORIGIN + '/o/' + id), env: { ASSETS: assets }, params: { id } })).text();
  const h = await page('7');
  ok('標題是品牌＋優惠（有轉義）', h.includes('<meta property="og:title" content="星巴克：大杯&lt;買一送一&gt;｜好康地圖">'), h.slice(0, 400));
  ok('預覽圖用這個優惠的 og/7.png、說明寫幾號結束', h.includes(`content="${ORIGIN}/og/7.png"`) && /11\/20 結束・全台/.test(h));
  ok('一般人打開跳到 /?o=7', h.includes(`location.replace("${ORIGIN}/?o=7")`));
  const g = await page('99');
  ok('已經下架的：用首頁的圖、跳回首頁', g.includes(`content="${ORIGIN}/og.png"`) && g.includes(`location.replace("${ORIGIN}/")`) && /已經結束/.test(g));
}

// ---- 反爬：蜜罐＋偵測記錄（護城河 A1+A2，2026-12-22）----
{
  const AD = await loginAs();                         // 前面 A 已經登出，這裡重新登入一個管理員
  const NB = await loginAs({ sub: 'g-nb', email: 'nb@example.com', name: '路人' });
  const before = q('select count(*) as n from bot_hits')[0].n;
  r = await call('GET', 'offers-all', { ip: '9.9.9.9' });
  ok('踩到蜜罐：回 404（裝成壞連結）', r.status === 404);
  ok('踩到蜜罐：後端記一筆', q('select count(*) as n from bot_hits')[0].n === before + 1);
  const row = q('select ip_hash, path, note from bot_hits order by id desc limit 1')[0];
  ok('記的是蜜罐路徑、不是原始 IP', row.note === 'honeypot:offers-all' && row.path === '/api/offers-all' && row.ip_hash !== '9.9.9.9' && row.ip_hash.length === 16);
  await call('GET', 'export', { ip: '9.9.9.9' });     // 同一個 IP 再踩一次
  await call('GET', 'database', { ip: '8.8.8.8' });
  await call('GET', 'codes');                         // 正常請求不該被記
  ok('正常請求（/api/codes）不會被記成爬蟲', q('select count(*) as n from bot_hits')[0].n === before + 3);

  r = await call('GET', 'bot-hits', { cookie: NB.cookie });
  ok('反爬報表：一般人看不到', r.status === 403);
  r = await call('GET', 'bot-hits', { cookie: AD.cookie });
  ok('反爬報表：管理員看得到、同一個 IP 併一組', r.status === 200 && r.data.total >= 3
    && r.data.byIp.some(x => x.n === 2) && r.data.recent[0].note.startsWith('honeypot:'));

  // 資料檔的門口（護城河 L2，worker/gate.mjs）
  const { dataFile, stamp, PER_DAY } = await import('./gate.mjs');
  const body = '{"offers":[{"id":1,"detail":"真的"},{"id":9000001,"detail":"假的"},{"id":9000002,"detail":"假二"}]}';
  const ASSETS = { fetch: async () => new Response(body, { headers: { ETag: '"x"', 'Content-Length': '999' } }) };
  const get = (h, ip, file = 'offers.json') => dataFile({ request: new Request(`${ORIGIN}/${file}`, { headers: { 'CF-Connecting-IP': ip, ...h } }), env: { ...ENV, ASSETS } });
  const web = { 'User-Agent': UA, 'Sec-Fetch-Site': 'same-origin' };
  let g = await get(web, '1.0.0.1'), d = await g.json();
  ok('門口：網頁自己讀的放行，內容對、不給共用快取', g.status === 200 && d.offers.length === 3 && d.offers[0].detail === '真的' && g.headers.get('Cache-Control') === 'private, no-cache' && !g.headers.get('Content-Length'));
  ok('門口：假優惠帶「月日＋代號」的券號，只有第一筆假的有', new RegExp('^券號 ' + todayTW().slice(5).replace('-', '') + '[0-9A-F]{6}。假的$').test(d.offers[1].detail) && d.offers[2].detail === '假二', d.offers);
  ok('門口：沒有假優惠時原樣', stamp('{"offers":[{"id":1,"detail":"a"}]}', 'X') === '{"offers":[{"id":1,"detail":"a"}]}');
  const st = async (h, ip, f) => (await get(h, ip, f)).status;
  ok('門口：舊瀏覽器沒有 Sec-Fetch-Site，看 Referer', await st({ 'User-Agent': UA, Referer: ORIGIN + '/' }, '1.0.0.2') === 200 && await st({ 'User-Agent': UA, Referer: 'https://copy.example/' }, '1.0.0.2') === 403);
  const n0 = q('select count(*) as n from bot_hits')[0].n;
  ok('門口：程式、AI 訓練爬蟲、沒寫是誰的都擋', (await Promise.all(['python-requests/2.31', 'Scrapy/2.11', 'curl/8', 'GPTBot/1.0', 'HeadlessChrome/140'].map((u, i) =>
    st({ 'User-Agent': u, 'Sec-Fetch-Site': 'same-origin' }, '2.0.0.' + i)))).every(x => x === 403) && await st({}, '2.0.0.9') === 403);
  ok('門口：別的網站來讀、直接開網址也擋，分店檔一樣', await st({ 'User-Agent': UA, 'Sec-Fetch-Site': 'cross-site' }, '2.0.1.1') === 403 && await st({ 'User-Agent': UA, 'Sec-Fetch-Site': 'none' }, '2.0.1.2') === 403 && await st({ 'User-Agent': UA }, '2.0.1.3', 'stores.json') === 403);
  ok('門口：擋下的都記了', q('select count(*) as n from bot_hits')[0].n === n0 + 9, q('select count(*) as n from bot_hits')[0].n - n0);
  for (let i = 0; i < 10; i++) await st({ 'User-Agent': 'curl/8' }, '2.0.2.1');
  ok('門口：同一個來源一直打，一分鐘最多記 3 筆', q('select count(*) as n from bot_hits')[0].n <= n0 + 9 + 6);
  let codes = []; for (let i = 0; i < 25; i++) codes.push(await st(web, '3.0.0.1'));
  ok('門口：一分鐘讀 20 次以上先擋', codes.slice(0, 18).every(x => x === 200) && codes.at(-1) === 429, codes);
  raw.prepare('update data_reads set n = ?').run(PER_DAY);
  ok('門口：一天讀太多次先擋', await st(web, '1.0.0.1') === 429);
  ok('門口：資料庫壞了照樣看得到優惠', (await dataFile({ request: new Request(ORIGIN + '/offers.json', { headers: web }), env: { ASSETS } })).status === 200);
  r = await handle(new Request(ORIGIN + '/api/codes', { headers: { 'User-Agent': 'python-requests/2.31', 'CF-Connecting-IP': '4.0.0.1' } }), ENV, { fetch: fakeFetch });
  ok('程式直接打公開的清單：擋掉', r.status === 403);
  r = await handle(new Request(ORIGIN + '/api/changes?since=' + since, { headers: { 'User-Agent': UA, 'CF-Connecting-IP': '4.0.0.2' } }), ENV, { fetch: fakeFetch });
  ok('假裝成瀏覽器、但不是從網頁讀的：也擋掉', r.status === 403);
  raw.exec(`update offers set reviewed_at = '2026-01-01T00:00:00.000Z' where id = ${idB}`);
  r = await call('GET', 'changes?since=2000-01-01T00:00:00.000Z');
  ok('填很久以前的時間，也只給最近 3 天改過的', r.status === 200 && !r.data.items.some(x => x.id === idB));
  r = await call('GET', 'bot-hits', { cookie: AD.cookie });
  ok('反爬報表：分原因、說明是中文', r.data.why.some(x => x.label === '用程式抓' && x.n >= 5) && r.data.why.some(x => x.label === '踩到陷阱連結'));

  // 有人爬就發通知（webhook，10 分鐘最多一則、不含個資）
  const hookCalls = [];
  const recFetch = async (url, opt) => { if (String(url).includes('hook.example')) { hookCalls.push(String(opt && opt.body || '')); return { ok: true, json: async () => ({}) }; } return fakeFetch(url); };
  const HOOK_ENV = { ...ENV, BOT_ALERT_WEBHOOK: 'https://hook.example/abc' };
  raw.prepare("delete from meta where key = 'bot_alert_at'").run();        // 清掉冷卻時間，從頭算
  r = await handle(new Request(ORIGIN + '/api/offers-all', { headers: { 'CF-Connecting-IP': '7.7.7.7' } }), HOOK_ENV, { fetch: recFetch });
  ok('有人爬：發一則 webhook 通知、只報數量不含 IP', r.status === 404 && hookCalls.length === 1 && /疑似爬蟲/.test(hookCalls[0]) && !/7\.7\.7\.7/.test(hookCalls[0]));
  await handle(new Request(ORIGIN + '/api/export', { headers: { 'CF-Connecting-IP': '7.7.7.7' } }), HOOK_ENV, { fetch: recFetch });
  ok('10 分鐘內不重複發通知（只記錄）', hookCalls.length === 1);
  r = await handle(new Request(ORIGIN + '/api/database', { headers: { 'CF-Connecting-IP': '7.7.7.7' } }), ENV, { fetch: recFetch });
  ok('沒設 webhook 就只記錄、不發', r.status === 404 && hookCalls.length === 1);
}

// ---- 社群：網友留現場情報（B1，2026-12-23）----
console.log('worker：情報留言');
{
  raw.exec("insert into offers(id, brand_name, category, title, status) values (50, '路易莎', '咖啡', '買一送一', 'approved'), (51, '星巴克', '咖啡', '買一送一', 'approved')");
  const AD = await loginAs();                                         // me@example.com＝管理員
  const U = await loginAs({ sub: 'g-tip', email: 'tipper@example.com', name: '情報王' });
  await call('POST', 'trust', { body: { auto: false }, cookie: AD.cookie });   // 關掉自動信任，確保一般人要審

  r = await call('POST', 'tip', { body: { offer_id: 50, text: '現場要出示 App 會員頁才算' }, cookie: U.cookie });
  ok('留情報：要登入才行', (await call('POST', 'tip', { body: { offer_id: 50, text: '沒登入' } })).status === 401);
  ok('一般人留的情報：先待審、還不公開', r.status === 200 && r.data.approved === false);
  ok('太短的情報擋掉', (await call('POST', 'tip', { body: { offer_id: 50, text: '好' }, cookie: U.cookie })).status === 400);
  ok('優惠不存在：擋掉', (await call('POST', 'tip', { body: { offer_id: 999, text: '找不到的優惠' }, cookie: U.cookie })).status === 404);

  r = await call('GET', 'tips?offer_id=50');
  ok('待審的情報：一般人看不到', r.status === 200 && r.data.items.length === 0);

  const tid = q("select id from tips where offer_id = 50 order by id desc limit 1")[0].id;
  ok('情報報表：一般人看不到', (await call('GET', 'tips-admin', { cookie: U.cookie })).status === 403);
  r = await call('GET', 'tips-admin', { cookie: AD.cookie });
  ok('情報報表：管理員看得到、待審排前面', r.status === 200 && r.data.pending >= 1 && r.data.items[0].text.includes('App'));
  await call('POST', 'tip-review', { body: { id: tid, status: 'approved' }, cookie: AD.cookie });

  r = await call('GET', 'tips?offer_id=50');
  ok('公開後：大家看得到、只給網友＋時間不露真名', r.status === 200 && r.data.items.length === 1
    && r.data.items[0].text.includes('App') && r.data.items[0].by === undefined && r.data.items[0].user_id === undefined);

  // 覺得有幫助
  r = await call('POST', 'tip-vote', { body: { id: tid }, ip: '1.2.3.4' });
  ok('按有幫助：+1', r.status === 200 && r.data.helpful === 1);
  r = await call('POST', 'tip-vote', { body: { id: tid }, ip: '1.2.3.4' });
  ok('同一台同一天不重複加', r.data.helpful === 1);
  r = await call('POST', 'tip-vote', { body: { id: tid, undo: true }, ip: '1.2.3.4' });
  ok('收回有幫助：-1', r.data.helpful === 0);

  // 信任名單的人直接公開
  await call('POST', 'trust', { body: { user_id: 'g-tip', mode: 'always' }, cookie: AD.cookie });
  r = await call('POST', 'tip', { body: { offer_id: 51, text: '這家其實加碼到月底，問店員就知道' }, cookie: U.cookie });
  ok('信任名單的人：留了馬上公開', r.data.approved === true && (await call('GET', 'tips?offer_id=51')).data.items.length === 1);

  // pulse 帶出每個優惠的情報則數（給卡片用）
  const pz = await call('GET', 'pulse');
  ok('pulse 帶出情報則數', pz.data.tips && pz.data.tips['50'] === 1 && pz.data.tips['51'] === 1);

  // 管理員審核總表有「待審情報」數字
  const X = await loginAs({ sub: 'g-x2', email: 'x2@example.com' });
  await call('POST', 'tip', { body: { offer_id: 50, text: '另一則待審的情報內容' }, cookie: X.cookie });
  r = await call('GET', 'review?status=pending', { cookie: AD.cookie });
  ok('審核總表：帶出待審情報數', r.data.counts.tips >= 1);
}

// ---- 好康通知（Web Push，B3，2026-12-24）----
console.log('worker：好康通知');
{
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'B' + 'a'.repeat(86), auth: 'c'.repeat(22) } };
  const rows = () => q('select * from push_subs');
  const ip = '5.5.5.5';
  r = await call('POST', 'push-sub', { body: sub, ip });
  ok('打開通知：不用登入、存起來', r.status === 200 && rows().length === 1 && rows()[0].endpoint === sub.endpoint);
  ok('不記帳號、不記 IP', Object.keys(rows()[0]).sort().join() === 'auth,created_at,endpoint,p256dh');
  await call('POST', 'push-sub', { body: { ...sub, keys: { ...sub.keys, auth: 'd'.repeat(22) } }, ip });
  ok('同一個瀏覽器再登記：更新不重複', rows().length === 1 && rows()[0].auth === 'd'.repeat(22));
  for (const e of ['https://evil.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://127.0.0.1/', 'https://a@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8080/x', null])
    ok('不是瀏覽器廠商的推播位址擋掉：' + e, (await call('POST', 'push-sub', { body: { ...sub, endpoint: e }, ip })).status === 400);
  ok('金鑰格式不對擋掉', (await call('POST', 'push-sub', { body: { ...sub, keys: { p256dh: 'x', auth: 'y' } }, ip })).status === 400);
  ok('別的網站送來的擋掉', (await call('POST', 'push-sub', { body: sub, ip, origin: 'https://evil.example' })).status === 403);
  for (let i = 0; i < 60; i++) r = await call('POST', 'push-sub', { body: { ...sub, endpoint: sub.endpoint + i }, ip });
  ok('同一個人灌太多：擋掉', r.status === 429 && rows().length <= 60);
  r = await call('POST', 'push-unsub', { body: { endpoint: sub.endpoint }, ip });
  ok('關掉通知：刪掉那一筆', r.status === 200 && !rows().some(x => x.endpoint === sub.endpoint));
}

console.log(`\n${fail ? '✗' : '✓'} ${pass} 過 / ${fail} 失敗（台灣今天 ${todayTW()}）`);
process.exit(fail ? 1 : 0);
