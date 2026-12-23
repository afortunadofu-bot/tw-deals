/* t41：反爬蟲蜜罐連結（護城河 A2，2026-12-22）。人眼看不到、鍵盤跳不到、報讀略過，但在 HTML 裡給爬蟲抓 */
const { boot, check } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t41 蜜罐連結');
  const A = await boot({ fetchImpl: fakeApi({ offers: [row(1, '拿鐵第二杯半價')] }).fetch });
  const { win, doc } = A;
  const trap = doc.querySelector('a.trap');

  check('HTML 裡有蜜罐連結，指向 /api/ 的假匯出', trap && trap.getAttribute('href') === '/api/offers-all');
  check('人眼看不到（移到畫面外、1px）', trap && (() => { const s = win.getComputedStyle(trap); return s.position === 'absolute' && parseInt(s.left) <= -1000; })());
  check('鍵盤跳不到、報讀略過、不給搜尋引擎跟', trap.getAttribute('tabindex') === '-1' && trap.getAttribute('aria-hidden') === 'true' && /nofollow/.test(trap.getAttribute('rel')));
  check('不是優惠卡、不算進清單', !trap.closest('.card') && !/offers-all/.test(doc.querySelector('#count').textContent));
  win.close();   // 收掉這個 jsdom（計時器），不要拖累後面測試的時間
};
