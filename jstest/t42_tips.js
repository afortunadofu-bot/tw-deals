/* t42：現場情報（社群 B1，2026-12-23）。每個優惠下面網友留的一句話：卡片顯示則數、詳細頁看得到、要登入才能留、管理員審核 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };
const cardOf = (doc, t) => [...doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === t);

module.exports = async function () {
  console.log('t42 現場情報');
  const offers = [row(1, '拿鐵第二杯半價'), row(2, '霜淇淋第二支6元')];
  const pulse = { online: 2, today: 5, favs: {}, votes: {}, tips: { 1: 2 }, recent: [] };
  const tips = { 1: [{ id: 11, text: '現場要先出示 App 會員頁才算', helpful: 3, created_at: '2026-12-22T00:00:00Z' }] };

  // 沒登入：卡片顯示則數、詳細頁看得到情報、要留情報先登入
  const api = fakeApi({ offers, pulse, tips });
  const A = await boot({ fetchImpl: api.fetch });
  const $ = s => A.doc.querySelector(s);
  await sleep(30);
  check('卡片顯示「💬 N 則情報」', /💬 2 則情報/.test(cardOf(A.doc, '拿鐵第二杯半價').textContent) && !/💬/.test(cardOf(A.doc, '霜淇淋第二支6元').textContent));

  click(A.win, cardOf(A.doc, '拿鐵第二杯半價').querySelector('h3'));
  await sleep(40);
  check('詳細頁有「現場情報」區塊跟留言框', !$('#detailDlg').hidden && $('#dTipsSec') && $('#dTipForm') && /現場情報/.test($('#dTipsSec').textContent));
  check('詳細頁載入公開情報、只顯示「網友」不露真名', /現場要先出示 App/.test($('#dTips').textContent) && /網友/.test($('#dTips').textContent) && !/小明|@/.test($('#dTips').textContent));
  check('情報可以按「有幫助」、顯示次數', /有幫助/.test($('#dTips').textContent) && /3/.test($('#dTips').querySelector('[data-tiphelp]').textContent));

  // 沒登入按「有幫助」：不用登入也能按
  click(A.win, $('#dTips [data-tiphelp]'));
  await sleep(20);
  check('按有幫助：不用登入、送到後端', api.log.tipVotes && JSON.stringify(api.log.tipVotes[0]) === '{"id":11,"undo":false}');

  // 沒登入送情報：先登入
  $('#dTipText').value = '這家其實加碼到月底';
  A.win.dispatchEvent && A.doc.querySelector('#dTipForm').dispatchEvent(new A.win.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(20);
  check('沒登入送情報：先叫登入、還沒送出', !$('#loginDlg').hidden && !(api.log.tips && api.log.tips.length));
  click(A.win, $('#loginCancel'));

  // 登入了：送情報到後端、待審提示
  const b = fakeApi({ offers, pulse, tips, user: ME });
  const B = await boot({ fetchImpl: b.fetch });
  const $b = s => B.doc.querySelector(s);
  await sleep(30);
  click(B.win, cardOf(B.doc, '拿鐵第二杯半價').querySelector('h3'));
  await sleep(40);
  $b('#dTipText').value = '現場店員說要滿百才折';
  B.doc.querySelector('#dTipForm').dispatchEvent(new B.win.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(20);
  check('登入後送情報：送到後端', b.log.tips && JSON.stringify(b.log.tips[0]) === '{"offer_id":1,"text":"現場店員說要滿百才折"}');
  check('一般人送出：提示待審、清空輸入框', /管理員看過就會公開/.test($b('#toast').textContent) && $b('#dTipText').value === '');

  // 管理員：情報審核分頁，公開一則待審的
  const tipsAdmin = [{ id: 21, offer_id: 1, text: '待審的情報內容', status: 'pending', helpful: 0, created_at: '2026-12-23T00:00:00Z', title: '拿鐵第二杯半價', by: '小明' }];
  const ad = fakeApi({ offers, user: ME, admin: true, tipsAdmin });
  const D = await boot({ fetchImpl: ad.fetch });
  click(D.win, D.doc.querySelector('#reviewBtn'));
  await sleep(20);
  check('管理員有「情報」分頁', !!D.doc.querySelector('.rv-tabs [data-tab="tips"]'));
  click(D.win, D.doc.querySelector('.rv-tabs [data-tab="tips"]'));
  await sleep(20);
  check('情報分頁列出待審情報', /待審的情報內容/.test(D.doc.querySelector('#reviewList').textContent) && /待審/.test(D.doc.querySelector('#reviewList').textContent));
  click(D.win, D.doc.querySelector('[data-tipreview="approved"]'));
  await sleep(20);
  check('按「公開」：送到後端 approved', ad.log.tipReviews && JSON.stringify(ad.log.tipReviews[0]) === '{"id":21,"status":"approved"}');

  A.win.close(); B.win.close(); D.win.close();
};
