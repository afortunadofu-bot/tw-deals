/* t09：壽星日那些細節：上方一直在、回到最上方、我的收藏、請我喝咖啡、分享、選日期、最多人收藏、上次來之後的新優惠、在線人數 */
const { boot, titles, click, change, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t09 互動、留存、分享');
  const D = await boot();
  const $ = s => D.doc.querySelector(s);
  check('上方那條一直在（sticky）', D.win.getComputedStyle($('header')).position === 'sticky');
  check('回到最上方：一開始藏著', $('#toTop').hidden);
  D.win.scrollY = 900; D.win.dispatchEvent(new D.win.Event('scroll'));
  await sleep(40);
  check('滑下去才出現', !$('#toTop').hidden);
  click(D.win, $('#coffeeBtn'));
  check('請我喝咖啡：打開說明，連到 Buy Me a Coffee', !$('#coffeeDlg').hidden && /buymeacoffee\.com\/celinefu/.test($('#coffeeDlg').innerHTML));
  click(D.win, $('#coffeeClose'));
  check('按「下次吧」關掉', $('#coffeeDlg').hidden);

  // 我的收藏：不管上面選了什麼條件，收藏的全部列出來
  const all = titles(D.doc);
  click(D.win, $('.card .fav'));
  const favTitle = titles(D.doc)[0];
  click(D.win, $('#whenChips .chip[data-when="upcoming"]'));
  check('（選了「還沒開始」，收藏的那筆不在清單上）', !titles(D.doc).includes(favTitle));
  click(D.win, $('#favOnly'));
  check('按「我的收藏」：收藏的都列出來，不管條件', JSON.stringify(titles(D.doc)) === JSON.stringify([favTitle]) && /我的收藏/.test($('#count').textContent));
  click(D.win, $('#count #favExit'));
  check('按「看全部優惠」回去', !/我的收藏/.test($('#count').textContent));

  // 選日期
  click(D.win, $('#whenChips .chip[data-when="date"]'));
  check('選日期：出現日曆，預設今天', !$('#whenDate').hidden && $('#whenDate').value === D.win.__TODAY);
  check('選今天跟「今天能用」一樣多', titles(D.doc).length === all.length);
  const later = new Date(Date.parse(D.win.__TODAY) + 400 * 864e5).toISOString().slice(0, 10);
  change(D.win, $('#whenDate'), later);
  check('選一年多以後：只剩那天還有效的（沒寫結束日的）', titles(D.doc).length < all.length && titles(D.doc).length > 0, titles(D.doc).length);

  // 線上：最多人收藏、新上架、在線人數、分享
  const offers = [row(1, '拿鐵第二杯半價', { reviewed_at: '2026-11-01T00:00:00.000Z' }), row(2, '霜淇淋第二支6元', { reviewed_at: '2026-11-10T05:00:00.000Z' }),
    row(3, '美式買一送一', { reviewed_at: '2026-11-10T05:30:00.000Z' })];
  const pulse = { online: 7, today: 120, favs: { 2: 15, 3: 4 }, recent: [{ kind: 'fav', t: new Date(Date.now() - 3 * 60e3).toISOString(), id: 2, title: '霜淇淋第二支6元', brand: '全家' }] };
  const api = fakeApi({ offers, user: ME, pulse });
  const L = await boot({ fetchImpl: api.fetch, storage: { 'twdeals.lastVisit': '2026-11-05T00:00:00.000Z' } });
  const $l = s => L.doc.querySelector(s);
  await sleep(30);
  check('在線人數、今天幾人來過', /目前約 7 人在看/.test($l('#liveNow').textContent) && /今天 120 人來過/.test($l('#liveNow').textContent), $l('#liveNow').textContent);
  check('最近動態：幾分鐘前有人收藏了什麼', /有人收藏/.test($l('#liveFeed .fk').textContent) && /全家 霜淇淋第二支6元/.test($l('#liveFeed .tick').textContent) && /3 分鐘前/.test($l('#liveFeed').textContent), $l('#liveFeed').textContent);
  check('開網頁送一次「我在」，今天第一次算進來過的人數', api.log.pings && api.log.pings[0].first === true);
  check('卡片寫幾人收藏', /♥ 15 人收藏/.test([...L.doc.querySelectorAll('.card')].find(c => /霜淇淋/.test(c.textContent)).textContent));
  change(L.win, $l('#sort'), 'popular');
  check('排序「最多人收藏」', JSON.stringify(titles(L.doc)) === JSON.stringify(['霜淇淋第二支6元', '美式買一送一', '拿鐵第二杯半價']), titles(L.doc));
  check('上次來之後新上架的：提示 2 個、卡片標「新」', /新上架 2 個/.test($l('#newBar').textContent) && L.doc.querySelectorAll('.tag.new').length === 2);
  click(L.win, $l('#newToggle'));
  check('只看新的', titles(L.doc).length === 2 && !titles(L.doc).includes('拿鐵第二杯半價'));
  click(L.win, $l('.card .fav'));
  await sleep(10);
  check('按收藏，收藏數馬上加一', /♥ 16 人收藏/.test(L.doc.querySelector('.card').textContent), L.doc.querySelector('.card').textContent);

  let copied = null;
  L.win.navigator.clipboard = { writeText: async t => { copied = t; } };
  click(L.win, L.doc.querySelector('.card [data-share]'));
  await sleep(10);
  check('分享：複製 /o/編號 的連結（預覽是這個優惠的圖），文字開頭寫品牌＋多划算', /\/o\/2$/.test((copied || '').trim()) && /霜淇淋/.test(copied), copied);
  click(L.win, $l('#shareSite'));
  await sleep(10);
  check('分享整個網站：寫今天有幾個好康', /今天有 \d+ 個好康/.test(copied) && /localhost\/$/.test(copied.trim()), copied);

  // 分享出去的連結：打開直接跳到那張卡片
  const S = await boot({ fetchImpl: fakeApi({ offers }).fetch, url: 'http://localhost/?o=3' });
  const target = S.doc.querySelector('.card[data-id="3"]');
  check('打開 ?o=3：那張卡片閃一下、捲到那裡', target && target.classList.contains('flash') && S.win.__scrolls.includes('3'), S.win.__scrolls);
  const X = await boot({ fetchImpl: fakeApi({ offers }).fetch, url: 'http://localhost/?o=999' });
  check('連結的優惠已經沒了：說一聲', /已經結束或拿掉了/.test(X.doc.querySelector('#toast').textContent));
};
