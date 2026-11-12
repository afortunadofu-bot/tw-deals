/* t15：收藏裡也能篩、「有人說還能用」、熱門、今天最後一天倒數、🎲 幫我抽一個、管理員看使用者畫面 */
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t15 收藏篩選、還能用、熱門、倒數、抽一個、看使用者畫面');
  const probe = await boot();
  const today = probe.win.__TODAY;
  const plus = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  const offers = [
    row(1, '今天最後一天的拿鐵', { ends_at: today, category: '咖啡' }),
    row(2, '超商霜淇淋', { category: '超商', ends_at: plus(5) }),
    row(3, '下週才開始的咖啡', { category: '咖啡', starts_at: plus(7), ends_at: plus(20) }),
    row(4, '大家說不能用了的', { category: '超商', ends_at: plus(1) }),
  ];
  const pulse = { online: 1, today: 1, favs: { 2: 3, 1: 1 }, votes: { 1: [5, 0], 4: [0, 4] }, recent: [] };
  const api = fakeApi({ offers, user: ME, favorites: [1, 2, 3], pulse });
  const A = await boot({ fetchImpl: api.fetch, nowMin: 20 * 60 + 30 });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);
  const cardOf = t => [...A.doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === t);

  // 熱門、倒數、說不能用的排後面
  check('熱門：收藏多、說還能用的標「🔥 熱門第 1」', /🔥 熱門第 1/.test(cardOf('超商霜淇淋').textContent) || /🔥 熱門第 1/.test(cardOf('今天最後一天的拿鐵').textContent));
  check('沒什麼人理的不標熱門', !/熱門/.test(cardOf('大家說不能用了的').textContent));
  check('今天最後一天：寫還剩幾小時（20:30 → 還剩 3 小時）', /還剩 3 小時/.test(cardOf('今天最後一天的拿鐵').textContent) && cardOf('今天最後一天的拿鐵').querySelector('.when').textContent === '今天最後一天');
  check('很多人說不能用了的排到最後面', titles(A.doc)[titles(A.doc).length - 1] === '大家說不能用了的', titles(A.doc));

  // 有人說還能用
  click(A.win, $('#worksOnly'));
  check('篩「有人說還能用」：只剩有人按 👍 的', JSON.stringify(titles(A.doc)) === '["今天最後一天的拿鐵"]' && /只看有人說還能用的/.test($('#activeF').textContent), titles(A.doc));
  click(A.win, $('#worksOnly'));

  // 收藏裡也能篩
  click(A.win, $('#favOnly'));
  check('我的收藏：還沒開始的也看得到（「哪一天」不管）', titles(A.doc).includes('下週才開始的咖啡') && titles(A.doc).length === 3, titles(A.doc));
  click(A.win, $('#catChips .chip[data-v="咖啡"]'));
  check('收藏裡選「咖啡」：只剩咖啡、寫出另外幾個不符合、條件列看得到', titles(A.doc).length === 2 && titles(A.doc).every(t => /拿鐵|咖啡/.test(t)) &&
    /另外 1 個不符合上面的條件/.test($('#count').textContent) && /吃什麼：咖啡/.test($('#activeF').textContent) && /我的收藏/.test($('#count').textContent));
  click(A.win, $('#catChips .chip[data-v="咖啡"]'));
  click(A.win, $('#worksOnly'));
  click(A.win, $('#catChips .chip[data-v="超商"]'));
  check('收藏都被條件藏起來：說清楚、可以一鍵清掉', /收藏的 3 個都不符合上面的條件/.test($('#list').textContent));
  click(A.win, $('#resetKeepFav'));
  check('按「清掉條件，看全部收藏」：還在收藏、條件清掉', /我的收藏/.test($('#count').textContent) && titles(A.doc).length === 3 && $('#worksOnly').getAttribute('aria-pressed') === 'false');
  click(A.win, $('#count #favExit'));

  // 🎲 幫我抽一個
  const pick = $('#pickOne');
  check('清單上面有「幫我抽一個」：從這幾個（還沒開始的不算）、從收藏、從附近', !pick.hidden && /從這 3 個/.test(pick.textContent) &&
    /從收藏/.test(pick.textContent) && /從附近/.test(pick.textContent), pick.textContent);
  click(A.win, pick.querySelector('[data-pick="list"]'));
  const dd = $('#detailDlg');
  check('抽一個：打開詳細頁、寫「幫你抽到這個」', !dd.hidden && /幫你抽到這個/.test(dd.textContent));
  const first = $('#dTitle').textContent;
  click(A.win, $('[data-repick]'));
  check('再抽一次：換一個不一樣的', $('#dTitle').textContent !== first && /幫你抽到這個/.test(dd.textContent));
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));
  click(A.win, cardOf('超商霜淇淋').querySelector('h3'));
  check('自己點開的詳細頁不會寫「抽到」', !/抽到這個/.test(dd.textContent));
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));

  // 從收藏抽：只抽收藏裡今天能用的（還沒開始的不算），再抽一次也從收藏
  click(A.win, $('#catChips .chip[data-v="超商"]'));   // 上面的篩選不影響從收藏抽
  for (let i = 0; i < 6; i++) {
    click(A.win, $('#pickOne [data-pick="fav"]'));
    await sleep(5);
    if (!['今天最後一天的拿鐵', '超商霜淇淋'].includes($('#dTitle').textContent)) break;
    A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));
  }
  check('從我的收藏抽：只會抽到收藏裡今天能用的', ['今天最後一天的拿鐵', '超商霜淇淋'].includes($('#dTitle').textContent) && /從你的收藏抽到這個/.test(dd.textContent));
  const f1 = $('#dTitle').textContent;
  click(A.win, $('[data-repick]'));
  await sleep(5);
  check('再抽一次：還是從收藏、換另一個', $('#dTitle').textContent !== f1 && ['今天最後一天的拿鐵', '超商霜淇淋'].includes($('#dTitle').textContent));
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));
  click(A.win, $('#catChips .chip[data-v="超商"]'));

  // 從附近抽：2 公里內的；沒登入也能用
  const HERE = { lat: 25.04, lng: 121.56 };
  const nearOffers = [row(11, '樓下的咖啡', { lat: 25.041, lng: 121.561, venue_name: '樓下' }), row(12, '台中的豆花', { lat: 24.15, lng: 120.67, venue_name: '台中' }),
    row(13, '隔壁巷子的便當', { lat: 25.045, lng: 121.565, venue_name: '巷口' })];
  const N = await boot({ fetchImpl: fakeApi({ offers: nearOffers }).fetch, geo: HERE });
  await sleep(20);
  const got = new Set();
  for (let i = 0; i < 12; i++) {
    click(N.win, N.doc.querySelector('#pickOne [data-pick="near"]'));
    await sleep(5);
    got.add(N.doc.querySelector('#dTitle').textContent);
    N.win.dispatchEvent(new N.win.KeyboardEvent('keydown', { key: 'Escape' }));
  }
  check('從我附近抽：只抽 2 公里內的，台中的不會出現', !got.has('台中的豆花') && got.size >= 1 && [...got].every(t => /樓下|隔壁/.test(t)), [...got]);
  click(N.win, N.doc.querySelector('#pickOne [data-pick="near"]'));
  await sleep(5);
  check('寫出從附近抽到、離多遠', /從你附近抽到這個（\d+ 公尺）/.test(N.doc.querySelector('#detailDlg').textContent));
  N.win.dispatchEvent(new N.win.KeyboardEvent('keydown', { key: 'Escape' }));
  const L = await boot({ fetchImpl: fakeApi({ offers: nearOffers }).fetch });
  await sleep(20);
  click(L.win, L.doc.querySelector('#pickOne [data-pick="fav"]'));
  check('沒登入按從收藏抽：請他登入', !L.doc.querySelector('#loginDlg').hidden);

  // 管理員：看使用者畫面
  const ad = fakeApi({ offers, user: ME, admin: true });
  const D = await boot({ fetchImpl: ad.fetch });
  await sleep(20);
  click(D.win, D.doc.querySelector('#reviewBtn'));
  await sleep(10);
  check('審核頁最上面：明顯的「← 回到優惠」、像開關的自動上架', /← 回到優惠/.test(D.doc.querySelector('#closeReview').textContent) &&
    D.doc.querySelector('#crawlAutoBtn').getAttribute('role') === 'switch' && D.doc.querySelector('#crawlAutoBtn').getAttribute('aria-checked') === 'false');
  check('審核頁不顯示抽一個、條件列', D.doc.querySelector('#pickOne').hidden && D.doc.querySelector('#activeF').hidden);
  click(D.win, D.doc.querySelector('#asUserBtn'));
  await sleep(30);
  check('按「看使用者畫面」：回到清單、沒有審核按鈕、下面有「回到管理員」', D.doc.querySelector('#reviewWrap').hidden && !D.doc.querySelector('#reviewBtn') &&
    !D.doc.querySelector('#asUserBar').hidden && D.win.localStorage.getItem('twdeals.asUser') === '1');
  const D2 = await boot({ fetchImpl: fakeApi({ offers, user: ME, admin: true }).fetch, storage: { 'twdeals.asUser': '1' } });
  await sleep(20);
  check('重新整理還是使用者畫面', !D2.doc.querySelector('#reviewBtn') && !D2.doc.querySelector('#asUserBar').hidden);
  click(D2.win, D2.doc.querySelector('#asUserExit'));
  await sleep(20);
  check('按「回到管理員」：審核按鈕回來', !!D2.doc.querySelector('#reviewBtn') && D2.doc.querySelector('#asUserBar').hidden && !D2.win.localStorage.getItem('twdeals.asUser'));
  const U = await boot({ fetchImpl: fakeApi({ offers, user: ME }).fetch, storage: { 'twdeals.asUser': '1' } });
  await sleep(20);
  check('不是管理員：不會出現「回到管理員」', U.doc.querySelector('#asUserBar').hidden);
};
