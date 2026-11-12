/* t19：QA 修正——面板按返回收起來不離開網站、焦點、清單先畫 40 張、咖啡卡寫清楚花費、提示不被底部那排蓋住 */
const fs = require('fs');
const path = require('path');
const { boot, titles, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t19 QA 修正：返回鍵、焦點、分批畫、咖啡卡、提示位置');
  const offers = Array.from({ length: 95 }, (_, i) => row(i + 1, `優惠 ${i + 1}`, { ends_at: '2099-12-31' }));
  const api = fakeApi({ offers });
  const A = await boot({ fetchImpl: api.fetch, url: 'http://localhost/' });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);

  // 面板：按返回收起來
  const len0 = A.win.history.length;
  click(A.win, $('#filterBtn'));
  check('打開篩選面板：焦點移到面板裡（「關掉」）', A.doc.activeElement === $('#filterClose'));
  check('打開面板：記一筆上一頁', A.win.history.length === len0 + 1);
  A.win.history.back();
  await sleep(50);
  check('手機按返回：面板收起來、還在網站上', !A.doc.documentElement.classList.contains('sheet-filters') && $('#sheetBg').hidden && A.win.location.href === 'http://localhost/');
  check('收起來：焦點回到「篩選」按鈕', A.doc.activeElement === $('#filterBtn'));
  click(A.win, $('#tabbar [data-go="me"]'));
  click(A.win, $('#meClose'));
  await sleep(50);
  check('按 ✕ 收起來：上一頁那筆也拿掉（不會要按兩次返回）', A.win.history.length === len0 + 1 && !A.doc.documentElement.classList.contains('sheet-me'));

  // 清單分批畫
  check('95 個優惠：先畫 40 張、下面「再看 40 個（還有 55 個）」', titles(A.doc).length === 40 && /再看 40 個（還有 55 個）/.test($('#moreBtn').textContent) && /找到 95 個/.test($('#count').textContent));
  click(A.win, $('#moreBtn'));
  check('按「再看」：變 80 張', titles(A.doc).length === 80 && /還有 15 個/.test($('#moreBtn').textContent));
  click(A.win, $('#moreBtn'));
  check('全部畫完：沒有「再看」', titles(A.doc).length === 95 && !$('#moreBtn'));
  click(A.win, $('#catChips .chip[data-v="咖啡"]'));
  click(A.win, $('#catChips .chip[data-v=""]'));
  check('換了條件：從 40 張重新開始', titles(A.doc).length === 40);
  const D = await boot({ fetchImpl: fakeApi({ offers }).fetch, url: 'http://localhost/?o=90' });
  await sleep(30);
  check('分享連結打開排在後面的那張：先畫到它、打開詳細頁', !!D.doc.querySelector('.card[data-id="90"]') && D.doc.querySelector('#dTitle').textContent === '優惠 90');

  // 請喝咖啡卡
  const sup = $('#list .promo.support');
  const kids = [...$('#list').children];
  check('清單第 20 張後面：咖啡卡說每個月的花費是自己出的（不寫金額）、連到 Buy Me a Coffee', sup && kids.indexOf(sup) === 21 && /請我喝杯咖啡/.test(sup.textContent) && /開銷/.test(sup.textContent) && !/NT\$/.test(sup.textContent) &&
    /buymeacoffee\.com\/celinefu/.test(sup.querySelector('[data-coffee-go]').href));
  click(A.win, sup.querySelector('[data-coffee]'));
  const dlg = $('#coffeeDlg');
  check('按「錢會花在哪」：寫 AI、開發工具、主機，不寫金額、不寫 Claude／Cloudflare', !dlg.hidden && /AI 讀新聞/.test(dlg.textContent) && /AI 開發工具/.test(dlg.textContent) && /主機/.test(dlg.textContent) && !/NT\$|Claude|Cloudflare/.test(dlg.textContent));
  click(A.win, $('#coffeeClose'));
  click(A.win, $('#list .promo.support [data-support-x]'));
  check('按 ✕：咖啡卡收起來、30 天不出現', !$('#list .promo.support') && Number(A.win.localStorage.getItem('twdeals.supportHide')) > Date.now() + 29 * 864e5);
  const demo = await boot();
  check('示範模式不放咖啡卡', !demo.doc.querySelector('#list .promo.support'));

  // CSS：提示在底部那排上面、卡片按鈕夠大、上面提示一次一條、說明兩行
  const css = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  check('提示訊息往上移到底部那排上面', /\.toast\{bottom:calc\(96px/.test(css));
  check('分享、收藏至少 40px', /\.share,\.fav\{min-width:40px;min-height:40px/.test(css));
  check('上面的提示一次只出現一條', /:has\(#soonBar:not\(\[hidden\]\)\) #newBar/.test(css));
  check('清單上的說明最多兩行', /\.card \.detail\{[^}]*line-clamp:2/.test(css));
};
