// 手机实测：390×844 触屏，用点按操作常用流程。全站页面巡检（页面清单只在这里列）：手机宽度、深色、900 宽三档，
// 超出屏幕、页面报错、深色没生效都算问题。虚构数据。
import { readFileSync } from 'node:fs';
import { BASE, SERVER_SOURCE, SP, go, openChrome } from './lib.mjs';

const WIDTH = 390;
const seed = readFileSync(SERVER_SOURCE, 'utf8');
const [, name, password] = /add\('(虚构管理员)',\s*'([^']+)'/.exec(seed);
const { context, page, consoleErrors } = await openChrome({
  width: WIDTH,
  height: 844,
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const fail = (message) => console.log('ERR: ' + message);
let shots = 0;
const shot = (label) => page.screenshot({ path: `${SP}/m${String(++shots).padStart(2, '0')}-${label}.png` });
/** 手机上超出屏幕的元素。自己带横向滚动的容器（日期条、标签条）不算。 */
const overflow = (scope) =>
  page.evaluate(
    ({ width, scope }) => {
      const root = document.querySelector(scope);
      if (!root) return [];
      return [...root.querySelectorAll('button,input,select,textarea,a,h1,h2,strong')]
        .filter((e) => {
          const r = e.getBoundingClientRect();
          if (!r.width || r.right <= width + 1) return false;
          for (let p = e.parentElement; p && p !== root; p = p.parentElement) {
            const o = getComputedStyle(p).overflowX;
            if (o === 'auto' || o === 'scroll') return false;
          }
          return true;
        })
        .slice(0, 4)
        .map((e) => e.tagName.toLowerCase() + ':' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 14));
    },
    { width: WIDTH, scope },
  );
const check = async (label, scope = 'main') => {
  await page.waitForTimeout(500);
  const wide = await overflow(scope);
  if (wide.length) fail(label + ' 超出屏幕：' + wide.join('，'));
  else console.log(label + ' ok');
  await shot(label);
};
const dialog = () => page.locator('[role="dialog"][aria-modal="true"]').last();

await page.goto(BASE);
await page.waitForTimeout(500);
await check('登录页', '.login-screen');
await page.locator('.login-screen input').nth(0).fill(name);
await page.locator('.login-screen input').nth(1).fill(password);
await page.locator('.login-screen input').nth(1).press('Enter');
await page.locator('.shell').waitFor();

// 全站页面巡检：手机宽度逐页查超出屏幕；深色、900 宽在后面
const sitePages = [
  ['#dashboard', '今日'], ['#inbox', '收件箱'], ['#ai-import', 'AI导入'], ['#orders', '订单'],
  ['#customers', '客户'], ['#products', '产品'], ['#purchases', '采购'], ['#suppliers', '供应商'],
  ['#production', '生产'], ['#production?view=production', '完工'], ['#warehouse', '库存'],
  ['#warehouse?arrivals=1', '到货'], ['#warehouse?deliveries=1&kind=finished', '送货'], ['#warehouse?flow=1', '流水'],
  ['#finance', '财务概览'], ['#finance-flow', '台账'], ['#finance-ar', '应收应付'], ['#finance-cash', '资金'],
  ['#finance-costs', '费用'], ['#finance-ledger', '凭证'], ['#finance-reports', '报表'], ['#finance-settings', '财务设置'],
  ['#ai-settings', '设置'], ['#trash', '归档'], ['#guide', '说明'],
];
for (const [hash, label] of sitePages) {
  await go(page, hash);
  await check(label);
}

// 顶栏一排（菜单、搜索框、加号、账号）一样高、上下对齐；加号图标在按钮正中（藏起来的“新建”两个字挤偏过它）
await go(page, '#dashboard');
const bar = await page.evaluate(() => {
  const box = (s) => document.querySelector('.topbar ' + s)?.getBoundingClientRect();
  const items = ['.mobile-menu', '.top-search', '.top-new > button', '.oi-account'].map(box);
  const plus = box('.top-new > button svg');
  const center = (r) => [r.left + r.width / 2, r.top + r.height / 2];
  return { rows: items.map((r) => (r ? [r.top, r.height] : null)), plus: plus && center(plus), button: items[2] && center(items[2]) };
});
if (bar.rows.some((r) => !r)) fail('顶栏少了菜单、搜索、加号或账号');
else if (bar.rows.some(([top, h]) => Math.abs(top - bar.rows[0][0]) > 1 || Math.abs(h - bar.rows[0][1]) > 1))
  fail('顶栏几样东西高矮不齐：' + JSON.stringify(bar.rows));
else if (Math.abs(bar.plus[0] - bar.button[0]) > 1 || Math.abs(bar.plus[1] - bar.button[1]) > 1)
  fail('顶栏加号不在按钮正中：图标中心 ' + bar.plus + '，按钮中心 ' + bar.button);
else console.log('顶栏对齐 ok');

// 底部导航和仓库切换
if ((await page.locator('.mobile-tab-ai svg.yl-duo[data-still]').count()) !== 1) fail('底部“助手”没有用小甬和小勒的小图标');
await page.getByRole('navigation', { name: '手机底部导航' }).getByRole('button', { name: '仓库' }).tap();
await page.waitForTimeout(500);
await page.getByRole('navigation', { name: '页面切换' }).getByRole('button', { name: '到货' }).tap();
await page.waitForTimeout(500);
if (!(await page.evaluate(() => location.hash)).includes('arrivals=1')) fail('仓库切换到货失败');
else console.log('底部导航和切换 ok');

// 抽屉菜单：能打开，点遮罩能关，选页面后自动关
await page.getByRole('button', { name: '切换导航' }).tap();
await page.waitForTimeout(300);
await shot('抽屉');
await page.locator('.sidebar').getByRole('button', { name: '收件箱' }).tap();
await page.waitForTimeout(500);
if (await page.locator('.mobile-backdrop').count()) fail('选页面后抽屉没关');
if (!(await page.evaluate(() => location.hash)).includes('inbox')) fail('抽屉导航失败');
await page.getByRole('button', { name: '切换导航' }).tap();
await page.waitForTimeout(300);
await page.locator('.mobile-backdrop').tap({ position: { x: 370, y: 400 } });
await page.waitForTimeout(300);
if (await page.locator('.mobile-backdrop').count()) fail('点遮罩抽屉没关');
else console.log('抽屉 ok');

// 从下面升起的小窗口：点背后的暗处等于点 ×；在窗口里按下、拖到暗处松手不关（电脑上点暗处不关，在后面 900 宽那段）
await go(page, '#dashboard');
await page.getByRole('button', { name: '确认订单', exact: true }).first().tap();
await dialog().waitFor();
const sheet = await dialog().boundingBox();
if (!sheet || sheet.y < 40) fail('确认订单窗口不是从下面升起的小窗口');
const dimY = sheet.y / 2;
await page.mouse.move(WIDTH / 2, sheet.y + 30);
await page.mouse.down();
await page.mouse.move(WIDTH / 2, dimY, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(300);
if (!(await dialog().count())) fail('在窗口里按下、拖到暗处松手，窗口被关了');
await page.touchscreen.tap(WIDTH / 2, dimY);
await page.waitForTimeout(400);
if (await dialog().count()) fail('点小窗口背后的暗处没关');
else console.log('小窗口点暗处关 ok');

// 筛选默认收起：订单页工具栏只有搜索、待处理 / 全部 / 已归档和“筛选”，客户、状态、日期在弹层里
await go(page, '#orders');
await page.waitForTimeout(500);
const status = page.locator('.filter-popover-panel select').first();
if (await status.isVisible().catch(() => false)) fail('筛选没有默认收起');
await page.getByRole('button', { name: '筛选', exact: true }).tap();
await page.waitForTimeout(300);
if (!(await status.isVisible().catch(() => false))) fail('点筛选后没有展开');
else console.log('筛选 ok');
await check('筛选展开');
await page.locator('.filter-popover-panel').getByRole('button', { name: '完成' }).tap();

// 订单卡片 → 详情 → 编辑
await page.locator('table.m-cards tr.record-row').first().tap();
await page.waitForTimeout(800);
await check('订单详情', '.detail-panel');
await page.getByRole('button', { name: '关闭详情' }).tap();
await page.waitForTimeout(300);

// 新建订单
await page.getByRole('button', { name: /新建订单/ }).first().tap();
await page.waitForTimeout(800);
await check('新建订单', '[role="dialog"][aria-modal="true"]');
await dialog().getByRole('button', { name: '取消', exact: true }).tap();
await page.waitForTimeout(400);

// 手机列表的选择模式（modules/core/web/select-mode.ts）：工具栏“选择”→ 卡片左边出勾选框，点卡片（连标题上的单号）是勾选、
// 不开详情，选择条在底部导航上面；“完成”退出并清掉勾选。订单走 BusinessRecords，完工记录走 DataTable 的 check，
// 财务台账是自己拼的勾选列：点卡片都靠“勾选框是行里某格的直接子元素”（modules/core/web/select-mode.ts 的 rowCheckbox）
const selectMode = async (label, { optional = false } = {}) => {
  await page.waitForTimeout(500);
  const toggle = page.getByRole('button', { name: '选择', exact: true, pressed: false });
  if (await page.locator('table.m-cards td.m-check > input').first().isVisible().catch(() => false))
    fail(label + '：没进选择模式就显示了勾选框');
  if (!(await toggle.count())) {
    if (optional) return console.log(label + '：没有能勾选的卡片，跳过选择模式');
    return fail(label + '：工具栏没有“选择”');
  }
  await toggle.tap();
  const cards = page.locator('[data-select-mode] table.m-cards tbody tr:has(> td.m-check > input)');
  if ((await cards.count()) < 2) return fail(label + '：选择模式里能勾的卡片不到两张');
  await cards.nth(0).locator('td.m-title').tap();
  await cards.nth(1).tap();
  await page.waitForTimeout(300);
  if (await page.locator('.detail-panel').isVisible().catch(() => false)) fail(label + '：选择模式里点卡片开了详情');
  const count = await page.locator('.selection-bar .selection-count').innerText().catch(() => '');
  const bar = await page.locator('.selection-bar').boundingBox(),
    tabbar = await page.locator('.mobile-tabbar').boundingBox();
  if (!/已选 2/.test(count)) fail(label + '：点两张卡片后选择条写的是“' + count + '”');
  else if (!bar || !tabbar || bar.y + bar.height > tabbar.y) fail(label + '：选择条压住了底部导航');
  else console.log(label + '选择模式 ok');
  await shot('选择模式-' + label);
  await page.getByRole('button', { name: '完成', exact: true, pressed: true }).tap();
  await page.waitForTimeout(300);
  if ((await page.locator('.selection-bar').count()) || (await page.locator('html[data-select-mode]').count()))
    fail(label + '：点“完成”后没退出选择模式或没清掉勾选');
};
await go(page, '#orders');
await selectMode('订单');
// 换页退出选择模式：客户列表有缓存，新页的行和订单的行同一次换掉，不能把选择模式带过去
await page.getByRole('button', { name: '选择', exact: true, pressed: false }).tap();
await page.locator('html[data-select-mode]').waitFor({ state: 'attached' });
await go(page, '#customers');
await page.waitForTimeout(500);
if (await page.locator('html[data-select-mode]').count()) fail('从订单的选择模式换到客户页，选择模式带过去了');
else if (!(await page.getByRole('button', { name: '选择', exact: true, pressed: false }).count()))
  fail('换到客户页后工具栏没有写“选择”的按钮');
else console.log('换页退出选择模式 ok');
await go(page, '#production?view=production');
await selectMode('完工记录');
await go(page, '#finance-flow?missing=1');
await selectMode('财务台账', { optional: true });

// 到货登记：手机最常用，真的走一遍选供应商和明细
await go(page, '#warehouse?arrivals=1');
// 没有采购单的到货（多送、样品）在页头“更多”里
await page.locator('main summary.more-menu-text').first().tap();
await page.waitForTimeout(300);
await page.getByRole('menuitem', { name: '登记没有采购单的到货' }).tap();
await page.waitForTimeout(800);
await check('到货表单', '[role="dialog"][aria-modal="true"]');
const supplier = dialog().getByLabel(/^供应商 */).first();
await supplier.tap();
await page.waitForTimeout(300);
const option = page.locator('[role="option"]', { hasText: '虚构' }).first();
if (await option.count()) {
  const chosen = (await option.locator('span').first().innerText()).trim();
  await option.tap();
  await page.waitForTimeout(400);
  const value = await supplier.inputValue();
  if (value !== chosen) fail('点选供应商没有生效：' + value);
  else console.log('选供应商 ok');
} else fail('到货表单的供应商选不了');
await check('到货已选供应商', '[role="dialog"][aria-modal="true"]');
// 到货编辑窗的主按钮：新登记是“登记到货”，从计划转过来是“保存修改”
const actions = dialog().getByRole('button', { name: /登记到货|保存修改/ });
if (!(await actions.isVisible())) fail('到货表单看不到保存按钮');
const box = await actions.boundingBox();
if (!box || box.y + box.height > 844) fail('保存按钮在屏幕外');
else console.log('保存按钮可见 ok');
await dialog().getByRole('button', { name: '取消', exact: true }).tap();
await page.waitForTimeout(400);

// 助手：底部导航进入，全屏，输入框可用，发消息，返回
await go(page, '#dashboard');
await page.getByRole('button', { name: '助手', exact: true }).tap();
await page.waitForTimeout(800);
const panel = page.locator('.ga-panel');
const rect = await panel.boundingBox();
if (!rect || rect.width < WIDTH - 1 || rect.x !== 0) fail('助手不是全屏：' + JSON.stringify(rect));
if (await page.locator('.ga-launcher').isVisible().catch(() => false)) fail('手机上还显示悬浮的小甬和小勒');
await check('助手', '.ga-panel');
const input = panel.locator('textarea').first();
await input.tap();
await input.fill('虚构测试消息');
const send = panel.getByRole('button', { name: /发送/ }).first();
if (await send.isEnabled().catch(() => false)) {
  await send.tap();
  await page.waitForTimeout(1500);
  console.log('助手发送 ok');
} else fail('助手发送按钮不可用');
await check('助手已发送', '.ga-panel');
// 面板头部的“返回”和“关闭”效果一样，只留了“关闭”
await panel.getByRole('button', { name: /关闭/ }).first().tap();
await page.waitForTimeout(400);
if (await panel.isVisible().catch(() => false)) fail('助手关闭后还开着');
else console.log('助手返回 ok');

// 新表格和附属品：到货、送货详情的明细表，产品和成品库存里挂在主产品下面的附属品，数据管理的编辑窗
const api = (path, method = 'GET', body) =>
  page.evaluate(
    async ({ path, method, body }) => {
      const state = await (await fetch('/api/auth/state')).json();
      const r = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-ERP-Auth-Token': state.csrf },
        body: body ? JSON.stringify(body) : undefined,
      });
      return r.json();
    },
    { path, method, body },
  );
