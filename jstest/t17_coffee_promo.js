/* t17：選日期攤開兩週、請喝咖啡在對的時候問、清單中間的壽星日介紹 */
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t17 選日期兩週、咖啡、壽星日介紹');
  // 選日期：下面攤開兩週，按一格就選好，「選日期」按鈕寫出選了哪天
  const D = await boot();
  const $ = s => D.doc.querySelector(s);
  click(D.win, $('#whenChips .chip[data-when="date"]'));
  const days = [...D.doc.querySelectorAll('#dpGrid [data-day]')];
  check('按「選日期」：下面攤開 14 天，第一格是今天、已選', !$('#datePop').hidden && days.length === 14 && days[0].dataset.day === D.win.__TODAY &&
    /今天/.test(days[0].textContent) && days[0].getAttribute('aria-pressed') === 'true');
  click(D.win, days[3]);
  check('按第 4 天：選好、按鈕寫出日期跟星期、條件列也有', D.doc.querySelector(`#dpGrid [data-day="${days[3].dataset.day}"]`).getAttribute('aria-pressed') === 'true' &&
    /📅 \d+\/\d+（[日一二三四五六]）/.test($('#dateChip').textContent) && /哪一天：/.test($('#activeF').textContent), $('#dateChip').textContent);
  click(D.win, $('#dpGrid'));
  check('點到日期中間的空白：不會跳掉', !$('#datePop').hidden && $('#whenChips .chip[data-when="date"]').getAttribute('aria-pressed') === 'true');
  click(D.win, $('#whenChips .chip[data-when="today"]'));
  check('換回「今天能用」：日期收起來、按鈕變回「選日期」', $('#datePop').hidden && $('#dateChip').textContent === '選日期');

  // 清單中間的壽星日介紹
  const offers = Array.from({ length: 9 }, (_, i) => row(i + 1, `優惠 ${i + 1}`));
  const api = fakeApi({ offers, user: ME, favorites: [1, 2] });
  const A = await boot({ fetchImpl: api.fetch, storage: { 'twdeals.lastVisit': '2026-11-01T00:00:00.000Z' } });
  await sleep(20);
  const promo = A.doc.querySelector('#list .promo:not(.support)');
  const kids = [...A.doc.querySelector('#list').children];
  check('清單第 6 張後面有壽星日的介紹（不算在優惠數裡）', promo && kids.indexOf(promo) === 6 && titles(A.doc).length === 9 && /找到 9 個/.test(A.doc.querySelector('#count').textContent));
  const link = promo.querySelector('[data-promo="bday"]');
  check('連到壽星日、帶來源標記、開新分頁', /birthdaydeals/.test(link.href) && /utm_source=tw-deals/.test(link.href) && link.target === '_blank');
  click(A.win, promo.querySelector('h3'));
  check('點介紹本身不會打開詳細頁', A.doc.querySelector('#detailDlg').hidden);
  click(A.win, promo.querySelector('[data-promo-x]'));
  check('按 ✕：收起來、兩週內不出現', !A.doc.querySelector('#list .promo:not(.support)') && Number(A.win.localStorage.getItem('twdeals.promoHide')) > Date.now() + 13 * 864e5);
  click(A.win, A.doc.querySelector('.card h3'));
  check('詳細頁最下面：請我喝咖啡、壽星日', /請我喝杯咖啡/.test(A.doc.querySelector('#detailBox').textContent) && !!A.doc.querySelector('#detailBox [data-promo="bday"]'));
  click(A.win, A.doc.querySelector('#detailBox [data-coffee]'));
  check('詳細頁按「請我喝杯咖啡」：打開說明，寫清楚錢花在哪', !A.doc.querySelector('#coffeeDlg').hidden && /Claude API/.test(A.doc.querySelector('#coffeeDlg').textContent) &&
    /AI 工具/.test(A.doc.querySelector('#coffeeDlg').textContent) && /Cloudflare/.test(A.doc.querySelector('#coffeeDlg').textContent));
  click(A.win, A.doc.querySelector('#coffeeClose'));
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));

  // 收藏到第 3 個：輕輕問一次；一週內不再問
  click(A.win, A.doc.querySelector('.card[data-id="3"] [data-fav]'));
  await sleep(20);
  const nudge = A.doc.querySelector('#coffeeNudge');
  check('收藏到第 3 個：下面輕輕問要不要請喝咖啡', !nudge.hidden && /收藏了好幾個/.test(nudge.textContent));
  click(A.win, nudge.querySelector('[data-nudge-no]'));
  check('按「下次吧」收起來', nudge.hidden);
  click(A.win, A.doc.querySelector('.card[data-id="4"] [data-fav]'));
  await sleep(20);
  check('一週內不再問', nudge.hidden);
  A.win.dispatchEvent(new A.win.Event('pagehide'));
  await sleep(10);
  const sent = (api.log.tracks || []).flatMap(t => t.t);
  check('記下看到幾次提示、清單介紹', sent.includes('btn:coffee_seen') && sent.includes('btn:promo_seen'), sent);

  // 第一次來的人不問
  const F = await boot({ fetchImpl: fakeApi({ offers, user: ME, favorites: [1, 2] }).fetch });
  await sleep(20);
  click(F.win, F.doc.querySelector('.card[data-id="3"] [data-fav]'));
  await sleep(20);
  check('第一次來：不問', F.doc.querySelector('#coffeeNudge').hidden);
};
