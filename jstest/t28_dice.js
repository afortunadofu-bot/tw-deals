/* t28：骰子面板——套用吃什麼、預算；從收藏抽也照篩選 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t28 骰子套用篩選、從收藏抽');
  const offers = [row(1, '咖啡 45 元', { category: '咖啡' }), row(2, '超商霜淇淋 30 元', { category: '超商' }), row(3, '火鍋 599 元', { category: '火鍋燒肉' }),
    row(4, '拿鐵 120 元', { category: '咖啡' })];
  const A = await boot({ fetchImpl: fakeApi({ offers, user: ME, favorites: [1, 3, 4] }).fetch });
  await sleep(20);
  const $ = s => A.doc.querySelector(s);
  click(A.win, $('#tabbar [data-go="pick"]'));
  check('全部：從 4 個裡面抽', /從 4 個裡面抽/.test($('#pickBody').textContent));
  click(A.win, $('#pickBody [data-pkcat="咖啡"]'));
  check('選「咖啡」：從 2 個抽、清單上的篩選也跟著選', /從 2 個裡面抽/.test($('#pickBody').textContent) && $('#catChips .chip[data-v="咖啡"]').getAttribute('aria-pressed') === 'true');
  click(A.win, $('#pickBody [data-pkprice="p1"]'));
  check('再選預算 100 元內：只剩 1 個', /從 1 個裡面抽/.test($('#pickBody').textContent));
  click(A.win, $('#pickGo'));
  await sleep(120);
  check('抽到的就是那一個', $('#dTitle').textContent === '咖啡 45 元');
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));
  await sleep(30);
  click(A.win, $('#pickBody [data-pkprice="p1"]') || $('#tabbar [data-go="pick"]'));
  if (!A.doc.documentElement.classList.contains('sheet-pick')) click(A.win, $('#tabbar [data-go="pick"]'));
  if ($('#pickBody [data-pkprice="p1"]').getAttribute('aria-pressed') === 'true') click(A.win, $('#pickBody [data-pkprice="p1"]'));
  click(A.win, $('#pickBody [data-pksrc="fav"]'));
  check('從我的收藏抽（只選咖啡）：收藏裡的咖啡 2 個', $('#pickBody [data-pksrc="fav"]').getAttribute('aria-pressed') === 'true' && /從 2 個裡面抽（你的收藏）/.test($('#pickBody').textContent), $('#pickBody').textContent);
  const got = new Set();
  for (let i = 0; i < 10; i++) {
    if (!A.doc.documentElement.classList.contains('sheet-pick')) click(A.win, $('#tabbar [data-go="pick"]'));
    click(A.win, $('#pickGo'));
    await sleep(100);
    got.add($('#dTitle').textContent);
    A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));
    await sleep(30);
  }
  check('從收藏抽只會抽到收藏裡的咖啡', [...got].every(t => ['咖啡 45 元', '拿鐵 120 元'].includes(t)), [...got]);
  const G = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  await sleep(20);
  click(G.win, G.doc.querySelector('#tabbar [data-go="pick"]'));
  click(G.win, G.doc.querySelector('#pickBody [data-pksrc="fav"]'));
  check('沒登入選「我的收藏」：先登入', !G.doc.querySelector('#loginDlg').hidden);
};