const products = await api('/api/products');
const big = products.find((p) => p.name === '五金配件箱 大'),
  small = products.find((p) => p.name === '五金配件箱 小');
await api('/api/products/' + small.id, 'PUT', { ...small, parentProductId: big.id });
// 直接调接口改的，页面里的产品缓存不知道，重新打开页面（在界面上改会自己刷新）
await page.reload();
await page.locator('.shell').waitFor();
for (const [hash, label] of [
  ['#products', '产品附属品'],
  ['#warehouse?kind=finished', '成品附属品'],
]) {
  await go(page, hash);
  await page.waitForTimeout(600);
  const branch = page.locator('main .record-tree-branch').first();
  // 只数元素不够：样式丢了时元素还在、宽是 0，连接线照样看不见
  if (!(await branch.count()) || !((await branch.boundingBox())?.width > 0)) fail(label + '：手机上看不到附属品的连接线');
  await check(label);
}
const arrival = (await api('/api/flow?kind=arrival')).find((a) => a.status === 'confirmed');
await go(page, '#warehouse?arrivals=1&doc=' + arrival.id);
await page.waitForTimeout(800);
await check('到货详情', '.detail-panel');
const delivery = (await api('/api/flow?kind=delivery')).find((d) => d.status === 'confirmed');
await go(page, '#warehouse?kind=finished&deliveries=1&doc=' + delivery.id);
await page.waitForTimeout(800);
await check('送货详情', '.detail-panel');
await page.getByRole('button', { name: '关闭详情' }).tap();
await page.waitForTimeout(300);
await page.getByRole('button', { name: /^账号菜单/ }).tap();
await page.getByRole('menuitem', { name: '数据管理' }).tap();
await page.waitForTimeout(1000);
await check('数据管理', '[role="dialog"][aria-modal="true"]');
// 点一行就是编辑（点在单号那一格）
const editButton = dialog().locator('tbody tr.record-row td:nth-child(2)').first();
if (await editButton.count()) {
  await editButton.tap();
  await page.waitForTimeout(800);
  await check('数据管理编辑窗', '[role="dialog"][aria-modal="true"]');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
} else fail('数据管理里没有可编辑的记录');
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

