/* t03：用餐時段篩選、「現在」標記、卡片上的限定時間 */
const { boot, titles, click, check } = require('./harness');

module.exports = async function () {
  console.log('t03 用餐時段');
  const { win, doc } = await boot();
  const slot = k => doc.querySelector(`#slotChips .slot[data-slot="${k}"]`);
  const all = titles(doc);

  check('有 6 個時段按鈕（不限＋5 個時段）', doc.querySelectorAll('#slotChips .slot').length === 6);
  check('預設「不限」', slot('').getAttribute('aria-pressed') === 'true' && titles(doc).length === all.length);

  // 早餐：沒標時段的（超商）＋標了早餐的（咖啡、炸雞 10:00 起、早午餐）
  click(win, slot('breakfast'));
  let t = titles(doc);
  check('選早餐看得到早午餐', t.includes('平日早上 9 點前套餐 85 折'));
  check('選早餐看得到沒標時段的超商優惠', t.includes('指定飲料任選 2 件 59 元'));
  check('選早餐看不到火鍋、拉麵', !t.includes('加麵免費'));
  check('按鈕狀態跟著換', slot('breakfast').getAttribute('aria-pressed') === 'true' && slot('').getAttribute('aria-pressed') === 'false');

  // 可以複選：早餐＋宵夜，兩個時段的都列出來
  click(win, slot('late'));
  t = titles(doc);
  check('複選早餐＋宵夜：兩個都按下去', slot('breakfast').getAttribute('aria-pressed') === 'true' && slot('late').getAttribute('aria-pressed') === 'true');
  check('複選早餐＋宵夜：拉麵（宵夜）跟早午餐（早餐）都有', t.includes('加麵免費') && t.includes('平日早上 9 點前套餐 85 折'));
  check('複選的提示寫出兩個時段', /早餐：05:00–10:30、宵夜：/.test(doc.querySelector('#slotHint').textContent), doc.querySelector('#slotHint').textContent);
  // 只選宵夜：拉麵有、咖啡沒有
  click(win, slot('breakfast'));
  t = titles(doc);
  check('再按一次早餐就取消，剩宵夜', slot('breakfast').getAttribute('aria-pressed') === 'false');
  check('選宵夜看得到拉麵', t.includes('加麵免費'));
  check('選宵夜看不到咖啡', !t.includes('大杯拿鐵第二杯半價'));

  // 回到全部
  click(win, slot(''));
  check('回到全部筆數一樣', titles(doc).length === all.length);

  // 卡片上的限定時間
  const chicken = [...doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === '兩塊雞套餐 99 元');
  check('有限定時間的卡片顯示 ⏰ 10:00–14:00', chicken && /⏰ 10:00–14:00/.test(chicken.textContent));

  // 「現在」標記照台灣時間
  for (const [min, key] of [[8 * 60, 'breakfast'], [12 * 60, 'lunch'], [15 * 60, 'afternoon'], [19 * 60, 'dinner'], [23 * 60, 'late'], [2 * 60, 'late']]) {
    const b = await boot({ nowMin: min });
    const now = b.doc.querySelector('#slotChips .slot.is-now');
    check(`${String(min / 60).padStart(2, '0')}:00 標「現在」在 ${key}`, now && now.dataset.slot === key, now && now.dataset.slot);
  }

  check('時段下面寫現在是什麼時間', /現在是午餐時間/.test(doc.querySelector('#slotHint').textContent));
  click(win, slot('dinner'));
  check('選了晚餐，提示寫出晚餐時間', /晚餐：17:00–21:00/.test(doc.querySelector('#slotHint').textContent));
  click(win, slot(''));

  // offers.json 的時間欄位萬一帶了秒（17:00:00），也要切成 17:00
  const live = await boot({
    fetchImpl: async url => ({ ok: true, status: 200, json: async () => (url === 'offers.json' ? { offers: [{
      id: 1, brand_name: '全家', category: '超商', title: '晚間霜淇淋29元', detail: '', deal_type: 'discount',
      payment_req: '', membership: '', starts_at: null, ends_at: null, regions: ['全台'],
      meal_slots: ['dinner'], time_from: '17:00:00', time_to: '20:59:00', source_tier: 2,
    }] } : {}) }),
  });
  check('線上資料的時間顯示成 17:00–20:59', /⏰ 17:00–20:59/.test(live.doc.querySelector('.card').textContent));
};
