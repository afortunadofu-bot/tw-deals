/* t05：登入、收藏跟著帳號、管理員審核（假的 Supabase SDK，不連網） */
const { boot, titles, click, check, sleep } = require('./harness');

const CFG = { url: 'https://example.supabase.co', anonKey: 'sb_publishable_x' };
const row = (id, title, extra = {}) => ({
  id, brand_id: null, brand_name: '全家', category: '超商', title, detail: '', deal_type: 'discount',
  payment_req: '', membership: '', starts_at: null, ends_at: null, regions: ['全台'],
  meal_slots: [], time_from: null, time_to: null, source_url: 'https://www.nownews.com/news/1', source_tier: 2,
  status: 'approved', ...extra,
});

/* 迷你版 supabase-js：只做這個頁面用到的 auth 跟 from().select/insert/delete/update/eq/in/order */
function fakeSdk({ session = null, admin = false, offers = [], favorites = [], failInsert = false } = {}) {
  const db = { offers: offers.map(o => ({ ...o })), favorites: favorites.map(f => ({ ...f })) };
  const log = { oauth: [], signOut: 0, updates: [] };
  const client = {
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: cb => { client._cb = cb; return { data: { subscription: { unsubscribe() {} } } }; },
      signInWithOAuth: async arg => { log.oauth.push(arg); return { error: null }; },
      signOut: async () => { log.signOut++; session = null; return { error: null }; },
    },
    rpc: async name => ({ data: name === 'is_admin' ? admin : null, error: null }),
    from(table) {
      const q = { op: 'select', filters: [], payload: null };
      const run = () => {
        let rows = db[table];
        const keep = r => q.filters.every(([k, v, inList]) => (inList ? v.includes(r[k]) : r[k] === v));
        if (q.op === 'select') return { data: rows.filter(keep).map(r => ({ ...r })), error: null };
        if (q.op === 'insert') {
          if (failInsert) return { data: null, error: { message: 'permission denied for table favorites', code: '42501' } };
          rows.push({ ...q.payload }); return { data: null, error: null };
        }
        if (q.op === 'delete') { db[table] = rows.filter(r => !keep(r)); return { data: null, error: null }; }
        if (q.op === 'update') { rows.filter(keep).forEach(r => Object.assign(r, q.payload)); log.updates.push(q); return { data: null, error: null }; }
      };
      const b = {
        select() { return b; }, order() { return b; },
        insert(p) { q.op = 'insert'; q.payload = p; return b; },
        delete() { q.op = 'delete'; return b; },
        update(p) { q.op = 'update'; q.payload = p; return b; },
        eq(k, v) { q.filters.push([k, v]); return b; },
        in(k, v) { q.filters.push([k, v, true]); return b; },
        then(ok, bad) { return Promise.resolve(run()).then(ok, bad); },
      };
      return b;
    },
  };
  return { sdk: { createClient: () => client }, db, log, client };
}
const offersFetch = rows => async url => ({ ok: true, json: async () => (url.includes('/stores') ? [] : rows) });
const USER = { id: 'u1', email: 'me@example.com', user_metadata: { full_name: '小明' } };