// 深色模式
await page.emulateMedia({ colorScheme: 'dark' });
await page.reload();
await page.locator('.shell').waitFor();
await go(page, '#orders');
await check('深色订单');
await page.emulateMedia({ colorScheme: 'light' });
await page.reload();
await page.locator('.shell').waitFor();

// 深色：每页没有报错、页面底色确实变深；900 宽：整页不横向溢出、没有报错
const pageErrors = () => page.locator('main .form-message.tone-danger, main [role=alert]').allInnerTexts();
// 主题跟随系统只在打开页面时定一次（modules/core/web/theme.ts），换了系统深浅要重新载入
const scheme = async (colorScheme) => {
  await page.emulateMedia({ colorScheme });
  await page.reload();
  await page.locator('.shell').waitFor();
};
await scheme('dark');
for (const [hash, label] of sitePages) {
  await go(page, hash);
  const dark = await page.evaluate(() => {
    // 从主区域往外找第一层有底色的
    let bg = '';
    for (let el = document.querySelector('main'); el; el = el.parentElement)
      if (!/rgba\(0, 0, 0, 0\)|transparent/.test((bg = getComputedStyle(el).backgroundColor))) break;
    const [r, g, b] = bg.match(/\d+/g).map(Number);
    return (r + g + b) / 3 < 80;
  });
  const errors = await pageErrors();
  if (!dark) fail('深色 ' + label + ' 页面底色没变深');
  if (errors.length) fail('深色 ' + label + ' 页面报错：' + errors.join(' | ').slice(0, 120));
}
await scheme('light');
console.log('深色巡检 ' + sitePages.length + ' 页 ok');
await page.setViewportSize({ width: 900, height: 800 });
for (const [hash, label] of sitePages) {
  await go(page, hash);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const errors = await pageErrors();
  if (over > 0) fail('900 宽 ' + label + ' 横向溢出 ' + over + 'px');
  if (errors.length) fail('900 宽 ' + label + ' 页面报错：' + errors.join(' | ').slice(0, 120));
}
console.log('900 宽巡检 ' + sitePages.length + ' 页 ok');
// 电脑样式下居中的窗口点暗处不关，只能点 ×（用户定的）
await go(page, '#orders');
// 电脑上勾选框一直在，工具栏没有“选择”
await page.waitForTimeout(300);
if (await page.locator('.select-mode-toggle').count()) fail('900 宽订单页工具栏出了“选择”');
await page.getByRole('button', { name: /新建订单/ }).first().click();
await dialog().waitFor();
await page.mouse.click(10, 400);
await page.waitForTimeout(300);
if (!(await dialog().count())) fail('900 宽点暗处把窗口关了');
else console.log('900 宽点暗处不关 ok');
await dialog().getByRole('button', { name: '关闭窗口' }).click();
await page.setViewportSize({ width: WIDTH, height: 844 });

