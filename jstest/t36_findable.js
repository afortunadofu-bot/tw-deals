/* t36：首頁上面就找得到「回報問題／建議」和「更新紀錄」（2026-11-23：原本只在頁尾） */
const { boot, click, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

module.exports = async function () {
  console.log('t36 回報問題、更新紀錄放首頁上面');
  const api = fakeApi({ offers: [row(1, '拿鐵第二杯半價')] });
  const A = await boot({ fetchImpl: api.fetch });
  const $ = s => A.doc.querySelector(s);
  await sleep(20);
  const fb = $('#quickActs [data-qa="feedback"]');
  check('常用那排有「💬 回報問題／建議」', fb && /回報問題/.test(fb.textContent));
  click(A.win, fb);
  await sleep(10);
  check('按了打開回報視窗', $('#fbDlg') && !$('#fbDlg').hidden);
  const line = $('#updLine');
  check('首頁上面有「最近更新」，連到更新紀錄', line && line.getAttribute('href') === '/updates' && /最近更新/.test(line.textContent));
  check('最近更新放的是最新一筆的標題，不是沒換掉的佔位字', line && !/__LATEST_UPDATE__/.test(line.innerHTML) && line.querySelector('.upd-t').textContent.trim().length > 0);
  check('最近更新在優惠清單上面', line && (line.compareDocumentPosition($('#catChips')) & 4) !== 0);
};
