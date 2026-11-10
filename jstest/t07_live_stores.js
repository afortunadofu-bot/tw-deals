/* t07：線上模式的分店：開頁面不載、要用才載、從網站自己的 stores.json 讀（不吃 Supabase 流量）、品牌別名對得上 */
const { boot, change, check, sleep } = require('./harness');

const CFG = { url: 'https://example.supabase.co', anonKey: 'sb_publishable_x' };
const offer = (id, brand, title) => ({
  id, brand_id: null, brand_name: brand, category: '超商', title, detail: '', deal_type: 'discount',
  payment_req: '', membership: '', starts_at: null, ends_at: null, regions: ['全台'],
  meal_slots: [], time_from: null, time_to: null, source_url: null, source_tier: 2,
});

module.exports = async function () {
  console.log('t07 線上分店');
  // stores.json 的精簡格式：品牌、縣市存一次，分店存序號
  const s = Array.from({ length: 1500 }, (_, i) => [0, `店${i}`, 1, 22.6 + i * 1e-4, 120.3]);
  s.push([0, '北車店', 0, 25.0479, 121.5171]);
  s.push([0, '', null, 25.2, 121.6]);
  const storesJson = { b: ['OK超商'], c: ['台北市', '高雄市'], s };
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    let body;
    if (url.includes('/offers_active')) body = [offer(1, 'OKmart', '指定飲料 2 杯 69 元')];   // 新聞寫 OKmart
    else if (url === 'stores.json') body = storesJson;                                       // 分店表寫 OK超商
    else body = [];
    return { ok: true, json: async () => body };
  };
  const { win, doc } = await boot({ config: CFG, fetchImpl, geo: { lat: 25.0478, lng: 121.5170 } });
  check('開頁面時沒有去載分店', !calls.includes('stores.json'));
  const q = calls.find(u => u.includes('/offers_active'));
  check('優惠只拿要用的欄位，不是 select=*', q && !q.includes('select=*') && q.includes('meal_slots'), q);
  change(win, doc.querySelector('#sort'), 'near');
  await sleep(50);
  check('選「離我最近」才去載 stores.json', calls.filter(u => u === 'stores.json').length === 1, calls);
  check('分店不從 Supabase 讀', !calls.some(u => u.includes('/rest/v1/stores') || u.includes('/rest/v1/brands')), calls);
  const dist = doc.querySelector('.card .dist');
  check('OKmart 的優惠對到「OK超商」的分店，寫出最近那家', dist && /北車店/.test(dist.textContent) && /公尺/.test(dist.textContent), dist && dist.textContent);
  change(win, doc.querySelector('#sort'), 'ending');
  change(win, doc.querySelector('#sort'), 'near');
  await sleep(20);
  check('第二次不會重載', calls.filter(u => u === 'stores.json').length === 1);
};