// 提示条浮在底部导航上面，不盖住导航
await go(page, '#orders');
await page.evaluate(() => window.dispatchEvent(new CustomEvent('erp-notice', { detail: '虚构提示：手机上不盖住底部导航。' })));
await page.locator('.toast').last().waitFor();
const toastBox = await page.locator('.toast').last().boundingBox(),
  tabbarBox = await page.locator('.mobile-tabbar').boundingBox();
if (!toastBox || !tabbarBox || toastBox.y + toastBox.height > tabbarBox.y)
  fail('手机上提示条盖住底部导航：提示条 ' + JSON.stringify(toastBox) + '，导航 ' + JSON.stringify(tabbarBox));
else console.log('提示条在底部导航上面 ok');

// 财务页签一排伸到屏幕两边、横向滑动；滑到头最后一项整个看得见（原来右边空出一截，最后一项像被切掉）
await go(page, '#finance-settings');
const finNav = await page.evaluate(() => {
  const track = document.querySelector('.fin-nav-track');
  if (!track?.lastElementChild) return null;
  track.scrollLeft = track.scrollWidth;
  const r = track.getBoundingClientRect(),
    last = track.lastElementChild.getBoundingClientRect();
  return { left: r.left, right: r.right, lastLeft: last.left, lastRight: last.right };
});
if (!finNav) fail('财务页没有页签');
else if (finNav.left > 1 || finNav.right < WIDTH - 1 || finNav.lastLeft < 0 || finNav.lastRight > WIDTH)
  fail('财务页签没伸到屏幕两边，或滑到头最后一项看不全：' + JSON.stringify(finNav));
