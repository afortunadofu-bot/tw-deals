/* t01：列表、篩選、日期標籤、排序（示範資料，離線開機） */
const { boot, sleep, titles, click, change, check } = require('./harness');

module.exports = async function () {
  console.log('t01 篩選與日期');
  const { win, doc } = await boot();
  const seed = win.eval('SEED.offers');
  const chip = (group, v) => doc.querySelector(`#${group} .chip[data-${group === 'whenChips' ? 'when' : 'v'}="${v}"]`);

  // 預設「今天可用」：已經開始、還沒結束
  let t = titles(doc);
  check('預設顯示今天可用的優惠（示範資料 14 筆扣掉 2 筆還沒開始、1 筆已結束）', t.length === 11, t.length);
  check('已經結束的「外帶大披薩買一送一」不出現', !t.includes('外帶大披薩買一送一'));
  check('還沒開始的「御飯糰第二件 6 折」不在今天可用', !t.includes('御飯糰第二件 6 折'));
  check('筆數文字跟卡片數一致', doc.querySelector('#count').textContent === `找到 ${t.length} 個優惠`);
  check('示範資料有提示 banner', /示範資料/.test(doc.querySelector('#modeBanner').textContent));

  // 排序：快結束的在前面，今天最後一天的排第一，沒寫結束日的排最後
  check('今天最後一天的排第一', t[0] === '大杯拿鐵第二杯半價', t[0]);
  check('沒寫結束日的「加麵免費」排最後', t[t.length - 1] === '加麵免費', t[t.length - 1]);
  const first = doc.querySelector('.card .when');
  check('第一張卡寫「今天最後一天」', first.textContent === '今天最後一天', first.textContent);
  check('今天最後一天標成紅字', first.classList.contains('soon'));
  const ramen = [...doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === '加麵免費');
  check('沒結束日的寫「沒寫結束日」', ramen.querySelector('.when').textContent === '沒寫結束日');

  // 即將開始
  click(win, chip('whenChips', 'upcoming'));
  t = titles(doc);
  check('即將開始只有 2 筆', t.length === 2, t);
  check('即將開始照幾天後開始排（火鍋 2 天後在飯糰 5 天後前面）', t[0] === '四人同行一人免費' && t[1] === '御飯糰第二件 6 折', t);
  check('卡片寫「再 2 天」開始', /開始（再 2 天）$/.test(doc.querySelector('.card .when').textContent), doc.querySelector('.card .when').textContent);

  // 這 7 天：今天可用 + 7 天內開始的
  click(win, chip('whenChips', 'week'));
  check('這 7 天 = 今天可用 11 + 2 筆 7 天內開始', titles(doc).length === 13, titles(doc).length);

  // 分類
  click(win, chip('whenChips', 'today'));
  click(win, chip('catChips', '超商'));
  t = titles(doc);
  const expectStore = seed.filter(o => o.category === '超商' && o.startsAt <= win.__TODAY && o.endsAt >= win.__TODAY).length;
  check('超商分類只剩超商', t.length === expectStore && [...doc.querySelectorAll('.tag.cat')].every(e => e.textContent === '超商'), t);
  check('分類按鈕 aria-pressed 跟著換', chip('catChips', '超商').getAttribute('aria-pressed') === 'true' && chip('catChips', '').getAttribute('aria-pressed') === 'false');
  // 可以複選：再加「咖啡」，超商跟咖啡都看得到
  click(win, chip('catChips', '咖啡'));
  t = titles(doc);
  check('複選超商＋咖啡：兩種都有', t.includes('大杯拿鐵第二杯半價') && t.includes('指定飲料任選 2 件 59 元') && !t.includes('加麵免費'), t);
  check('分類有 12 個按鈕（全部＋11 種）', doc.querySelectorAll('#catChips .chip').length === 12);
  check('選了的分類寫在下面（手機滑出畫面也看得到）', doc.querySelector('#catHint').textContent === '已選：超商、咖啡', doc.querySelector('#catHint').textContent);
  click(win, chip('catChips', '超商'));
  check('再按一次超商就取消，只剩咖啡', titles(doc).every(x => ['大杯拿鐵第二杯半價', '週三美式咖啡買一送一'].includes(x)), titles(doc));
  click(win, chip('catChips', ''));
  check('按「全部」清掉所有分類', chip('catChips', '咖啡').getAttribute('aria-pressed') === 'false' && titles(doc).length === 11);

  // 縣市：全台的 + 該縣市限定的
  change(win, doc.querySelector('#county'), '台中市');
  t = titles(doc);
  check('選台中市會看到台中限定的手搖飲', t.includes('滿 150 送珍珠鮮奶茶一杯'));
  check('選台中市看不到高雄限定的拉麵', !t.includes('加麵免費'));
  check('選台中市看得到全台的優惠', t.includes('大杯拿鐵第二杯半價'));
  change(win, doc.querySelector('#county'), '');

  // 付款：選「我有 LINE Pay」→ 只限信用卡、只限店家 App 的藏起來；限 LINE Pay 的、不限付款的都在
  click(win, chip('payChips', 'LINE Pay'));
  t = titles(doc);
  check('選 LINE Pay：只限別種付款的藏起來', !t.includes('行動支付滿 100 回饋 10 點') && !t.includes('刷示範銀行信用卡滿 300 回饋 5%'), t);
  check('選 LINE Pay：限 LINE Pay 的看得到', t.includes('家庭號鮮乳第二件 6 折'));
  check('選 LINE Pay：不限付款的照樣看得到', t.includes('大杯拿鐵第二杯半價'));
  check('選了之後說明寫出選了哪些', /已選：LINE Pay/.test(doc.querySelector('#payHint').textContent));
  click(win, chip('payChips', '信用卡'));
  check('再加信用卡：刷卡回饋那筆回來', titles(doc).includes('刷示範銀行信用卡滿 300 回饋 5%'));
  click(win, chip('payChips', ''));
  check('按「不限」回到 11 筆', titles(doc).length === 11);

  // 搜尋（全形、大小寫都要找得到）
  change(win, doc.querySelector('#q'), 'ｐａｙ');
  await sleep(200);
  t = titles(doc);
  check('搜尋全形小寫「ｐａｙ」找得到付款條件有 Pay 的兩筆', t.length === 2 && t.includes('行動支付滿 100 回饋 10 點') && t.includes('家庭號鮮乳第二件 6 折'), t);
  change(win, doc.querySelector('#q'), '拿鐵');
  await sleep(200);
  check('搜尋「拿鐵」只剩一筆', titles(doc).length === 1 && titles(doc)[0] === '大杯拿鐵第二杯半價', titles(doc));
  change(win, doc.querySelector('#q'), '不存在的店');
  await sleep(200);
  check('搜不到時顯示空白提示', !!doc.querySelector('.empty') && doc.querySelector('#count').textContent === '找到 0 個優惠');
  click(win, doc.querySelector('#resetAll'));
  check('按「清除全部條件」回到 11 筆、搜尋框清空', titles(doc).length === 11 && doc.querySelector('#q').value === '');
  change(win, doc.querySelector('#q'), '');
  await sleep(200);

  // 隔天再開：今天最後一天的那筆要自己消失（不用重新 build）
  const next = new Date(Date.parse(win.__TODAY) + 864e5).toISOString().slice(0, 10);
  const b2 = await boot({ today: next });
  check('隔天開，昨天結束的拿鐵已經不見', !titles(b2.doc).includes('大杯拿鐵第二杯半價'));

  // XSS：資料裡的 HTML 不能被執行
  win.eval(`OFFERS=[{...SEED.offers[0], title:'<img src=x onerror=window.__pwned=1>'}]; render();`);
  check('標題裡的 HTML 被跳脫', !doc.querySelector('.card img') && doc.querySelector('.card h3').textContent.includes('<img'));
};
