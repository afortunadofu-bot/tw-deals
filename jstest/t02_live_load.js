/* t02：網站上線時讀 offers.json；沒有 offers.json（本機）是示範模式；讀失敗退回示範資料，錯誤訊息是中文 */
const { boot, titles, check } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t02 線上資料與錯誤處理');

  // 1. 讀得到：畫面換成線上資料、banner 收起來、頁尾寫最後更新時間
  const api = fakeApi({ offers: [row(1, '線上優惠', { category: '其他餐廳', deal_type: 'gift', regions: [], source_url: 'javascript:alert(1)' })] });
  const ok = await boot({ fetchImpl: api.fetch });
  check('讀的是網站上的 offers.json', api.log.calls[0] === 'offers.json', api.log.calls);
  check('不會去打 Supabase', !api.log.calls.some(u => /supabase/.test(u)), api.log.calls);
  check('畫面換成線上資料', titles(ok.doc).length === 1 && titles(ok.doc)[0] === '線上優惠', titles(ok.doc));
  check('線上模式沒有示範資料 banner', ok.doc.querySelector('#modeBanner').textContent === '');
  check('頁尾寫每小時更新跟最後更新時間', /每小時更新/.test(ok.doc.querySelector('#foot').textContent) && /11\/10 06:00/.test(ok.doc.querySelector('#foot').textContent), ok.doc.querySelector('#foot').textContent);
  check('regions 空陣列當成全台', /全台/.test(ok.doc.querySelector('.card .meta').textContent));
  check('javascript: 來源網址不會變成連結', !ok.doc.querySelector('.card .meta a'));
  check('上線了右上角有「登入」', !!ok.doc.querySelector('#loginBtn'));

  // 2. 沒有 offers.json（本機開發、還沒發布）：安靜地用示範資料，不跳紅色警告
  const local = await boot({ fetchImpl: fakeApi({ offersStatus: 404 }).fetch });
  check('沒有 offers.json：示範資料', titles(local.doc).length === 11, titles(local.doc).length);
  check('沒有 offers.json：不是紅色警告、寫示範資料', !local.doc.querySelector('#modeBanner').classList.contains('alert') && /示範資料/.test(local.doc.querySelector('#modeBanner').textContent));
  check('示範模式沒有登入按鈕', local.doc.querySelector('#authBox').textContent.trim() === '');

  // 3. 伺服器出錯：退回示範資料，訊息是中文
  const bad = await boot({ fetchImpl: fakeApi({ offersStatus: 503 }).fetch });
  const mb = bad.doc.querySelector('#modeBanner');
  check('讀失敗退回示範資料', titles(bad.doc).length === 11, titles(bad.doc).length);
  check('讀失敗的 banner 是紅色提示、中文', mb.classList.contains('alert') && /伺服器出了點問題/.test(mb.textContent), mb.textContent);

  // 4. 斷網
  const offline = await boot({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  check('斷網時顯示「連不上網路」', /連不上網路/.test(offline.doc.querySelector('#modeBanner').textContent));

  // 5. 後端（/api）掛了：清單照樣看得到，只是提示登入暫時不能用
  const down = await boot({ fetchImpl: fakeApi({ offers: [row(1, '還是看得到')], fail: { me: [500, '伺服器出了點問題，等一下再試'] } }).fetch });
  check('後端掛了清單照樣在', titles(down.doc)[0] === '還是看得到');
  check('後端掛了提示中文', /登入功能暫時不能用：伺服器出了點問題/.test(down.doc.querySelector('#toast').textContent), down.doc.querySelector('#toast').textContent);

  // 6. zhErr 本身
  const z = ok.win.zhErr;
  check('zhErr：中文原樣回傳', z('已經是中文') === '已經是中文');
  check('zhErr：沒對到的給預設中文', /出了點問題/.test(z('something weird')));
};
