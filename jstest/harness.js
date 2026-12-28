/* ---------------------------------------------------------------------------
   jsdom 測試骨架，照壽星日 jstest/harness.js 的做法縮小版。

   載入的是 build.py 產生的 index.html（真正部署出去的那份），不是 template.html。
   - 外部 <script src>（Google 登入、Leaflet）一律當成載入失敗；要測 Google 登入就傳 google（假的 google.accounts.id）
   - 沒傳 fetchImpl 的話讀 offers.json 會失敗 → 示範資料；傳了就是「網站上線」的狀況（fake_api.js）
   - 「今天」用 window.__TODAY 固定住，斷言才不會隔天就壞。示範資料的日期是
     build 那天換算的，所以這裡用 index.html 裡的 builtOn 當「今天」
   - 斷言一律問 runtime（畫面上實際畫出幾張卡、哪幾張），不比對原始碼排列
--------------------------------------------------------------------------- */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const INDEX = path.join(__dirname, '..', process.env.JSTEST_HTML || 'index.html');   // JSTEST_HTML=site/index.html 測上線那份（壓縮過的）

async function boot({ today, fetchImpl, nowMin, pickMs, geo, google, clientId, patchHtml, url = 'http://localhost/', storage } = {}) {
  let html = fs.readFileSync(INDEX, 'utf8');
  if (patchHtml) html = patchHtml(html);   // 模擬部署時對 index.html 做的處理（例如 publish.py 塞進去的清單）
  // index.html 裡的 Google 用戶端 ID 是 wrangler.toml 的真實值；測試時可以換成假的，或傳 '' 模擬還沒設定
  if (clientId !== undefined) html = html.replace(/\bGOOGLE_CLIENT_ID ?= ?"[^"]*"/, `GOOGLE_CLIENT_ID=${JSON.stringify(clientId)}`);
  const builtOn = (html.match(/"?builtOn"?:"(\d{4}-\d{2}-\d{2})"/) || [])[1];
  const dom = new JSDOM(html, {
    url,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.__TODAY = today || builtOn;
      window.__NOW_MIN = nowMin == null ? 12 * 60 : nowMin;
      window.__PICK_MS = pickMs == null ? 0 : pickMs;   // 抽一個的動畫：測試預設不等   // 「現在」固定成中午，測試不受跑的時間影響
      if (geo) window.__GEO = geo;
      if (storage) for (const [k, v] of Object.entries(storage)) window.localStorage.setItem(k, v);   // 模擬上次來過
      window.__scrolls = [];
      window.HTMLElement.prototype.scrollIntoView = function () { window.__scrolls.push(this.dataset.id || this.id); };   // jsdom 沒有，記下捲到哪
      if (google) window.google = google;   // 假的 Google 登入（google.accounts.id）
      // 沒傳 fetchImpl＝本機開發：offers.json 不存在（404），走示範資料
      window.fetch = fetchImpl || (async () => ({ ok: false, status: 404, json: async () => ({}) }));
      const proto = window.HTMLScriptElement.prototype;
      Object.defineProperty(proto, 'src', {
        configurable: true,
        get() { return this.getAttribute('data-stub-src') || ''; },
        set(v) {
          this.setAttribute('data-stub-src', String(v));
          setTimeout(() => { if (typeof this.onerror === 'function') this.onerror(new window.Event('error')); }, 0);
        },
      });
    },
  });
  const win = dom.window;
  await win.__ready;
  return { win, doc: win.document, builtOn };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const titles = doc => [...doc.querySelectorAll('.card h3')].map(e => e.textContent);
const click = (win, el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
const change = (win, el, v) => {
  if (el.type === 'checkbox') el.checked = v; else el.value = v;
  el.dispatchEvent(new win.Event(el.tagName === 'INPUT' && el.type !== 'checkbox' ? 'input' : 'change', { bubbles: true }));
};

let pass = 0, fail = 0;
function check(name, ok, extra) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || extra === undefined ? '' : '  → ' + JSON.stringify(extra)}`);
}
function summary() { return { pass, fail }; }

module.exports = { boot, sleep, titles, click, change, check, summary };
