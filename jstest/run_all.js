/* 依序跑 jstest/ 底下所有 tNN_*.js。用法：cd jstest && npm install && node run_all.js
   跑之前先 python build.py，測的是 index.html。 */
const fs = require('fs');
const path = require('path');
const { summary, check } = require('./harness');

// 整套要兩分鐘多，可以分批同時跑：node run_all.js 1/4、2/4、3/4、4/4
const [n, of] = (process.argv[2] || '1/1').split('/').map(Number);

(async () => {
  const files = fs.readdirSync(__dirname).filter(f => /^t\d+_.*\.js$/.test(f)).sort()
    .filter((f, i) => i % of === n - 1);
  for (const f of files) {
    try { await require(path.join(__dirname, f))(); }
    catch (e) { check(`${f} 整支炸掉`, false, String(e && e.stack || e)); }
  }
  const { pass, fail } = summary();
  console.log(`\n${fail ? '✗' : '✓'} ${pass} 過 / ${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})();
