/* t45：上線的網站網路慢或讀不到時，不能出現示範的假優惠（2026-12-28 發現慢的時候會先看到「示範手搖飲」） */
const { boot, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t45 上線不出現示範優惠');
  const pre = h => h.replace('<!--__PRERENDER__-->', '<article class="card">預先放好的真優惠</article>');
  const list = w => w.doc.querySelector('#list').textContent;
  // 慢：先卡住，等一下才放行
  const api = fakeApi({ offers: [row(1, '最新的真優惠')] });
  let go; const gate = new Promise(r => { go = r; }), seen = [], calls = [];
  const p = boot({ patchHtml: pre, fetchImpl: async (u, o) => { calls.push(String(u)); await gate; return api.fetch(u, o); } });
  await sleep(300);
  go();
  const A = await p;
  check('讀到之後換成最新的', /最新的真優惠/.test(list(A)) && !/示範/.test(list(A)), list(A).slice(0, 80));
  check('優惠清單只抓一次（最上面先抓的那次有用到）', calls.filter(x => x === 'offers.json').length === 1, calls);
  A.win.close();
  // 讀不到：留著預先放好的，說清楚
  const B = await boot({ patchHtml: pre, fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  const mb = B.doc.querySelector('#modeBanner').textContent;
  check('讀不到：留著預先放好的真優惠', /預先放好的真優惠/.test(list(B)) && !/示範/.test(list(B)), list(B).slice(0, 80));
  check('讀不到：說是稍早的清單，沒有說示範', /稍早的清單/.test(mb) && !/示範/.test(mb), mb);
  B.win.eval('render()');
  check('這時候按篩選也不會變成空的或示範', /預先放好的真優惠/.test(list(B)));
  B.win.close();
  const C = await boot({ patchHtml: pre, fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }) });
  check('被擋太快：一樣留著真優惠', /預先放好的真優惠/.test(list(C)) && !/示範/.test(C.doc.querySelector('#modeBanner').textContent), C.doc.querySelector('#modeBanner').textContent);
  C.win.close();
};
