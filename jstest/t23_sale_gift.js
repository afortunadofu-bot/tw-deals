/* t23：特賣會、贈品小樣——首頁各一列、分類按鈕、地點 */
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t23 特賣會、贈品小樣');
  const probe = await boot();
  const today = probe.win.__TODAY;
  const plus = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  const offers = [
    row(1, 'Nike 倉庫特賣會 全面 3 折起', { brand_name: 'Nike', category: '特賣會', venue_name: '台北世貿一館', regions: ['台北市'], starts_at: plus(3), ends_at: plus(6) }),
    row(2, '美妝品牌特賣 5 折', { brand_name: '某美妝', category: '特賣會', venue_name: '高雄展覽館', regions: ['高雄市'], starts_at: plus(-1), ends_at: plus(2) }),
    row(3, '免費領保養小樣 3 件組', { brand_name: '康是美', category: '贈品小樣', deal_type: 'gift', ends_at: plus(10) }),
    row(4, '拿鐵第二杯半價', { ends_at: plus(3) }),
  ];
  const A = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  await sleep(20);
  const $ = s => A.doc.querySelector(s);
  const rails = $('#rails');
  const sale = [...rails.querySelectorAll('[data-rail="sale"]')];
  check('首頁「近期特賣會」：進行中的先、還沒開始的也列、寫地點', /近期特賣會/.test(rails.textContent) && sale.length === 2 && sale[0].dataset.open === '2' &&
    /高雄展覽館/.test(sale[0].textContent) && /開始/.test(sale[1].textContent), sale.map(x => x.textContent.replace(/\s+/g, ' ')));
  const gift = [...rails.querySelectorAll('[data-rail="gift"]')];
  check('首頁「免費領贈品、小樣」：大字寫「免費」', /免費領贈品、小樣/.test(rails.textContent) && gift.length === 1 && /免費/.test(gift[0].querySelector('.deal-big').textContent));
  click(A.win, gift[0]);
  check('點進去：詳細頁', !$('#detailDlg').hidden && $('#dTitle').textContent === '免費領保養小樣 3 件組');
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));
  click(A.win, $('#catChips .chip[data-v="特賣會"]'));
  check('分類按「特賣會」：只剩特賣會（今天能用的）', JSON.stringify(titles(A.doc)) === '["美妝品牌特賣 5 折"]', titles(A.doc));
  check('卡片上寫地點', /高雄展覽館/.test($('.card').textContent));
};
