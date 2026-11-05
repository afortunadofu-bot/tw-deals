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

for (const f of ['schema_v1.sql', 'schema_v2_crawl.sql', 'schema_v3_meal_slots.sql', 'schema_v4_auth_favorites.sql']) {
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

ok('content_hash 重複會被擋', !!(await throws(`insert into offers(brand_name,category,title,content_hash) values ('x','餐飲','y','h1')`)));
ok('分類不在範圍內會被擋', !!(await throws(`insert into offers(brand_name,category,title) values ('x','百貨','y')`)));
ok('開始日在結束日之後會被擋', !!(await throws(`insert into offers(brand_name,category,title,starts_at,ends_at) values ('x','餐飲','y','2026-11-10','2026-11-01')`)));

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
ok('anon 不能寫 offers', !!(await throws(`insert into offers(brand_name,category,title) values ('x','餐飲','y')`)));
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

console.log(`\n${fail ? '✗' : '✓'} ${pass} 過 / ${fail} 失敗（台灣今天 ${today}）`);
process.exit(fail ? 1 : 0);
