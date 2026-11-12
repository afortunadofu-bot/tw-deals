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
  pend.push(row(13, '珍奶第二杯10元', { brand_name: '迷客夏', category: '手搖飲' }));
  const d = fakeApi({ offers: live, user: ME, admin: true, pending: pend, approved: live });
  const D = await boot({ fetchImpl: d.fetch });
  const $ = s => D.doc.querySelector(s);
  const ids = () => [...D.doc.querySelectorAll('.rv')].map(e => e.dataset.id);
  const rb = $('#reviewBtn');
  check('管理員有「審核」按鈕，標出 4 筆', rb && /審核/.test(rb.textContent) && rb.querySelector('.badge').textContent === '4');
  click(D.win, rb);
  check('進審核頁：篩選跟清單藏起來', !$('#reviewWrap').hidden && $('.filters').hidden && $('#list').hidden);
  check('列出 4 筆待審核，分頁上有數量', ids().length === 4 && $('#cnt-pending').textContent.trim() === '4' && $('#cnt-approved').textContent.trim() === '2');
  check('已經結束的標出來', /已經結束/.test($('.rv[data-id="10"]').textContent));
  const dup = $('.rv[data-id="10"] .dup');
  check('同品牌同檔期的標「可能是同一檔」', dup && /咖啡買2送2/.test(dup.textContent));
  $('#rvQ').value = '迷客夏'; $('#rvQ').dispatchEvent(new D.win.Event('input'));
  check('搜尋店名', JSON.stringify(ids()) === '["13"]', ids());
  $('#rvQ').value = ''; $('#rvQ').dispatchEvent(new D.win.Event('input'));
  $('#rvKind').value = '手搖飲'; $('#rvKind').dispatchEvent(new D.win.Event('change'));
  check('篩類型', JSON.stringify(ids()) === '["13"]');
  $('#rvKind').value = ''; $('#rvKind').dispatchEvent(new D.win.Event('change'));

  click(D.win, $('.rv[data-id="12"] [data-review="approved"]'));
  await sleep(10);
  check('按「上架」送到後端', JSON.stringify(d.log.reviews[0]) === '{"ids":[12],"status":"approved"}', d.log.reviews);
  check('上架的那筆從清單拿掉、說馬上看得到、數字跟著變', ids().length === 3 && /一分鐘內/.test($('#toast').textContent) &&
    $('#cnt-pending').textContent.trim() === '3' && $('#cnt-approved').textContent.trim() === '3');
  click(D.win, $('.rv[data-id="11"] [data-review="rejected"]'));
  await sleep(10);
  check('按「不要／下架」：先跳出確認', !$('#confirmDlg').hidden);
  click(D.win, $('#confirmOk'));
  await sleep(20);
  check('按「不要」送到後端', JSON.stringify(d.log.reviews[1]) === '{"ids":[11],"status":"rejected"}');

  // 編輯：借用投稿表單，填好原本的內容；改完存檔並上架
  click(D.win, $('.rv[data-id="13"] [data-review="edit"]'));
  await sleep(10);
  check('按「編輯」：表單標題是編輯、內容填好了', !$('#submitDlg').hidden && $('#submitTitle').textContent === '編輯優惠' &&
    $('#fBrand').value === '迷客夏' && $('#fTitle').value === '珍奶第二杯10元' && $('#fKind').value === '手搖飲' && !$('#fSaveApprove').hidden);
  $('#fTitle').value = '珍奶第二杯10元（限大杯）';
  click(D.win, $('#fSaveApprove'));
  await sleep(20);
  const ed = d.log.edits[0];
  check('存檔並上架：送編輯過的內容跟上架', ed && ed.id === 13 && ed.status === 'approved' && ed.title === '珍奶第二杯10元（限大杯）' && ed.brand_name === '迷客夏', ed);
  check('存好之後表單關掉、清單拿掉那筆', $('#submitDlg').hidden && !ids().includes('13') && /上架/.test($('#toast').textContent));

  // 勾選、全選、批次
  click(D.win, $('#rvAll'));
  $('#rvAll').checked = true; $('#rvAll').dispatchEvent(new D.win.Event('change'));
  check('全選：批次按鈕寫出幾筆', /上架 1 筆/.test($('#rvBulk').textContent), $('#rvBulk').textContent);
  click(D.win, $('#rvBulk [data-bulk="approved"]'));
  await sleep(10);
  check('批次上架送到後端', JSON.stringify(d.log.reviews[2]) === '{"ids":[10],"status":"approved"}', d.log.reviews);
  check('審完顯示沒有要審核的', /沒有要審核的優惠了/.test($('#reviewList').textContent));

  // 已上架分頁：可以下架
  click(D.win, $('.rv-tabs [data-tab="approved"]'));
  await sleep(20);
  check('已上架分頁列出上架中的', ids().includes('1') && ids().includes('12') && /下架/.test($('.rv[data-id="1"]').textContent), ids());
  click(D.win, $('.rv[data-id="1"] [data-review="rejected"]'));
  await sleep(10);
  check('按「不要／下架」：先跳出確認', !$('#confirmDlg').hidden);
  click(D.win, $('#confirmOk'));
  await sleep(20);
  check('下架送到後端', JSON.stringify(d.log.reviews[3]) === '{"ids":[1],"status":"rejected"}');

  click(D.win, $('#closeReview'));
  await sleep(20);
  check('回到優惠：篩選跟清單回來', $('#reviewWrap').hidden && !$('.filters').hidden && !$('#list').hidden);
  const shown = titles(D.doc);
  check('首頁清單馬上反映：剛上架的有、改過的用新標題、下架的不見', shown.includes('茶葉蛋加咖啡39元') &&
    shown.includes('珍奶第二杯10元（限大杯）') && !shown.includes('拿鐵第二杯半價'), shown);

  // 一般人打開網站：offers.json 之後上架／下架的，跟後端補一份
  const g = fakeApi({ offers: live, since: '2026-11-10T06:00:00.000Z', changes: [
    { ...row(20, '剛上架的'), status: 'approved' }, { ...row(1, '拿鐵第二杯半價'), status: 'rejected' }] });
  const G = await boot({ fetchImpl: g.fetch });
  check('問了「這之後改過哪些」', g.log.calls.includes('/api/changes?since=2026-11-10T06%3A00%3A00.000Z'), g.log.calls);
  check('剛上架的馬上出現、剛下架的不見', titles(G.doc).includes('剛上架的') && !titles(G.doc).includes('拿鐵第二杯半價'), titles(G.doc));
  const h = fakeApi({ offers: live, since: '2026-11-10T06:00:00.000Z', fail: { changes: [500, '壞了'] } });
  const H = await boot({ fetchImpl: h.fetch });
  check('補不到也沒關係，清單照樣用 offers.json', titles(H.doc).length === 2);

  // ---- 示範模式：沒有登入按鈕，收藏照舊存在這台裝置 ----
  const E = await boot();
  check('示範模式沒有登入按鈕', E.doc.querySelector('#authBox').textContent.trim() === '');
};
