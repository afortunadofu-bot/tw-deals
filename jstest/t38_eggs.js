/* t38：loading 頁＋8 個小彩蛋（2026-12-09）。都在頁面裡、幾秒後自己消失、「我的」可以關 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t38 loading 頁、小彩蛋');
  const offers = [row(1, '拿鐵第二杯半價'), row(2, '大薯買一送一', { brand_name: '麥當勞', category: '速食' })];
  const codes = [{ id: 5, brand: '肯德基', code: '16411', what: 'QQ 球', channel: '', ends_at: null, source_url: '', up: 0, down: 0 }];
  const pop = doc => { const p = doc.querySelector('.egg-pop'); return p ? p.textContent : ''; };

  // 一般時間（週三中午）
  const A = await boot({ fetchImpl: fakeApi({ offers, codes }).fetch, today: '2026-12-09', nowMin: 12 * 60 });
  const $ = s => A.doc.querySelector(s);
  check('有 loading 頁：logo、名字、跑動的線、一句話', $('#splash .sp-logo svg') && /好康地圖/.test($('#splash').textContent) && $('#splash .sp-bar i') && $('#spMsg'));
  await sleep(1500);
  check('資料到了 loading 頁就收起來，這次開站不再出現', !A.doc.documentElement.classList.contains('splash-on') && A.win.sessionStorage.getItem('twdeals.splashed') === '1', [A.doc.documentElement.className, A.win.sessionStorage.getItem('twdeals.splashed')]);
  check('平常中午開站：沒有彩蛋跳出來', !pop(A.doc) && !$('header h1 .egg-deco'));

  // 4 連點 logo 5 下
  for (let i = 0; i < 5; i++) click(A.win, $('header .logo'));
  check('連點 logo 5 下：轉一圈、灑硬幣、說被你發現了', $('header .logo').classList.contains('egg-spin') && A.doc.querySelectorAll('.egg-coin').length >= 10 && /被你發現了/.test(pop(A.doc)));
  click(A.win, $('.egg-pop .egg-x'));
  await sleep(400);
  check('按 × 關掉', !$('.egg-pop'));

  // 2 複製代碼跳硬幣
  A.win.navigator.clipboard = { writeText: async () => {} };
  const before = A.doc.querySelectorAll('.egg-coin').length;
  click(A.win, $('#rails [data-copy]'));
  await sleep(10);
  check('複製代碼：跳小硬幣', A.doc.querySelectorAll('.egg-coin').length > before);

  // 3 收藏第 10 個
  A.win.eval("for (let i = 0; i < 10; i++) FAVS.add('x' + i); eggFav();");
  check('收藏第 10 個：撒彩帶、拿到「省錢小達人」', A.doc.querySelectorAll('.egg-conf').length > 10 && /收藏第 10 個/.test(pop(A.doc)) && /省錢小達人/.test(pop(A.doc)));
  A.win.eval('eggFav();');
  check('同一個稱號只給一次', A.doc.querySelectorAll('.egg-pop').length === 1);

  // 1 看太久
  A.win.__EGG_LONG_S = 60;
  A.win.eval('eggWatchTick(30)');
  check('還沒到時間：不跳', !/還沒決定嗎/.test(pop(A.doc)));
  A.win.eval('eggWatchTick(30)');
  check('看了夠久：吉祥物探頭、有「幫我抽」', /還沒決定嗎/.test(pop(A.doc)) && $('.egg-pop [data-egg-act]') && /幫我抽/.test($('.egg-pop [data-egg-act]').textContent));
  click(A.win, $('.egg-pop [data-egg-act]'));
  await sleep(400);
  check('按「幫我抽」：真的抽一個', !$('#detailDlg').hidden || !!$('.dice-dlg:not([hidden])'));
  A.win.eval('EGG_WATCH = 0; eggWatchTick(60)');
  check('一天只提醒一次', !/還沒決定嗎/.test(pop(A.doc)));

  // 5 連抽 3 次
  A.win.eval('eggPick(3)');
  await sleep(1900);
  check('連抽 3 次：「這次就聽骰子的吧」', /聽骰子的/.test(pop(A.doc)));

  // 關掉彩蛋
  click(A.win, $('#tabbar [data-go="me"]'));
  const off = $('[data-egg-set="off"]');
  check('「我的」有小彩蛋開關，預設開', off && $('[data-egg-set="on"]').getAttribute('aria-pressed') === 'true');
  click(A.win, off);
  for (let i = 0; i < 5; i++) click(A.win, $('header .logo'));
  check('關掉之後：連點 logo 也不會跳', !/被你發現了/.test(pop(A.doc)) && A.win.localStorage.getItem('twdeals.eggs') === 'off');

  // 6 深夜
  const N = await boot({ fetchImpl: fakeApi({ offers }).fetch, today: '2026-12-09', nowMin: 23 * 60 + 30 });
  await sleep(2200);
  check('深夜開站：標題旁小月亮、說宵夜時間', N.doc.querySelector('header h1 .egg-moon') && /宵夜時間/.test(pop(N.doc)));
  click(N.win, N.doc.querySelector('.egg-pop [data-egg-act]'));
  await sleep(20);
  check('按「看宵夜優惠」：時段選宵夜', N.doc.querySelector('#slotChips [data-slot="late"]').getAttribute('aria-pressed') === 'true');

  // 8 週五下午
  const F = await boot({ fetchImpl: fakeApi({ offers }).fetch, today: '2026-12-11', nowMin: 16 * 60 });
  await sleep(2200);
  check('週五下午：犒賞一下自己', /週五了/.test(pop(F.doc)));

  // 7 聖誕節
  const X = await boot({ fetchImpl: fakeApi({ offers }).fetch, today: '2026-12-24', nowMin: 12 * 60 });
  await sleep(1000);
  check('聖誕節：標題旁有聖誕樹', /🎄/.test(X.doc.querySelector('header h1').textContent));
  const L = await boot({ fetchImpl: fakeApi({ offers }).fetch, today: '2027-02-06', nowMin: 12 * 60 });
  await sleep(1000);
  check('過年：標題旁有燈籠', /🏮/.test(L.doc.querySelector('header h1').textContent));
};
