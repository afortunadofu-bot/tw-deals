/* t16：選日期點日曆不會壞掉；新上架提示、最近動態點了看詳細 */
const { boot, titles, click, change, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t16 選日期、新上架點進去看');
  // 選日期：以前點日曆本身（它也是 .chip）會被當成換條件，日曆馬上不見
  const D = await boot();
  const $ = s => D.doc.querySelector(s);
  click(D.win, $('#whenChips .chip[data-when="date"]'));
  const cal = $('#whenDate');
  check('按「選日期」：出現日曆、預設今天、不能選過去', !cal.hidden && cal.value === D.win.__TODAY && cal.min === D.win.__TODAY);
  click(D.win, cal);
  check('點日曆本身：日曆還在、條件還是「選日期」', !cal.hidden && $('#whenChips .chip[data-when="date"]').getAttribute('aria-pressed') === 'true' &&
    cal.getAttribute('aria-pressed') !== 'true');
  const later = new Date(Date.parse(D.win.__TODAY) + 400 * 864e5).toISOString().slice(0, 10);
  change(D.win, cal, later);
  const n = titles(D.doc).length;
  click(D.win, cal);
  check('選好日期後再點日曆：篩選結果不變', titles(D.doc).length === n && n > 0 && /哪一天：/.test($('#activeF').textContent));

  // 新上架：上面列出前幾個，點了打開詳細頁
  const offers = [row(1, '剛上架的拿鐵', { reviewed_at: '2026-11-11T05:00:00.000Z' }), row(2, '舊的霜淇淋', { reviewed_at: '2026-10-01T00:00:00.000Z' })];
  const pulse = { online: 1, today: 1, favs: {}, votes: {}, recent: [{ kind: 'new', t: '2026-11-11T05:00:00.000Z', id: 1, title: '剛上架的拿鐵', brand: '全家' }] };
  const N = await boot({ fetchImpl: fakeApi({ offers, pulse }).fetch, storage: { 'twdeals.lastVisit': '2026-11-01T00:00:00.000Z' } });
  await sleep(30);
  const bar = N.doc.querySelector('#newBar');
  const peek = bar.querySelector('[data-open="1"]');
  check('新上架提示：列出新的那幾個', !bar.hidden && peek && /剛上架的拿鐵/.test(peek.textContent) && !bar.querySelector('[data-open="2"]'));
  click(N.win, peek);
  check('點新上架的：打開它的詳細頁', !N.doc.querySelector('#detailDlg').hidden && N.doc.querySelector('#dTitle').textContent === '剛上架的拿鐵');
  N.win.dispatchEvent(new N.win.KeyboardEvent('keydown', { key: 'Escape' }));

  // 最近動態那一行
  N.win.eval('showFeed()');
  const link = N.doc.querySelector('#liveFeed [data-open]');
  check('最近動態「新上架…」是可以點的', link && /新上架/.test(link.textContent));
  click(N.win, link);
  check('點最近動態：打開那筆的詳細頁', !N.doc.querySelector('#detailDlg').hidden && N.doc.querySelector('#dTitle').textContent === '剛上架的拿鐵');
};
