// 生产任务页和登记完工窗（和 flow-production.mjs 同一组，接在 flow-overview.mjs 后面，用同一个实例）：1280 宽打开详情时任务列表收列、
// 不挂任务的完工、登记完工窗口的叫法和“还差”、“关联记录与修改历史”的叫法、生产页取消走普通业务接口（会真的取消一张任务，放在最后）。
// 全部虚构数据。
import { desktopFlow, fail, ok } from './lib.mjs';
const { context, page, consoleErrors, dialog, shot, open, api, step } = await desktopFlow('pp');

// 生产任务列表 1280 宽打开右侧详情：计划日期留着（先收实际完工、产品），表格不横向滚动。
// 生产任务页默认是排产板（没有表格），下面几步用 scope=all 打开列表
await step('生产任务列表收列', async () => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open('#production?scope=all');
  await page.locator('main tbody tr.record-row').first().click();
  await page.locator('.detail-panel').waitFor();
  await page.waitForTimeout(300);
  const heads = await page.locator('main table thead th').evaluateAll((ths) =>
    ths.filter((th) => getComputedStyle(th).display !== 'none').map((th) => th.textContent.trim()),
  );
  if (!heads.includes('计划日期')) fail('1280 宽打开详情时生产任务列表没有计划日期：' + heads.join(' | '));
  const scroll = await page.locator('main .unified-table-region').first().evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  if (scroll) fail('1280 宽打开详情时生产任务列表要横向滚动');
  else ok('1280 宽打开详情时生产任务列表显示：' + heads.filter(Boolean).join(' | '));
  await shot('生产任务列表-1280-详情');
  await page.setViewportSize({ width: 1440, height: 900 });
});

// 登记完工只有一个窗口：不挂任务的完工（打样、补做）也在这个窗口里加行登记；完工记录页没有“不挂任务单独登记”
await step('不挂任务的完工', async () => {
  await open('#production?view=production');
  if (await page.locator('.page-heading summary[aria-label="完工记录的其他操作"]').count())
    fail('完工记录页还有“更多 → 不挂任务单独登记”');
  await page.locator('.page-heading').getByRole('button', { name: '登记完工', exact: true }).click();
  await dialog().waitFor();
  await dialog().getByText('不挂任务的完工', { exact: true }).first().waitFor();
  await dialog().locator('section, .ed-section').filter({ hasText: '不挂任务的完工' }).getByRole('button', { name: '加一行' }).click();
  const product = dialog().getByRole('combobox', { name: '不挂任务第 1 行产品' });
  await product.click();
  await page.getByRole('option').nth(1).click();
  await dialog().getByLabel('不挂任务第 1 行合格').fill('7');
  const max = await dialog().getByLabel('实际完工日期').getAttribute('max');
  if (!max || !/^\d{4}-\d{2}-\d{2}$/.test(max)) fail('完工日期没有限制不能晚于今天：' + max);
  await shot('不挂任务的完工');
  ok('登记完工窗口里能加不挂任务的完工，完工日期最晚 ' + max);
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' }).catch(() => {});
});

// 登记完工窗口：领纸板的表叫“退料”；必填没填时，提示条列的是看得见的列名，不是“原料1”“领用张数1”；
// 任务的“还差”扣掉已登记、待核对入库的（任务视图带 pendingCompleted），预填的合格数就是“还差”
await step('登记完工窗口的叫法和还差', async () => {
  await open('#production?scope=all');
  const tasks = await api('/api/flow?kind=task');
  const waiting = tasks.filter((t) => t.status === 'confirmed' && Number(t.pendingCompleted || 0) > 0);
  await page.locator('.page-heading').getByRole('button', { name: '登记完工', exact: true }).click();
  await dialog().waitFor();
  const heads = await dialog().locator('thead th').allInnerTexts();
  if (!heads.some((h) => h.includes('退料'))) fail('登记完工窗口没有“退料（张）”列：' + heads.join(' | '));
  if (heads.some((h) => h.includes('退回'))) fail('登记完工窗口还写“退回”：' + heads.join(' | '));
  for (const t of waiting) {
    const row = dialog().locator('tr', { hasText: t.number });
    if (!(await row.count())) continue;
    const text = await row.innerText();
    if (!/待核对入库/.test(text)) fail(t.number + ' 有待入库的完工单，窗口里没说明：' + text);
    else ok(t.number + ' 的还差扣掉了待入库的：' + text.replace(/\s+/g, ' '));
  }
  // 勾一张任务、什么都不填就提交：提示条列出的名字
  const box = dialog().locator('input[aria-label^="选择完工任务"]').first();
  if (await box.count()) {
    await box.check();
    await dialog().getByRole('button', { name: '登记完工', exact: true }).click();
    await page.waitForTimeout(400);
    const note = (await dialog().locator('.missing-note').allInnerTexts()).join(' ');
    if (/原料\d|领用张数\d|退回张数\d/.test(note)) fail('必填提示露出内部标签：' + note);
    else ok('必填提示：' + (note || '（浏览器自带提示）'));
    await shot('登记完工-必填提示');
  }
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' }).catch(() => {});
});

