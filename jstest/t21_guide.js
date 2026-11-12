/* t21：常見優惠——超商即期品現在打折中、每週固定、常見優惠頁 */
const fs = require('fs');
const path = require('path');
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ROOT = path.join(__dirname, '..');

module.exports = async function () {
  console.log('t21 常見優惠：現在打折中、每週固定、常見優惠頁');
  const guide = JSON.parse(fs.readFileSync(path.join(ROOT, 'guide.json'), 'utf8'));
  const probe = await boot();
  const wd = new Date(probe.win.__TODAY + 'T00:00:00Z').getUTCDay();
  const WD = '日一二三四五六';
  const offers = [row(1, `每週${WD[wd]}美式買一送一`, { brand_name: '小北百貨' }), row(2, `每週${WD[(wd + 3) % 7]}會員日 9 折`, { brand_name: '全聯' }), row(3, '普通的優惠')];

  // 晚上 18:30：全家、萊爾富、OK、家樂福都在打折；7-11 還沒（20:00 才開始）
  const A = await boot({ fetchImpl: fakeApi({ offers }).fetch, nowMin: 18 * 60 + 30 });
  await sleep(20);
  const on = A.win.eval('nowDiscounts().on.map(x => x.brand)');
  check('18:30 打折中：全家、萊爾富、OK、家樂福；7-11、全聯不在', ['全家', '萊爾富', 'OK超商', '家樂福'].every(b => on.includes(b)) && !on.includes('7-11') && !on.includes('全聯'), on);
  check('跨午夜的時段（7-11 20:00～03:00）：凌晨 1 點算打折中', A.win.eval('nowDiscounts(60).on.map(x => x.brand)').includes('7-11'));
  check('一家同時兩個時段也只列一次', A.win.eval('nowDiscounts(17 * 60).on.filter(x => x.brand === "全家").length') === 1);
  const rails = A.doc.querySelector('#rails');
  check('首頁最上面：「現在 N 家超商即期品打折中」，連到常見優惠頁', /現在 \d+ 家超商即期品打折中/.test(rails.textContent) && rails.querySelector('.now-chip').getAttribute('href') === '/guide' &&
    /全家/.test(rails.querySelector('.now-row').textContent));
  const B = await boot({ fetchImpl: fakeApi({ offers }).fetch, nowMin: 8 * 60 });
  await sleep(20);
  check('早上 8 點都沒打折：寫下一個幾點開始', /超商即期品打折時段/.test(B.doc.querySelector('#rails').textContent) && /10:00 開始/.test(B.doc.querySelector('.now-row').textContent));

  // 每週固定
  const week = [...rails.querySelectorAll('[data-rail="week"]')];
  check('「每週固定」：只列每週幾才有的、今天就有的排前面', week.length === 2 && week[0].dataset.open === '1' && /今天就有/.test(week[0].textContent) && /才有/.test(week[1].textContent));
  click(A.win, week[1]);
  check('點每週固定：打開詳細頁', !A.doc.querySelector('#detailDlg').hidden && A.doc.querySelector('#detailBox').dataset.id === '2');
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));

  // 我的 → 常見優惠
  click(A.win, A.doc.querySelector('#tabbar [data-go="me"]'));
  check('「我的」裡有常見優惠', A.doc.querySelector('#meBody a[href="/guide"]') && /超商即期品幾點打折/.test(A.doc.querySelector('#meBody').textContent));

  // 常見優惠頁
  const html = fs.readFileSync(path.join(ROOT, 'guide.html'), 'utf8');
  check('常見優惠頁：每一家的時段、折扣、資料來源都在', guide.expiring.every(g => html.includes(g.brand) && html.includes(g.name)) &&
    /友善食光/.test(html) && /i珍食/.test(html) && (html.match(/資料來源<\/a>/g) || []).length === guide.expiring.length);
  check('常見優惠頁：優惠代碼去哪找（肯德基）、外送新用戶', /優惠代碼去哪裡找/.test(html) && /kfcclub\.com\.tw/.test(html) && /外送新用戶優惠/.test(html));
  check('「現在打折中」的標籤預設藏著（只有時段對的才打開）', /\.now-tag\[hidden\]\{display:none\}/.test(html));
  check('常見優惠頁：標出現在打折中（頁面上算）、標題寫給搜尋引擎看', /現在打折中/.test(html) && /<title>常見優惠：超商即期品幾點打折/.test(html));
  const sitemap = fs.existsSync(path.join(ROOT, 'site', 'sitemap.xml')) ? fs.readFileSync(path.join(ROOT, 'site', 'sitemap.xml'), 'utf8') : '';
  check('sitemap 有常見優惠頁（有產生 site/ 的話）', !sitemap || /\/guide</.test(sitemap));
};
