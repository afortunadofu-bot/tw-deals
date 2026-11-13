/* t35：使用者體驗檢查：加到主畫面不要一打開就跳、跑馬燈不放冷門特賣會、還沒人回報的寫法、小卡日期短 */
const { boot, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t35 使用者體驗檢查');
  const probe = await boot();
  const today = probe.win.__TODAY;
  const plus = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  const offers = [row(1, '拿鐵第二杯半價', { brand_name: '路易莎', category: '咖啡', ends_at: plus(5) }),
    row(2, '玉石協會年度出清特賣會', { brand_name: '中華民國玉石協會', category: '特賣會', ends_at: plus(5), venue_name: '小樹屋' }),
    row(3, '霜淇淋買一送一', { brand_name: '全家', category: '超商', ends_at: today }),
    row(4, '下週的咖啡', { brand_name: '星巴克', category: '咖啡', starts_at: plus(9), ends_at: plus(20) })];
  const pulse = { online: 1, today: 1, favs: {}, votes: {}, recent: [], hot: [{ id: 2, title: '玉石協會年度出清特賣會', brand: '中華民國玉石協會', n: 50 }, { id: 1, title: '拿鐵第二杯半價', brand: '路易莎', n: 9 }] };
  // 第二次來（有 lastVisit）
  const A = await boot({ fetchImpl: fakeApi({ offers, pulse }).fetch, storage: { 'twdeals.lastVisit': '2026-01-01T00:00:00Z' } });
  await sleep(4500);
  const $ = s => A.doc.querySelector(s);
  check('第二次來：一打開 4 秒內不會跳「加到主畫面」', $('#installDlg').hidden);
  A.win.eval("showDetail('1')"); A.win.eval('closeDetail()');
  await sleep(900);
  check('看完 1 個優惠：還不跳', $('#installDlg').hidden);
  A.win.eval("showDetail('3')"); A.win.eval('closeDetail()');
  await sleep(900);
  check('看完 2 個優惠、關掉詳細頁：才問要不要加到主畫面', !$('#installDlg').hidden);
  $('#installDlg').hidden = true;

  const seq = A.win.eval('feedItems().map(x => x.kind + ":" + x.id)');
  check('跑馬燈「很多人在看」：冷門特賣會（玉石）不放，拿鐵有放', !seq.includes('hot:2') && seq.includes('hot:1'), seq);

  A.win.eval("showDetail('1')");
  check('詳細頁：還沒人回報時，不寫「0 人說還能用」，改寫請大家回報', /還沒有人回報/.test($('#detailBox').textContent) && !/0 人說還能用/.test($('#detailBox').textContent));
  A.win.eval('closeDetail()');

  check('小卡日期短：今天最後一天／幾號結束／幾號開始', A.win.eval(`(() => { const t = todayTW(), g = id => { const o = OFFERS.find(x => String(x.id) === id); const p = phase(o, t); return miniWhen(o, p, whenLabel(o, p)); };
    return [g('3'), g('1'), g('4')].join('|'); })()`) === `今天最後一天|${A.win.eval(`md('${plus(5)}')`)} 結束|${A.win.eval(`md('${plus(9)}')`)} 開始`);
};
