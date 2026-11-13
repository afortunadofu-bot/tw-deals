/* t12：卡片下面明顯的「還能用／不能用了／有錯、結束了」、詳細頁、目前篩了哪些條件 */
const { boot, titles, click, change, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t12 卡片按鈕、還能用嗎、詳細頁、篩選條件列');
  const offers = [row(1, '拿鐵第二杯半價', { detail: '限門市', payment_req: '限 LINE Pay' }), row(2, '霜淇淋第二支6元')];
  const pulse = { online: 2, today: 5, favs: {}, votes: { 2: [1, 4] }, recent: [] };

  // 沒登入也看得到、按得到
  const api = fakeApi({ offers, pulse });
  const A = await boot({ fetchImpl: api.fetch });
  const $ = s => A.doc.querySelector(s);
  const cardOf = (doc, t) => [...doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === t);
  await sleep(20);
  const foot = cardOf(A.doc, '拿鐵第二杯半價').querySelector('.card-foot');
  const lbl = s => foot.querySelector(s).getAttribute('aria-label');
  check('每張卡片下面一排小按鈕：👍 還能用、👎 不能用、✏️ 有錯（讀螢幕念得出還能用、不能用了、有錯／結束了）', foot && /👍 還能用/.test(foot.textContent) && /👎 不能用/.test(foot.textContent) && /✏️ 有錯/.test(foot.textContent) &&
    lbl('[data-vote="up"]') === '還能用' && lbl('[data-vote="down"]') === '不能用了' && lbl('[data-more]') === '有錯／結束了');
  check('卡片縮小：回報按鈕跟地點、資料來源放在同一排', foot.parentElement.classList.contains('card-bot') && foot.parentElement.querySelector('.meta'));
  check('很多人說不能用了：卡片標警告', /4 人說不能用了/.test(cardOf(A.doc, '霜淇淋第二支6元').textContent) && !cardOf(A.doc, '拿鐵第二杯半價').querySelector('.warn'));
  click(A.win, foot.querySelector('[data-vote="up"]'));
  await sleep(20);
  check('按「還能用」：不用登入、送到後端、按鈕變按下', JSON.stringify(api.log.votes[0]) === '{"offer_id":1,"v":"up"}' &&
    cardOf(A.doc, '拿鐵第二杯半價').querySelector('[data-vote="up"]').getAttribute('aria-pressed') === 'true' && /👍 還能用 1/.test(cardOf(A.doc, '拿鐵第二杯半價').querySelector('[data-vote="up"]').textContent));
  click(A.win, cardOf(A.doc, '拿鐵第二杯半價').querySelector('[data-vote="down"]'));
  await sleep(20);
  check('改按「不能用了」：先收回還能用、再記不能用', JSON.stringify(api.log.votes.slice(1)) === '[{"offer_id":1,"v":"up","undo":true},{"offer_id":1,"v":"down"}]', api.log.votes);
  check('沒登入按不能用了：提示登入可以回報下架', /登入的話可以回報下架/.test($('#toast').textContent));
  check('記在這台裝置，重新整理還記得', JSON.parse(A.win.localStorage.getItem('twdeals.votes'))['1'] === 'down');
  click(A.win, cardOf(A.doc, '拿鐵第二杯半價').querySelector('[data-more]'));
  await sleep(10);
  check('沒登入按「有錯／結束了」：先登入', !$('#loginDlg').hidden);
  click(A.win, $('#loginCancel'));

  // 詳細頁
  click(A.win, cardOf(A.doc, '拿鐵第二杯半價').querySelector('h3'));
  const dd = $('#detailDlg');
  check('點卡片打開詳細頁：標題、條件、付款、資料來源', !dd.hidden && $('#dTitle').textContent === '拿鐵第二杯半價' && /限門市/.test(dd.textContent) &&
    /限 LINE Pay/.test(dd.textContent) && /資料來源/.test(dd.textContent));
  check('詳細頁有收藏、分享、還能用嗎、提議修改、回報下架', /收藏/.test(dd.textContent) && /分享/.test(dd.textContent) && /內容有錯，提議修改/.test(dd.textContent) && /活動結束了，回報下架/.test(dd.textContent));
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));
  check('按 Esc 關掉', dd.hidden);
  click(A.win, cardOf(A.doc, '拿鐵第二杯半價').querySelector('.share'));
  check('點卡片上的按鈕不會打開詳細頁', dd.hidden);
  await sleep(50);
  check('詳細頁關掉：網址整理乾淨、後面的清單可以捲', !/o=/.test(A.win.location.search) && !A.doc.documentElement.classList.contains('modal-open'));

  // 詳細頁下面：同一家的其他優惠；點了換成那一筆；手機按返回關掉
  const R = await boot();
  const rc = R.doc.querySelector('.card');
  click(R.win, rc.querySelector('h3'));
  check('打開詳細頁：網址記著是哪一筆、後面不捲', R.win.location.search === '?o=' + rc.dataset.id && R.doc.documentElement.classList.contains('modal-open'));
  const rel = [...R.doc.querySelectorAll('#detailBox [data-rel]')];
  check('詳細頁下面列出其他優惠，不含自己', rel.length > 0 && rel.length <= 10 && !rel.some(x => x.dataset.rel === rc.dataset.id) && /的其他優惠|你可能也會喜歡/.test(R.doc.querySelector('#detailBox').textContent));
  click(R.win, rel[0]);
  check('點其他優惠：換成那一筆', R.doc.querySelector('#detailBox').dataset.id === rel[0].dataset.rel && R.win.location.search === '?o=' + rel[0].dataset.rel);
  R.win.history.back();
  await sleep(50);
  check('按返回：關掉詳細頁，不是離開網站', R.doc.querySelector('#detailDlg').hidden && !/o=/.test(R.win.location.search));

  // 登入了：不能用了 → 直接問要不要回報下架；詳細頁的提議修改
  const b = fakeApi({ offers, user: ME, pulse });
  const B = await boot({ fetchImpl: b.fetch });
  await sleep(20);
  click(B.win, cardOf(B.doc, '霜淇淋第二支6元').querySelector('[data-vote="down"]'));
  await sleep(20);
  check('登入的人按不能用了：直接打開回報下架', !B.doc.querySelector('#reportDlg').hidden && /霜淇淋/.test(B.doc.querySelector('#reportWhat').textContent));
  click(B.win, B.doc.querySelector('#rCancel'));
  click(B.win, cardOf(B.doc, '拿鐵第二杯半價').querySelector('h3'));
  click(B.win, B.doc.querySelector('[data-dedit]'));
  await sleep(10);
  check('詳細頁按提議修改：打開提議表單、內容填好', B.doc.querySelector('#submitTitle').textContent === '提議修改' && B.doc.querySelector('#fTitle').value === '拿鐵第二杯半價');
  click(B.win, B.doc.querySelector('#fCancel'));

  // 分享連結打開：直接打開詳細頁
  const S = await boot({ fetchImpl: fakeApi({ offers }).fetch, url: 'http://localhost/?o=2' });
  check('分享連結打開：直接打開那筆的詳細頁', !S.doc.querySelector('#detailDlg').hidden && S.doc.querySelector('#dTitle').textContent === '霜淇淋第二支6元');

  // 目前篩了哪些條件
  const F = await boot();
  const $f = s => F.doc.querySelector(s);
  check('沒篩東西：條件列藏著', $f('#activeF').hidden);
  click(F.win, $f('#catChips .chip[data-v="咖啡"]'));
  click(F.win, $f('#slotChips .chip[data-slot="lunch"]'));
  change(F.win, $f('#county'), '台北市');
  const chips = [...F.doc.querySelectorAll('#activeF [data-af]')].map(x => x.textContent);
  check('列出篩了什麼', chips.includes('吃什麼：咖啡 ✕') && chips.includes('幾點吃：午餐 ✕') && chips.includes('縣市：台北市 ✕') && chips.includes('全部清掉'), chips);
  const n = titles(F.doc).length;
  click(F.win, [...F.doc.querySelectorAll('#activeF [data-af]')].find(x => /咖啡/.test(x.textContent)));
  check('按 ✕ 拿掉一個：條件跟按鈕都跟著變', !/咖啡/.test($f('#activeF').textContent) && $f('#catChips .chip[data-v="咖啡"]').getAttribute('aria-pressed') === 'false' && titles(F.doc).length >= n);
  click(F.win, $f('#activeF .clear'));
  check('全部清掉', $f('#activeF').hidden && titles(F.doc).length === 11);

  // 管理員：已上架的，很多人說不能用了的排前面
  const ad = fakeApi({ offers, user: ME, admin: true, approved: [{ ...offers[0], votes_up: 0, votes_down: 0 }, { ...offers[1], votes_up: 1, votes_down: 4 }] });
  const D = await boot({ fetchImpl: ad.fetch });
  click(D.win, D.doc.querySelector('#reviewBtn'));
  click(D.win, D.doc.querySelector('.rv-tabs [data-tab="approved"]'));
  await sleep(20);
  const first = D.doc.querySelector('.rv');
  check('管理員已上架：很多人說不能用了的排第一、標出來', first && first.dataset.id === '2' && /4 人說不能用了/.test(first.textContent));
};
