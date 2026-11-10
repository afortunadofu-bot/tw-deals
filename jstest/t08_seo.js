/* t08：SEO：標題、說明、分享預覽、canonical 都在；部署時預先寫進去給搜尋引擎看的清單，載入後會換成完整卡片 */
const { boot, titles, check } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t08 SEO');
  const { doc } = await boot();
  const meta = sel => (doc.querySelector(sel) || {}).content;
  check('網頁標題有站名跟關鍵字', /^好康地圖－全台優惠整理｜/.test(doc.title) && /超商/.test(doc.title), doc.title);
  check('頁面上的大標題是站名', doc.querySelector('h1').textContent === '好康地圖－全台優惠整理');
  check('有搜尋結果用的說明', (meta('meta[name="description"]') || '').length > 40);
  check('canonical 是正式網址', doc.querySelector('link[rel="canonical"]').href === 'https://tw-deals.pages.dev/');
  check('分享預覽：標題、圖片（完整網址）、大圖卡片', /好康地圖/.test(meta('meta[property="og:title"]')) &&
    meta('meta[property="og:image"]') === 'https://tw-deals.pages.dev/og.png' && meta('meta[name="twitter:card"]') === 'summary_large_image');
  const ld = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
  check('結構化資料（WebSite）格式正確', ld['@type'] === 'WebSite' && ld.name === '好康地圖－全台優惠整理');
  const priv = doc.querySelector('footer a[href="/privacy"]');
  check('頁尾有隱私權政策連結（Google 登入發布要用）', !!priv && priv.textContent === '隱私權政策');
  check('Google 登入的用戶端 ID 有塞進網頁', /const GOOGLE_CLIENT_ID = "[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com";/.test(doc.documentElement.outerHTML));
  const xsj = doc.querySelector('.xsj-footer');
  check('最下面有小數據所的品牌頁尾，好康地圖標成目前這個', !!xsj && /小數據所/.test(xsj.textContent) &&
    xsj.querySelector('[aria-current="page"]').textContent === '好康地圖' && xsj.querySelectorAll('.xsj-mark i').length === 16);
  check('品牌頁尾的年份是今年', doc.querySelector('#xsjYear').textContent === doc.defaultView.__TODAY.slice(0, 4));
  check('沒有留下沒換掉的佔位字', !/__SITE_URL__|__GOOGLE_CLIENT_ID__/.test(doc.documentElement.outerHTML));

  // 部署時塞進去的清單（給搜尋引擎），網頁載入後要被完整卡片換掉，不會重複
  const pre = '<article class="card"><h3>預先寫好的</h3></article>';
  const live = await boot({ fetchImpl: fakeApi({ offers: [row(1, '拿鐵半價')] }).fetch, patchHtml: h => h.replace('<!--__PRERENDER__-->', pre) });
  check('預先寫好的清單被換成真的卡片', titles(live.doc).length === 1 && titles(live.doc)[0] === '拿鐵半價', titles(live.doc));
};
