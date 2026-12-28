/* t33：為你推薦（照時段、熱度、新、便宜、揪人、你常看的；同一家不連著）、首頁照時段換第一列、清單中間穿插、滑到底 */
const { boot, titles, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t33 為你推薦');
  const probe = await boot();
  const today = probe.win.__TODAY;
  const plus = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  const offers = [];
  // 午餐時間：便當類 100 元內、可以午餐用的；另外一堆同一家的
  for (let i = 1; i <= 6; i++) offers.push(row(i, `7-11 飲品 ${i}`, { brand_name: '7-11', category: '超商', ends_at: plus(20), meal_slots: ['breakfast'] }));
  offers.push(row(20, '午間便當 79 元', { brand_name: '池上', category: '其他餐廳', ends_at: plus(10), meal_slots: ['lunch'] }));
  offers.push(row(21, '拉麵 99 元', { brand_name: '一蘭', category: '日式', ends_at: plus(10), meal_slots: ['lunch', 'dinner'] }));
  offers.push(row(22, '牛丼 89 元', { brand_name: '吉野家', category: '日式', ends_at: plus(10), meal_slots: ['lunch'] }));
  offers.push(row(23, '咖啡買一送一', { brand_name: '路易莎', category: '咖啡', ends_at: plus(10) }));
  for (let i = 30; i < 50; i++) offers.push(row(i, `普通優惠 ${i}`, { brand_name: `店${i}`, category: '速食', ends_at: plus(15) }));
  offers.push(row(61, '保健錠買1送1', { brand_name: '全家', category: '超商', ends_at: today }));
  offers.push(row(60, '下週才開始', { starts_at: plus(3), ends_at: plus(20) }));
  const A = await boot({ fetchImpl: fakeApi({ offers }).fetch, nowMin: 12 * 60 });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);
  const t = titles(A.doc);

  check('預設「為你推薦」：中午時，午餐用得到、便宜的排在前面', $('#sort').value === 'foryou' &&
    ['午間便當 79 元', '拉麵 99 元', '牛丼 89 元'].every(x => t.indexOf(x) < 8), t.slice(0, 8));
  const brands = t.map(x => x.startsWith('7-11') ? '7-11' : x);
  check('同一家不會連著出現（前 24 張）', brands.slice(0, 24).every((b, i) => !(b === '7-11' && brands[i - 1] === '7-11')), t);

  check('不是吃的（保健錠）就算今天最後一天又買一送一，也不會排前面、不放進午餐那一列', t.indexOf('保健錠買1送1') > 15 && ![...$('#rails').querySelectorAll('[data-rail="slot"]')].some(x => /保健錠/.test(x.textContent)), t.indexOf('保健錠買1送1'));
  // 分類按鈕：手搖、咖啡在前，超商、量販在後；超商不連著出現
  const chips = [...$('#catChips').querySelectorAll('.chip')].map(c => c.dataset.v).filter(Boolean);
  check('分類按鈕：手搖飲、咖啡排前面，超商、量販排後面', chips[0] === '手搖飲' && chips[1] === '咖啡' && chips.indexOf('超商') > chips.indexOf('其他餐廳'), chips);
  check('白天：超商即期品那列不在最前面（在今天最後一天後面）', !$('#rails .sec h2').textContent.includes('即期品'));
  // 首頁第一列跟著時段
  const first = $('#rails .sec h2');
  check('中午：首頁第一列是午餐的（午餐划算吃，沒有就「現在午餐用得到的」）', /午餐/.test(first.textContent) && $('#rails [data-rail="slot"]'), first.textContent);
  const B = await boot({ fetchImpl: fakeApi({ offers }).fetch, nowMin: 15 * 60 });
  await sleep(30);
  check('下午 3 點：第一列是「下午茶：買一送一揪同事」或這個時段用得到的', /下午茶|現在下午茶/.test(B.doc.querySelector('#rails .sec h2').textContent), B.doc.querySelector('#rails .sec h2').textContent);

  // 清單中間：第 24 張後面「滑這麼多還沒決定？」，滑到底「今天的好康都看完了」
  check('清單中間有「滑這麼多還沒決定？抽一個」', /滑這麼多還沒決定/.test($('#list').textContent));
  check('滑到底：今天的看完了、接下來一週還有幾個要開始', /今天的好康都看完了/.test($('#list .list-end').textContent) && /還有 1 個要開始/.test($('#list .list-end').textContent));
  $('#list [data-endnext]').click();
  await sleep(10);
  check('按「看接下來要開始的」：切到還沒開始', JSON.stringify(titles(A.doc)) === '["下週才開始"]');

  // 你常看的：點開日式 3 次之後，清單中間出現「你常看的：日式」，日式也往前
  const C = await boot({ fetchImpl: fakeApi({ offers }).fetch, nowMin: 16 * 60 + 30, storage: { 'twdeals.aff': JSON.stringify({ '日式': 5 }) } });
  await sleep(30);
  check('常看日式：清單中間有「你常看的：日式」', /你常看的：日式/.test(C.doc.querySelector('#list').textContent));
  const C0 = await boot({ fetchImpl: fakeApi({ offers }).fetch, nowMin: 16 * 60 + 30 });
  await sleep(30);
  const pos = (D, x) => titles(D.doc).indexOf(x);
  check('常看的那一類排得比沒偏好的人前面', pos(C, '拉麵 99 元') <= pos(C0, '拉麵 99 元'), [pos(C, '拉麵 99 元'), pos(C0, '拉麵 99 元')]);
  A.win.eval("showDetail('21')"); A.win.eval("showDetail('22')");
  check('點開會記住你常看哪一類（只存在自己手機）', JSON.parse(A.win.localStorage.getItem('twdeals.aff'))['日式'] >= 1);

  // 換成別的排序：不穿插
  const sel = $('#sort'); sel.value = 'ending'; sel.dispatchEvent(new A.win.Event('change'));
  await sleep(10);
  check('換成「快結束的先」：清單中間不穿插', !/滑這麼多還沒決定/.test($('#list').textContent));

  // 特賣會：冷門的不放首頁，有人想去的排前面
  const sales = [row(70, '玉石協會年度出清特賣會', { brand_name: '中華民國玉石協會', category: '特賣會', ends_at: plus(3) }),
    row(71, '美妝保養品開倉特賣 3 折起', { brand_name: '某美妝', category: '特賣會', ends_at: plus(5) }),
    row(72, '南科名床特賣會', { brand_name: '名床展', category: '特賣會', ends_at: plus(5) }),
    row(73, '台北國際冬季旅展', { brand_name: '旅展', category: '特賣會', starts_at: plus(10), ends_at: plus(14) })];
  const S = await boot({ fetchImpl: fakeApi({ offers: [...offers, ...sales] }).fetch, nowMin: 12 * 60 });
  await sleep(30);
  const saleRail = [...S.doc.querySelectorAll('[data-rail="sale"]')].map(b => b.textContent);
  check('近期特賣會：玉石、名床這種冷門的不放；美妝開倉、旅展有放', saleRail.length === 2 && saleRail.some(x => /美妝/.test(x)) && saleRail.some(x => /旅展/.test(x)) &&
    !saleRail.some(x => /玉石|名床/.test(x)), saleRail);
  check('還在進行的排前面（美妝開倉在旅展前面）', /美妝/.test(saleRail[0]));
  S.win.eval('state.sort = "foryou"');
  const st = titles(S.doc);
  check('清單裡冷門特賣會排很後面', st.indexOf('玉石協會年度出清特賣會') > st.length - 8, st.indexOf('玉石協會年度出清特賣會'));

  // TA 不是只有窮學生：划算感（買送、滿額送、多件折）比便宜重要；百貨專櫃、美妝藥妝有自己一列
  const rich = [row(80, '週年慶滿 3000 送 300', { brand_name: 'SOGO', category: '百貨專櫃', ends_at: plus(10) }),
    row(81, '指定保養品 2 件 75 折', { brand_name: '屈臣氏', category: '美妝藥妝', ends_at: plus(10) }),
    row(82, '小菜 30 元', { brand_name: '小吃店', category: '其他餐廳', ends_at: plus(10) }),
    row(83, '雙人套餐買一送一 599 元', { brand_name: '餐酒館', category: '其他餐廳', ends_at: plus(10) })];
  const R = await boot({ fetchImpl: fakeApi({ offers: rich }).fetch, nowMin: 16 * 60 });
  await sleep(30);
  const rt = titles(R.doc);
  check('買一送一 599 元排在只是便宜的 30 元小菜前面', rt.indexOf('雙人套餐買一送一 599 元') < rt.indexOf('小菜 30 元'), rt);
  check('保養品在美妝藥妝不會被當成「不是吃的」扣分', rt.indexOf('指定保養品 2 件 75 折') < rt.indexOf('小菜 30 元'), rt);
  const cr = [...R.doc.querySelectorAll('[data-rail="counter"]')].map(b => b.textContent);
  check('首頁有「專櫃滿額禮、美妝買多打折」那一列', /專櫃滿額禮、美妝買多打折/.test(R.doc.querySelector('#rails').textContent) && cr.length === 2, cr);
  check('優惠大字：2 件 75 折、滿 3000 送', cr.some(x => /2 件 75 折/.test(x)) && cr.some(x => /滿 3000 送/.test(x)), cr);
  const kc = [...R.doc.querySelectorAll('#catChips .chip')].map(c => c.dataset.v);
  check('分類按鈕：百貨專櫃、美妝藥妝排在手搖、咖啡、速食後面', kc.indexOf('百貨專櫃') === 4 && kc.indexOf('美妝藥妝') === 5, kc);
  // 親子：自己一個分類、自己一列，尿布不會被當成「不是吃的」扣分
  const K = await boot({ fetchImpl: fakeApi({ offers: [row(90, '滿意寶寶尿布任 2 包折 100 元', { brand_name: '啄木鳥藥局', category: '親子', ends_at: plus(3) })] }).fetch, nowMin: 16 * 60 });
  await sleep(30);
  check('首頁有「親子優惠」那一列', /親子優惠/.test(K.doc.querySelector('#rails').textContent) && K.doc.querySelectorAll('[data-rail="kids"]').length === 1);
  check('親子的尿布不扣分', K.win.eval('isNonFood({category: "親子", title: "尿布折 100"})') === false && K.win.eval('KINDS.length === KINDS_SHOW.length'));
  K.win.close();
};
