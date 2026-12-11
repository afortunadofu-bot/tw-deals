/* t39：搜尋（2026-12-11 celine：「搜尋很爛」）。多個詞、品牌別名、同義字、分類都要找得到；找不到時給一個看同類的按鈕 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t39 搜尋');
  const offers = [
    row(1, '原味蛋撻買6送6', { brand_name: '肯德基', category: '速食' }),
    row(2, '大杯拿鐵第二杯半價', { brand_name: '星巴克', category: '咖啡' }),
    row(3, '御飯糰第二件6折', { brand_name: '7-11', category: '超商' }),
    row(4, '薯餅買一送一', { brand_name: '肯德基', category: '速食' }),
  ];
  const codes = [{ id: 7, brand: '肯德基', code: '50541', what: '原味蛋撻買6顆送6顆', channel: '網路訂餐', ends_at: null, source_url: 'https://www.kfcclub.com.tw/coupon', up: 0, down: 0 }];
  const A = await boot({ fetchImpl: fakeApi({ offers, codes }).fetch });
  const { win, doc } = A;
  const ids = () => [...doc.querySelectorAll('#list .card')].map(c => c.dataset.id).sort();
  const search = async q => { const i = doc.querySelector('#q'); i.value = q; i.dispatchEvent(new win.Event('input', { bubbles: true })); await sleep(400); };

  await search('肯德基 蛋塔');
  check('兩個詞＋塔/撻寫法不同：找得到', ids().join() === '1', ids());
  await search('KFC');
  check('英文品牌名 KFC：找得到肯德基的', ids().join() === '1,4', ids());
  check('KFC 也找得到肯德基的折扣碼', /50541/.test(doc.querySelector('#list').textContent));
  await search('小七');
  check('別名「小七」：找得到 7-11', ids().join() === '3', ids());
  await search('咖啡');
  check('打分類「咖啡」：找得到星巴克', ids().join() === '2', ids());
  await search('第2杯');
  check('第2杯＝第二杯', ids().join() === '2', ids());
  await search('麥當勞');
  const empty = doc.querySelector('#list .empty');
  check('找不到：說目前沒有「麥當勞」的優惠', empty && /目前沒有「麥當勞」的優惠/.test(empty.textContent));
  const k = doc.querySelector('#qKind');
  check('猜得出是速食，給「看速食優惠（2 個）」', k && /看速食優惠（2 個）/.test(k.textContent));
  click(win, k);
  await sleep(50);
  check('按下去：清掉搜尋、只看速食', doc.querySelector('#q').value === '' && ids().join() === '1,4', ids());
  await search('qqqzzz');
  check('猜不出類別：叫你換個字', /換個字找找看/.test(doc.querySelector('#list .empty').textContent) && !doc.querySelector('#qKind'));
};
