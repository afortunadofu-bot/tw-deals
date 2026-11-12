/* t26：地圖下面由近到遠的清單、壽星日卡片按鈕對齊 */
const fs = require('fs');
const path = require('path');
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t26 地圖清單由近到遠');
  const HERE = { lat: 25.04, lng: 121.56 };
  const offers = [row(1, '台中的豆花', { lat: 24.15, lng: 120.67, venue_name: '台中' }), row(2, '樓下的咖啡', { lat: 25.041, lng: 121.561, venue_name: '樓下' }),
    row(3, '隔壁巷子的便當', { lat: 25.05, lng: 121.57, venue_name: '巷口' })];
  const N = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  await sleep(20);
  click(N.win, N.doc.querySelector('#tabbar [data-go="map"]'));
  await sleep(20);
  check('還沒給位置：地圖下面請他用位置排', /用我的位置排/.test(N.doc.querySelector('#mapList').textContent));
  const A = await boot({ fetchImpl: fakeApi({ offers }).fetch, geo: HERE });
  await sleep(20);
  click(A.win, A.doc.querySelector('#mapList #mapLocate') || A.doc.querySelector('#tabbar [data-go="map"]'));
  click(A.win, A.doc.querySelector('#tabbar [data-go="map"]'));
  await sleep(20);
  if (A.doc.querySelector('#mapLocate')) { click(A.win, A.doc.querySelector('#mapLocate')); await sleep(30); }
  const items = [...A.doc.querySelectorAll('#mapList [data-mlopen]')];
  check('地圖下面由近到遠：樓下 → 巷口 → 台中，寫距離跟導航', items.map(x => x.dataset.mlopen).join() === '2,3,1' && /公尺/.test(items[0].textContent) &&
    !!A.doc.querySelector('#mapList .ml-nav'), items.map(x => x.textContent.replace(/\s+/g, ' ')));
  click(A.win, items[0]);
  check('點一筆：打開詳細頁', !A.doc.querySelector('#detailDlg').hidden && A.doc.querySelector('#dTitle').textContent === '樓下的咖啡');
  const css = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  check('壽星日卡片的按鈕一樣高、置中', /\.promo \.p-acts a,\.promo \.p-acts button\{[^}]*height:42px/.test(css));
};