else console.log('财务页签横向滑动 ok');

// 采购单详情的“采购明细”：变卡片后字段和分节标题从同一条左边起，格子不画各自的分隔线
const ordered = (await api('/api/purchases?scope=all')).find((p) => p.lines?.length && p.businessStatus === '已订货');
await go(page, '#purchases?record=' + ordered.id);
await page.locator('.detail-panel .pur-details table.m-cards td').first().waitFor();
const purLines = await page.evaluate(() => {
  const section = [...document.querySelectorAll('.detail-panel .pur-details .record-section')].find((s) =>
    s.querySelector('h3')?.textContent.startsWith('采购明细'),
  );
  if (!section) return null;
  const cells = [...section.querySelectorAll('table.m-cards td')].filter((td) => td.getBoundingClientRect().width > 0);
  return {
    title: section.querySelector('h3').getBoundingClientRect().left,
    starts: [...new Set(cells.map((td) => Math.round(td.getBoundingClientRect().left)))].sort((a, b) => a - b),
    lined: cells.filter((td) => parseFloat(getComputedStyle(td).borderTopWidth) > 0).length,
  };
});
if (!purLines) fail('采购单详情里没有“采购明细”');
else if (Math.abs(purLines.starts[0] - purLines.title) > 1 || purLines.lined)
  fail('手机采购明细错位：标题左边 ' + purLines.title + '，格子左边 ' + purLines.starts.join('/') + '，画了分隔线的格子 ' + purLines.lined);
