/* t43：好康通知（Web Push，B3，2026-12-24）。「我的」裡的開關、沒設金鑰不顯示、拒絕／失敗不會假裝開著、service worker 收到通知 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const KEY = 'B' + 'A'.repeat(86), EP = 'https://fcm.googleapis.com/fcm/send/abc';
const setKey = k => html => html.replace(/const VAPID_PUBLIC_KEY = "[^"]*";/, `const VAPID_PUBLIC_KEY = ${JSON.stringify(k)};`);

/* 假的瀏覽器推播：permission＝使用者按允許或封鎖 */
function fakePush(win, permission) {
  const st = { sub: null, opts: null };
  const reg = { pushManager: {
    getSubscription: async () => st.sub,
    subscribe: async o => { st.opts = o; return (st.sub = { endpoint: EP, toJSON: () => ({ endpoint: EP, keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { st.sub = null; return true; } }); },
  } };
  Object.defineProperty(win.navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg) } });
  win.PushManager = function () {};
  win.Notification = { permission: 'default', requestPermission: async () => (win.Notification.permission = permission) };
  return st;
}

module.exports = async function () {
  console.log('t43 好康通知');
  const offers = [row(1, '拿鐵第二杯半價')];
  const start = async ({ key = KEY, permission = 'granted', fail = {} } = {}) => {
    const api = fakeApi({ offers, fail }), sent = [];
    const fetchImpl = async (u, o = {}) => { if (/push-(un)?sub$/.test(u)) { sent.push([u, JSON.parse(o.body)]); if (!Object.keys(fail).length) return { ok: true, status: 200, json: async () => ({ ok: true }) }; } return api.fetch(u, o); };
    const A = await boot({ fetchImpl, patchHtml: setKey(key) });
    const st = fakePush(A.win, permission);
    const $ = s => A.doc.querySelector(s);
    click(A.win, $('#tabbar [data-go="me"]'));
    const on = () => $('[data-push-set="on"]').getAttribute('aria-pressed') === 'true';
    const tap = async v => { click(A.win, $(`[data-push-set="${v}"]`)); await sleep(30); };
    return { ...A, $, st, sent, on, tap };
  };

  const N = await start({ key: '' });
  check('還沒設金鑰：不顯示開關', !N.$('[data-push-set]') && !!N.$('[data-theme-set]'));
  N.win.close();

  const A = await start();
  check('「我的」有通知開關，預設關', A.$('[data-push-set]') && !A.on());
  await A.tap('on');
  check('打開：登記到後端、開關變開', A.on() && A.sent.length === 1 && A.sent[0][0] === '/api/push-sub' && A.sent[0][1].endpoint === EP);
  check('用設定好的公鑰、保證會顯示通知', A.st.opts.userVisibleOnly === true && A.st.opts.applicationServerKey.length === 65 && A.st.opts.applicationServerKey[0] === 4);
  await A.tap('off');
  check('關掉：瀏覽器退訂、後端刪掉', !A.on() && !A.st.sub && A.sent[1][0] === '/api/push-unsub' && A.sent[1][1].endpoint === EP);
  A.win.close();

  const D = await start({ permission: 'denied' });
  await D.tap('on');
  check('不允許通知：還是關著，說去哪裡開', !D.on() && !D.sent.length && /沒有允許通知/.test(D.$('#toast').textContent));
  D.win.close();

  const F = await start({ fail: { 'push-sub': [500, '伺服器暫時有問題'] } });
  await F.tap('on');
  check('後端沒登記到：退掉訂閱、不假裝開著', !F.on() && !F.st.sub && /沒設定成功/.test(F.$('#toast').textContent));
  F.win.close();

  // service worker：收到通知、點開
  const on = {}, shown = [], opened = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), { URL, Response, fetch, self: {
    addEventListener: (k, f) => { on[k] = f; }, skipWaiting() {}, location: { origin: 'https://tw-deals.pages.dev' },
    registration: { showNotification: async (t, o) => { shown.push([t, o]); } }, clients: { claim() {}, openWindow: async u => { opened.push(u); } } } });
  const waitUntil = () => {};
  on.push({ waitUntil, data: { json: () => ({ title: '今天新增 2 個好康', body: '全家：買一送一', url: '/?o=5' }) } });
  on.push({ waitUntil, data: null });
  check('收到通知：顯示標題內容；內容壞掉也有一則中文', shown[0][0] === '今天新增 2 個好康' && shown[0][1].data.url === '/?o=5' && /好康/.test(shown[1][0]));
  for (const url of ['/?o=5', 'https://evil.example/', '//evil.example/x']) on.notificationclick({ waitUntil, notification: { close() {}, data: { url } } });
  check('點通知：打開那個優惠，別的網址一律回首頁', JSON.stringify(opened) === JSON.stringify(['https://tw-deals.pages.dev/?o=5', 'https://tw-deals.pages.dev/', 'https://tw-deals.pages.dev/']));
};
