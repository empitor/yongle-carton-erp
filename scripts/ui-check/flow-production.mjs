// 产品、库存和订单的日常操作：附属品挂在主产品下面、“筛选”弹层按客户筛、
// 订单明细的单位固定是“只”、订单编辑窗读失败后的“重试”、从订单和从产品“安排生产”。
// 同一组接着跑：今日和概览在 flow-overview.mjs，生产任务页和登记完工窗在 flow-production-page.mjs，完工批次在 flow-batches.mjs。
import { desktopFlow, fail, ok } from './lib.mjs';
const { context, page, consoleErrors, dialog, shot, open, api, step } = await desktopFlow('p');
// 列表里树形的名称列（产品 record-tree-cell、库存品 stock-tree-cell）：附属品前面带“├ / └”
const treeNames = () =>
  page.locator('main tbody tr :is(td.record-tree-cell, td.stock-tree-cell)').evaluateAll((cells) =>
    cells.map((c) => (c.querySelector('.record-tree-branch') ? (c.querySelector('.is-last') ? '└ ' : '├ ') : '') + c.textContent.trim()),
  );
const filterPanel = () => page.getByRole('dialog', { name: '筛选条件' });
const scrollPage = async () => {
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
  await page.waitForTimeout(100);
};

await step('附属品', async () => {
  await open('#products');
  await page.locator('tbody tr', { hasText: '五金配件箱 小' }).first().click();
  await page.locator('.detail-panel').getByRole('button', { name: '编辑', exact: true }).click();
  await dialog().waitFor();
  const combo = dialog().getByRole('combobox', { name: '附属于哪个产品' }).first();
  await combo.click();
  await combo.fill('五金配件箱 大');
  await page.getByRole('option', { name: /五金配件箱 大/ }).first().click();
  await dialog().getByRole('button', { name: '保存产品' }).click();
  await dialog().waitFor({ state: 'detached' });
  await page.waitForTimeout(600);
  const names = await treeNames();
  const big = names.indexOf('五金配件箱 大');
  if (big < 0 || !/^[├└] 五金配件箱 小/.test(names[big + 1] || ''))
    fail('产品列表里“五金配件箱 小”没有挂在“五金配件箱 大”下面：' + names.join(' | '));
  else ok('产品列表附属品挂在主产品下面');
  await shot('产品附属品');
  const product = (await api('/api/products')).find((p) => p.name === '五金配件箱 大');
  await open('#products?record=' + product.id);
  await page.locator('.detail-panel .record-family-list li').first().waitFor({ timeout: 5000 }).catch(() => {});
  const children = await page.locator('.detail-panel .record-family-list li').allInnerTexts();
  if (!children.some((t) => t.includes('五金配件箱 小'))) fail('“五金配件箱 大”详情里没有列出附属品：' + children.join(' | '));
  await open('#warehouse?kind=finished');
  const stock = await treeNames();
  const at = stock.findIndex((t) => t.startsWith('五金配件箱 大'));
  if (at < 0 || !/^[├└] 五金配件箱 小/.test(stock[at + 1] || '')) fail('成品库存里附属品没有挂在主产品下面：' + stock.join(' | '));
  else if (!stock[at].includes('虚构海曙五金制品厂')) fail('成品库存产品名后没有带出所属客户名：' + stock[at]);
  else ok('成品库存附属品挂在主产品下面并带出所属客户名');
});

await step('筛选', async () => {
  for (const [hash, label] of [
    ['#products', '筛选客户'],
    ['#warehouse?kind=finished', '筛选客户'],
  ]) {
    await open(hash);
    const before = await page.locator('main tbody tr').count();
    await page.locator('main .filter-popover-toggle').click();
    const select = page.getByRole('dialog', { name: '筛选条件' }).getByLabel(label);
    await select.selectOption({ label: '虚构明远食品有限公司' });
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    const after = await page.locator('main tbody tr').count();
    const toggle = (await page.locator('main .filter-popover-toggle').innerText()).trim();
    if (toggle !== '筛选 1') fail(hash + ' 选了客户后“筛选”按钮没显示条件数：' + toggle);
    if (!(after > 0 && after < before)) fail(hash + ' 按客户筛选后行数不对：' + before + ' → ' + after);
    else ok(hash + ' 按客户筛选 ' + before + ' → ' + after + ' 行');
    await page.locator('main .filter-popover-toggle').click();
    await page.getByRole('dialog', { name: '筛选条件' }).getByRole('button', { name: '清除筛选' }).click();
    await page.waitForTimeout(600);
    if ((await page.locator('main tbody tr').count()) !== before) fail(hash + ' 清除筛选后没有回到原来的行数');
    await page.locator('main .filter-popover-toggle').click();
    await filterPanel().waitFor();
    // 焦点在弹层里的控件上时（手机上键盘弹出会顶得页面滚动）滚动不收起；焦点移出后滚动才收起
    await filterPanel().getByLabel(label).focus();
    await scrollPage();
    if (!(await filterPanel().count())) fail(hash + ' 焦点还在弹层里，页面滚动一下就把筛选弹层收起了');
    await page.locator('main .filter-popover-toggle').focus();
    await scrollPage();
    if (await filterPanel().count()) fail(hash + ' 滚动列表或页面后筛选弹层没有自动收起');
  }
});

