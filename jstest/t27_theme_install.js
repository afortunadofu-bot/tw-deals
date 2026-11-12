/* t27：早安午安晚安、外觀（跟手機／淺色／深色，不用登入）、加到主畫面彈出視窗 */
const fs = require('fs');
const path = require('path');
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t27 問候、外觀、加到主畫面視窗');
  const offers = [row(1, '拿鐵第二杯半價')];
  for (const [min, word] of [[8 * 60, '早安'], [15 * 60, '午安'], [20 * 60, '晚安'], [2 * 60, '晚安']]) {
    const B = await boot({ fetchImpl: fakeApi({ offers }).fetch, nowMin: min });
    await sleep(10);
    check(`${Math.floor(min / 60)} 點：${word}`, new RegExp(word).test(B.doc.querySelector('#helloDate').textContent) && !/下午好/.test(B.doc.querySelector('#helloDate').textContent));
  }

  // 外觀：沒登入也能選
  const A = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  await sleep(20);
  click(A.win, A.doc.querySelector('#tabbar [data-go="me"]'));
  const seg = A.doc.querySelector('.me-theme');
  check('沒登入也看得到外觀：跟手機一樣、淺色、深色', seg && /跟手機一樣/.test(seg.textContent) && /淺色/.test(seg.textContent) && /深色/.test(seg.textContent));
  click(A.win, A.doc.querySelector('[data-theme-set="dark"]'));
  check('選深色：整頁變深色、記住', A.doc.documentElement.dataset.theme === 'dark' && A.win.localStorage.getItem('twdeals.theme') === 'dark' &&
    A.doc.querySelector('[data-theme-set="dark"]').getAttribute('aria-pressed') === 'true');
  click(A.win, A.doc.querySelector('[data-theme-set=""]'));
  check('選跟手機一樣：拿掉設定', !A.doc.documentElement.dataset.theme && !A.win.localStorage.getItem('twdeals.theme'));
  const css = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  check('深色的顏色：選了深色就用、選了淺色就不跟手機', /:root\[data-theme="dark"\]\{\s*--bg:/.test(css) && /:root:not\(\[data-theme="light"\]\)\{\s*--bg:/.test(css));
  const D = await boot({ fetchImpl: fakeApi({ offers }).fetch, storage: { 'twdeals.theme': 'light' } });
  check('重新打開還是淺色（一打開就套用，不會閃）', D.doc.documentElement.dataset.theme === 'light');
  const guide = fs.readFileSync(path.join(__dirname, '..', 'guide.html'), 'utf8');
  check('常見優惠頁也照選的外觀、手機上一家一張卡', /twdeals\.theme/.test(guide) && /:root\[data-theme="dark"\]\{/.test(guide) && /data-label="時段"/.test(guide) && /max-width:640px/.test(guide));

  // 加到主畫面視窗
  const F = await boot({ fetchImpl: fakeApi({ offers }).fetch });
  await sleep(10);
  check('第一次來：不跳加到主畫面', F.win.eval('maybeAskInstall()') === false && F.doc.querySelector('#installDlg').hidden);
  const S = await boot({ fetchImpl: fakeApi({ offers }).fetch, storage: { 'twdeals.lastVisit': '2026-11-01T00:00:00.000Z' } });
  await sleep(10);
  check('第二次來：跳出加到主畫面視窗（不用登入），寫怎麼加', S.win.eval('maybeAskInstall()') === true && !S.doc.querySelector('#installDlg').hidden &&
    /加到主畫面/.test(S.doc.querySelector('#installDlg').textContent) && /選單/.test(S.doc.querySelector('#installHow').textContent));
  click(S.win, S.doc.querySelector('#installLater'));
  S.win.localStorage.removeItem('twdeals.installAsked');
  click(S.win, S.doc.querySelector('#tabbar [data-go="me"]'));
  check('開著「我的」的時候不跳出來打斷', S.win.eval('maybeAskInstall()') === false && S.doc.querySelector('#installDlg').hidden);
  S.win.eval('closeSheets()');
  S.win.localStorage.setItem('twdeals.installAsked', String(Date.now()));
  check('按「之後再說」：關掉，一週內不再跳', S.doc.querySelector('#installDlg').hidden && S.win.eval('maybeAskInstall()') === false);
  const E = await boot({ fetchImpl: fakeApi({ offers }).fetch, storage: { 'twdeals.lastVisit': '2026-11-01T00:00:00.000Z' } });
  await sleep(10);
  const evt = new E.win.Event('beforeinstallprompt'); evt.prompt = () => { evt.prompted = true; }; evt.userChoice = Promise.resolve({ outcome: 'accepted' });
  E.win.dispatchEvent(evt);
  E.win.eval('maybeAskInstall()');
  check('瀏覽器可以直接安裝：有「加到主畫面」按鈕', !E.doc.querySelector('#installGo').hidden);
  click(E.win, E.doc.querySelector('#installGo'));
  await sleep(10);
  check('按了：叫出系統的安裝視窗', evt.prompted === true && E.doc.querySelector('#installDlg').hidden);
  click(E.win, E.doc.querySelector('#tabbar [data-go="me"]'));
  click(E.win, E.doc.querySelector('[data-me="install"]'));
  check('我的 → 加到手機主畫面：也是打開這個視窗', !E.doc.querySelector('#installDlg').hidden);
  click(E.win, E.doc.querySelector('#installNever'));
  check('按「不要再問」：記住', E.win.localStorage.getItem('twdeals.installNo') === '1');
};
