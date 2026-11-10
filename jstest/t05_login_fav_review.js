/* t05：Google 登入、收藏跟著帳號、管理員審核（假的後端跟假的 Google，不連網） */
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, fakeGoogle, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };
const CLIENT = 'test-client.apps.googleusercontent.com';

module.exports = async function () {
  console.log('t05 登入、收藏、審核');
  const live = [row(1, '拿鐵第二杯半價'), row(2, '霜淇淋第二支6元')];
  const favOf = (doc, t) => [...doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === t).querySelector('.fav');

  // ---- 沒登入：有「登入」按鈕，按愛心跳出登入框，框裡是 Google 的按鈕 ----
  const a = fakeApi({ offers: live });
  const ga = fakeGoogle();
  const A = await boot({ fetchImpl: a.fetch, google: ga.google, clientId: CLIENT });
  check('沒登入時右上角有「登入」', A.doc.querySelector('#loginBtn') && A.doc.querySelector('#loginBtn').textContent === '登入');
  click(A.win, A.doc.querySelector('.card .fav'));
  await sleep(10);
  check('沒登入按愛心：跳出登入框', !A.doc.querySelector('#loginDlg').hidden && /登入才能收藏/.test(A.doc.querySelector('#loginTitle').textContent));
  check('登入框裡畫了 Google 的登入按鈕，用的是這個網站的用戶端 ID', A.doc.querySelector('#gBtn .fake-g') && ga.g.inits[0].client_id === CLIENT);
  check('沒登入按愛心：沒有偷偷收藏', A.doc.querySelector('.card .fav').getAttribute('aria-pressed') === 'false' && a.log.favs.length === 0);
  click(A.win, A.doc.querySelector('#loginCancel'));
  check('按「先不要」關掉', A.doc.querySelector('#loginDlg').hidden);
  click(A.win, A.doc.querySelector('#favOnly'));
  await sleep(10);
  check('沒登入按「只看收藏」也跳登入框', !A.doc.querySelector('#loginDlg').hidden && titles(A.doc).length === 2);
  check('Google 只初始化一次', ga.g.inits.length === 1, ga.g.inits.length);
  ga.g.tap('bad-token');
  await sleep(10);
  check('Google 回來的資料被後端擋下：框不關、寫中文原因', !A.doc.querySelector('#loginDlg').hidden && /登入沒成功：登入資料不對/.test(A.doc.querySelector('#gMsg').textContent), A.doc.querySelector('#gMsg').textContent);
  ga.g.tap('good-token');
  await sleep(10);
  check('登入成功：框關掉、右上角變頭像跟登出', A.doc.querySelector('#loginDlg').hidden && A.doc.querySelector('.avatar').textContent === '小' && !!A.doc.querySelector('#logoutBtn'));

  // ---- 沒設定 Google 用戶端 ID：登入框說還沒設定好，不會壞 ----
  const N = await boot({ fetchImpl: fakeApi({ offers: live }).fetch, clientId: '' });
  click(N.win, N.doc.querySelector('#loginBtn'));
  await sleep(10);
  check('還沒設定 Google 登入：說還沒設定好', /登入還沒設定好/.test(N.doc.querySelector('#gMsg').textContent));

  // ---- Google 登入的程式載不到 ----
  const L = await boot({ fetchImpl: fakeApi({ offers: live }).fetch, clientId: CLIENT });
  click(L.win, L.doc.querySelector('#loginBtn'));
  await sleep(30);
  check('Google 登入載不出來：中文提示', /Google 登入載不出來/.test(L.doc.querySelector('#gMsg').textContent), L.doc.querySelector('#gMsg').textContent);

  // ---- 已經登入（cookie 還在）：讀出帳號裡的收藏，按愛心會寫進後端 ----
  const b = fakeApi({ offers: live, user: ME, favorites: [2] });
  const gb = fakeGoogle();
  const B = await boot({ fetchImpl: b.fetch, google: gb.google, clientId: CLIENT });
  check('登入後顯示頭像跟登出', B.doc.querySelector('.avatar').textContent === '小' && !!B.doc.querySelector('#logoutBtn'));
  check('帳號裡收藏過的那筆是實心愛心', favOf(B.doc, '霜淇淋第二支6元').getAttribute('aria-pressed') === 'true');
  check('一般使用者沒有「審核」按鈕', !B.doc.querySelector('#reviewBtn'));
  click(B.win, favOf(B.doc, '拿鐵第二杯半價'));
  await sleep(10);
  check('按愛心送到後端（收藏）', JSON.stringify(b.log.favs[0]) === '{"offer_id":1,"on":true}', b.log.favs);
  click(B.win, favOf(B.doc, '霜淇淋第二支6元'));
  await sleep(10);
  check('再按一次送到後端（取消）', JSON.stringify(b.log.favs[1]) === '{"offer_id":2,"on":false}');
  check('收藏不再存 localStorage', B.win.localStorage.getItem('twdeals.favs') === null);
  click(B.win, B.doc.querySelector('#logoutBtn'));
  await sleep(10);
  check('登出後變回「登入」、愛心清空', !!B.doc.querySelector('#loginBtn') && B.doc.querySelectorAll('.fav[aria-pressed="true"]').length === 0 && b.log.logouts === 1);

  // ---- 收藏存不進去：愛心要變回來，提示中文 ----
  const c = fakeApi({ offers: live, user: ME, fail: { favorites: [500, '伺服器出了點問題，等一下再試'] } });
  const C = await boot({ fetchImpl: c.fetch });
  click(C.win, favOf(C.doc, '拿鐵第二杯半價'));
  await sleep(10);
  check('存不進去時愛心變回空心', favOf(C.doc, '拿鐵第二杯半價').getAttribute('aria-pressed') === 'false');
  check('提示是中文', /收藏沒存到：伺服器出了點問題/.test(C.doc.querySelector('#toast').textContent), C.doc.querySelector('#toast').textContent);

  // ---- 管理員：審核待上架的 ----
  const pend = [
    row(10, '美式買2送2', { starts_at: '2026-11-04', ends_at: '2026-11-09', brand_name: '7-11' }),
    row(11, '咖啡買2送2', { starts_at: '2026-11-04', ends_at: '2026-11-09', brand_name: '7-11' }),
    row(12, '茶葉蛋加咖啡39元'),
  ];
  const d = fakeApi({ offers: live, user: ME, admin: true, pending: pend });
  const D = await boot({ fetchImpl: d.fetch });
  const rb = D.doc.querySelector('#reviewBtn');
  check('管理員有「審核」按鈕，標出 3 筆', rb && /審核/.test(rb.textContent) && rb.querySelector('.badge').textContent === '3');
  click(D.win, rb);
  check('進審核頁：篩選跟清單藏起來', !D.doc.querySelector('#reviewWrap').hidden && D.doc.querySelector('.filters').hidden && D.doc.querySelector('#list').hidden);
  check('列出 3 筆待審核', D.doc.querySelectorAll('.rv').length === 3);
  const dup = D.doc.querySelector('.rv[data-id="10"] .dup');
  check('同品牌同檔期的標「可能是同一檔」', dup && /咖啡買2送2/.test(dup.textContent));
  click(D.win, D.doc.querySelector('.rv[data-id="10"] [data-review="approved"]'));
  await sleep(10);
  check('按「上架」送到後端', JSON.stringify(d.log.reviews[0]) === '{"ids":[10],"status":"approved"}', d.log.reviews);
  check('上架的那筆從清單拿掉、提示一小時內更新', D.doc.querySelectorAll('.rv').length === 2 && /一小時內/.test(D.doc.querySelector('#toast').textContent));
  click(D.win, D.doc.querySelector('.rv[data-id="11"] [data-review="rejected"]'));
  await sleep(10);
  check('按「不要」送到後端', JSON.stringify(d.log.reviews[1]) === '{"ids":[11],"status":"rejected"}');
  click(D.win, D.doc.querySelector('#approveAll'));
  await sleep(10);
  check('「這頁全部上架」把剩下的上架', JSON.stringify(d.log.reviews[2]) === '{"ids":[12],"status":"approved"}');
  check('審完顯示沒有要審核的', /沒有要審核的優惠了/.test(D.doc.querySelector('#reviewList').textContent));
  click(D.win, D.doc.querySelector('#closeReview'));
  await sleep(20);
  check('回到優惠：篩選跟清單回來', D.doc.querySelector('#reviewWrap').hidden && !D.doc.querySelector('.filters').hidden && !D.doc.querySelector('#list').hidden);

  // ---- 示範模式：沒有登入按鈕，收藏照舊存在這台裝置 ----
  const E = await boot();
  check('示範模式沒有登入按鈕', E.doc.querySelector('#authBox').textContent.trim() === '');
};
