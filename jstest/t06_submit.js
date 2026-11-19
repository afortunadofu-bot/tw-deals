/* t06：投稿表單（登入才能送、填錯擋下、重複提醒、送到後端、後端擋下顯示中文、看得到自己投過的、審核頁標網友投稿） */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t06 投稿');
  const live = [row(1, '拿鐵第二杯半價')];

  // ---- 示範模式：打得開、填得了，但不會送出 ----
  const D = await boot();
  click(D.win, D.doc.querySelector('#submitBtn'));
  check('示範模式按「投稿優惠」打開表單', !D.doc.querySelector('#submitDlg').hidden);
  check('示範模式有「不會真的送出」的說明', !D.doc.querySelector('#submitDemo').hidden);
  check('類型下拉有 16 種（含特賣會、贈品小樣、百貨專櫃、美妝藥妝、其他）、優惠種類有「其他」', D.doc.querySelectorAll('#fKind option').length === D.win.eval('KINDS.length') && [...D.doc.querySelectorAll('#fKind option')].some(o => o.textContent === '交通旅遊') && [...D.doc.querySelectorAll('#fType option')].some(o => o.textContent === '其他'));
  check('沒有付款方式勾選（先不做）', !D.doc.querySelector('#fPays') && !!D.doc.querySelector('#fPay'));
  check('開始日預設今天', D.doc.querySelector('#fStart').value === D.win.__TODAY);

  // ---- 沒登入：按投稿先跳登入框 ----
  const A = await boot({ fetchImpl: fakeApi({ offers: live }).fetch });
  click(A.win, A.doc.querySelector('#submitBtn'));
  await sleep(10);
  check('沒登入按投稿：跳登入框，不開表單', !A.doc.querySelector('#loginDlg').hidden && A.doc.querySelector('#submitDlg').hidden &&
    /登入才能投稿/.test(A.doc.querySelector('#loginTitle').textContent));

  // ---- 登入了 ----
  const b = fakeApi({ offers: live, user: ME, mine: [{ id: 50, title: '我之前投的', status: 'rejected', created_at: '2026-11-01T00:00:00Z' }] });
  const B = await boot({ fetchImpl: b.fetch });
  const { win, doc } = B;
  const $ = s => doc.querySelector(s);
  const set = (id, v) => { $(id).value = v; };
  const send = async () => { $('#submitForm').dispatchEvent(new win.Event('submit', { cancelable: true })); await sleep(20); };
  click(win, $('#submitBtn'));
  await sleep(20);
  check('登入後打開表單', !$('#submitDlg').hidden && $('#submitDemo').hidden);
  check('看得到自己投過的跟狀態', /我之前投的/.test($('#mySubs').textContent) && /沒通過/.test($('#mySubs').textContent));

  await send();
  check('沒填店名：擋下來、寫中文', /店名要填/.test($('#fMsg').textContent));
  set('#fBrand', '迷客夏'); set('#fKind', '手搖飲');
  await send();
  check('沒填優惠：擋下來', /優惠是什麼要填/.test($('#fMsg').textContent));
  set('#fTitle', '珍珠鮮奶第二杯半價'); set('#fStart', '2026-12-10'); set('#fEnd', '2026-12-01');
  await send();
  check('日期顛倒：擋下來', /結束那天比開始那天還早/.test($('#fMsg').textContent));
  set('#fStart', win.__TODAY); set('#fEnd', '');
  set('#fFrom', '17:00');
  await send();
  check('時間只填一半：擋下來', /幾點能用要填開始跟結束/.test($('#fMsg').textContent));
  set('#fTo', '20:00'); set('#fUrl', 'ftp://x');
  await send();
  check('網址不對：擋下來', /https:\/\//.test($('#fMsg').textContent));
  check('填錯的都沒送到後端', b.log.submits.length === 0);
  set('#fUrl', 'https://www.instagram.com/p/abc');
  set('#fPay', '限 LINE Pay');
  await send();
  const sent = b.log.submits[0];
  check('送出：送到後端', !!sent, b.log.submits);
  check('送出的欄位對：分類、付款限制、時段', sent && sent.category === '手搖飲' && sent.payment_req === '限 LINE Pay' &&
    JSON.stringify(sent.meal_slots) === '["dinner"]' && JSON.stringify(sent.regions) === '["全台"]', sent);
  check('狀態、投稿人交給後端決定，網頁不送', sent && !('status' in sent) && !('submitted_by' in sent) && !('source_tier' in sent));
  check('送出後關掉表單、跳提示', $('#submitDlg').hidden && /收到了/.test($('#toast').textContent));

  // ---- 重複提醒：同店、差不多的優惠，第一次提醒、第二次照送 ----
  click(win, $('#submitBtn'));
  await sleep(20);
  set('#fBrand', '全家'); set('#fTitle', '拿鐵第二杯半價！');
  await send();
  check('跟已上架的很像：先提醒', /好像已經有了：「拿鐵第二杯半價」/.test($('#fMsg').textContent) && b.log.submits.length === 1);
  await send();
  check('再按一次就照送', b.log.submits.length === 2);

  // ---- 後端擋下（每天上限）：表單不關、寫中文原因 ----
  const c = fakeApi({ offers: live, user: ME, fail: { submit: [429, '今天投稿太多次了，明天再來'] } });
  const C = await boot({ fetchImpl: c.fetch });
  click(C.win, C.doc.querySelector('#submitBtn'));
  await sleep(20);
  C.doc.querySelector('#fBrand').value = '迷客夏'; C.doc.querySelector('#fTitle').value = '大杯買一送一';
  C.doc.querySelector('#submitForm').dispatchEvent(new C.win.Event('submit', { cancelable: true }));
  await sleep(20);
  check('後端擋下：表單不關、寫中文原因', !C.doc.querySelector('#submitDlg').hidden && /沒送出去：今天投稿太多次了/.test(C.doc.querySelector('#fMsg').textContent), C.doc.querySelector('#fMsg').textContent);

  // ---- 審核頁：網友投稿標出來 ----
  const e = fakeApi({ offers: live, user: ME, admin: true, pending: [
    row(60, '網友投的', { submitted_by: true, source_tier: 4 }),
    row(61, '爬蟲抓的', { submitted_by: null })] });
  const E = await boot({ fetchImpl: e.fetch });
  click(E.win, E.doc.querySelector('#reviewBtn'));
  check('審核頁：網友投稿有標記', !!E.doc.querySelector('.rv[data-id="60"] .tag.user'));
  check('審核頁：爬蟲抓的沒有標記', !E.doc.querySelector('.rv[data-id="61"] .tag.user'));
};
