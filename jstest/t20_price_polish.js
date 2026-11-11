/* t20：預計花費篩選、優惠大字不誤導（加 5 元、折 50 元、組合價）、你可能也會喜歡多一點、副標、跑馬燈 */
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t20 預計花費、優惠大字、推薦、副標');
  const offers = [
    row(1, '指定飲品單杯39元', { brand_name: 'OK超商' }),
    row(2, '早餐套餐加5元升級中杯飲料', { brand_name: '摩斯漢堡', category: '速食', detail: '套餐 99 元起' }),
    row(3, '精品美式14杯369元', { brand_name: '7-11' }),
    row(4, '外帶大披薩買大送大', { brand_name: '達美樂', category: '其他餐廳' }),
    row(5, '滿300元現折50元', { brand_name: '家樂福', category: '量販超市' }),
    row(6, '全餐1280元', { brand_name: '王品', category: '其他餐廳' }),
    row(7, '拿鐵第二杯半價', { brand_name: '路易莎', category: '咖啡' }),
    row(8, '美式買一送一', { brand_name: '星巴克', category: '咖啡' }),
    row(9, '冰沙第2杯5折', { brand_name: '85度C', category: '咖啡' }),
    row(10, '可頌 45 元', { brand_name: '路易莎', category: '咖啡' }),
  ];
  const A = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  await sleep(20);
  const $ = s => A.doc.querySelector(s);
  const big = id => A.doc.querySelector(`.card[data-id="${id}"] .deal-big`).textContent;

  // 優惠大字
  check('「加5元升級」寫成「加 5 元升級」，不是「5 元」', big(2) === '加 5 元升級', big(2));
  check('組合價寫成「14 杯 369 元」', big(3) === '14 杯 369 元', big(3));
  check('「滿300元現折50元」寫成「滿 300 折 50」', big(5) === '滿 300 折 50', big(5));
  check('單價照舊：39 元', big(1) === '39 元');

  // 預計花費
  const price = id => A.win.eval(`priceOf(OFFERS.find(o => o.id == ${id}))`);
  check('估價錢：39、369（整組）、300（滿額）、1280；加 5 元的看說明的 99；買大送大不知道', price(1) === 39 && price(3) === 369 && price(5) === 300 &&
    price(6) === 1280 && price(2) === 99 && price(4) === null, [1, 2, 3, 4, 5, 6].map(price));
  click(A.win, $('#filterBtn'));
  check('篩選面板裡有「預計花費」四個等級', [...A.doc.querySelectorAll('#priceChips [data-price]')].map(b => b.textContent).join('|') === '$ 100 元內|$$ 100–300|$$$ 300–600|$$$$ 600 以上');
  click(A.win, $('#priceChips [data-price="p1"]'));
  check('選「$ 100 元內」：只剩 100 元內的（沒寫價錢的不列）', JSON.stringify(titles(A.doc).sort()) === JSON.stringify(['可頌 45 元', '早餐套餐加5元升級中杯飲料', '指定飲品單杯39元'].sort()), titles(A.doc));
  click(A.win, $('#priceChips [data-price="p3"]'));
  check('再選「$$$ 300–600」：可以好幾個', titles(A.doc).length === 4 && titles(A.doc).includes('精品美式14杯369元') && !titles(A.doc).includes('滿300元現折50元'), titles(A.doc));
  check('篩選按鈕寫 2、條件列寫出來', $('#filterN').textContent === '2' && /預計花費：\$ 100 元內/.test($('#activeF').textContent));
  click(A.win, [...A.doc.querySelectorAll('#activeF [data-af]')].find(b => /\$ 100 元內/.test(b.textContent)));
  check('條件列按 ✕ 拿掉一個', $('#priceChips [data-price="p1"]').getAttribute('aria-pressed') === 'false' && titles(A.doc).length === 1);
  click(A.win, $('#filterReset'));
  check('全部清掉：花費也清掉', titles(A.doc).length === 10 && !A.doc.querySelector('#priceChips [aria-pressed="true"]'));
  click(A.win, $('#filterClose'));

  // 你可能也會喜歡
  click(A.win, A.doc.querySelector('.card[data-id="7"] h3'));
  const rel = [...A.doc.querySelectorAll('#detailBox [data-rel]')];
  check('詳細頁推薦：同一家的＋你可能也會喜歡，最多 4＋6 個，有優惠大字', rel.length >= 5 && rel.length <= 10 && /你可能也會喜歡/.test($('#detailBox').textContent) &&
    !!$('#detailBox .rel .rel-d') && !rel.some(x => x.dataset.rel === '7'), rel.length);
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));

  // 副標
  check('副標不講「過期拿掉」', /今天有什麼優惠/.test($('header .titles p').textContent) && !/過期/.test($('header .titles p').textContent));
};