module.exports = async function () {
  console.log('t05 登入、收藏、審核');
  const live = [row(1, '拿鐵第二杯半價'), row(2, '霜淇淋第二支6元')];

  // ---- 沒登入：有「登入」按鈕，按愛心跳出登入框 ----
  const a = fakeSdk({ offers: live });
  const A = await boot({ config: CFG, fetchImpl: offersFetch(live), sdk: a.sdk });
  check('沒登入時右上角有「登入」', A.doc.querySelector('#loginBtn') && A.doc.querySelector('#loginBtn').textContent === '登入');
  click(A.win, A.doc.querySelector('.card .fav'));
  await sleep(10);
  check('沒登入按愛心：跳出登入框', !A.doc.querySelector('#loginDlg').hidden && /登入才能收藏/.test(A.doc.querySelector('#loginTitle').textContent));
  check('沒登入按愛心：沒有偷偷收藏', A.doc.querySelector('.card .fav').getAttribute('aria-pressed') === 'false');
  click(A.win, A.doc.querySelector('#loginCancel'));
  check('按「先不要」關掉', A.doc.querySelector('#loginDlg').hidden);
  click(A.win, A.doc.querySelector('#favOnly'));
  check('沒登入按「只看收藏」也跳登入框', !A.doc.querySelector('#loginDlg').hidden && titles(A.doc).length === 2);
  click(A.win, A.doc.querySelector('#loginGo'));
  await sleep(10);
  check('按「用 Google 登入」走 Google OAuth', a.log.oauth.length === 1 && a.log.oauth[0].provider === 'google');
  check('登入完回到同一頁', a.log.oauth[0].options.redirectTo === 'http://localhost/');

  // ---- 登入了：讀出帳號裡的收藏，按愛心會寫進資料庫 ----
  const b = fakeSdk({ session: { user: USER }, offers: live, favorites: [{ user_id: 'u1', offer_id: 2 }] });
  const B = await boot({ config: CFG, fetchImpl: offersFetch(live), sdk: b.sdk });
  const favOf = (doc, t) => [...doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === t).querySelector('.fav');
  check('登入後顯示頭像跟登出', !!B.doc.querySelector('.avatar') && B.doc.querySelector('.avatar').textContent === '小' && !!B.doc.querySelector('#logoutBtn'));
  check('帳號裡收藏過的那筆是實心愛心', favOf(B.doc, '霜淇淋第二支6元').getAttribute('aria-pressed') === 'true');
  check('一般使用者沒有「審核」按鈕', !B.doc.querySelector('#reviewBtn'));
  click(B.win, favOf(B.doc, '拿鐵第二杯半價'));
  await sleep(10);
  check('按愛心寫進 favorites 表', b.db.favorites.some(f => f.user_id === 'u1' && f.offer_id === 1));
  click(B.win, favOf(B.doc, '霜淇淋第二支6元'));
  await sleep(10);
  check('再按一次從 favorites 表刪掉', !b.db.favorites.some(f => f.offer_id === 2));
  check('收藏不再存 localStorage', B.win.localStorage.getItem('twdeals.favs') === null);
  click(B.win, B.doc.querySelector('#logoutBtn'));
  await sleep(10);
  check('登出後變回「登入」、愛心清空', !!B.doc.querySelector('#loginBtn') && B.doc.querySelectorAll('.fav[aria-pressed="true"]').length === 0 && b.log.signOut === 1);

  // ---- 收藏存不進去：愛心要變回來，提示中文 ----
  const c = fakeSdk({ session: { user: USER }, offers: live, failInsert: true });
  const C = await boot({ config: CFG, fetchImpl: offersFetch(live), sdk: c.sdk });
  click(C.win, favOf(C.doc, '拿鐵第二杯半價'));
  await sleep(10);
  check('存不進去時愛心變回空心', favOf(C.doc, '拿鐵第二杯半價').getAttribute('aria-pressed') === 'false');
  check('提示是中文', /收藏沒存到：沒有權限/.test(C.doc.querySelector('#toast').textContent), C.doc.querySelector('#toast').textContent);

  // ---- 管理員：審核待上架的 ----
  const pend = [
    row(10, '美式買2送2', { status: 'pending', starts_at: '2026-11-04', ends_at: '2026-11-09', brand_name: '7-11' }),
    row(11, '咖啡買2送2', { status: 'pending', starts_at: '2026-11-04', ends_at: '2026-11-09', brand_name: '7-11' }),
    row(12, '茶葉蛋加咖啡39元', { status: 'pending' }),
  ];
  const d = fakeSdk({ session: { user: USER }, admin: true, offers: [...live, ...pend] });
  const D = await boot({ config: CFG, fetchImpl: offersFetch(live), sdk: d.sdk });
  const rb = D.doc.querySelector('#reviewBtn');
  check('管理員有「審核」按鈕，標出 3 筆', rb && /審核/.test(rb.textContent) && rb.querySelector('.badge').textContent === '3');
  click(D.win, rb);
  check('進審核頁：篩選跟清單藏起來', !D.doc.querySelector('#reviewWrap').hidden && D.doc.querySelector('.filters').hidden && D.doc.querySelector('#list').hidden);
  check('列出 3 筆待審核', D.doc.querySelectorAll('.rv').length === 3);
  const dup = D.doc.querySelector('.rv[data-id="10"] .dup');
  check('同品牌同檔期的標「可能是同一檔」', dup && /咖啡買2送2/.test(dup.textContent));
  click(D.win, D.doc.querySelector('.rv[data-id="10"] [data-review="approved"]'));
  await sleep(10);
  check('按「上架」改成 approved', d.db.offers.find(o => o.id === 10).status === 'approved');
  check('上架的那筆從清單拿掉', D.doc.querySelectorAll('.rv').length === 2);
  click(D.win, D.doc.querySelector('.rv[data-id="11"] [data-review="rejected"]'));
  await sleep(10);
  check('按「不要」改成 rejected', d.db.offers.find(o => o.id === 11).status === 'rejected');
  click(D.win, D.doc.querySelector('#approveAll'));
  await sleep(10);
  check('「這頁全部上架」把剩下的上架', d.db.offers.find(o => o.id === 12).status === 'approved');
  check('審完顯示沒有要審核的', /沒有要審核的優惠了/.test(D.doc.querySelector('#reviewList').textContent));
  click(D.win, D.doc.querySelector('#closeReview'));
  await sleep(20);
  check('回到優惠：篩選跟清單回來', D.doc.querySelector('#reviewWrap').hidden && !D.doc.querySelector('.filters').hidden && !D.doc.querySelector('#list').hidden);

  // ---- 示範模式：沒有登入按鈕，收藏照舊存在這台裝置 ----
  const E = await boot();
  check('示範模式沒有登入按鈕', E.doc.querySelector('#authBox').textContent.trim() === '');
};
