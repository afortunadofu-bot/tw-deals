/* t07：線上模式的分店：開頁面不載、要用才載、1000 筆分頁、品牌別名對得上 */
const { boot, change, check, sleep } = require('./harness');

const CFG = { url: 'https://example.supabase.co', anonKey: 'sb_publishable_x' };
const offer = (id, brand, title) => ({
  id, brand_id: null, brand_name: brand, category: '超商', title, detail: '', deal_type: 'discount',
  payment_req: '', membership: '', starts_at: null, ends_at: null, regions: ['全台'],
  meal_slots: [], time_from: null, time_to: null, source_url: null, source_tier: 2,
});

module.exports = async function () {
  console.log('t07 線上分店');
  // 1500 家「OK超商」分店（要分兩頁）＋ 1 家很近的
  const stores = Array.from({ length: 1500 }, (_, i) => ({ brand_id: 1, name: `店${i}`, county: '高雄市', lat: 22.6 + i * 1e-4, lng: 120.3 }));
  stores.push({ brand_id: 1, name: '北車店', county: '台北市', lat: 25.0479, lng: 121.5171 });
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    let body;
    if (url.includes('/offers_active')) body = [offer(1, 'OKmart', '指定飲料 2 杯 69 元')];   // 新聞寫 OKmart
    else if (url.includes('/brands')) body = [{ id: 1, name: 'OK超商' }];                    // 分店表寫 OK超商
    else if (url.includes('/stores')) {
      const off = +new URL(url).searchParams.get('offset');
      body = stores.slice(off, off + 1000);
    } else body = [];
    return { ok: true, json: async () => body };
  };
  const { win, doc } = await boot({ config: CFG, fetchImpl, geo: { lat: 25.0478, lng: 121.5170 } });
  check('開頁面時沒有去載分店', !calls.some(u => u.includes('/stores')));
  change(win, doc.querySelector('#sort'), 'near');
  await sleep(50);
  const storeCalls = calls.filter(u => u.includes('/stores'));
  check('選「離我最近」才去載分店，分兩頁', storeCalls.length === 2 && storeCalls[1].includes('offset=1000'), storeCalls);
  const dist = doc.querySelector('.card .dist');
  check('OKmart 的優惠對到「OK超商」的分店，寫出最近那家', dist && /北車店/.test(dist.textContent) && /公尺/.test(dist.textContent), dist && dist.textContent);
  change(win, doc.querySelector('#sort'), 'ending');
  change(win, doc.querySelector('#sort'), 'near');
  await sleep(20);
  check('第二次不會重載', calls.filter(u => u.includes('/stores')).length === 2);
};
