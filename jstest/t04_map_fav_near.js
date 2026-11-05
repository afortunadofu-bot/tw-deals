/* t04：收藏、離我最近、地圖切換 */
const { boot, titles, click, change, check, sleep } = require('./harness');

module.exports = async function () {
  console.log('t04 收藏、離我最近、地圖');

  // ---- 收藏 ----
  const a = await boot();
  const { win, doc } = a;
  const favBtn = title => [...doc.querySelectorAll('.card')].find(c => c.querySelector('h3').textContent === title).querySelector('.fav');
  click(win, favBtn('加麵免費'));
  check('按愛心變成已收藏', favBtn('加麵免費').getAttribute('aria-pressed') === 'true' && favBtn('加麵免費').textContent === '♥');
  check('收藏存進 localStorage', JSON.parse(win.localStorage.getItem('twdeals.favs')).length === 1);
  click(win, doc.querySelector('#favOnly'));
  check('只看收藏剩 1 筆', titles(doc).length === 1 && titles(doc)[0] === '加麵免費', titles(doc));
  click(win, doc.querySelector('#favOnly'));
  click(win, favBtn('加麵免費'));
  check('再按一次取消收藏', favBtn('加麵免費').getAttribute('aria-pressed') === 'false');

  // ---- 離我最近：人在台中車站附近 ----
  const b = await boot({ geo: { lat: 24.1372, lng: 120.6866 } });
  change(b.win, b.doc.querySelector('#sort'), 'near');
  await sleep(20);
  const t = titles(b.doc);
  check('離我最近：第一筆是台中車站旁的示範咖啡', t[0] === '大杯拿鐵第二杯半價' || t[0] === '週三美式咖啡買一送一', t.slice(0, 3));
  const first = b.doc.querySelector('.card .dist');
  check('卡片寫出距離跟分店名', first && /公尺|公里/.test(first.textContent) && /台中車站店/.test(first.textContent), first && first.textContent);
  check('有導航連結', !!b.doc.querySelector('.card .nav[href*="google.com/maps/dir"]'));
  const km = [...b.doc.querySelectorAll('.card .dist')].map(e => {
    const m = e.textContent.match(/([\d.]+) (公尺|公里)/); return m ? +m[1] / (m[2] === '公尺' ? 1000 : 1) : NaN;
  });
  check('距離由近到遠排', km.length > 3 && km.every((v, i) => i === 0 || v >= km[i - 1]), km);
  check('台中限定的手搖飲只算台中的店', (() => {
    const c = [...b.doc.querySelectorAll('.card')].find(x => x.querySelector('h3').textContent === '滿 150 送珍珠鮮奶茶一杯');
    return c && /一中店|逢甲店/.test(c.querySelector('.dist').textContent);
  })());

  // ---- 地圖：jsdom 載不到 Leaflet，要顯示中文說明、清單藏起來 ----
  const c = await boot();
  click(c.win, c.doc.querySelector('#viewSeg [data-view="map"]'));
  await sleep(50);
  check('切到地圖：清單藏起來、地圖區出現', c.doc.querySelector('#list').hidden && !c.doc.querySelector('#mapWrap').hidden);
  check('地圖載不到時寫中文說明', /地圖載不出來/.test(c.doc.querySelector('#mapView').textContent), c.doc.querySelector('#mapView').textContent);
  click(c.win, c.doc.querySelector('#viewSeg [data-view="list"]'));
  check('切回清單', !c.doc.querySelector('#list').hidden && c.doc.querySelector('#mapWrap').hidden);
};
