/* t47：從 /deals/coffee 過來的 /?q=咖啡 會直接搜好；頁尾有「各店優惠」 */
const { boot, check } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t47 各店優惠頁的連結');
  const A = await boot({ fetchImpl: fakeApi({ offers: [row(1, '咖啡第2杯半價'), row(2, '便當39元')] }).fetch });
  A.win.history.replaceState(null, '', '/?q=' + encodeURIComponent('咖啡'));
  A.win.eval('openDeepLink()');
  const ids = [...A.doc.querySelectorAll('#list .card')].map(c => c.dataset.id).join();
  check('?q=咖啡：搜尋框填好、只剩咖啡', A.doc.querySelector('#q').value === '咖啡' && ids === '1', ids);
  check('頁尾有各店優惠', !!A.doc.querySelector('.foot-nav a[href="/deals/"]'));
  A.win.close();
};
