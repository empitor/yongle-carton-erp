// 以前只打开过窗口、没真正提交过的操作，这里点到底：保存新订单、登记完工并确认入库、更正到货、删替代单的影响清单、采购退货再撤销。
// 同一组接着跑：送货单和助手删待送货单在 flow-shipping.mjs，网关出错、只读账号、底栏菜单、平板、到货详情逐行流水在 flow-display.mjs，
// 模拟从域名访问的那段在 flow-remote.mjs。全部虚构数据。
import { BASE, checkConsole, desktopFlow, fail, notice, ok } from './lib.mjs';
const { context, page, consoleErrors, dialog, shot, open, api, step } = await desktopFlow('o');
/** 这次操作的页面提示（上一步留下的不算） */
const toast = (pattern) => notice(page, pattern);
const pick = async (label, text) => {
  const input = page.getByRole('combobox', { name: label }).first();
  await input.click();
  await input.fill(text);
  await page.getByRole('option', { name: new RegExp(text) }).first().click();
};
const panel = () => page.locator('.detail-panel');
/** 详情里的操作：直接的按钮，或者“更多”里的 */
const action = async (name) => {
  const direct = panel().getByRole('button', { name, exact: true });
  if (await direct.count()) return direct.first().click();
  await panel().locator('summary', { hasText: '更多' }).first().click();
  await panel().locator('details[open]').getByRole('menuitem', { name, exact: true }).or(panel().locator('details[open] button', { hasText: name })).first().click();
};

await step('保存新订单', async () => {
  await open('#orders?scope=all');
  const before = (await api('/api/orders')).length;
  await page.getByRole('button', { name: '新建订单' }).first().click();
  await dialog().waitFor();
  await pick('订单客户', '虚构余姚塑料');
  // 交货日期不再默认今天（不猜日期），要自己填；填一周后
  const due = new Date();
  due.setDate(due.getDate() + 7);
  const dueText = due.getFullYear() + '-' + String(due.getMonth() + 1).padStart(2, '0') + '-' + String(due.getDate()).padStart(2, '0');
  await dialog().getByLabel(/^交货日期/).fill(dueText);
  await pick('第 1 行产品', '水壶外箱');
  await dialog().getByLabel('第 1 行数量', { exact: true }).fill('321');
  await dialog().getByLabel('第 1 行单价', { exact: true }).fill('2.35');
  await dialog().locator('summary', { hasText: '更多信息' }).click();
  await dialog().getByRole('spinbutton', { name: /^税率/ }).fill('0');
  await shot('新订单');
  await dialog().getByRole('button', { name: '保存并确认' }).click();
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
  const after = await api('/api/orders');
  const saved = after.find((o) => o.lines?.some((l) => l.quantity === 321));
  if (after.length !== before + 1 || !saved) fail('新订单没有保存上');
  else if (saved.taxRate !== 0) fail('填写的 0% 税率没有保存');
  else if (saved.status !== '已确认' || saved.lines[0].unit !== '只' || saved.totalCents !== 75435)
    fail('新订单的状态、单位或金额不对：' + JSON.stringify({ status: saved.status, unit: saved.lines[0].unit, total: saved.totalCents }));
  else ok('新订单 ' + saved.number + ' 已保存：' + (await toast(/订单/)));
});

const openTasks = async () =>
  (await api('/api/flow?kind=task')).filter((t) => t.status === 'confirmed' && !t.hasProduction);
const balanceOf = async (productId) =>
  (await api('/api/warehouse/items?kind=finished'))
    .filter((i) => i.productId === productId)
    .reduce((n, i) => n + Number(i.balanceUnits || 0), 0);
/** 打开一张还没开工的生产任务，填好登记完工窗口（良品按预填、领一种纸板） */
const fillCompletion = async (task) => {
  await open('#production?doc=' + task.id, '.detail-panel');
  await panel().getByRole('button', { name: '登记完工', exact: true }).first().click();
  await dialog().waitFor();
  await dialog().getByLabel('机台操作').fill('虚构机长');
  await pick('第 1 种纸板', 'BC五层纸板');
  await dialog().getByLabel('第 1 种纸板领用（张）', { exact: true }).fill('120');
};

await step('登记完工直接入库', async () => {
  const [task] = await openTasks();
  const before = await balanceOf(task.productId);
  await fillCompletion(task);
  await shot('登记完工');
  await dialog().getByRole('button', { name: '登记完工', exact: true }).click();
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
  const said = await toast(/登记完工/);
  await shot('登记完工之后');
  const after = await balanceOf(task.productId);
  if (after - before !== Number(task.quantity) * 1000) fail('登记完工后成品库存没加上：' + before + ' → ' + after);
  else ok('登记完工入库 ' + task.quantity + ' 只：' + said);
});

await step('先登记再核对入库', async () => {
  const [task] = await openTasks();
  const before = await balanceOf(task.productId);
  await fillCompletion(task);
  await dialog().getByLabel(task.number + '实际良品').fill('300');
  await dialog().locator('summary', { hasText: '更多' }).click();
  await shot('先登记稍后核对入库');
  await dialog().getByRole('menuitem', { name: '先登记，稍后核对入库' }).click();
  // 就在这个窗口里登记成待入库：窗口关闭、页面提示，不再换一个单张登记窗；核对入库时才加库存
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
  const said = await toast(/完工/);
  if (!/已登记 1 张完工.*待核对入库/.test(said)) fail('先登记的提示不对：' + said);
  const record = (await api('/api/flow?kind=production')).find((p) => p.taskId === task.id && p.status === 'draft');
  if (!record) throw new Error('没生成待入库的完工记录');
  if (Number(record.goodQuantity) !== 300) fail('待入库完工单的合格数量不对：' + record.goodQuantity);
  if ((await balanceOf(task.productId)) !== before) fail('还没核对就动了库存');
  await open('#production?view=production&doc=' + record.id, '.detail-panel');
  await panel().getByRole('button', { name: '核对入库', exact: true }).click();
  await dialog().waitFor();
  await shot('核对入库');
  await dialog().getByRole('button', { name: '确认入库', exact: true }).click();
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
  const after = await balanceOf(task.productId);
  if (after - before !== Number(record.goodQuantity) * 1000) fail('确认入库后成品库存不对：' + before + ' → ' + after);
  else ok('核对后确认入库：' + (await toast(/入库/)));
});

