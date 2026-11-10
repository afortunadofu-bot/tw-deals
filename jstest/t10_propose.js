/* t10：大家都能提議修改、回報下架（要寫理由跟資料來源），管理員審；信任名單 */
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t10 網友提議、信任名單');
  const offers = [row(1, '指定飲品39元、2杯69元', { brand_name: 'OK超商' }), row(2, '霜淇淋第二支6元')];

  // 沒登入：按 ⚑ 先登入
  const A = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  click(A.win, A.doc.querySelector('.card [data-more]'));
  await sleep(10);
  check('沒登入按 ⚑：跳登入框', !A.doc.querySelector('#loginDlg').hidden && /登入才能回報/.test(A.doc.querySelector('#loginTitle').textContent));

  // 登入了：提議修改
  const api = fakeApi({ offers, user: ME });
  const B = await boot({ fetchImpl: api.fetch });
  const $ = s => B.doc.querySelector(s);
  const cardOf = t => [...B.doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === t);
  click(B.win, cardOf('指定飲品39元、2杯69元').querySelector('[data-more]'));
  check('按 ⚑：問要改內容還是下架', !$('#moreDlg').hidden && /OK超商：指定飲品39元/.test($('#moreWhat').textContent));
  click(B.win, $('#moreEdit'));
  await sleep(10);
  check('提議修改：表單標題、內容填好、多了理由跟資料來源', $('#submitTitle').textContent === '提議修改' && $('#fTitle').value === '指定飲品39元、2杯69元' &&
    !$('#fReasonWrap').hidden && !$('#fSourceWrap').hidden && $('#fSend').textContent === '送出提議');
  $('#fTitle').value = '指定飲品39元、2杯69元（限大杯）';
  const send = async () => { $('#submitForm').dispatchEvent(new B.win.Event('submit', { cancelable: true })); await sleep(20); };
  await send();
  check('沒寫理由：擋下來', /為什麼要改/.test($('#fMsg').textContent));
  $('#fReason').value = '門市海報寫限大杯';
  await send();
  check('沒寫資料來源：擋下來', /資料來源要寫/.test($('#fMsg').textContent));
  $('#fSource').value = 'OK超商門市海報';
  await send();
  const pe = api.log.proposes && api.log.proposes[0];
  check('送出提議：哪一筆、改成什麼、理由、來源', pe && pe.offer_id === 1 && pe.kind === 'edit' && pe.fields.title === '指定飲品39元、2杯69元（限大杯）' &&
    pe.reason === '門市海報寫限大杯' && pe.source === 'OK超商門市海報', pe);
  check('送出後關掉、說管理員看過就會更新、標題沒有先改（要等審）', $('#submitDlg').hidden && /管理員看過/.test($('#toast').textContent) &&
    titles(B.doc).includes('指定飲品39元、2杯69元'));
  click(B.win, $('#submitBtn'));
  check('之後打開投稿，表單恢復成投稿（沒有理由欄）', $('#submitTitle').textContent === '投稿優惠' && $('#fReasonWrap').hidden);
  click(B.win, $('#fCancel'));

  // 回報下架
  click(B.win, cardOf('霜淇淋第二支6元').querySelector('[data-more]'));
  click(B.win, $('#moreRemove'));
  check('回報下架：選原因的表單', !$('#reportDlg').hidden && /霜淇淋/.test($('#reportWhat').textContent));
  $('#reportForm').dispatchEvent(new B.win.Event('submit', { cancelable: true }));
  await sleep(10);
  check('沒寫資料來源：擋下來', /資料來源要寫/.test($('#rMsg').textContent));
  $('#rNote').value = '店員說 11/8 就結束了'; $('#rSource').value = '問了門市店員';
  $('#reportForm').dispatchEvent(new B.win.Event('submit', { cancelable: true }));
  await sleep(20);
  const pr = api.log.proposes[1];
  check('送出下架回報：原因＋說明、來源', pr && pr.kind === 'remove' && pr.offer_id === 2 && pr.reason === '活動已經結束：店員說 11/8 就結束了' && pr.source === '問了門市店員', pr);

  // 信任名單的人：直接套用
  const t = fakeApi({ offers, user: ME, proposeApplied: true });
  const T = await boot({ fetchImpl: t.fetch });
  click(T.win, T.doc.querySelectorAll('.card [data-more]')[1]);
  click(T.win, T.doc.querySelector('#moreRemove'));
  T.doc.querySelector('#rSource').value = '官網公告';
  T.doc.querySelector('#reportForm').dispatchEvent(new T.win.Event('submit', { cancelable: true }));
  await sleep(20);
  check('信任名單：下架直接生效、卡片拿掉', titles(T.doc).length === 1 && /直接套用/.test(T.doc.querySelector('#toast').textContent));

  // 管理員：網友提議分頁、信任名單分頁
  const props = [
    { id: 7, offer_id: 1, kind: 'edit', status: 'pending', auto: false, created_at: new Date().toISOString(), reason: '門市海報寫限大杯', source: 'https://example.com/poster',
      offer: offers[0], payload: { ...offers[0], title: '指定飲品39元、2杯69元（限大杯）', regions: '["全台"]' }, by: { name: '小華', approved: 2 } },
    { id: 8, offer_id: 2, kind: 'remove', status: 'approved', auto: true, created_at: new Date().toISOString(), reason: '活動已經結束', source: '問了門市店員',
      offer: offers[1], payload: null, by: { name: '老手', approved: 9 } },
  ];
  const trust = { auto: false, threshold: 3, users: [{ id: 'g-9', name: '老手', email: 'x@y.z', approved: 9, rejected: 0, mode: null }] };
  const ad = fakeApi({ offers, user: ME, admin: true, proposals: props, trust });
  const D = await boot({ fetchImpl: ad.fetch });
  const $d = s => D.doc.querySelector(s);
  click(D.win, $d('#reviewBtn'));
  click(D.win, $d('.rv-tabs [data-tab="proposals"]'));
  await sleep(20);
  const p7 = $d('.pr[data-pid="7"]');
  check('網友提議：原本的劃掉、改成的標綠', p7 && /指定飲品39元、2杯69元/.test(p7.querySelector('del').textContent) && /限大杯/.test(p7.querySelector('ins').textContent));
  check('看得到理由、來源（網址是連結）、誰提的、被採用過幾次', p7 && /門市海報寫限大杯/.test(p7.textContent) && !!p7.querySelector('.why a[href="https://example.com/poster"]') &&
    /小華・被採用過 2 次/.test(p7.textContent));
  check('自動通過的標出來、可以復原', /信任名單自動通過/.test($d('.pr[data-pid="8"]').textContent) && !!$d('.pr[data-pid="8"] [data-prop="undo"]'));
  check('搜尋、批次在這個分頁藏起來', $d('.rv-tools').hidden && $d('.rv-bulk').hidden);
  click(D.win, $d('.pr[data-pid="7"] [data-prop="approve"]'));
  await sleep(20);
  check('採用：送到後端、首頁標題跟著改', JSON.stringify(ad.log.proposalActs[0]) === '{"id":7,"action":"approve"}' &&
    titles(D.doc).includes('指定飲品39元、2杯69元（限大杯）'), titles(D.doc));
  click(D.win, $d('.pr[data-pid="8"] [data-prop="undo"]'));
  await sleep(20);
  check('復原：送到後端', JSON.stringify(ad.log.proposalActs[1]) === '{"id":8,"action":"undo"}');

  click(D.win, $d('.rv-tabs [data-tab="trust"]'));
  await sleep(20);
  check('信任名單：開關、門檻、名單', !!$d('#trustAuto') && $d('#trustN').value === '3' && /老手/.test($d('#reviewList').textContent));
  $d('#trustAuto').checked = true; $d('#trustN').value = '2';
  click(D.win, $d('#trustSave'));
  await sleep(20);
  check('存檔：打開、門檻 2 次', ad.log.trust && JSON.stringify(ad.log.trust[0]) === '{"auto":true,"threshold":2}', ad.log.trust);
  const sel = $d('[data-trust-user="g-9"]');
  sel.value = 'always'; sel.dispatchEvent(new D.win.Event('change', { bubbles: true }));
  await sleep(20);
  check('把某個人設成一律通過', ad.log.trust && JSON.stringify(ad.log.trust[1]) === '{"user_id":"g-9","mode":"always"}', ad.log.trust);
};
