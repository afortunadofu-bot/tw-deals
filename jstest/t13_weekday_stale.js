/* t13：店名統一（OKmart＝OK超商）、「每週三才有」標出來、沒寫結束日又上架很久的提醒 */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };
const WD = '日一二三四五六';

module.exports = async function () {
  console.log('t13 店名統一、星期幾才有、太久沒寫結束日');
  const probe = await boot();
  const today = probe.win.__TODAY;
  const wd = new Date(today + 'T00:00:00Z').getUTCDay();
  const other = (wd + 2) % 7;
  const ago = n => new Date(Date.parse(today) - n * 864e5).toISOString();
  const offers = [
    row(1, 'OK 咖啡第二杯半價', { brand_name: 'OKmart' }),
    row(2, 'OK 早餐 49 元', { brand_name: 'OK超商' }),
    row(3, `每週${WD[other]}會員日拿鐵買一送一`, { brand_name: '小北百貨' }),
    row(4, `每週${WD[wd]}美式 7 折`, { brand_name: '小北百貨' }),
    row(5, '即日起至 11/12（週三）大杯 39 元', { brand_name: '萊爾富', ends_at: '2099-12-31' }),
    row(6, '平日咖啡 7 折', { brand_name: '路易莎', detail: '限平日' }),
    row(7, '很久以前整理的常態優惠', { brand_name: '摩斯漢堡', reviewed_at: ago(45) }),
    row(8, '上週剛整理的常態優惠', { brand_name: '摩斯漢堡', reviewed_at: ago(5) }),
  ];
  const A = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  await sleep(20);
  const cardOf = t => [...A.doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === t);
  const brand = t => cardOf(t).querySelector('.brand').textContent.trim();

  check('OKmart、OK超商 顯示成同一家', brand('OK 咖啡第二杯半價') === 'OK超商' && brand('OK 早餐 49 元') === 'OK超商');
  click(A.win, cardOf('OK 咖啡第二杯半價').querySelector('h3'));
  check('詳細頁「同一家的其他優惠」找得到另一種寫法的', /OK超商的其他優惠/.test(A.doc.querySelector('#detailBox').textContent) &&
    !!A.doc.querySelector('#detailBox [data-rel="2"]'));
  A.win.dispatchEvent(new A.win.KeyboardEvent('keydown', { key: 'Escape' }));

  const c3 = cardOf(`每週${WD[other]}會員日拿鐵買一送一`), c4 = cardOf(`每週${WD[wd]}美式 7 折`);
  check('每週幾才有：標出來', new RegExp(`📅 週${WD[other]}才有`).test(c3.textContent) && new RegExp(`📅 週${WD[wd]}才有`).test(c4.textContent));
  check('今天不是那天：提醒今天不能用', new RegExp(`今天週${WD[wd]}不能用，週${WD[other]}才有`).test(c3.textContent));
  check('今天就是那天：不提醒', !/不能用，/.test(c4.querySelector('.warn') ? c4.querySelector('.warn').textContent : ''));
  check('日期後面的（週三）不算', !/📅/.test(cardOf('即日起至 11/12（週三）大杯 39 元').textContent));
  check('「限平日」標成平日才有', /📅 平日才有/.test(cardOf('平日咖啡 7 折').textContent));

  check('沒寫結束日、上架 45 天：提醒可能已經結束', /45 天前整理的，沒寫結束日/.test(cardOf('很久以前整理的常態優惠').textContent));
  check('上架才 5 天：不提醒', !/天前整理的/.test(cardOf('上週剛整理的常態優惠').textContent));

  // 管理員：太久沒寫結束日的排在前面、標出來
  const ad = fakeApi({ offers, user: ME, admin: true, approved: [offers[7], offers[6], offers[0]] });
  const D = await boot({ fetchImpl: ad.fetch });
  click(D.win, D.doc.querySelector('#reviewBtn'));
  click(D.win, D.doc.querySelector('.rv-tabs [data-tab="approved"]'));
  await sleep(20);
  const first = D.doc.querySelector('.rv');
  check('管理員已上架：太久沒寫結束日的排前面、標出來', first && first.dataset.id === '7' && /上架 45 天、沒寫結束日/.test(first.textContent));
};
