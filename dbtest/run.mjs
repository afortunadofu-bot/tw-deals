import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// 測 repo 根目錄的 schema_v*.sql
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..') + path.sep;
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log(`${cond ? '  ✓' : '  ✗'} ${name}${cond ? '' : '  → ' + JSON.stringify(extra)}`); };
const q = async (sql, p) => (await db.query(sql, p)).rows;
const throws = async (sql) => { try { await db.exec(sql); return null; } catch (e) { return e.message; } };

// Supabase 本來就有的角色
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  -- Supabase 的 auth.users 跟 auth.uid()：用 request.jwt.claim.sub 模擬「現在是誰登入」
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;`);

for (const f of ['schema_v1.sql', 'schema_v2_crawl.sql', 'schema_v3_meal_slots.sql', 'schema_v4_auth_favorites.sql', 'schema_v5_submissions.sql', 'schema_v6_kinds.sql']) {
  const sql = fs.readFileSync(ROOT + f, 'utf8');
  for (const round of [1, 2]) {
    const err = await throws(sql);
    ok(`${f} 第 ${round} 次執行（可重複執行）`, !err, err);
  }
}

const today = (await q(`select (now() at time zone 'Asia/Taipei')::date::text d`))[0].d;
await db.exec(`
  insert into brands(name, category) values ('全家','超商');
  insert into offers(brand_name, category, title, status, starts_at, ends_at, content_hash) values
    ('全家','超商','進行中','approved', current_date - 3, current_date + 3, 'h1'),
    ('全家','超商','今天最後一天','approved', current_date - 3, (now() at time zone 'Asia/Taipei')::date, 'h2'),
    ('全家','超商','昨天結束','approved', current_date - 9, (now() at time zone 'Asia/Taipei')::date - 1, 'h3'),
    ('全家','超商','沒結束日','approved', null, null, 'h4'),
    ('全家','超商','待審核','pending', null, null, 'h5'),
    ('全家','超商','還沒開始','approved', current_date + 5, current_date + 9, 'h6');