// 种子里最后一张已确认、还没排产的订单
const pending = (await api('/api/orders'))
  .filter((o) => o.status === '已确认')
  .sort((a, b) => a.orderDate.localeCompare(b.orderDate) || a.id - b.id)
  .at(-1);
const openOrder = async () => {
  await open('#orders?scope=all');
  await page.locator('tbody tr', { hasText: pending.number }).first().click();
  await page.locator('.detail-panel [role="table"][aria-label="订单明细"]').waitFor();
};

await step('订单编辑窗明细', async () => {
  await openOrder();
  await page.locator('.detail-panel').getByRole('button', { name: '编辑', exact: true }).first().click();
  await dialog().waitFor();
  const title = await dialog().getByText('订单明细', { exact: true }).count();
  const fixed = await dialog().locator('.unit-fixed').allInnerTexts();
  if (!title) fail('订单编辑窗里明细区的名字不是“订单明细”');
  if (!fixed.length || fixed.some((u) => u.trim() !== '只')) fail('订单编辑窗的单位应固定为“只”：' + JSON.stringify(fixed));
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' }).catch(() => {});
});

// 编辑已有订单时先读“只在这张订单里的产品”（换客户要用）；第一次故意回 500，点“重试”后按钮马上变成不可点的
// “正在重试…”（人看得出点上了），第二次读到以后红字和按钮都消失（modules/sales/web/order-customer-change.ts 的 soleRetryButton）
await step('订单编辑窗读失败后重试', async () => {
  const errorsBefore = consoleErrors.length;
  let calls = 0,
    release;
  const held = new Promise((r) => (release = r));
  await page.route('**/api/orders/*/sole-products', async (route) => {
    if (++calls === 1)
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: '虚构：服务器出错' }) });
    await held;
    await route.continue();
  });
  try {
    await openOrder();
    await page.locator('.detail-panel').getByRole('button', { name: '编辑', exact: true }).first().click();
    await dialog().waitFor();
    const retry = dialog().locator('.form-message', { hasText: '没读到这张订单里哪些产品' }).getByRole('button');
    await retry.waitFor({ timeout: 8000 });
    if ((await retry.innerText()).trim() !== '重试' || (await retry.isDisabled())) fail('读失败后按钮不是可点的“重试”');
    await retry.click();
    await page.waitForTimeout(300);
    const label = (await retry.innerText()).trim(),
      disabled = await retry.isDisabled();
    await shot('订单编辑窗正在重试');
    release();
    await retry.waitFor({ state: 'detached', timeout: 8000 });
    if (label !== '正在重试…' || !disabled) fail('点了“重试”、还没读完时按钮应是不可点的“正在重试…”，实际：' + label + (disabled ? '（不可点）' : '（可点）'));
    else if (calls !== 2) fail('点“重试”应再读一次，实际读了 ' + calls + ' 次');
    else ok('订单编辑窗读失败：点“重试”后显示“正在重试…”不可点，读到后红字消失');
  } finally {
    release();
    await page.unroute('**/api/orders/*/sole-products');
    // 故意回的 500 不算控制台报错
    consoleErrors.splice(errorsBefore, consoleErrors.length - errorsBefore, ...consoleErrors.slice(errorsBefore).filter((e) => !/status of 500/.test(e)));
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'detached' }).catch(() => {});
  }
});

const arrange = async (where, quantities = {}) => {
  await dialog().waitFor();
  for (const [name, quantity] of Object.entries(quantities))
    await dialog().getByLabel(name + ' 本次生产数量').fill(quantity);
  const submit = dialog().getByRole('button', { name: /^安排生产（\d+ 张）$/ });
  await submit.waitFor();
  if (await dialog().getByText(/没有单位|单位待确认/).count()) fail(where + '安排生产窗口里还在提单位：' + (await dialog().innerText()).slice(0, 200));
  await page.waitForTimeout(300);
  await shot(where + '安排生产');
  await submit.click();
  await dialog().waitFor({ state: 'detached' });
  const toast = (await page.locator('.toast').allInnerTexts()).join(' | ');
  if (!/生产任务|安排/.test(toast)) fail(where + '安排生产后页面没提示结果：' + toast);
  else ok(where + '安排生产：' + toast);
};

await step('订单安排生产', async () => {
  await openOrder();
  const panel = page.locator('.detail-panel');
  const direct = panel.getByRole('button', { name: '安排生产', exact: true });
  if (await direct.count()) await direct.first().click();
  else {
    await panel.locator('summary', { hasText: '更多' }).first().click();
    await panel.locator('details[open] button', { hasText: '安排生产' }).first().click();
  }
  await arrange('订单');
});

await step('产品安排生产', async () => {
  await open('#products');
  await page.getByRole('checkbox', { name: '选择 水壶外箱' }).check();
  await page.getByRole('checkbox', { name: '选择 吹风机彩箱' }).check();
  const bar = page.getByRole('region', { name: '已选记录的操作' });
  await bar.getByRole('button', { name: '安排生产（2 种）' }).click();
  await arrange('产品', { 水壶外箱: '300', 吹风机彩箱: '500' });
});

if (consoleErrors.length) fail('控制台报错：' + consoleErrors.join(' | ').slice(0, 300));
await context.close();
