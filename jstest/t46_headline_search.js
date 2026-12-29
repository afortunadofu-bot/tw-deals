/* t46：優惠大字（跟分享圖同一份考題）、預計花費、同義字搜尋、「限需」（2026-12-29：6,999 元的年菜被寫成 999 元） */
const { boot, check } = require('./harness');
const { fakeApi, row } = require('./fake_api');
const CASES = require('../tests/headline_cases.json');

module.exports = async function () {
  console.log('t46 優惠大字、同義字搜尋');
  const A = await boot({ fetchImpl: fakeApi({ offers: [
    row(1, '滿意寶寶任買2包折60', { brand_name: '啄木鳥藥局', category: '親子' }),
    row(2, '大杯珍珠奶茶39元', { brand_name: 'CoCo都可', category: '手搖飲' }),
    row(3, '暴風雪買1送1', { brand_name: 'DQ', category: '甜點麵包' }),
    row(4, '杜老爺甜筒25元', { brand_name: '全家' }),
    row(5, '咖啡第2杯5折', { brand_name: '路易莎', category: '咖啡', membership: '需路易莎會員', payment_req: '街口支付' }),
    row(6, '新品買1送1', { brand_name: '全家', membership: '下載全家APP', payment_req: '限 LINE Pay' }),
  ] }).fetch });
  const call = (f, o) => { A.win.__o = o; return A.win.eval(`${f}(__o)`); };
  const bad = CASES.map(([title, dealType, want]) => [title, want, call('dealHeadline', { title, dealType })]).filter(x => x[1] !== x[2]);
  check(`大字：${CASES.length} 題都對`, !bad.length, bad);
  const price = (title, detail = '') => call('priceOf', { title, detail });
  check('預計花費：逗號、原價、點多少以上', price('年菜6,999元') === 6999 && price('原價800元優惠499元') === 499 && price('點988元以上送') === 988 && price('滿 3000 折 300') === 3000,
    [price('年菜6,999元'), price('原價800元優惠499元'), price('點988元以上送'), price('滿 3000 折 300')]);
  check('預計花費：第 2 杯 10 元、送 50 元不是要付的錢', price('第2杯10元') === null && price('綁定會員', '領取50元購物金') === null, [price('第2杯10元'), price('綁定會員', '領取50元購物金')]);
  const find = q => { A.win.__q = q; return A.win.eval("state.q = __q; render(); [...document.querySelectorAll('#list .card')].map(c => c.dataset.id).sort().join()"); };
  check('搜「尿布」找得到滿意寶寶', find('尿布') === '1', find('尿布'));
  check('搜「珍奶」找得到珍珠奶茶', find('珍奶') === '2', find('珍奶'));
  check('搜「冰淇淋」找得到暴風雪、甜筒；搜「暴風雪」只有暴風雪', find('冰淇淋') === '3,4' && find('暴風雪') === '3', [find('冰淇淋'), find('暴風雪')]);
  find('');
  const card = id => A.doc.querySelector(`.card[data-id="${id}"]`).textContent;
  check('會員、付款限制：不會寫成「限需」「限限」', !/限需|限限|限下載/.test(card(5) + card(6)) && /需路易莎會員/.test(card(5)) && /限街口支付/.test(card(5)) && /需下載全家APP/.test(card(6)), card(5) + card(6));
  A.win.close();
};
