/* t18：App 版首頁（今天有 N 個好康、今天最後一天、大家都在收藏、優惠大字）、底部一排、篩選面板、我的、回報問題 */
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t18 App 版首頁、底部一排、篩選面板、我的、回報問題');
  const probe = await boot();
  const today = probe.win.__TODAY;
  const plus = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  const offers = [
    row(1, 'APP黑糖珍珠撞奶買10送10', { brand_name: '7-11', ends_at: today }),
    row(2, '咖啡飲品第2杯5折', { brand_name: '路易莎', category: '咖啡', ends_at: plus(3) }),
    row(3, '指定飲品單杯39元', { brand_name: 'OKmart', ends_at: plus(5) }),
    row(4, '外帶大披薩買大送大', { brand_name: '達美樂', category: '其他餐廳', ends_at: plus(6) }),
    row(5, '下週才開始', { starts_at: plus(7), ends_at: plus(20) }),
  ];
  const pulse = { online: 1, today: 1, favs: { 2: 4, 4: 2 }, votes: { 2: [3, 0] }, recent: [] };
  const api = fakeApi({ offers, pulse, user: ME });
  const A = await boot({ fetchImpl: api.fetch, nowMin: 15 * 60 });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);

  // 上面：「好康地圖」那條還在，下面「今天有 N 個好康」
  check('「好康地圖」那條還在最上面', /好康地圖/.test($('header h1').textContent));
  check('下面寫今天有幾個好康（還沒開始的不算）、日期跟問候', $('#todayN').textContent === '4' && /（[日一二三四五六]）午安/.test($('#helloDate').textContent), $('#helloDate').textContent);

  // 優惠大字、品牌縮寫
  const big = id => A.doc.querySelector(`.card[data-id="${id}"] .deal-big`).textContent;
  check('卡片優惠大字：買 10 送 10、第 2 杯 5 折、39 元、買大送大', big(1) === '買 10 送 10' && big(2) === '第 2 杯 5 折' && big(3) === '39 元' && big(4) === '買大送大', [1, 2, 3, 4].map(big));
  check('品牌圓形縮寫：英數字整個、中文取兩個字', A.doc.querySelector('.card[data-id="1"] .bav').textContent === '7-11' && A.doc.querySelector('.card[data-id="2"] .bav').textContent === '路易');

  // 首頁兩列
  const rails = $('#rails');
  check('首頁有「今天最後一天」，只有今天結束的', !rails.hidden && /今天最後一天/.test(rails.textContent) &&
    [...rails.querySelectorAll('[data-rail="last"]')].map(b => b.dataset.open).join() === '1');
  check('「大家都在收藏」照收藏排前三', /大家都在收藏/.test(rails.textContent) && rails.querySelector('[data-rail="hot"]').dataset.open === '2');
  click(A.win, rails.querySelector('[data-rail="last"]'));
  check('點「今天最後一天」的卡：打開詳細頁', !$('#detailDlg').hidden && $('#dTitle').textContent === 'APP黑糖珍珠撞奶買10送10');
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));
  click(A.win, $('#catChips .chip[data-v="咖啡"]'));
  check('選了條件：首頁兩列收起來，只看結果', rails.hidden && JSON.stringify(titles(A.doc)) === '["咖啡飲品第2杯5折"]');
  click(A.win, $('#catChips .chip[data-v=""]'));
  check('清掉條件：兩列回來', !rails.hidden);

  // 篩選面板
  click(A.win, $('#filterBtn'));
  check('按「篩選」：面板從下面滑上來、後面變暗', A.doc.documentElement.classList.contains('sheet-filters') && !$('#sheetBg').hidden);
  click(A.win, $('#whenChips .chip[data-when="week"]'));
  check('面板裡選條件：「篩選」按鈕上寫幾個、下面寫看幾個結果', $('#filterN').textContent === '1' && !$('#filterN').hidden && $('#filterCount').textContent === String(titles(A.doc).length));
  click(A.win, $('#filterDone'));
  check('按「看 N 個結果」：面板收起來', !A.doc.documentElement.classList.contains('sheet-filters') && $('#sheetBg').hidden);
  click(A.win, $('#filterBtn'));
  click(A.win, $('#sheetBg'));
  check('點旁邊暗的地方也會收起來', !A.doc.documentElement.classList.contains('sheet-filters'));
  click(A.win, $('#filterBtn'));
  click(A.win, $('#filterReset'));
  check('「全部清掉」：條件清掉', $('#filterN').hidden && $('#whenChips .chip[data-when="today"]').getAttribute('aria-pressed') === 'true');
  click(A.win, $('#filterClose'));

  // 底部一排
  const tab = g => $(`#tabbar [data-go="${g}"]`);
  check('底部一排：優惠、地圖、抽一個、收藏、我的；現在在「優惠」', ['home', 'map', 'pick', 'fav', 'me'].every(g => tab(g)) && tab('home').getAttribute('aria-current') === 'page');
  click(A.win, tab('fav'));
  check('按「收藏」：進我的收藏、底部亮收藏', /我的收藏/.test($('#count').textContent) && tab('fav').getAttribute('aria-current') === 'page');
  click(A.win, tab('home'));
  check('按「優惠」：回到全部', !/我的收藏/.test($('#count').textContent) && tab('home').getAttribute('aria-current') === 'page');
  click(A.win, tab('pick'));
  check('按中間骰子：先打開「抽一個」面板（從哪裡抽、吃什麼、預算）', A.doc.documentElement.classList.contains('sheet-pick') && /從哪裡抽/.test($('#pickBody').textContent) &&
    /預算/.test($('#pickBody').textContent) && /從 \d+ 個裡面抽/.test($('#pickBody').textContent));
  click(A.win, $('#pickGo'));
  await sleep(120);
  check('按「🎲 抽一個」：面板收起來、打開抽到的詳細頁', !A.doc.documentElement.classList.contains('sheet-pick') && !$('#detailDlg').hidden && /抽到這個/.test($('#detailDlg').textContent));
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));

  // 我的
  click(A.win, tab('me'));
  const me = $('#meBody');
  check('按「我的」：名字、登出、投稿、回報問題、請喝咖啡、壽星日、其他作品', A.doc.documentElement.classList.contains('sheet-me') && /小明/.test(me.textContent) &&
    /登出/.test(me.textContent) && /投稿優惠/.test(me.textContent) && /回報問題／給建議/.test(me.textContent) && /請我喝杯咖啡/.test(me.textContent) &&
    /壽星日/.test(me.textContent) && /其他作品/.test(me.textContent) && !/審核/.test(me.textContent));
  click(A.win, me.querySelector('[data-me="feedback"]'));
  const fb = $('#fbDlg');
  check('我的 → 回報問題：打開表單、我的收起來', !fb.hidden && !A.doc.documentElement.classList.contains('sheet-me'));
  $('#fbText').value = '短';
  $('#fbForm').dispatchEvent(new A.win.Event('submit', { cancelable: true }));
  await sleep(10);
  check('寫太短：提醒、不送', /多寫幾個字/.test($('#fbErr').textContent) && !(api.log.calls || []).some(u => u === '/api/feedback'));
  A.doc.querySelector('input[name="fbKind"][value="idea"]').checked = true;
  $('#fbText').value = '希望可以照捷運站找優惠';
  check('表單不再要留聯絡方式；登入的人寫會自動附上帳號', !$('#fbContact') && /自動附上你的帳號（me@example.com）/.test($('#fbWho').textContent));
  $('#fbForm').dispatchEvent(new A.win.Event('submit', { cancelable: true }));
  await sleep(20);
  check('送出：表單關掉、說謝謝、送到後端（類型、內容、聯絡、頁面）', fb.hidden && /收到了/.test($('#toast').textContent) && api.log.feedback &&
    api.log.feedback[0].kind === 'idea' && api.log.feedback[0].message === '希望可以照捷運站找優惠' && api.log.feedback[0].page.startsWith('/'), api.log.feedback, $('#toast').textContent);
  click(A.win, $('#fbFoot'));
  check('頁尾也有「回報問題／給建議」', !fb.hidden);
  click(A.win, $('#fbCancel'));

  // 管理員：意見回饋分頁、我的裡面有審核
  const items = [{ id: 7, kind: 'bug', message: '選日期會跳掉', contact: 'a@b.c', page: '/', ua: 'iPhone', status: 'new', created_at: new Date().toISOString(), by: '' }];
  const ad = fakeApi({ offers, user: ME, admin: true, pending: [row(9, '待審的')] });
  const base = ad.fetch;
  const fbLog = [];
  const fetch2 = async (url, opt = {}) => {
    if (url === '/api/feedback') return { ok: true, status: 200, json: async () => ({ items, new: 1 }) };
    if (url === '/api/feedback-done') { fbLog.push(JSON.parse(opt.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    return base(url, opt);
  };
  const D = await boot({ fetchImpl: fetch2 });
  await sleep(20);
  check('管理員有待審的：「我的」上面有小紅點', !D.doc.querySelector('#meDot').hidden);
  click(D.win, D.doc.querySelector('#tabbar [data-go="me"]'));
  check('管理員的「我的」有審核', /審核/.test(D.doc.querySelector('#meBody').textContent) && /1 筆等你看/.test(D.doc.querySelector('#meBody').textContent));
  click(D.win, D.doc.querySelector('[data-me="review"]'));
  await sleep(10);
  check('審核頁：底部那排、今天有幾個好康藏起來', D.doc.documentElement.classList.contains('reviewing') && D.doc.querySelector('#rails').hidden);
  click(D.win, D.doc.querySelector('.rv-tabs [data-tab="feedback"]'));
  await sleep(20);
  const fi = D.doc.querySelector('#reviewList .fbi');
  check('意見回饋分頁：類型、內容、聯絡、頁面裝置', fi && /網站有問題/.test(fi.textContent) && /選日期會跳掉/.test(fi.textContent) && /a@b\.c/.test(fi.textContent) && /iPhone/.test(fi.textContent));
  click(D.win, fi.querySelector('[data-fbdone]'));
  await sleep(10);
  check('按「處理好了」：送到後端、變灰', JSON.stringify(fbLog[0]) === '{"id":7,"done":true}' && D.doc.querySelector('#reviewList .fbi').classList.contains('done'));
  click(D.win, D.doc.querySelector('#closeReview'));
  check('回到優惠：底部那排回來', !D.doc.documentElement.classList.contains('reviewing'));
};
