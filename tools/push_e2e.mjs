/* 好康通知從頭到尾走一遍（用真的 Chrome 開正式網站）：打開通知 → 伺服器發測試通知 → 瀏覽器有沒有收到 → 關掉。
   只在 GitHub Actions 的 push-e2e.yml 手動跑。用全新的 Chrome 設定檔，結束會退訂，名單不會留下測試的那筆。 */
import { spawn, execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const SITE = 'https://tw-deals.pages.dev', PORT = 9333, T = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T) / 1000).toFixed(0)}s]`, ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(tmpdir() + '/push-')}`,
  '--no-first-run', '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
const get = u => fetch(`http://127.0.0.1:${PORT}${u}`).then(r => r.json());
let tabs; for (let i = 0; i < 60 && !tabs; i++) { await sleep(300); tabs = await get('/json').catch(() => null); }
async function open(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl), wait = {}; let id = 0;
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && wait[m.id]) wait[m.id](m); };
  const cmd = (method, params = {}) => new Promise(r => { const i = ++id; wait[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async x => { const r = (await cmd('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, userGesture: true })).result; return r.exceptionDetails ? 'ERR ' + r.exceptionDetails.exception?.description : r.result.value; };
  return { cmd, ev };
}
const A = await open(tabs.find(x => x.type === 'page'));
const msg = () => A.ev("document.querySelector('#pushMsg')?.textContent");
const notes = () => A.ev("navigator.serviceWorker.getRegistration().then(r => r.getNotifications()).then(n => n.map(x => x.title).join())");
let rc = 1;
try {
  const gid = (await A.cmd('Target.createTarget', { url: 'chrome://gcm-internals', background: true })).result.targetId;
  await sleep(1000);
  const G = await open((await get('/json')).find(x => x.id === gid));
  await G.ev("document.querySelector('#recording')?.click()");
  await A.cmd('Browser.grantPermissions', { origin: SITE, permissions: ['notifications'] });
  await A.cmd('Page.navigate', { url: SITE + '/' }); await sleep(6000);
  await A.ev(`document.querySelector('#tabbar [data-go="me"]').click()`); await sleep(500);
  await A.ev(`document.querySelector('[data-push-set=on]').click()`);
  let on = false; for (let i = 0; i < 60 && !on; i++) { await sleep(1000); on = await A.ev('PUSH_ON'); }
  log('打開通知：', on ? '成功' : '沒成功', '|', await msg(), '| 確認通知：', await notes());
  if (!on) { await G.ev("document.querySelector('#refresh')?.click()"); await sleep(500); log('Chrome 推播診斷：\n' + String(await G.ev('document.body.innerText')).slice(0, 4000)); }
  else {
    const only = await A.ev('navigator.serviceWorker.ready.then(r => r.pushManager.getSubscription()).then(s => s.endpoint)');
    if (!/^https:/.test(only)) throw new Error('拿不到這個瀏覽器的推播位址，不發（怕發到別人那裡）');
    log(execSync('python -m crawler.push --test', { encoding: 'utf8', env: { ...process.env, PUSH_ONLY: only } }).trim());
    let got = ''; for (let i = 0; i < 60 && !/測試/.test(got); i++) { await sleep(1000); got = await notes(); }
    log('瀏覽器收到：', got || '沒有');
    rc = /測試/.test(got) ? 0 : 1;
    await A.ev(`document.querySelector('[data-push-set=off]').click()`); await sleep(3000);
    log('關掉：', await msg());
  }
} finally { chrome.kill(); }
process.exit(rc);
