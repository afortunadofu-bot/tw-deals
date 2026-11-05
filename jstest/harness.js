/* ---------------------------------------------------------------------------
   jsdom 測試骨架，照壽星日 jstest/harness.js 的做法縮小版。

   載入的是 build.py 產生的 index.html（真正部署出去的那份），不是 template.html。
   - 外部 <script src>（config.js）一律當成載入失敗，開場走示範資料，不打網路
   - 「今天」用 window.__TODAY 固定住，斷言才不會隔天就壞。示範資料的日期是
     build 那天換算的，所以這裡用 index.html 裡的 builtOn 當「今天」
   - 斷言一律問 runtime（畫面上實際畫出幾張卡、哪幾張），不比對原始碼排列
--------------------------------------------------------------------------- */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const INDEX = path.join(__dirname, '..', 'index.html');

async function boot({ today, fetchImpl, config, nowMin, geo, sdk } = {}) {
  const html = fs.readFileSync(INDEX, 'utf8');
  const builtOn = (html.match(/"builtOn":"(\d{4}-\d{2}-\d{2})"/) || [])[1];
  const dom = new JSDOM(html, {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.__TODAY = today || builtOn;
      window.__NOW_MIN = nowMin == null ? 12 * 60 : nowMin;   // 「現在」固定成中午，測試不受跑的時間影響
      if (config) window.SUPABASE_CONFIG = config;
      if (geo) window.__GEO = geo;
      if (sdk) window.supabase = sdk;   // 假的 supabase-js（登入、收藏、審核的測試用）
      if (fetchImpl) window.fetch = fetchImpl;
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
