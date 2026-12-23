/* t40：蜜罐浮水印（護城河 L4，2026-12-22）。id >= 9000000 的假優惠／假代碼混在公開資料裡給爬蟲，真人一律看不到 */
const { boot, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t40 蜜罐浮水印');
  const offers = [
    row(1, '拿鐵第二杯半價', { brand_name: '星巴克', category: '咖啡' }),
    row(2, '大薯買一送一', { brand_name: '麥當勞', category: '速食' }),
    { ...row(9000001, '鮮奶拿鐵第二杯 18 元', { brand_name: '沐野山丘咖啡', category: '咖啡' }), id: 9000001 },
  ];
  const codes = [
    { id: 3, brand: '肯德基', code: '50541', what: '蛋撻買6送6', channel: '網路訂餐', ends_at: null, source_url: '', up: 0, down: 0 },
    { id: 9000001, brand: '沐野山丘咖啡', code: 'MUYE18', what: '鮮奶拿鐵第二杯 18 元', channel: '', ends_at: null, source_url: '', up: 0, down: 0 },
  ];
  const A = await boot({ fetchImpl: fakeApi({ offers, codes }).fetch });
  const { win, doc } = A;
  await win.eval('loadCodes()'); await sleep(50);
  const seen = () => win.eval('[OFFERS.length, OFFERS.some(o=>o.id>=9000000), CODES.length, CODES.some(c=>c.id>=9000000)]');

  const [nOff, offCanary, nCodes, codeCanary] = seen();
  check('真優惠有進畫面、蜜罐濾掉', nOff === 2 && offCanary === false);
  check('真代碼有進 CODES、蜜罐濾掉', nCodes === 1 && codeCanary === false);
  check('畫面上看不到蜜罐店名', !/沐野山丘咖啡/.test(doc.body.textContent));
  check('「找到 N 個」不算蜜罐', /找到 <b>2<\/b>/.test(doc.querySelector('#count').innerHTML));

  // 搜尋也挖不到蜜罐（濾在 OFFERS／CODES 之前，搜尋只看得到真資料）
  const i = doc.querySelector('#q'); i.value = '沐野'; i.dispatchEvent(new win.Event('input', { bubbles: true }));
  await sleep(400);
  check('搜尋蜜罐店名：找不到', /目前沒有「沐野」的優惠/.test(doc.querySelector('#list').textContent) && !/MUYE18/.test(doc.body.textContent));
  win.close();   // 收掉這個 jsdom（計時器），不要拖累後面測試的時間
};
