/* t37：折扣碼點得進去、搜店名找得到代碼、肯德基官方代碼頁好找（2026-12-02） */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t37 折扣碼詳細、搜尋找得到代碼、官方代碼頁');
  const offers = [row(1, '拿鐵第二杯半價'), row(2, '蛋塔買一送一', { brand_name: '肯德基', category: '速食' })];
  const codes = [
    { id: 5, brand: '肯德基', code: '16411', what: '10 顆雙色轉轉 QQ 球', channel: '', ends_at: '2099-01-31', source_url: 'https://news.example.com/kfc', up: 0, down: 0 },
    { id: 9, brand: '肯德基', code: '50516', what: '蛋撻＋奶茶＋薯餅 99 元', channel: '', ends_at: '2099-12-31', source_url: '', up: 1, down: 0 },
    { id: 6, brand: 'foodpanda', code: '週二星享日', what: '星巴克滿 279 折 70', channel: '外送', ends_at: null, source_url: '', up: 0, down: 0 },
  ];
  const api = fakeApi({ offers, codes });
  const A = await boot({ fetchImpl: api.fetch });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);

  const kfc = $('#rails .code-card[data-cid="5"]');
  const kb = kfc && kfc.closest('.cb');
  check('首頁肯德基那一塊上面直接有「肯德基官網・全部優惠代碼」連結', kb && kb.querySelector('a[data-coff]') &&
    kb.querySelector('a[data-coff]').getAttribute('href') === 'https://www.kfcclub.com.tw/coupon');
  check('沒有官方頁的店家不亂放連結', !$('#rails .code-card[data-cid="6"]').closest('.cb').querySelector('a[data-coff]'));
  check('同一家的代碼收在同一塊：肯德基 2 個、一塊裡看得到兩個代碼都能複製', kb && kb.querySelectorAll('[data-copy]').length === 2 && /2 個代碼/.test(kb.textContent) &&
    $('#rails .code-card[data-cid="6"]').closest('.cb') !== kb);
  check('代碼多的店家排前面', $('#rails .code-list .cb') === kb);

  click(A.win, kfc.querySelector('[data-copen]'));
  await sleep(10);
  const box = $('#codeInfoBox');
  check('點店名打開代碼詳細：店名、可以拿到什麼、代碼、到期', !$('#codeInfo').hidden && /肯德基/.test(box.textContent) && /QQ 球/.test(box.textContent) && /16411/.test(box.textContent) && /1\/31 到期/.test(box.textContent), box.textContent);
  check('詳細裡有官方代碼頁、代碼出處', box.querySelector('a[data-coff]') && box.querySelector('a[data-csrc]').getAttribute('href') === 'https://news.example.com/kfc');
  const allBtn = box.querySelector('[data-cbrand]');
  check('詳細裡可以看這家的全部優惠', allBtn && /肯德基的 1 個優惠/.test(allBtn.textContent), allBtn && allBtn.textContent);
  click(A.win, allBtn);
  await sleep(20);
  check('按了關掉詳細、打開肯德基店家頁，上面也列出肯德基的代碼', $('#codeInfo').hidden && /肯德基的優惠/.test($('#count').textContent) &&
    $('#list .code-hits .code-card[data-cid="5"]') && !$('#list .code-hits .code-card[data-cid="6"]'));
  click(A.win, $('#brandExit'));
  await sleep(20);

  const q = $('#q');
  q.value = '肯德基'; q.dispatchEvent(new A.win.Event('input', { bubbles: true }));
  await sleep(250);
  check('搜「肯德基」：清單最上面有肯德基的折扣碼和官方代碼頁', $('#list .code-hits .code-card[data-cid="5"]') && $('#list .code-hits .sec a[data-coff]'));
  q.value = '星享'; q.dispatchEvent(new A.win.Event('input', { bubbles: true }));
  await sleep(250);
  check('搜代碼裡的字也找得到；沒有其他優惠時說「上面是找到的折扣碼」', $('#list .code-hits .code-card[data-cid="6"]') && /上面是找到的折扣碼/.test($('#list').textContent), $('#list').textContent.slice(0, 200));
  click(A.win, $('#list .code-card[data-cid="6"] [data-copy]'));
  await sleep(10);
  check('搜尋結果裡的代碼一樣一按就複製', /週二星享日/.test(A.doc.body.textContent));
};
