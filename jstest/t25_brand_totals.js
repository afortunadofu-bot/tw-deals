/* t25：店家頁（點店名看這家所有優惠、分享連結、返回）、好康地圖到現在的總數 */
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t25 店家頁、總數');
  const probe = await boot();
  const today = probe.win.__TODAY;
  const plus = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  const offers = [
    row(1, '拿鐵第二杯半價', { brand_name: '7-ELEVEN' }), row(2, '美式買一送一', { brand_name: '7-11' }),
    row(3, '下週開始的霜淇淋', { brand_name: '7-11', starts_at: plus(5), ends_at: plus(20) }), row(4, '全家的優惠', { brand_name: '全家' }),
  ];
  const pulse = { online: 3, today: 9, favs: { 1: 2 }, votes: {}, recent: [], totals: { offers: 1234, users: 56, visits: 7890, favs: 321, reports: 45 } };
  const A = await boot({ fetchImpl: fakeApi({ offers, pulse }).fetch, url: 'http://localhost/' });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);

  // 總數
  const tot = $('#rails .totals');
  check('首頁「好康地圖到現在」：累計優惠、來過人次、會員、收藏、回報', tot && /1,234/.test(tot.textContent) && /7,890/.test(tot.textContent) &&
    /56/.test(tot.textContent) && /累計整理的優惠/.test(tot.textContent) && /位會員/.test(tot.textContent), tot && tot.textContent);

  check('沒到門檻的先藏起來（回報 45 次＜50）', !/回報還能用嗎/.test(tot.textContent) && /次收藏/.test(tot.textContent));
  const S = await boot({ fetchImpl: fakeApi({ offers, pulse: { ...pulse, totals: { offers: 218, users: 1, visits: 21, favs: 1, reports: 1 } } }).fetch });
  await sleep(30);
  const st = S.doc.querySelector('#rails .totals');
  check('數字都很小：只顯示累計整理的優惠', st && /218/.test(st.textContent) && st.children.length === 1, st && st.textContent);
  // 點店名 → 店家頁
  click(A.win, A.doc.querySelector('.card[data-id="1"] [data-brand]'));
  check('點卡片上的店名：只剩這家（7-ELEVEN、7-11 算同一家），之後開始的也列', JSON.stringify(titles(A.doc).sort()) === JSON.stringify(['下週開始的霜淇淋', '拿鐵第二杯半價', '美式買一送一'].sort()), titles(A.doc));
  check('點店名不會打開詳細頁', $('#detailDlg').hidden);
  const head = $('#brandHead');
  check('店家頁上面：店名、今天能用 2、之後開始 1、幾人收藏', !head.hidden && /7-11/.test(head.querySelector('h2').textContent) && /2今天能用/.test(head.textContent.replace(/\s/g, '')) &&
    /1之後開始/.test(head.textContent.replace(/\s/g, '')) && /2人收藏/.test(head.textContent.replace(/\s/g, '')), head.textContent);
  check('網址記著是哪一家、條件列寫店家、首頁那幾列收起來', A.win.location.search === '?b=7-11' && /店家：7-11/.test($('#activeF').textContent) && $('#rails').hidden);
  A.win.history.back();
  await sleep(50);
  check('按返回：回到全部', titles(A.doc).length === 3 && $('#brandHead').hidden && !/b=/.test(A.win.location.search));

  // 詳細頁「看這家的全部優惠」
  click(A.win, A.doc.querySelector('.card[data-id="2"] h3'));
  const all = $('#detailBox [data-dbrand]');
  check('詳細頁有「看 7-11 的全部 3 個優惠」', all && /看7-11的全部 3 個優惠/.test(all.textContent));
  click(A.win, all);
  await sleep(30);
  check('按了：關掉詳細頁、打開店家頁', $('#detailDlg').hidden && !$('#brandHead').hidden && titles(A.doc).length === 3);
  click(A.win, $('#brandExit'));
  await sleep(30);
  check('按「看全部優惠」離開店家頁', $('#brandHead').hidden && titles(A.doc).length === 3);

  // 分享連結 ?b=
  const B = await boot({ fetchImpl: fakeApi({ offers, pulse }).fetch, url: 'http://localhost/?b=' + encodeURIComponent('7-ELEVEN') });
  await sleep(30);
  check('分享連結 ?b=7-ELEVEN 打開：直接是 7-11 的店家頁', !B.doc.querySelector('#brandHead').hidden && titles(B.doc).length === 3);
  const C = await boot({ fetchImpl: fakeApi({ offers, pulse }).fetch, url: 'http://localhost/?b=' + encodeURIComponent('沒有這家') });
  await sleep(30);
  check('沒有優惠的店：提示、留在全部', C.doc.querySelector('#brandHead').hidden && /目前沒有優惠/.test(C.doc.querySelector('#toast').textContent));
};
