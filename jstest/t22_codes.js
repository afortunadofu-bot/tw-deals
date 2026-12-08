/* t22：大家分享的折扣碼——首頁一列、一按複製、還能用、分享表單、管理員審核 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t22 折扣碼：首頁、複製、還能用、分享、審核');
  const offers = [row(1, '拿鐵第二杯半價')];
  const codes = [
    { id: 5, brand: '肯德基', code: '26851', what: '炸雞兩塊＋薯餅＋綠茶 100 元', channel: '現場', ends_at: '2099-10-31', source_url: '', up: 3, down: 0 },
    { id: 6, brand: 'foodpanda', code: 'PANDA100', what: '新用戶首單折 100', channel: '外送', ends_at: null, source_url: '', up: 0, down: 1 },
    { id: 7, brand: '過期的', code: 'OLD', what: '早就過期', channel: '', ends_at: '2000-01-01', source_url: '', up: 0, down: 0 },
    { id: 8, brand: 'Uber Eats', code: 'REF-AMY', what: '用這個碼首單折 100', channel: '外送', ends_at: null, source_url: '', up: 1, down: 0, kind: 'referral', owner: '某 YouTuber', last_up: new Date(Date.now() - 3 * 3600e3).toISOString() },
  ];
  const api = fakeApi({ offers, codes });
  const A = await boot({ fetchImpl: api.fetch });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);
  const cards = [...A.doc.querySelectorAll('#rails .code-card[data-cid]')].filter(c => c.dataset.cid !== '8');
  const ref = A.doc.querySelector('#rails .code-card[data-cid="8"]');
  check('推薦碼另外一列、標「推薦碼」、寫是誰的、寫最新回報', /推薦碼/.test($('#rails').textContent) && ref && /推薦碼/.test(ref.textContent) && /某 YouTuber的推薦碼/.test(ref.textContent) &&
    /最近回報：還能用・3 小時前/.test(ref.textContent) && ref.closest('.code-list') !== cards[0].closest('.code-list'), ref && ref.textContent);
  check('沒人回報過的寫「還沒有人回報」', /還沒有人回報/.test(A.doc.querySelector('#rails .code-card[data-cid="6"]').textContent));
  check('首頁「大家分享的折扣碼」：列出代碼、說明、在哪用、到期；過期的不列', /大家分享的折扣碼/.test($('#rails').textContent) && cards.length === 2 &&
    /26851/.test(cards[0].textContent) && /現場/.test(cards[0].textContent) && /10\/31 到期/.test(cards[0].textContent) && !/OLD/.test($('#rails').textContent));
  let copied = null;
  A.win.navigator.clipboard = { writeText: async t => { copied = t; } };
  click(A.win, cards[0].querySelector('[data-copy]'));
  await sleep(10);
  check('按代碼：複製、提示怎麼用', copied === '26851' && /已複製「26851」/.test($('#toast').textContent));
  click(A.win, A.doc.querySelector('#rails .code-card[data-cid="5"] [data-cvote="up"]'));
  await sleep(10);
  check('按 👍：不用登入、送到後端、數字加一、記在這台裝置', JSON.stringify(api.log.codeVotes[0]) === '{"id":5,"v":"up"}' &&
    /👍 4/.test(A.doc.querySelector('#rails .code-card[data-cid="5"]').textContent) && JSON.parse(A.win.localStorage.getItem('twdeals.codeVotes'))['5'] === 'up' &&
    /最近回報：還能用・剛剛|最近回報：還能用・\d+ 分鐘前|最近回報：還能用/.test(A.doc.querySelector('#rails .code-card[data-cid="5"]').textContent));
  click(A.win, A.doc.querySelector('#rails [data-code-new]'));
  check('沒登入按「分享折扣碼」：先登入', !$('#loginDlg').hidden && /登入才能分享折扣碼/.test($('#loginTitle').textContent));
  click(A.win, $('#loginCancel'));

  // 登入了：分享
  const b = fakeApi({ offers, codes, user: ME });
  const B = await boot({ fetchImpl: b.fetch });
  await sleep(30);
  click(B.win, B.doc.querySelector('#tabbar [data-go="me"]'));
  click(B.win, B.doc.querySelector('[data-me="code"]'));
  const dlg = B.doc.querySelector('#codeDlg');
  check('我的 → 分享折扣碼：打開表單、可以選個人推薦碼（另外列）', !dlg.hidden && /另外列/.test(dlg.textContent) && !!B.doc.querySelector('input[name="cKind"][value="referral"]'));
  B.doc.querySelector('#cBrand').value = '麥當勞';
  B.doc.querySelector('#codeForm').dispatchEvent(new B.win.Event('submit', { cancelable: true }));
  check('沒填齊：提醒、不送', /都要填/.test(B.doc.querySelector('#codeErr').textContent) && !b.log.codes);
  B.doc.querySelector('#cCode').value = 'MC50';
  B.doc.querySelector('#cWhat').value = '大麥克套餐折 50';
  B.doc.querySelector('#cChannel').value = 'App';
  check('選「大家都能用」時不問是誰的', B.doc.querySelector('#cOwnerRow').hidden);
  const refR = B.doc.querySelector('input[name="cKind"][value="referral"]');
  refR.checked = true; refR.dispatchEvent(new B.win.Event('change', { bubbles: true }));
  check('選「推薦碼」：多一格「這是誰的推薦碼（可以不填）」，不預設是自己的', !B.doc.querySelector('#cOwnerRow').hidden && /網紅或 KOL/.test(dlg.textContent) && !/我的個人推薦碼/.test(dlg.textContent));
  B.doc.querySelector('#cOwner').value = '某 IG 帳號';
  B.doc.querySelector('#codeForm').dispatchEvent(new B.win.Event('submit', { cancelable: true }));
  await sleep(20);
  check('送出：表單關掉、說管理員看過會公開、送到後端', dlg.hidden && /管理員看過就會公開/.test(B.doc.querySelector('#toast').textContent) &&
    b.log.codes[0].brand === '麥當勞' && b.log.codes[0].code === 'MC50' && b.log.codes[0].channel === 'App' && b.log.codes[0].kind === 'referral' && b.log.codes[0].owner === '某 IG 帳號');

  // 管理員審核
  const ad = fakeApi({ offers, user: ME, admin: true, codesAdmin: [{ id: 9, brand: '漢堡王', code: 'BK99', what: '華堡套餐 99', channel: '現場', ends_at: null, source_url: '', status: 'pending', up: 0, down: 0, created_at: new Date().toISOString(), by: '路人' }] });
  const D = await boot({ fetchImpl: ad.fetch });
  await sleep(20);
  click(D.win, D.doc.querySelector('#reviewBtn'));
  click(D.win, D.doc.querySelector('.rv-tabs [data-tab="codes"]'));
  await sleep(20);
  const it = D.doc.querySelector('#reviewList [data-codeid="9"]');
  check('管理員「折扣碼」分頁：待審的、代碼、說明、誰分享的', it && /待審/.test(it.textContent) && /BK99/.test(it.textContent) && /路人/.test(it.textContent));
  click(D.win, it.querySelector('[data-codereview="approved"]'));
  await sleep(10);
  check('按「公開」：送到後端、變成已公開', JSON.stringify(ad.log.codeReviews[0]) === '{"id":9,"status":"approved"}' && /已公開/.test(D.doc.querySelector('#reviewList [data-codeid="9"]').textContent));
  const demo = await boot();
  check('示範模式不顯示折扣碼這一列', !/大家分享的折扣碼/.test(demo.doc.querySelector('#rails').textContent));
};
