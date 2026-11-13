/* t34：投稿表單：要投稿什麼（一般／特賣會／贈品／每週固定／折扣碼）、哪裡複選、地點＋Google 地圖、每週幾、其他；詳細頁、卡片的 Google 地圖 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t34 投稿各種類、哪裡複選、地點、Google 地圖');
  const probe = await boot();
  const today = probe.win.__TODAY;
  const plus = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  const offers = [row(1, '拿鐵第二杯半價', { brand_name: '路易莎', category: '咖啡', ends_at: plus(5) }),
    row(2, '旅展 現場買一送一', { brand_name: '台北世貿', category: '特賣會', ends_at: plus(5), venue_name: '台北世貿一館（台北市信義路五段 5 號）' })];
  const api = fakeApi({ offers, user: ME });
  const A = await boot({ fetchImpl: api.fetch });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);
  click(A.win, $('#submitBtn'));
  check('投稿表單最上面：要投稿什麼（一般優惠、特賣會、贈品、每週固定、折扣碼）', ['deal', 'sale', 'gift', 'weekly', 'code'].every(k => $(`#fWhat [data-what="${k}"]`)));

  // 特賣會：類型自動選好、地點變必填、沒填擋下
  click(A.win, $('#fWhat [data-what="sale"]'));
  check('選「特賣會、展覽」：類型變特賣會、地點標「一定要填」', $('#fKind').value === '特賣會' && /一定要填/.test($('#fVenueLbl').textContent));
  $('#fBrand').value = 'Nike'; $('#fTitle').value = 'Nike 員工特賣會 全面 3 折起';
  $('#submitForm').dispatchEvent(new A.win.Event('submit', { cancelable: true }));
  await sleep(10);
  check('特賣會沒寫地點：擋下來', /特賣會要寫地點/.test($('#fMsg').textContent) && !api.log.submits.length);
  $('#fVenue').value = '林口工廠（新北市林口區文化三路一段 100 號）';
  $('#fVenue').dispatchEvent(new A.win.Event('input'));
  const mapA = $('#fVenueMap');
  check('打了地點：出現「在 Google 地圖確認位置」，連到這個地址', !mapA.hidden && mapA.href.startsWith('https://www.google.com/maps/search/?api=1&query=') && decodeURIComponent(mapA.href).includes('林口區'));
  check('地址裡有縣市：「哪裡」自動選新北市', [...$('#fRegion').querySelectorAll('[aria-pressed="true"]')].map(b => b.dataset.reg).join() === '新北市');
  click(A.win, $('#fRegion [data-reg="桃園市"]'));
  check('哪裡可以複選：新北市＋桃園市', [...$('#fRegion').querySelectorAll('[aria-pressed="true"]')].map(b => b.dataset.reg).join() === '新北市,桃園市');
  $('#submitForm').dispatchEvent(new A.win.Event('submit', { cancelable: true }));
  await sleep(20);
  const s1 = api.log.submits[0];
  check('送出：類型特賣會、地點、哪裡兩個縣市', s1 && s1.category === '特賣會' && /林口工廠/.test(s1.venue_name) && JSON.stringify(s1.regions) === '["新北市","桃園市"]', s1);

  // 每週固定：選星期幾，加到說明最前面
  click(A.win, $('#submitBtn'));
  check('再打開：要投稿什麼回到一般優惠、哪裡回到全台、星期都沒選', $('#fWhat [data-what="deal"]').getAttribute('aria-pressed') === 'true' &&
    [...$('#fRegion').querySelectorAll('[aria-pressed="true"]')].map(b => b.dataset.reg).join() === '全台' && !$('#fWeek [aria-pressed="true"]'));
  click(A.win, $('#fWhat [data-what="weekly"]'));
  check('選「每週固定」：每週幾那欄標出來', $('#fWeekWrap').classList.contains('hl'));
  $('#fBrand').value = '小北百貨'; $('#fTitle').value = '會員日大杯美式買一送一'; $('#fKind').value = '其他'; $('#fType').value = 'other';
  click(A.win, $('#fWeek [data-wd="三"]')); click(A.win, $('#fWeek [data-wd="五"]'));
  $('#submitForm').dispatchEvent(new A.win.Event('submit', { cancelable: true }));
  await sleep(20);
  const s2 = api.log.submits[1];
  check('每週三、五：說明最前面加「每週三、五才有。」；類型、優惠種類可以是「其他」', s2 && s2.detail.startsWith('每週三、五才有。') && s2.category === '其他' && s2.deal_type === 'other', s2);

  // 折扣碼：換成折扣碼表單
  click(A.win, $('#submitBtn'));
  click(A.win, $('#fWhat [data-what="code"]'));
  check('選「折扣碼、推薦碼」：關掉投稿、打開分享折扣碼', $('#submitDlg').hidden && !$('#codeDlg').hidden);
  click(A.win, $('#codeCancel'));

  // 詳細頁、卡片：單一地點的直接開 Google 地圖
  const card = A.doc.querySelector('.card[data-id="2"]');
  check('卡片：有地點的多一個「地圖」連到 Google 地圖', card && [...card.querySelectorAll('a.nav')].some(a => a.textContent === '地圖' && /google\.com\/maps\/search/.test(a.href)));
  A.win.eval("showDetail('2')");
  const dv = $('#detailBox .d-venue');
  check('詳細頁：地點、在 Google 地圖看、導航', dv && /台北世貿一館/.test(dv.textContent) && /google\.com\/maps\/search/.test(dv.querySelector('a').href) &&
    /google\.com\/maps\/dir/.test(dv.querySelector('a.nav').href));
};
