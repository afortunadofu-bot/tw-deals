/* t29：下架、不要、拿掉先確認；按錯可以復原；拿掉的折扣碼救得回來 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t29 二次確認、復原、救回來');
  const approved = [row(1, '拿鐵第二杯半價'), row(2, '霜淇淋第二支6元')];
  const d = fakeApi({ offers: approved, user: ME, admin: true, approved });
  const D = await boot({ fetchImpl: d.fetch });
  await sleep(20);
  const $ = s => D.doc.querySelector(s);
  click(D.win, $('#reviewBtn'));
  click(D.win, $('.rv-tabs [data-tab="approved"]'));
  await sleep(20);
  click(D.win, $('.rv[data-id="1"] [data-review="rejected"]'));
  await sleep(10);
  check('按「下架」：先跳出確認，寫是哪一筆、可以救回來', !$('#confirmDlg').hidden && /確定要下架這筆/.test($('#confirmTitle').textContent) &&
    /拿鐵第二杯半價/.test($('#confirmMsg').textContent) && /復原/.test($('#confirmMsg').textContent));
  click(D.win, $('#confirmCancel'));
  await sleep(10);
  check('按「先不要」：什麼都沒送、還在清單上', $('#confirmDlg').hidden && !(d.log.reviews || []).length && !!$('.rv[data-id="1"]'));
  click(D.win, $('.rv[data-id="1"] [data-review="rejected"]'));
  await sleep(10);
  click(D.win, $('#confirmOk'));
  await sleep(20);
  check('按「確定下架」：送出、提示旁邊有「復原」', JSON.stringify(d.log.reviews[0]) === '{"ids":[1],"status":"rejected"}' && !!$('#toast .toast-undo') && !$('#toast').hidden);
  click(D.win, $('#toast .toast-undo'));
  await sleep(30);
  check('按「復原」：改回上架', JSON.stringify(d.log.reviews[1]) === '{"ids":[1],"status":"approved"}' && !!$('.rv[data-id="1"]'), d.log.reviews);

  // 折扣碼：拿掉先確認、可以復原、已拿掉的救得回來
  const codesAdmin = [{ id: 5, brand: '肯德基', code: '26851', what: '炸雞', channel: '', ends_at: null, source_url: '', status: 'approved', up: 0, down: 0, created_at: new Date().toISOString(), by: '' },
    { id: 6, brand: '麥當勞', code: 'OLD', what: '舊的', channel: '', ends_at: null, source_url: '', status: 'rejected', up: 0, down: 0, created_at: new Date().toISOString(), by: '' }];
  const c = fakeApi({ offers: approved, user: ME, admin: true, codesAdmin });
  const C = await boot({ fetchImpl: c.fetch });
  await sleep(20);
  click(C.win, C.doc.querySelector('#reviewBtn'));
  click(C.win, C.doc.querySelector('.rv-tabs [data-tab="codes"]'));
  await sleep(20);
  const old = C.doc.querySelector('[data-codeid="6"]');
  check('已拿掉的代碼也列出來、有「救回來」', old && /已拿掉/.test(old.textContent) && /救回來/.test(old.textContent));
  click(C.win, C.doc.querySelector('[data-codeid="5"] [data-codereview="rejected"]'));
  await sleep(10);
  check('拿掉代碼：先確認', !C.doc.querySelector('#confirmDlg').hidden && /26851/.test(C.doc.querySelector('#confirmMsg').textContent));
  click(C.win, C.doc.querySelector('#confirmOk'));
  await sleep(20);
  check('確定之後：送出、變成已拿掉、可以復原', JSON.stringify(c.log.codeReviews[0]) === '{"id":5,"status":"rejected"}' &&
    /已拿掉/.test(C.doc.querySelector('[data-codeid="5"]').textContent) && !!C.doc.querySelector('#toast .toast-undo'));
  click(C.win, C.doc.querySelector('#toast .toast-undo'));
  await sleep(20);
  check('按「復原」：改回已公開', JSON.stringify(c.log.codeReviews[1]) === '{"id":5,"status":"approved"}' && /已公開/.test(C.doc.querySelector('[data-codeid="5"]').textContent));
  click(C.win, C.doc.querySelector('[data-codeid="6"] [data-codereview="approved"]'));
  await sleep(20);
  check('按「救回來」：不用確認、直接公開', JSON.stringify(c.log.codeReviews[2]) === '{"id":6,"status":"approved"}' && /救回來了/.test(C.doc.querySelector('#toast').textContent));
};
