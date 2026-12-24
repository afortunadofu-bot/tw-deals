/* 測試用的假網站後端（t02、t05、t06、t07 共用）：offers.json、stores.json、/api/*，跟 worker/api.mjs 回一樣的格式。
   真的後端邏輯（權限、每天上限、Google token 驗證）在 worker/test.mjs 測；這裡只測網頁有沒有接對。 */
const row = (id, title, extra = {}) => ({
  id, brand_name: '全家', category: '超商', title, detail: '', deal_type: 'discount',
  payment_req: '', membership: '', starts_at: null, ends_at: null, regions: ['全台'], venue_name: null, lat: null, lng: null,
  meal_slots: [], time_from: null, time_to: null, source_url: 'https://www.nownews.com/news/1', source_tier: 2, ...extra,
});

function fakeApi({ offers = [], user = null, admin = false, favorites = [], pending = [], approved = [], rejected = [], mine = [],
  stores = null, fail = {}, offersStatus = 200, builtAt = '2026-11-10T06:00:00Z', since = null, changes = [], submitApproved = false, pulse = null, proposals = [], trust = null, proposeApplied = false, crawlAuto = false, stats = null, codes = [], codesAdmin = [], myFeedback = [], tips = {}, tipsAdmin = [], tipApproved = false } = {}) {
  const lists = {
    pending: pending.map(o => ({ status: 'pending', ...o })),
    approved: approved.map(o => ({ status: 'approved', ...o })),
    rejected: rejected.map(o => ({ status: 'rejected', ...o })),
  };
  const state = { user, admin, favorites: favorites.map(Number), lists, mine, crawlAuto };
  const log = { calls: [], submits: [], reviews: [], edits: [], favs: [], logins: 0, logouts: 0 };
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const me = () => ({ user: state.user, admin: !!state.user && state.admin, favorites: state.user ? state.favorites : [] });
  const counts = () => ({ pending: lists.pending.length, approved: lists.approved.length, rejected: lists.rejected.length });
  const move = (id, status) => {
    let row = null;
    for (const k of Object.keys(lists)) { const i = lists[k].findIndex(o => o.id === id); if (i >= 0) row = lists[k].splice(i, 1)[0]; }
    if (row) lists[status].push({ ...row, status });
    return row;
  };
  const fetch = async (url, opt = {}) => {
    log.calls.push(url);
    const body = opt.body ? JSON.parse(opt.body) : undefined;
    if (url === 'offers.json') return offersStatus === 200 ? res(200, { builtAt, since, offers }) : res(offersStatus, {});
    if (url === 'stores.json') return res(200, stores || { b: [], c: [], s: [] });
    if (!url.startsWith('/api/')) return res(404, {});
    const [path, qs] = url.replace(/^\/api\//, '').split('?');
    const params = new URLSearchParams(qs || '');
    if (fail[path]) return res(fail[path][0], { error: fail[path][1] });
    if (path === 'changes') return res(200, { items: changes });
    if (path === 'vote') { log.votes = (log.votes || []).concat([body]); return res(200, { ok: true }); }
    if (path === 'ping') { log.pings = (log.pings || []).concat([body]); return res(200, { ok: true }); }
    if (path === 'my-feedback') return state.user ? res(200, { items: myFeedback }) : res(401, { error: '要先登入' });
    if (path === 'feedback' && body) { log.feedback = (log.feedback || []).concat([body]); return res(200, { ok: true }); }
    if (path === 'codes') return res(200, { items: codes });
    if (path === 'code-vote') { log.codeVotes = (log.codeVotes || []).concat([body]); return res(200, { ok: true }); }
    if (path === 'tips') return res(200, { items: tips[params.get('offer_id')] || [] });
    if (path === 'tip-vote') { log.tipVotes = (log.tipVotes || []).concat([body]); return res(200, { ok: true, helpful: 1 }); }
    if (path === 'track') { log.tracks = (log.tracks || []).concat([body]); return res(200, { ok: true }); }
    if (path === 'pulse') return pulse ? res(200, pulse) : res(404, { error: '找不到這個功能' });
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
    if (path === 'propose') { log.proposes = (log.proposes || []).concat([body]); return res(200, { ok: true, applied: proposeApplied }); }
    if (path === 'trust' || path === 'proposal' || (path === 'review' && params.get('status') === 'proposals')) {
      if (!state.admin) return res(403, { error: '只有管理員可以審核' });
      if (path === 'review') return res(200, { items: proposals, counts: { proposals: proposals.filter(p => p.status === 'pending').length } });
      if (path === 'trust' && !body) return res(200, trust);
      if (path === 'trust') { log.trust = (log.trust || []).concat([body]); return res(200, { ok: true, auto: !!body.auto, threshold: body.threshold || 3 }); }
      log.proposalActs = (log.proposalActs || []).concat([body]);
      const pr = proposals.find(p => p.id === body.id);
      return res(200, { ok: true, offer: pr && pr.offer ? { ...pr.offer, ...(body.action === 'approve' && pr.payload ? pr.payload : {}), status: 'approved' } : null });
    }
    if (path === 'tip') { log.tips = (log.tips || []).concat([body]); return res(200, { ok: true, approved: tipApproved }); }
    if (path === 'tips-admin' || path === 'tip-review') {
      if (!state.admin) return res(403, { error: '只有管理員可以審核' });
      if (path === 'tips-admin') return res(200, { items: tipsAdmin, pending: tipsAdmin.filter(t => t.status === 'pending').length });
      log.tipReviews = (log.tipReviews || []).concat([body]); return res(200, { ok: true });
    }
    if (path === 'submit') { log.submits.push(body); return res(200, { ok: true, approved: submitApproved }); }
    if (path === 'my-submissions') return res(200, { items: state.mine });
    if (path === 'code') { log.codes = (log.codes || []).concat([body]); return res(200, { ok: true, approved: !!state.admin }); }
    if (path === 'codes-admin' || path === 'code-review') {
      if (!state.admin) return res(403, { error: '只有管理員可以審核' });
      if (path === 'codes-admin') return res(200, { items: codesAdmin, pending: codesAdmin.filter(c => c.status === 'pending').length });
      log.codeReviews = (log.codeReviews || []).concat([body]); return res(200, { ok: true });
    }
    if (path === 'crawl-auto' || path === 'stats') {
      if (!state.admin) return res(403, { error: '只有管理員可以審核' });
      if (path === 'stats') { log.stats = (log.stats || []).concat([params.get('days')]); return res(200, stats || { days: 7, buttons: [], offers: [], visits: [] }); }
      state.crawlAuto = !!body.on; log.crawlAuto = (log.crawlAuto || []).concat([body]); return res(200, { ok: true, on: state.crawlAuto });
    }
    if (path === 'review' || path === 'offer') {
      if (!state.admin) return res(403, { error: '只有管理員可以審核' });
      if (path === 'review' && !body) return res(200, { items: lists[params.get('status') || 'pending'], counts: counts(), crawl_auto: state.crawlAuto });
      if (path === 'review') {
        log.reviews.push(body);
        for (const id of body.ids) move(id, body.status);
        return res(200, { ok: true, count: body.ids.length });
      }
      log.edits.push(body);
      const { id, status, ...fields } = body;
      const k = Object.keys(lists).find(k => lists[k].some(o => o.id === id));
      if (!k) return res(404, { error: '這個優惠不存在' });
      Object.assign(lists[k].find(o => o.id === id), fields);
      const row = status ? move(id, status) : lists[k].find(o => o.id === id);
      return res(200, { ok: true, item: { ...lists[status || k].find(o => o.id === id) || row } });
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
