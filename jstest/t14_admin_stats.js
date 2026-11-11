/* t14：記點閱（一台裝置一天一個東西只記一次、關網頁前送）、管理員的爬蟲自動上架開關、點閱人數分頁 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t14 點閱人數、爬蟲自動上架');
  const offers = [row(1, '拿鐵第二杯半價', { brand_name: 'OKmart' }), row(2, '霜淇淋第二支6元')];

  // 一般使用者：點了什麼記下來，關網頁前一次送
  const api = fakeApi({ offers });
  const A = await boot({ fetchImpl: api.fetch });
  await sleep(20);
  const card = A.doc.querySelector('.card[data-id="1"]');
  click(A.win, card.querySelector('[data-share]'));
  click(A.win, card.querySelector('[data-share]'));
  click(A.win, card.querySelector('h3'));
  click(A.win, A.doc.querySelector('#dClose'));
  click(A.win, card.querySelector('h3'));
  A.win.dispatchEvent(new A.win.Event('pagehide'));
  await sleep(10);
  const sent = (api.log.tracks || []).flatMap(t => t.t);
  check('關網頁前送出點閱：分享、打開詳細頁、看了哪一筆', sent.includes('btn:share') && sent.includes('btn:detail') && sent.includes('o:1'), sent);
  check('同一個東西同一天只算一次（按兩次分享、打開兩次）', sent.filter(k => k === 'btn:share').length === 1 && sent.filter(k => k === 'o:1').length === 1, sent);
  click(A.win, A.doc.querySelector('.card[data-id="1"] [data-share]'));
  A.win.dispatchEvent(new A.win.Event('pagehide'));
  await sleep(10);
  check('今天送過的不再送', (api.log.tracks || []).flatMap(t => t.t).filter(k => k === 'btn:share').length === 1);
  check('記在這台裝置（重新整理也記得今天送過）', JSON.parse(A.win.localStorage.getItem('twdeals.trk')).sent.includes('btn:share'));

  // 示範模式不記
  const demo = await boot();
  click(demo.win, demo.doc.querySelector('.card [data-share]'));
  demo.win.dispatchEvent(new demo.win.Event('pagehide'));
  check('示範模式不送點閱', !(demo.win.localStorage.getItem('twdeals.trk') || '').includes('btn:'));

  // 管理員：自己點的不算；爬蟲自動上架開關；點閱分頁
  const stats = { days: 7, from: '2026-11-05', visits: [{ day: '2026-11-10', visits: 12 }, { day: '2026-11-11', visits: 30 }],
    buttons: [{ key: 'share', n: 9 }, { key: 'vote_up', n: 4 }],
    offers: [{ id: 1, brand_name: 'OKmart', title: '拿鐵第二杯半價', status: 'approved', n: 7 }, { id: 3, brand_name: 'OK超商', title: '早餐 49 元', status: 'rejected', n: 3 },
      { id: 2, brand_name: '全家', title: '霜淇淋第二支6元', status: 'approved', n: 5 }] };
  const ad = fakeApi({ offers, user: ME, admin: true, stats, pending: [row(9, '爬蟲抓的待審')], approved: [{ ...offers[0], auto_crawl: 1 }, offers[1]] });
  const D = await boot({ fetchImpl: ad.fetch });
  await sleep(20);
  click(D.win, D.doc.querySelector('.card [data-share]'));
  D.win.dispatchEvent(new D.win.Event('pagehide'));
  check('管理員自己點的不算', !(ad.log.tracks || []).length);
  click(D.win, D.doc.querySelector('#reviewBtn'));
  await sleep(20);
  const bar = D.doc.querySelector('#crawlAuto');
  check('審核頁上面：爬蟲自動上架開關（現在關著）', !bar.hidden && /爬蟲來的自動上架：關著/.test(bar.textContent) && /打開自動上架/.test(bar.textContent));
  click(D.win, D.doc.querySelector('#crawlAutoBtn'));
  await sleep(20);
  check('按「打開自動上架」：送到後端、顯示開著、提醒現在待審的還要按', JSON.stringify(ad.log.crawlAuto) === '[{"on":true}]' &&
    /自動上架：開著/.test(D.doc.querySelector('#crawlAuto').textContent) && /現在待審的 1 筆/.test(D.doc.querySelector('#toast').textContent));
  click(D.win, D.doc.querySelector('.rv-tabs [data-tab="approved"]'));
  await sleep(20);
  check('已上架：爬蟲自動上架的標出來', /爬蟲自動上架/.test(D.doc.querySelector('.rv[data-id="1"]').textContent) && !/爬蟲自動上架/.test(D.doc.querySelector('.rv[data-id="2"]').textContent));
  click(D.win, D.doc.querySelector('#crawlAutoBtn'));
  await sleep(20);
  check('再按一次：關掉', JSON.stringify(ad.log.crawlAuto[1]) === '{"on":false}' && /關著/.test(D.doc.querySelector('#crawlAuto').textContent));

  click(D.win, D.doc.querySelector('.rv-tabs [data-tab="stats"]'));
  await sleep(20);
  const box = D.doc.querySelector('#reviewList');
  check('點閱分頁：來過幾人、各品牌、各按鈕、最多人看的', /42人來過/.test(box.textContent.replace(/\s/g, '')) && /各品牌/.test(box.textContent) &&
    /各按鈕/.test(box.textContent) && /分享優惠/.test(box.textContent) && /最多人看的優惠/.test(box.textContent), box.textContent.slice(0, 200));
  const brandRows = [...box.querySelectorAll('.trust-box')].find(b => /各品牌/.test(b.textContent)).querySelectorAll('tr');
  check('品牌照別名合在一起加總（OKmart＋OK超商＝10）、多的排前面', /OK超商/.test(brandRows[0].textContent) && /10/.test(brandRows[0].textContent) && /全家/.test(brandRows[1].textContent),
    [...brandRows].map(r => r.textContent));
  check('下架的優惠標出來', /已下架/.test(box.textContent));
  check('點閱分頁不顯示自動上架開關', D.doc.querySelector('#crawlAuto').hidden);
  click(D.win, box.querySelector('[data-days="30"]'));
  await sleep(20);
  check('換成 30 天：重新讀', JSON.stringify(ad.log.stats) === '["7","30"]' && D.doc.querySelector('[data-days="30"]').getAttribute('aria-selected') === 'true');
};
