/* t07：線上模式的分店：開頁面不載、要用才載、從網站自己的 stores.json 讀、品牌別名對得上 */
const { boot, change, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t07 線上分店');
  // stores.json 的精簡格式：品牌、縣市存一次，分店存序號
  const s = Array.from({ length: 1500 }, (_, i) => [0, `店${i}`, 1, 22.6 + i * 1e-4, 120.3]);
  s.push([0, '北車店', 0, 25.0479, 121.5171]);
  s.push([0, '', null, 25.2, 121.6]);
  const api = fakeApi({
    offers: [row(1, '指定飲料 2 杯 69 元', { brand_name: 'OKmart' })],   // 新聞寫 OKmart
    stores: { b: ['OK超商'], c: ['台北市', '高雄市'], s },                // 分店表寫 OK超商
  });
  const calls = api.log.calls;
  const { win, doc } = await boot({ fetchImpl: api.fetch, geo: { lat: 25.0478, lng: 121.5170 } });
  check('開頁面時沒有去載分店', !calls.includes('stores.json'));
  change(win, doc.querySelector('#sort'), 'near');
  await sleep(50);
  check('選「離我最近」才去載 stores.json', calls.filter(u => u === 'stores.json').length === 1, calls);
  const dist = doc.querySelector('.card .dist');
  check('OKmart 的優惠對到「OK超商」的分店，寫出最近那家', dist && /北車店/.test(dist.textContent) && /公尺/.test(dist.textContent), dist && dist.textContent);
  change(win, doc.querySelector('#sort'), 'ending');
  change(win, doc.querySelector('#sort'), 'near');
  await sleep(20);
  check('第二次不會重載', calls.filter(u => u === 'stores.json').length === 1);
};
