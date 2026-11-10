/* 測試用的假網站後端（t02、t05、t06、t07 共用）：offers.json、stores.json、/api/*，跟 worker/api.mjs 回一樣的格式。
   真的後端邏輯（權限、每天上限、Google token 驗證）在 worker/test.mjs 測；這裡只測網頁有沒有接對。 */
const row = (id, title, extra = {}) => ({
  id, brand_name: '全家', category: '超商', title, detail: '', deal_type: 'discount',
  payment_req: '', membership: '', starts_at: null, ends_at: null, regions: ['全台'], venue_name: null, lat: null, lng: null,
  meal_slots: [], time_from: null, time_to: null, source_url: 'https://www.nownews.com/news/1', source_tier: 2, ...extra,
});

function fakeApi({ offers = [], user = null, admin = false, favorites = [], pending = [], mine = [], stores = null,
  fail = {}, offersStatus = 200, builtAt = '2026-11-10T06:00:00Z' } = {}) {
  const state = { user, admin, favorites: favorites.map(Number), pending: pending.map(o => ({ ...o })), mine };
  const log = { calls: [], submits: [], reviews: [], favs: [], logins: 0, logouts: 0 };
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const me = () => ({ user: state.user, admin: !!state.user && state.admin, favorites: state.user ? state.favorites : [] });
  const fetch = async (url, opt = {}) => {
    log.calls.push(url);
    const body = opt.body ? JSON.parse(opt.body) : undefined;
    if (url === 'offers.json') return offersStatus === 200 ? res(200, { builtAt, offers }) : res(offersStatus, {});
    if (url === 'stores.json') return res(200, stores || { b: [], c: [], s: [] });
    const path = url.replace(/^\/api\//, '');
    if (!url.startsWith('/api/')) return res(404, {});
    if (fail[path]) return res(fail[path][0], { error: fail[path][1] });
    if (path === 'me') return res(200, me());
    if (path === 'login') {
      log.logins++;
      if (body.credential !== 'good-token') return res(401, { error: '登入資料不對，再登入一次' });
      state.user = { email: 'me@example.com', name: '小明', picture: '' };
      return res(200, me());
    }
    if (path === 'logout') { log.logouts++; state.user = null; return res(200, { ok: true }); }
    if (!state.user) return res(401, { error: '要先登入' });
    if (path === 'favorites') {
      log.favs.push(body);
      state.favorites = body.on ? [...new Set([...state.favorites, body.offer_id])] : state.favorites.filter(x => x !== body.offer_id);
      return res(200, { ok: true });
    }
    if (path === 'submit') { log.submits.push(body); return res(200, { ok: true }); }
    if (path === 'my-submissions') return res(200, { items: state.mine });
    if (path === 'review') {
      if (!state.admin) return res(403, { error: '只有管理員可以審核' });
      if (!body) return res(200, { items: state.pending });
      log.reviews.push(body);
      state.pending = state.pending.filter(o => !body.ids.includes(o.id));
      return res(200, { ok: true, count: body.ids.length });
    }
    return res(404, { error: '找不到這個功能' });
  };
  return { fetch, state, log };
}

/* 假的 Google 登入（google.accounts.id）：renderButton 畫一顆按鈕，tap(token) 模擬使用者按下去、Google 回傳身分證明 */
function fakeGoogle() {
  const g = { inits: [], rendered: 0, disabled: 0, cb: null };
  const google = { accounts: { id: {
    initialize(o) { g.inits.push(o); g.cb = o.callback; },
    renderButton(el) { g.rendered++; el.innerHTML = '<button type="button" class="fake-g">以 Google 帳號登入</button>'; },
    disableAutoSelect() { g.disabled++; },
  } } };
  g.tap = credential => g.cb({ credential });
  return { google, g };
}

module.exports = { fakeApi, fakeGoogle, row };
