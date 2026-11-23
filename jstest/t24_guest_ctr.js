/* t24：首頁上方投稿／折扣碼／咖啡、管理員看「沒登入」的畫面、點閱的觸擊率跟漏斗 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t24 首頁上方三顆、看沒登入的畫面、觸擊率');
  const offers = [row(1, '拿鐵第二杯半價')];
  const U = await boot({ fetchImpl: fakeApi({ offers, user: ME }).fetch });
  await sleep(20);
  const qa = [...U.doc.querySelectorAll('#quickActs [data-qa]')].map(b => b.textContent);
  check('首頁上方常用按鈕：投稿優惠排第一，分享折扣碼、回報問題、請我喝咖啡都在', qa[0] === '＋ 投稿優惠' && ['🏷 分享折扣碼', '💬 回報問題／建議', '☕ 請我喝咖啡'].every(t => qa.includes(t)), qa);
  click(U.win, U.doc.querySelector('[data-qa="coffee"]'));
  check('按「請我喝咖啡」：打開咖啡說明', !U.doc.querySelector('#coffeeDlg').hidden);
  click(U.win, U.doc.querySelector('#coffeeClose'));
  click(U.win, U.doc.querySelector('[data-qa="submit"]'));
  check('按「投稿優惠」：打開投稿表單', !U.doc.querySelector('#submitDlg').hidden);
  click(U.win, U.doc.querySelector('#fCancel'));
  click(U.win, U.doc.querySelector('[data-qa="code"]'));
  check('按「分享折扣碼」：打開分享表單', !U.doc.querySelector('#codeDlg').hidden);

  // 管理員：看沒登入的畫面
  const stats = { days: 7, visits: [{ day: '2026-11-12', visits: 200 }], offers: [],
    buttons: [{ key: 'share', n: 20 }, { key: 'coffee_seen', n: 50 }, { key: 'coffee_card_seen', n: 30 }, { key: 'coffee', n: 8 }, { key: 'coffee_go', n: 2 },
      { key: 'promo_seen', n: 100 }, { key: 'promo_bday', n: 5 }, { key: 'qa_coffee', n: 6 }] };
  const ad = fakeApi({ offers, user: ME, admin: true, stats });
  const D = await boot({ fetchImpl: ad.fetch });
  await sleep(20);
  click(D.win, D.doc.querySelector('#reviewBtn'));
  click(D.win, D.doc.querySelector('#asGuestBtn'));
  await sleep(30);
  check('按「看沒登入的畫面」：右上角變「登入」、沒有審核、下面寫正在看沒登入的畫面', !!D.doc.querySelector('#loginBtn') && !D.doc.querySelector('#reviewBtn') &&
    !D.doc.querySelector('#asUserBar').hidden && /沒登入的畫面/.test(D.doc.querySelector('#asUserBar').textContent) && D.win.localStorage.getItem('twdeals.asUser') === 'guest');
  check('沒有真的登出', !(ad.log.logouts));
  const G = await boot({ fetchImpl: fakeApi({ offers, user: ME, admin: true, stats }).fetch, storage: { 'twdeals.asUser': 'guest' } });
  await sleep(30);
  check('重新整理還是沒登入的畫面', !!G.doc.querySelector('#loginBtn') && !G.doc.querySelector('#asUserBar').hidden);
  click(G.win, G.doc.querySelector('#asUserExit'));
  await sleep(30);
  check('按「回到管理員」：審核、頭像回來', !!G.doc.querySelector('#reviewBtn') && !G.doc.querySelector('#loginBtn') && G.doc.querySelector('#asUserBar').hidden);

  // 點閱：觸擊率、漏斗
  click(G.win, G.doc.querySelector('#reviewBtn'));
  click(G.win, G.doc.querySelector('.rv-tabs [data-tab="stats"]'));
  await sleep(30);
  const box = G.doc.querySelector('#reviewList');
  const shareRow = [...box.querySelectorAll('table.st tr')].find(r => /分享優惠/.test(r.textContent));
  check('各按鈕寫觸擊率（按過的人 ÷ 來過的人）', shareRow && /10%/.test(shareRow.querySelector('.st-pct').textContent), shareRow && shareRow.textContent);
  check('「看到」不算按鈕，不列在觸擊率', ![...box.querySelectorAll('table.st tr')].some(r => /看到清單裡的咖啡卡/.test(r.textContent)));
  const coffee = [...box.querySelectorAll('.funnel')].find(f => /請喝咖啡/.test(f.textContent));
  check('咖啡漏斗：看到 80 → 打開 8（10%）→ 點去 BMC 2（25%）', coffee && /80/.test(coffee.textContent) && /上一步的 10%/.test(coffee.textContent) && /上一步的 25%/.test(coffee.textContent), coffee && coffee.textContent);
  check('壽星日漏斗：看到 100 → 點去 5（5%）', [...box.querySelectorAll('.funnel')].some(f => /壽星日/.test(f.textContent) && /上一步的 5%/.test(f.textContent)));
};
