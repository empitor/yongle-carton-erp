// 外壳已把网页放在状态栏、刘海、导航栏、键盘以内（SystemBars），网页读到的四个 env(safe-area-inset-*) 应该都是 0，
// 不会外壳、网页两边都让。把实测值写成一行字，真机验证脚本读出来记成观察项（转屏、开关键盘后跟着更新）。
const probe = document.createElement('div');
probe.style.cssText = 'position: fixed; visibility: hidden; padding: env(safe-area-inset-top) env(safe-area-inset-right) '
  + 'env(safe-area-inset-bottom) env(safe-area-inset-left)';
document.body.append(probe);

function showSafeArea() {
  const style = getComputedStyle(probe);
  document.getElementById('safe-area').textContent = `安全区：上 ${style.paddingTop}，右 ${style.paddingRight}，`
    + `下 ${style.paddingBottom}，左 ${style.paddingLeft}`;
}

showSafeArea();
window.addEventListener('resize', showSafeArea);
