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
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;`);

for (const f of ['schema_v1.sql', 'schema_v2_crawl.sql', 'schema_v3_meal_slots.sql']) {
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

console.log(`\n${fail ? '✗' : '✓'} ${pass} 過 / ${fail} 失敗（台灣今天 ${today}）`);
process.exit(fail ? 1 : 0);
