/* t06：投稿表單（登入才能送、填錯擋下、重複提醒、送出寫進 offers、看得到自己投過的、審核頁標網友投稿） */
const { boot, click, check, sleep } = require('./harness');
const { fakeSdk } = require('./fake_sdk');

const CFG = { url: 'https://example.supabase.co', anonKey: 'sb_publishable_x' };
const USER = { id: 'u1', email: 'me@example.com', user_metadata: { full_name: '小明' } };
const row = (id, title, extra = {}) => ({
  id, brand_id: null, brand_name: '全家', category: '超商', title, detail: '', deal_type: 'discount',
  payment_req: '', pay_methods: [], membership: '', starts_at: null, ends_at: null, regions: ['全台'],
  meal_slots: [], time_from: null, time_to: null, source_url: null, source_tier: 2, status: 'approved', ...extra,
});
const offersFetch = rows => async url => ({ ok: true, json: async () => (url.includes('/stores') ? [] : rows) });

module.exports = async function () {
  console.log('t06 投稿');
  const live = [row(1, '拿鐵第二杯半價')];

  // ---- 示範模式：打得開、填得了，但不會送出 ----
  const D = await boot();
  click(D.win, D.doc.querySelector('#submitBtn'));
  check('示範模式按「投稿優惠」打開表單', !D.doc.querySelector('#submitDlg').hidden);
  check('示範模式有「不會真的送出」的說明', !D.doc.querySelector('#submitDemo').hidden);
  check('類型下拉有 11 種', D.doc.querySelectorAll('#fKind option').length === 11);
  check('付款勾選有 10 種', D.doc.querySelectorAll('#fPays input').length === 10);
  check('開始日預設今天', D.doc.querySelector('#fStart').value === D.win.__TODAY);

  // ---- 沒登入：按投稿先跳登入框 ----
  const a = fakeSdk({ offers: live });
  const A = await boot({ config: CFG, fetchImpl: offersFetch(live), sdk: a.sdk });
  click(A.win, A.doc.querySelector('#submitBtn'));
  check('沒登入按投稿：跳登入框，不開表單', !A.doc.querySelector('#loginDlg').hidden && A.doc.querySelector('#submitDlg').hidden &&
    /登入才能投稿/.test(A.doc.querySelector('#loginTitle').textContent));

  // ---- 登入了 ----
  const b = fakeSdk({ session: { user: USER }, offers: [...live,
    row(50, '我之前投的', { status: 'rejected', submitted_by: 'u1', created_at: '2026-11-01T00:00:00Z' })] });
  const B = await boot({ config: CFG, fetchImpl: offersFetch(live), sdk: b.sdk });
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
  set('#fUrl', 'https://www.instagram.com/p/abc');
  doc.querySelector('#fPays input[value="LINE Pay"]').checked = true;
  await send();
  const ins = b.log.inserts.find(x => x.table === 'offers');
  check('送出：寫進 offers', !!ins, b.log.inserts);
  check('送出的是待審核、記到自己名下', ins && ins.row.status === 'pending' && ins.row.submitted_by === 'u1' && ins.row.source_tier === 4);
  check('送出的欄位對：分類、付款、時段', ins && ins.row.category === '手搖飲' && JSON.stringify(ins.row.pay_methods) === '["LINE Pay"]' &&
    ins.row.payment_req === '限 LINE Pay' && JSON.stringify(ins.row.meal_slots) === '["dinner"]', ins && ins.row);
  check('送出後關掉表單、跳提示', $('#submitDlg').hidden && /收到了/.test($('#toast').textContent));

  // ---- 重複提醒：同店、差不多的優惠，第一次提醒、第二次照送 ----
  click(win, $('#submitBtn'));
  await sleep(20);
  set('#fBrand', '全家'); set('#fTitle', '拿鐵第二杯半價！');
  await send();
  check('跟已上架的很像：先提醒', /好像已經有了：「拿鐵第二杯半價」/.test($('#fMsg').textContent) &&
    b.log.inserts.filter(x => x.table === 'offers').length === 1);
  await send();
  check('再按一次就照送', b.log.inserts.filter(x => x.table === 'offers').length === 2);

  // ---- 審核頁：網友投稿標出來 ----
  const c = fakeSdk({ session: { user: USER }, admin: true, offers: [...live,
    row(60, '網友投的', { status: 'pending', submitted_by: 'u9', source_tier: 4 }),
    row(61, '爬蟲抓的', { status: 'pending' })] });
  const C = await boot({ config: CFG, fetchImpl: offersFetch(live), sdk: c.sdk });
  click(C.win, C.doc.querySelector('#reviewBtn'));
  check('審核頁：網友投稿有標記', !!C.doc.querySelector('.rv[data-id="60"] .tag.user'));
  check('審核頁：爬蟲抓的沒有標記', !C.doc.querySelector('.rv[data-id="61"] .tag.user'));
};