// 详情“更多”：看关联和历史的那一项叫“关联记录与修改历史”，和打开的窗口标题同一个名字
await step('关联记录与修改历史的叫法', async () => {
  await open('#production?scope=all');
  await page.locator('main tbody tr.record-row').first().click();
  await page.locator('.detail-panel').waitFor();
  const more = page.locator('.detail-panel summary').filter({ hasText: '更多' }).first();
  if (!(await more.count())) return ok('详情没有“更多”（不是本机管理员模式），跳过');
  await more.click();
  const items = await page.locator('.detail-panel [role="menuitem"]').allInnerTexts();
  if (items.some((t) => t.trim() === '修改历史')) fail('“更多”里还叫“修改历史”：' + items.join(' | '));
  const entry = page.locator('.detail-panel').getByRole('menuitem', { name: '关联记录与修改历史' });
  if (!(await entry.count())) return ok('“更多”里没有关联记录与修改历史（不是本机管理员模式）：' + items.join(' | '));
  await entry.click();
  await dialog().waitFor();
  const title = await dialog().getAttribute('aria-label');
  if (title !== '关联记录与修改历史') fail('菜单叫“关联记录与修改历史”，窗口标题却是：' + title);
  else ok('菜单和窗口同名：' + title);
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' }).catch(() => {});
});

// 本机管理员在生产页取消、撤销：走单据自己的接口（/api/flow/:id/cancel、/reverse），不走数据管理（/api/management/execute），
// 提示说清办了什么。会真的取消一张没开工的任务（虚构数据），放在最后
await step('生产页取消走普通业务接口', async () => {
  const tasks = await api('/api/flow?kind=task');
  const target = tasks.find((t) => t.status === 'confirmed' && !t.archived && !t.hasProduction && !Number(t.completed || 0));
  if (!target) return fail('没有没开工的任务，这一步没测到');
  const hits = [];
  const listen = (req) => {
    if (req.method() === 'POST' && /\/api\/(flow\/\d+\/(cancel|reverse)|flow\/batch|management\/execute)/.test(req.url())) hits.push(new URL(req.url()).pathname);
  };
  page.on('request', listen);
  try {
    await open('#production?scope=all&doc=' + target.id);
    await page.locator('.detail-panel').waitFor();
    await page.locator('.detail-panel summary').filter({ hasText: '更多' }).first().click();
    await page.locator('.detail-panel').getByRole('menuitem', { name: '取消这张任务' }).click();
    await dialog().waitFor();
    await dialog().locator('textarea, input[type="text"]').first().fill('虚构复看：生产页取消');
    await dialog().getByRole('button', { name: /取消这张任务|确认/ }).last().click();
    await dialog().waitFor({ state: 'detached', timeout: 8000 });
    await page.waitForTimeout(300);
    const notice = (await page.locator('.toast, .success-banner, [role="status"]').allInnerTexts()).join(' | ');
    if (hits.some((p) => p.includes('/management/execute'))) fail('生产页取消还走数据管理接口：' + hits.join(', '));
    else if (!hits.some((p) => p.endsWith('/' + target.id + '/cancel'))) fail('生产页取消没走 /flow/:id/cancel：' + hits.join(', '));
    else ok('生产页取消走普通接口：' + hits.join(', '));
    if (!notice.includes('已取消 ' + target.number)) fail('取消后的提示没说清办了什么：' + notice);
    if (/操作已保存，历史和审计记录已保留/.test(notice)) fail('还在用笼统的提示：' + notice);
    const history = await api('/api/flow/' + target.id).catch(() => null);
    if (history && history.status !== 'cancelled') fail('任务没取消：' + history.status);
  } finally {
    page.off('request', listen);
  }
});

if (consoleErrors.length) fail('控制台报错：' + consoleErrors.join(' | ').slice(0, 300));
await context.close();
