// 送货（和 flow-operations.mjs 同一组，接在它后面，用同一个实例）：导出窗预览待送货的送货单印今天的出库日期、
// 从订单安排送货只预填还没排进待送货单的部分、助手提出删除待送货单并在卡片上确认。全部虚构数据。
import { BASE, checkConsole, desktopFlow, fail, ok, openAssistant, reviewButtonsFit } from './lib.mjs';
const { context, page, consoleErrors, dialog, shot, open, api, step } = await desktopFlow('os');
const panel = () => page.locator('.detail-panel');

// 导出窗里预览待送货的送货单：印的是“导出并出库”后的样子，送货日期是今天，不是当初安排的日子
await step('送货单预览出库日期', async () => {
  const pending = (await api('/api/flow?kind=delivery')).find((d) => d.status === 'draft');
  const today = await page.evaluate(() => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10));
  await open('#warehouse?kind=finished&deliveries=1&doc=' + pending.id, '.detail-panel');
  await panel().getByRole('button', { name: '导出送货单', exact: true }).click();
  await dialog().waitFor();
  await dialog().getByRole('button', { name: '预览送货单' }).click();
  await page.waitForTimeout(1200);
  const text = await dialog().innerText();
  await shot('送货单预览');
  // 预览在导出窗里原地换成纸面，不再叠一个窗口；“返回导出”回到导出
  if ((await page.locator('[role="dialog"][aria-modal="true"]').count()) !== 1) fail('送货单预览又叠了一个窗口');
  else if (!(await dialog().getByRole('button', { name: '返回导出' }).isVisible())) fail('送货单预览里没有“返回导出”');
  else ok('送货单预览在导出窗里原地显示');
  if (!text.includes('送货日期') || !text.includes(today) || text.includes('计划送货日期'))
    fail('送货单预览没印今天的送货日期：' + (text.match(/(计划)?送货日期.{0,20}/) || [''])[0]);
  else ok('送货单预览印的是今天 ' + today + ' 的送货日期（安排的是 ' + pending.plannedDate + '）');
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
});

// 订单已有一部分排进待送货单，再从订单安排送货：预填的只剩没排的部分，不再按订单剩余全量预填
await step('安排送货扣掉待送货单', async () => {
  const [drafts, orders, items] = await Promise.all([
    api('/api/flow?kind=delivery&status=draft'),
    api('/api/orders'),
    api('/api/warehouse/items'),
  ]);
  const pending = new Map();
  for (const d of drafts) for (const l of d.lines) pending.set(l.orderLineId, (pending.get(l.orderLineId) || 0) + Number(l.quantity) * 1000);
  const units = (q) => Math.round(Number(q) * 1000);
  const target = orders
    .filter((o) => o.lines.length === 1 && ['已确认', '生产中', '待发货'].includes(o.status))
    .map((o) => {
      const line = o.lines[0];
      const stock = items.find((i) => i.kind === 'finished' && !i.archived && i.productId === line.productId && i.unit === line.unit);
      return { o, line, stock, left: units(line.remainingQuantity) -(pending.get(line.id) || 0) };
    })
    .find((c) => pending.get(c.line.id) && c.left > 0 && c.stock && c.stock.availableUnits > 0);
  if (!target) return fail('种子数据里没有部分排进待送货单、又有可用库存的订单，这一步没测到');
  const expected = Math.min(target.left, target.stock.availableUnits);
  await page.goto(BASE + '#warehouse?kind=finished&deliveries=1&createDelivery=1&order=' + target.o.id);
  await dialog().waitFor();
  const input = dialog().locator('input[aria-label*="本次送货数量"]').first();
  await input.waitFor();
  const got = units(await input.inputValue());
  await shot('安排送货扣待送货');
  if (got !== expected)
    fail('订单 ' + target.o.number + ' 预填 ' + got / 1000 + '，应为 ' + expected / 1000 + '（剩余减去待送货单已排的 ' + pending.get(target.line.id) / 1000 + '）');
  else ok('订单 ' + target.o.number + ' 已排 ' + pending.get(target.line.id) / 1000 + '，安排送货只预填剩下的 ' + got / 1000);
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
});

await step('助手删待送货单', async () => {
  const pending = (await api('/api/flow?kind=delivery')).find((d) => d.status === 'draft');
  if (!pending) throw new Error('种子里没有待送货的送货单');
  // 让模型替身下一次回复：提出删除这张送货单
  await page.evaluate(
    async (id) =>
      fetch('/__ui-check/replies', {
        method: 'POST',
        body: JSON.stringify([{ message: '', toolCalls: [{ name: 'records.delete', args: { module: 'deliveries', id } }] }]),
      }),
    pending.id,
  );
  await open('#dashboard', 'main');
  const box = await openAssistant(page);
  await box.fill('把送货单 ' + pending.number + ' 删掉');
  await page.locator('[data-global-assistant]').getByRole('button', { name: '发送' }).click();
  // 聊天里先是方案卡片，点“查看修改内容并确认”展开，才有删除按钮（和页面删除窗口同一句：“删除送货单”，连带删单据时写明几张）
  await page.locator('[data-global-assistant]').getByRole('button', { name: '查看修改内容并确认' }).click({ timeout: 15000 });
  const confirm = page.locator('[data-global-assistant] .ga-review-actions').getByRole('button', { name: '确认删除' });
  await confirm.waitFor({ timeout: 8000 });
  await reviewButtonsFit(page);
  const card = await page.locator('[data-global-assistant]').innerText();
  if (!/不会自动执行/.test(card)) fail('删除卡片没写明要人确认');
  if (!/会删除/.test(card) || /correctionOf|plannedDate|未填写/.test(card)) fail('删除卡片应列出会删的记录，不按字段对比：' + card.slice(0, 200));
  if (await page.locator('[data-global-assistant] input[type=password]').count()) fail('本机最高管理员删还没核对的单据不该要密码');
  await shot('助手删除卡片');
  const still = await api('/api/flow?kind=delivery');
  if (!still.some((d) => d.id === pending.id)) fail('没点确认就删了');
  await confirm.click();
  await page.waitForTimeout(1500);
  const left = await api('/api/flow?kind=delivery');
  if (left.some((d) => d.id === pending.id)) fail('点了删除，送货单还在');
  else ok('助手删除待送货单 ' + pending.number + '：卡片上点确认后删掉');
  await page.keyboard.press('Escape');
});

checkConsole(consoleErrors, /status of (403|502)/);
await context.close();
