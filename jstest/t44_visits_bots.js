/* t44：總瀏覽人次（最上面、頁尾）；網頁原始碼不洩漏防爬的做法（2026-12-28） */
const { boot, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t44 總瀏覽人次、誰在爬');
  const pulse = { online: 3, today: 17, favs: {}, votes: {}, recent: [], totals: { offers: 731, users: 63, visits: 1500, favs: 2, reports: 4 } };
  const A = await boot({ fetchImpl: fakeApi({ offers: [row(1, '拿鐵第二杯半價')], pulse }).fetch });
  await sleep(100);
  check('最上面有總瀏覽人次', /總瀏覽 1,500 人次/.test(A.doc.querySelector('#liveNow').textContent), A.doc.querySelector('#liveNow').textContent);
  const foot = A.doc.querySelector('#footVisits');
  check('頁尾有總瀏覽人次', !foot.hidden && foot.textContent === '總瀏覽人次 1,500', foot.textContent);
  const html = A.win.botsHtml({ total: 5, why: [{ note: 'script', label: '用程式抓', n: 5, ips: 2 }], recent: [{ created_at: '2026-12-28T06:00:00Z', ip_hash: 'abcdef', ua: '<b>curl</b>' }] });
  check('管理員看得到誰在爬，內容有跳脫', /擋下 5 次/.test(html) && /用程式抓/.test(html) && /14:00/.test(html) && !/<b>curl/.test(html), html);
  check('舊格式或讀不到：不顯示、不壞掉', A.win.botsHtml(null) === '' && A.win.botsHtml({ total: 1 }) === '');
  A.win.close();
  const B = await boot({ fetchImpl: fakeApi({ offers: [row(1, '拿鐵第二杯半價')], pulse: { ...pulse, totals: {} } }).fetch });
  await sleep(100);
  check('沒有數字：不顯示', B.doc.querySelector('#footVisits').hidden && !/總瀏覽/.test(B.doc.querySelector('#liveNow').textContent));
  B.win.close();
};
