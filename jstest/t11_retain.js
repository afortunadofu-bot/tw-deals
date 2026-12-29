/* t11：頁尾導覽、關於／服務條款／更新紀錄三頁、收藏快結束提醒、加到主畫面 */
const fs = require('fs');
const path = require('path');
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ROOT = path.join(__dirname, '..');
const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t11 頁尾導覽、說明頁、收藏提醒、加到主畫面');
  const D = await boot();
  const nav = [...D.doc.querySelectorAll('footer .foot-nav a')].map(a => a.getAttribute('href') + ' ' + a.textContent);
  check('頁尾一排：各店優惠、常見優惠、隱私權政策、服務條款、更新紀錄、關於', JSON.stringify(nav) === JSON.stringify(['/deals/ 各店優惠', '/guide 常見優惠', '/privacy 隱私權政策', '/terms 服務條款', '/updates 更新紀錄', '/about 關於']), nav);

  for (const [f, must] of [['about.html', /優惠從哪裡來[\s\S]*OpenStreetMap[\s\S]*請我喝杯咖啡/], ['terms.html', /以品牌官方公告[\s\S]*資料來源[\s\S]*信任名單/],
    ['updates.html', /更新紀錄[\s\S]*2026-11-10/]]) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    check(`${f}：有內容、有回首頁跟頁尾導覽`, must.test(html) && /← 回首頁/.test(html) && /href="\/privacy"/.test(html) && !/__/.test(html.replace(/__SITE/g, '')));
  }

  // 收藏快結束提醒
  const today = D.win.__TODAY;
  const plus = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  const offers = [row(1, '今天最後一天的拿鐵', { ends_at: today }), row(2, '明天結束的霜淇淋', { ends_at: plus(1) }), row(3, '下週才結束', { ends_at: plus(7) })];
  const api = fakeApi({ offers, user: ME, favorites: [1, 2, 3] });
  const S = await boot({ fetchImpl: api.fetch });
  const bar = S.doc.querySelector('#soonBar');
  check('收藏的有 2 個明天前結束：上面提醒，寫出幾個今天最後一天', !bar.hidden && /2 個/.test(bar.textContent) && /1 個今天最後一天/.test(bar.textContent), bar.textContent);
  click(S.win, S.doc.querySelector('#soonGo'));
  check('按「看是哪幾個」：進我的收藏、快結束的排前面、提醒收起來', /我的收藏/.test(S.doc.querySelector('#count').textContent) &&
    titles(S.doc)[0] === '今天最後一天的拿鐵' && bar.hidden, titles(S.doc));
  const S2 = await boot({ fetchImpl: fakeApi({ offers, user: ME, favorites: [1] }).fetch });
  click(S2.win, S2.doc.querySelector('#soonNo'));
  check('按「知道了」：今天不再提醒', S2.doc.querySelector('#soonBar').hidden && S2.win.localStorage.getItem('twdeals.soonDismissed') === today);
  const S3 = await boot({ fetchImpl: fakeApi({ offers, user: ME, favorites: [3] }).fetch });
  check('收藏的都還很久：不提醒', S3.doc.querySelector('#soonBar').hidden);

  // 加到主畫面：第一次來不問；來過的、瀏覽器說可以安裝才問
  const first = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  const evt = w => { const e = new w.Event('beforeinstallprompt'); e.prompt = () => { e.prompted = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); return e; };
  first.win.dispatchEvent(evt(first.win));
  check('第一次來：不問加到主畫面', first.doc.querySelector('#installBar').hidden);
  const again = await boot({ fetchImpl: fakeApi({ offers }).fetch, storage: { 'twdeals.lastVisit': '2026-11-01T00:00:00.000Z' } });
  const e = evt(again.win);
  again.win.dispatchEvent(e);
  const ib = again.doc.querySelector('#installBar');
  check('來第二次、可以安裝：問要不要加到主畫面', !ib.hidden && /加到主畫面/.test(ib.textContent));
  click(again.win, again.doc.querySelector('#installYes'));
  await sleep(10);
  check('按「加到主畫面」：叫出系統的安裝視窗', e.prompted === true && /加好了/.test(again.doc.querySelector('#toast').textContent));
  const no = await boot({ fetchImpl: fakeApi({ offers }).fetch, storage: { 'twdeals.lastVisit': '2026-11-01T00:00:00.000Z' } });
  no.win.dispatchEvent(evt(no.win));
  click(no.win, no.doc.querySelector('#installNo'));
  check('按「不要」：收起來、記住不再問', no.doc.querySelector('#installBar').hidden && no.win.localStorage.getItem('twdeals.installNo') === '1');
};