else console.log('采购明细对齐 ok');
await shot('采购明细');

// 取消订单的确认窗：退出按钮写“不取消”，不和“取消订单”两个“取消”挨着
const cancellable = (await api('/api/orders')).find((o) => o.status === '待确认' && !o.archived);
await go(page, '#orders?order=' + cancellable.id);
await page.locator('.detail-panel summary.more-menu-text').first().tap();
await page.getByRole('menuitem', { name: '取消订单' }).tap();
await dialog().waitFor();
const cancelButtons = await dialog().locator('button:not([aria-label])').allInnerTexts();
if (!cancelButtons.includes('不取消') || cancelButtons.includes('取消'))
  fail('取消订单确认窗的按钮：' + cancelButtons.join('、'));
else console.log('取消订单确认窗写“不取消” ok');
await shot('取消订单确认窗');
await dialog().getByRole('button', { name: '不取消', exact: true }).tap();
await dialog().waitFor({ state: 'detached' });

// 财务来源详情的“单据明细”变卡片后不画悬停底色：手指点开详情后悬停留在点的位置，
// 最后一条的方角底色会从分节圆角下面露出一条边（指着明细那一行看它的底色）
await go(page, '#finance-flow?missing=1');
await page.locator('main tbody tr.record-row').first().tap();
const docLines = page.locator('.detail-panel .record-section', { hasText: '单据明细' });
await docLines.locator('table.m-cards tbody tr').last().hover();
const hoverBg = await docLines.locator('table.m-cards tbody tr').last().evaluate((tr) => getComputedStyle(tr).backgroundColor);
if (hoverBg !== 'rgba(0, 0, 0, 0)') fail('手机财务详情“单据明细”的行有悬停底色：' + hoverBg);
else console.log('财务详情单据明细不画悬停底色 ok');
await shot('财务详情单据明细');
await page.keyboard.press('Escape');

const real = [...new Set(consoleErrors)].filter((e) => !/status of (401|403|404|422|503)/.test(e));
if (real.length) fail('控制台报错 ' + real.join(' | ').slice(0, 300));
await context.close();