`);
let titles = (await q(`select title from offers_active order by id`)).map(r => r.title);
ok('offers_active：已核可、還沒結束的才出現（含今天最後一天、還沒開始的）',
  JSON.stringify(titles) === JSON.stringify(['進行中', '今天最後一天', '沒結束日', '還沒開始']), titles);

ok('content_hash 重複會被擋', !!(await throws(`insert into offers(brand_name,category,title,content_hash) values ('x','超商','y','h1')`)));
ok('分類不在範圍內會被擋', !!(await throws(`insert into offers(brand_name,category,title) values ('x','百貨','y')`)));
ok('舊分類「餐飲」也會被擋', !!(await throws(`insert into offers(brand_name,category,title) values ('x','餐飲','y')`)));
ok('開始日在結束日之後會被擋', !!(await throws(`insert into offers(brand_name,category,title,starts_at,ends_at) values ('x','其他餐廳','y','2026-11-10','2026-11-01')`)));

const before = (await q(`select updated_at::text u from offers where content_hash='h4'`))[0].u;
await db.exec(`select pg_sleep(0.01); update offers set detail='改了' where content_hash='h4'`);
const after = (await q(`select updated_at::text u from offers where content_hash='h4'`))[0].u;
ok('改資料時 updated_at 自動更新', before !== after, [before, after]);

const n = (await q(`select public.expire_offers() n`))[0].n;
const st = Object.fromEntries((await q(`select content_hash, status from offers`)).map(r => [r.content_hash, r.status]));
ok('expire_offers 只把「昨天結束」那筆標成過期', n === 1 && st.h3 === 'expired' && st.h2 === 'approved' && st.h5 === 'pending', { n, st });

await db.exec(`update offers set meal_slots='{dinner}', time_from='17:00', time_to='20:59' where content_hash='h1'`);
const r1 = (await q(`select meal_slots, time_from::text tf from offers_active where title='進行中'`))[0];
ok('offers_active 帶出時段跟限定時間', JSON.stringify(r1.meal_slots) === '["dinner"]' && r1.tf === '17:00:00', r1);
ok('不認得的時段會被擋', !!(await throws(`update offers set meal_slots='{brunch}' where content_hash='h1'`)));

// 用 anon 身分（前端）讀
await db.exec(`set role anon`);
titles = (await q(`select title from offers order by id`)).map(r => r.title);
ok('anon 讀 offers 只看得到已核可的', !titles.includes('待審核') && !titles.includes('昨天結束'), titles);
ok('anon 讀得到 offers_active', (await q(`select count(*)::int c from offers_active`))[0].c === 4);
// 前端只 select 這些欄位（template.html 的 OFFER_COLS）；有一個 view 裡沒有，整個網站就讀不到優惠
const colsSrc = fs.readFileSync(ROOT + 'template.html', 'utf8').match(/const OFFER_COLS = ([^;]+);/)[1];
const cols = [...colsSrc.matchAll(/'([^']*)'/g)].map(m => m[1]).join('');
ok('前端要的欄位 offers_active 都有', !(await throws(`select ${cols} from offers_active`)), await throws(`select ${cols} from offers_active`));
ok('anon 不能寫 offers', !!(await throws(`insert into offers(brand_name,category,title) values ('x','其他餐廳','y')`)));
ok('anon 讀不到 crawl_articles', !!(await throws(`select * from crawl_articles`)));
ok('anon 不能呼叫 expire_offers', !!(await throws(`select public.expire_offers()`)));
await db.exec(`reset role`);

// ---- v4：收藏只看得到自己的、只有管理員能看待審核跟改狀態 ----
const A = '00000000-0000-0000-0000-00000000000a', B = '00000000-0000-0000-0000-00000000000b', ADM = '00000000-0000-0000-0000-0000000000ad';
await db.exec(`insert into auth.users values ('${A}','a@x'),('${B}','b@x'),('${ADM}','admin@x');
  insert into public.admins(user_id) values ('${ADM}');`);
const h1 = (await q(`select id from offers where content_hash='h1'`))[0].id;
const h5 = (await q(`select id from offers where content_hash='h5'`))[0].id;   // pending
const as = async (uid, fn) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
};
ok('A 可以收藏', !(await as(A, () => throws(`insert into favorites(user_id, offer_id) values ('${A}', ${h1})`))));
ok('A 不能幫 B 收藏', !!(await as(A, () => throws(`insert into favorites(user_id, offer_id) values ('${B}', ${h1})`))));
await db.exec(`insert into favorites(user_id, offer_id) values ('${B}', ${h1})`);
ok('A 只看得到自己的收藏', (await as(A, () => q(`select user_id from favorites`))).every(r => r.user_id === A));
ok('A 刪不掉 B 的收藏', (await as(A, async () => { await db.exec(`delete from favorites where user_id='${B}'`); return true; })) &&
   (await q(`select count(*)::int c from favorites where user_id='${B}'`))[0].c === 1);
ok('一般登入的人看不到待審核', (await as(A, () => q(`select id from offers where id=${h5}`))).length === 0);
ok('一般登入的人改不了狀態', (await as(A, async () => { await db.exec(`update offers set status='approved' where id=${h5}`); return true; })) &&
   (await q(`select status from offers where id=${h5}`))[0].status === 'pending');
ok('is_admin()：一般人 false、管理員 true',
   (await as(A, () => q(`select public.is_admin() v`)))[0].v === false && (await as(ADM, () => q(`select public.is_admin() v`)))[0].v === true);
ok('管理員看得到待審核', (await as(ADM, () => q(`select id from offers where id=${h5}`))).length === 1);
await as(ADM, () => db.exec(`update offers set status='approved' where id=${h5}`));
ok('管理員可以上架', (await q(`select status from offers where id=${h5}`))[0].status === 'approved');
ok('沒有人能從網站把自己加成管理員', !!(await as(A, () => throws(`insert into admins(user_id) values ('${A}')`))));
ok('anon 讀不到收藏', !!(await (async () => { await db.exec('set role anon'); try { return await throws('select * from favorites'); } finally { await db.exec('reset role'); } })()));

// ---- v5：網友投稿 ----
const sub = (title = '投稿測試') => `insert into offers(brand_name, category, title, status, submitted_by, source_tier)
  values ('示範店', '手搖飲', '${title}', 'pending', '${A}', 4)`;
ok('登入的人可以投稿', !(await as(A, () => throws(sub()))));
const mine = (await q(`select status, submitted_by, source_tier, content_hash from offers where title='投稿測試'`))[0];
ok('投稿是 pending、記到自己名下、可信度 4', mine.status === 'pending' && mine.submitted_by === A && mine.source_tier === 4, mine);
// 資料庫不是擋下來，而是在存進去之前直接改掉：想自己上架的會變回待審核、冒名的會記回自己名下
await as(A, () => db.exec(`insert into offers(brand_name, category, title, status, submitted_by) values ('x','咖啡','偷上架','approved','${A}')`));
ok('想投稿成已上架：存進去還是待審核', (await q(`select status from offers where title='偷上架'`))[0].status === 'pending');
await as(A, () => db.exec(`insert into offers(brand_name, category, title, status, submitted_by) values ('x','咖啡','冒名','pending','${B}')`));
ok('冒用別人名義投稿：存進去記回自己名下', (await q(`select submitted_by from offers where title='冒名'`))[0].submitted_by === A);
ok('投稿的人看得到自己審核中的', (await as(A, () => q(`select id from offers where title='投稿測試'`))).length === 1);
ok('別人看不到我審核中的投稿', (await as(B, () => q(`select id from offers where title='投稿測試'`))).length === 0);
ok('管理員看得到投稿', (await as(ADM, () => q(`select id from offers where title='投稿測試'`))).length === 1);
for (let i = 0; i < 7; i++) await as(A, () => db.exec(sub('投稿' + i)));
const limitErr = await as(A, () => throws(sub('第十一筆')));
ok('一天第 11 筆被擋，錯誤是中文', !!limitErr && /今天投稿太多次了/.test(limitErr), limitErr);
ok('爬蟲（沒登入身分）不受投稿限制、content_hash 留著',
   !(await throws(`insert into offers(brand_name, category, title, status, content_hash, source_tier) values ('7-11','超商','爬蟲寫的','pending','crawl-x', 2)`)) &&
   (await q(`select content_hash from offers where title='爬蟲寫的'`))[0].content_hash === 'crawl-x');

// ---- v6：分類 ----
ok('新分類「量販超市」可以存', !(await throws(`insert into offers(brand_name,category,title,content_hash) values ('全聯','量販超市','美式14杯369元','v6a')`)));

console.log(`\n${fail ? '✗' : '✓'} ${pass} 過 / ${fail} 失敗（台灣今天 ${today}）`);
process.exit(fail ? 1 : 0);
