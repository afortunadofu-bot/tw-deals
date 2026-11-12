/* t31：管理員切換「看使用者／沒登入畫面」再回來，收藏不會變回剛打開網頁時的樣子 */
const { boot, check, sleep } = require('./harness');
const { fakeApi, row } = require('./fake_api');

const ME = { email: 'me@example.com', name: '小明', picture: '' };

module.exports = async function () {
  console.log('t31 切換畫面回來收藏還在');
  const offers = [row(1, '拿鐵'), row(2, '霜淇淋'), row(3, '便當')];
  const A = await boot({ fetchImpl: fakeApi({ offers, user: ME, admin: true, favorites: [1] }).fetch });
  await sleep(30);
  const $ = s => A.doc.querySelector(s);
  const favN = () => A.win.eval('FAVS.size');
  A.win.eval("toggleFav('2')"); await sleep(10);
  A.win.eval("toggleFav('3')"); await sleep(10);
  check('打開網頁後又收藏了 2 個：共 3 個', favN() === 3);
  A.win.eval("setAsUser('guest')"); await sleep(30);
  check('看沒登入畫面：收藏是 0', favN() === 0);
  $('#asUserExit').click(); await sleep(30);
  check('回到管理員：3 個收藏都還在', favN() === 3, favN());
  A.win.eval('setAsUser(true)'); await sleep(30);
  check('看一般使用者畫面：收藏也是 3 個', favN() === 3, favN());
  $('#asUserExit').click(); await sleep(30);
  check('再回到管理員：還是 3 個', favN() === 3 && !!$('#reviewBtn'));
};
