/* t32：抽一個有動畫、即期品卡片寫清楚、跑馬燈讓點開多的多出現、投稿按鈕明顯 */
const { boot, check, click, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t32 抽一個動畫、即期品卡片、跑馬燈熱門、投稿按鈕');
  const offers = [row(1, '拿鐵買一送一', { brand_name: '路易莎' }), row(2, '霜淇淋第2支半價', { brand_name: '全家' }), row(3, '便當 79 元', { brand_name: '7-11' })];
  const pulse = { online: 1, today: 3, favs: {}, votes: {}, recent: [{ kind: 'new', t: new Date().toISOString(), id: 3, title: '便當 79 元', brand: '7-11' }],
    hot: [{ id: 1, title: '拿鐵買一送一', brand: '路易莎', n: 30 }, { id: 2, title: '霜淇淋第2支半價', brand: '全家', n: 9 }] };
  const A = await boot({ fetchImpl: fakeApi({ offers, pulse }).fetch, nowMin: 14 * 60, pickMs: 300 });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);

  // 抽一個：先出現骰子跟跳動的店名，停下來才打開詳細頁
  click(A.win, $('#pickOne [data-pick="list"]'));
  await sleep(40);
  check('按抽一個：先出現骰子動畫、店名在跳，詳細頁還沒開', !$('#diceDlg').hidden && $('#diceName').textContent.length > 0 && $('#detailDlg').hidden);
  await sleep(450);
  check('動畫停了：骰子收起來、打開抽到的那個', $('#diceDlg').hidden && !$('#detailDlg').hidden && /抽到這個/.test($('#detailDlg').textContent));
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));

  // 即期品卡片（14:00：全家、7-11 都在打折）
  const nc = [...A.doc.querySelectorAll('.now-chip')];
  const fm = nc.find(c => /全家/.test(c.textContent));
  check('即期品卡片：跟其他卡片同樣子，寫「即期品打折中」、幾折、到幾點還剩幾小時', fm && fm.classList.contains('mini') && /即期品打折中/.test(fm.textContent) &&
    fm.querySelector('.deal-big').textContent === '7 折' && /到 17:00・剩 3 小時/.test(fm.textContent), fm && fm.textContent);
  const B = await boot({ fetchImpl: fakeApi({ offers }).fetch, nowMin: 8 * 60 });
  await sleep(20);
  check('還沒開始的：寫「還沒開始」跟幾點開始', /還沒開始/.test(B.doc.querySelector('.now-row').textContent) && /10:00 開始/.test(B.doc.querySelector('.now-row').textContent));

  // 跑馬燈：點開最多的出現最多次
  const seq = A.win.eval('feedItems().map(x => x.kind + ":" + x.id)');
  const top = seq.filter(x => x === 'hot:1').length, second = seq.filter(x => x === 'hot:2').length;
  check('跑馬燈：插進「很多人在看」，點開最多的出現最多次、最近動態也還在', top >= 1 && top >= second && seq.includes('new:3'), seq);
  check('跑馬燈熱門那則寫「🔥 很多人在看」', A.win.eval('(() => { PULSE.recent = []; FEED_I = 0; showFeed(); return document.querySelector("#liveFeed").textContent; })()').includes('很多人在看'));

  // 投稿按鈕
  check('投稿按鈕是實心的品牌色（比旁邊的明顯）', $('[data-qa="submit"]').classList.contains('qa-post'));
};
