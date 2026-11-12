/* t30：我的回報（看處理進度）、沒登入的回報表單說明、深淺色在頁面之間同步 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t30 我的回報、深淺色同步');
  const offers = [row(1, '拿鐵第二杯半價')];
  const myFeedback = [{ id: 1, kind: 'bug', message: '選日期會跳掉', status: 'done', created_at: new Date().toISOString() },
    { id: 2, kind: 'idea', message: '想要捷運站篩選', status: 'new', created_at: new Date().toISOString() }];
  const A = await boot({ fetchImpl: fakeApi({ offers, user: ME, myFeedback }).fetch });
  await sleep(20);
  click(A.win, A.doc.querySelector('#tabbar [data-go="me"]'));
  click(A.win, A.doc.querySelector('[data-me="myfb"]'));
  await sleep(20);
  const box = A.doc.querySelector('#myFbList');
  check('我的 → 我的回報：列出送過的、處理好了沒', !A.doc.querySelector('#myFbDlg').hidden && /處理好了/.test(box.textContent) && /還在看/.test(box.textContent) && /選日期會跳掉/.test(box.textContent));
  const G = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  await sleep(20);
  click(G.win, G.doc.querySelector('#fbFoot'));
  check('沒登入：可以送，說登入再送看得到進度', /不用登入也可以送/.test(G.doc.querySelector('#fbWho').textContent));
  click(G.win, G.doc.querySelector('#tabbar [data-go="me"]'));
  check('沒登入：「我的」不顯示我的回報', !G.doc.querySelector('[data-me="myfb"]'));

  // 深淺色：別的頁面（即期品頁）改了，回來馬上同步
  const T = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  await sleep(10);
  T.win.localStorage.setItem('twdeals.theme', 'light');
  T.win.dispatchEvent(new T.win.Event('pageshow'));
  check('從即期品頁按返回回來：套用那邊選的淺色', T.doc.documentElement.dataset.theme === 'light');
  T.win.localStorage.setItem('twdeals.theme', 'dark');
  const ev = new T.win.Event('storage'); ev.key = 'twdeals.theme';
  T.win.dispatchEvent(ev);
  check('另一個分頁改成深色：這邊也跟著變', T.doc.documentElement.dataset.theme === 'dark');
  T.win.localStorage.removeItem('twdeals.theme');
  T.win.dispatchEvent(new T.win.Event('pageshow'));
  check('改回跟手機一樣：拿掉設定', !T.doc.documentElement.dataset.theme);
};