const arrivals = async () => await api('/api/flow?kind=arrival');
const openArrival = (id) => open('#warehouse?arrivals=1&doc=' + id, '.detail-panel');

await step('更正到货', async () => {
  const target = (await arrivals()).find((a) => a.status === 'confirmed' && !a.replacedBy);
  await openArrival(target.id);
  await action('更正到货单');
  await dialog().waitFor();
  const quantity = dialog().locator('input[aria-label$="正确数量"]').first();
  const was = Number(await quantity.inputValue());
  await quantity.fill(String(was - 50));
  await dialog().getByLabel('更正原因').fill('虚构点错数量');
  const submit = dialog().getByRole('button', { name: '提交更正' });
  await submit.waitFor();
  for (let i = 0; i < 50 && (await submit.isDisabled()); i++) await page.waitForTimeout(100);
  await shot('更正到货');
  await submit.click();
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
  const after = await api('/api/flow/' + target.id);
  if (!after.replacedBy) fail('提交更正后原到货单没有被替代');
  else ok('到货 ' + target.number + ' 已更正：' + (await toast(/更正/)));
});

await step('删替代单的影响清单', async () => {
  // 上一步更正出来的替代单：删它时原到货单留着，只解除“替代它的单据”这层关系（单据表上的外键列）
  const replacement = (await arrivals()).find((a) => a.status === 'confirmed' && a.correctionOf);
  if (!replacement) return fail('没有找到更正出来的替代单');
  await openArrival(replacement.id);
  await action('删除');
  await dialog().waitFor();
  await dialog().getByText(/只解除关联/).first().waitFor({ timeout: 8000 });
  const text = await dialog().innerText();
  if (!/替代它的单据/.test(text) || /replaced_by|单据内关联/.test(text))
    fail('删替代单的影响清单应把原到货单列成解除“替代它的单据”：' + text.replace(/\s+/g, ' ').slice(0, 300));
  else ok('删替代单的影响清单：原到货单解除“替代它的单据”');
  await page.waitForTimeout(400); // 等窗口的出现动画放完再截图
  await shot('删替代单影响清单');
  // 只看影响清单，不真删：后面的步骤还要用这些到货单
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
});

await step('采购退货再撤销', async () => {
  const target = (await arrivals()).find((a) => a.status === 'confirmed' && !a.replacedBy);
  await openArrival(target.id);
  await action('采购退货');
  await dialog().waitFor();
  await dialog().locator('input[aria-label^="本次退货数量"]').first().fill('10');
  await dialog().getByPlaceholder('例如：受潮、尺寸不对').fill('虚构受潮');
  await dialog().getByRole('button', { name: '确认退货' }).click();
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
  await toast(/退货/);
  // 从采购单详情点开这张到货单（窗口）：退货照样列出来、不能撤销（撤销到到货页办），到货记录和到货页一样有
  await page.goto(BASE + '#purchases?record=' + target.lines[0].purchaseId);
  await page.locator('.rb-docs button', { hasText: target.number }).first().click();
  await dialog().locator('.flow-returns').waitFor({ timeout: 8000 });
  const popupUndo = await dialog().getByRole('button', { name: '撤销退货' }).count();
  const popupHistory = await dialog().getByRole('heading', { name: '到货记录' }).count();
  // 到货记录展开后也只看：不能在窗口上再开“更正到货单”
  if (popupHistory) await dialog().getByRole('button', { name: /^展开 \d+ 批$/ }).click();
  await dialog().locator('.receipt-history').waitFor({ timeout: 5000 }).catch(() => fail('窗口里的到货记录点“展开”没列出来'));
  const popupCorrect = await dialog().getByRole('button', { name: '更正到货单' }).count();
  await shot('窗口里的到货单退货');
  const problems = [popupUndo && '退货能撤销', !popupHistory && '没有到货记录', popupCorrect && '到货记录能更正到货单'].filter(Boolean);
  if (problems.length) fail('从采购单点开的到货单窗口：' + problems.join('、'));
  else ok('从采购单点开的到货单窗口：列出退货和到货记录，不能撤销退货、不能更正到货单');
  await page.keyboard.press('Escape');
  await openArrival(target.id);
  const undo = panel().getByRole('button', { name: '撤销退货' });
  await undo.first().waitFor({ timeout: 5000 });
  await undo.first().click();
  await dialog().waitFor();
  await dialog().getByLabel('撤销原因').fill('虚构退错了');
  await shot('撤销退货');
  await dialog().getByRole('button', { name: '撤销退货' }).click();
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
  await page.waitForTimeout(600);
  const section = await panel().locator('.flow-returns').innerText();
  if (!/已撤销/.test(section)) fail('撤销退货后退货记录没显示已撤销：' + section.slice(0, 120));
  else ok('采购退货后撤销：' + (await toast(/撤销/)));
});

checkConsole(consoleErrors, /status of (403|502)/);
await context.close();
