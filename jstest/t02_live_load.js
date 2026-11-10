/* t02：有 config.js 時讀 Supabase REST；讀失敗退回示範資料，錯誤訊息是中文 */
const { boot, titles, check } = require('./harness');

const CFG = { url: 'https://example.supabase.co', anonKey: 'anon-test' };

module.exports = async function () {
  console.log('t02 線上資料與錯誤處理');

  // 1. 讀得到：畫面換成線上資料、banner 收起來、送出的 header 對
  let seen = null;
  const row = {
    id: 1, brand_name: '線上品牌', category: '餐飲', title: '線上優惠', detail: '', deal_type: 'gift',
    payment_req: null, membership: null, starts_at: null, ends_at: null, regions: [],
    venue_name: null, lat: null, lng: null, source_url: 'javascript:alert(1)', source_tier: 1,
  };
  const ok = await boot({
    config: CFG,
    fetchImpl: async (url, opt) => { seen = seen || { url, opt }; return { ok: true, json: async () => (url.includes('/stores') ? [] : [row]) }; },
  });
  check('打的是 offers_active', seen && seen.url.startsWith('https://example.supabase.co/rest/v1/offers_active?select='), seen && seen.url);
  check('帶了 apikey header', seen && seen.opt.headers.apikey === 'anon-test');
  check('新格式金鑰不放進 Authorization', seen && !('Authorization' in seen.opt.headers));

  // 舊格式（JWT）金鑰兩個 header 都帶
  let seenJwt = null;
  await boot({
    config: { url: 'https://example.supabase.co', anonKey: 'eyJhbGciOi.test' },
    fetchImpl: async (url, opt) => { seenJwt = opt; return { ok: true, json: async () => [] }; },
  });
  check('舊格式 JWT 金鑰也帶 Authorization', seenJwt && seenJwt.headers.Authorization === 'Bearer eyJhbGciOi.test');
  check('畫面換成線上資料', titles(ok.doc).length === 1 && titles(ok.doc)[0] === '線上優惠', titles(ok.doc));
  check('線上模式沒有示範資料 banner', ok.doc.querySelector('#modeBanner').textContent === '');
  check('regions 空陣列當成全台', /全台/.test(ok.doc.querySelector('.card .meta').textContent));
  check('javascript: 來源網址不會變成連結', !ok.doc.querySelector('.card .meta a'));

  // 2. 資料表還沒建（PostgREST 回 404 + PGRST205）：退回示範資料，訊息是中文
  const missing = await boot({
    config: CFG,
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({ code: 'PGRST205', message: "Could not find the table 'public.offers_active' in the schema cache" }) }),
  });
  const mb = missing.doc.querySelector('#modeBanner');
  check('讀失敗退回示範資料', titles(missing.doc).length === 11, titles(missing.doc).length);
  check('讀失敗的 banner 是紅色提示', mb.classList.contains('alert'));
  check('錯誤訊息是中文（資料庫還沒準備好）', /資料庫還沒準備好/.test(mb.textContent) && !/schema cache/.test(mb.textContent), mb.textContent);

  // 3. 斷網
  const offline = await boot({ config: CFG, fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  check('斷網時顯示「連不上網路」', /連不上網路/.test(offline.doc.querySelector('#modeBanner').textContent));

  // 4. zhErr 本身
  const z = ok.win.zhErr;
  check('zhErr：中文原樣回傳', z('已經是中文') === '已經是中文');
  check('zhErr：沒對到的給預設中文', /出了點問題/.test(z('something weird')));
};
