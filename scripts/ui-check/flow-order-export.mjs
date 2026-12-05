// 订货单要求重新导出、导出过期、聊天里导出的自动下载（和 operations 同一组，排在最后，用同一个实例）。全部虚构数据：
// 一、导出窗开着时采购单在别处被改了：导出被拒，说“已更新，请重新读取后导出”，不下载、采购单还是待订货；关掉重开再导出就成。
// 二、已订货的和还没订货的勾在一起导出：窗口说已订货的只能按原来那份订货单重新导出，导出按钮不能点。
// 三、已订货的再导出：窗口标题是订货单号、按钮“重新导出订货单”，下载到文件，提示“2 张采购单的订货单已重新导出。”，状态和订货单号不变。
// 四、助手导出（不改状态）：页面自己下载、交付；消息下面留文件卡片，文件过期（下载回 410）时卡片照原话说，不说交付成功。
//     预览实例没有让文件过期的入口，410 由浏览器拦下下载请求模拟（服务端清文件和回 410 由 modules/documents/tests 守）。
// 五、助手导出订货单并标已订货：出确认卡片，没确认前采购单不变；点确认后页面自己下载，存好后采购单变待到货。
import { BASE, businessDay, call, checkConsole, desktopFlow, fail, notice, ok, openAssistant } from './lib.mjs';
const { context, page, consoleErrors, dialog, shot, api, step } = await desktopFlow('oe');
const purchase = async (id) => (await api('/api/purchases')).find((p) => p.id === id);
const batchOf = (id) => call(page, 'GET', '/order-batches/by-purchase/' + id);
const bulkExport = () => page.getByRole('region', { name: '已选记录的操作' }).getByRole('button', { name: /导出订货单/ });
/** 在采购单列表勾上这几张，点“导出订货单”，等窗口读完 */
async function openSheet(rows) {
  // 上一回勾的还留着：先离开列表页再回来，从没勾选开始
  await page.goto(BASE + '#dashboard');
  await page.locator('main').waitFor();
  await page.goto(BASE + '#purchases');
  for (const p of rows) await page.getByRole('checkbox', { name: '选择 ' + p.number }).check();
  await bulkExport().click();
  // 读到了（副标题写着采购单号）或读不出（说原因）才算打开好
  await dialog().getByText(new RegExp(rows[0].number + '|只能按原来')).first().waitFor({ timeout: 8000 });
}
const closeSheet = async () => {
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await dialog().waitFor({ state: 'detached', timeout: 3000 });
};

// 造三张同一家供应商的待订货采购单（照现有一张采购单的明细），前面几个流程动过的数据不影响这里
const template = (await api('/api/purchases')).find((p) => !p.archived && p.lines[0]?.stockItemId);
if (!template) throw new Error('种子里没有带库存品的采购单');
const line = (({ name, unit, specification, length, width, height, dimensionUnit, material, flute, priceBasis, unitPrice, stockItemId }) =>
  ({ name, unit, specification, length, width, height, dimensionUnit, material, flute, priceBasis, unitPrice, stockItemId, notes: '', quantity: '300' }))(template.lines[0]);
const body = (n) => ({ supplierId: template.supplierId, orderDate: businessDay(), expectedDate: null, status: '待订货', notes: '虚构：导出流程 ' + n, lines: [line] });
const made = [];
for (const n of [1, 2, 3]) {
  const p = await call(page, 'POST', '/purchases', body(n));
  if (p.error) throw new Error('造采购单没成：' + p.error);
  made.push(p);
}
const [first, second, third] = made;

await step('导出时采购单被改过', async () => {
  await openSheet([first, second]);
  // 窗口开着，别处把第一张改了（备注），版本变了
  const fresh = await purchase(first.id);
  const changed = await call(page, 'PUT', '/purchases/' + first.id, {
    ...body(1),
    notes: '虚构：导出窗开着时别处改过',
    lines: fresh.lines.map((l) => ({ ...line, id: l.id })),
    version: fresh.version,
  });
  if (changed.error) throw new Error('改采购单没成：' + changed.error);
  let downloaded = false;
  page.once('download', () => (downloaded = true));
  await dialog().getByRole('button', { name: '导出订货单', exact: true }).click();
  await dialog().getByText(/已更新，请重新读取后导出/).waitFor({ timeout: 8000 });
  await shot('导出时单据已更新');
  const after = await purchase(first.id);
  if (downloaded) fail('采购单被改过还下载了订货单');
  else if (after.businessStatus !== '待订货') fail('导出被拒，采购单却变成了：' + after.businessStatus);
  else ok('导出窗开着时采购单被改：导出被拒、说要重新读取，不下载、还是待订货');
  await closeSheet();
  // 关掉重开（读到新版本）再导出：两张合成一份，都变待到货
  await openSheet([first, second]);
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    dialog().getByRole('button', { name: '导出订货单', exact: true }).click(),
  ]);
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
  const states = [(await purchase(first.id)).businessStatus, (await purchase(second.id)).businessStatus];
  if (states.some((s) => s !== '已订货')) fail('重开后导出，采购单没都变成待到货：' + states.join('、'));
  else ok('重开窗口再导出：下载 ' + file.suggestedFilename() + '，两张都变待到货');
});

await step('已订货的和没订货的不能合在一起', async () => {
  await openSheet([first, third]);
  const text = await dialog().innerText();
  await shot('已订货混选');
  const exportButton = dialog().getByRole('button', { name: /导出订货单/ });
  if (!/已订货的只能按原来那份订货单重新导出/.test(text)) fail('已订货和待订货混选，窗口没说要按原来那份重新导出：' + text.slice(0, 200));
  else if ((await exportButton.count()) && (await exportButton.first().isEnabled())) fail('混选读不出订货单，导出按钮却还能点');
  else ok('已订货和待订货混选：窗口说已订货的只能按原来那份订货单重新导出');
  await closeSheet();
});

await step('已订货的整份重新导出', async () => {
  const before = await batchOf(first.id);
  if (before.error || !before.number) throw new Error('第一张没有订货单：' + JSON.stringify(before));
  await openSheet([first]);
  // 读到订货单以后按钮才换字
  const again = dialog().getByRole('button', { name: '重新导出订货单', exact: true });
  await again.waitFor({ timeout: 8000 }).catch(() => {});
  if (!(await again.count())) throw new Error('已订货的导出窗没有“重新导出订货单”');
  const title = await dialog().locator('h2, [role="heading"]').first().innerText();
  if (!title.includes(before.number)) fail('已订货的导出窗标题没写订货单号 ' + before.number + '：' + title);
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), again.click()]);
  await dialog().waitFor({ state: 'detached', timeout: 8000 });
  const said = await notice(page, /订货单已重新导出/);
  const after = await batchOf(first.id);
  const states = [(await purchase(first.id)).businessStatus, (await purchase(second.id)).businessStatus];
  if (!said.includes('2 张采购单的订货单已重新导出。')) fail('两张合一份重新导出后的提示不对：' + said);
  if (after.id !== before.id || after.number !== before.number) fail('重新导出换了订货单：' + before.number + ' → ' + after.number);
  else if (states.some((s) => s !== '已订货')) fail('重新导出改了采购单状态：' + states.join('、'));
  else ok('已订货的重新导出：下载 ' + file.suggestedFilename() + '，订货单 ' + after.number + ' 和两张采购单都没变');
});

/** 往模型替身里排好下一次回复：调 documents.export；再在助手里发一句话 */
async function askExport(box, args, text) {
  await page.evaluate(
    async (a) => fetch('/__ui-check/replies', { method: 'POST', body: JSON.stringify([{ message: '', toolCalls: [{ name: 'documents.export', args: a }] }]) }),
    { requestId: crypto.randomUUID(), ...args },
  );
  await box.fill(text);
  await page.locator('[data-global-assistant]').getByRole('button', { name: '发送' }).click();
}

await step('助手导出自动下载和文件过期', async () => {
  await page.goto(BASE + '#dashboard');
  const box = await openAssistant(page);
  const target = await purchase(third.id);
  const [request, file] = await Promise.all([
    page.waitForRequest(/\/api\/documents\/[a-f0-9-]+\/file$/, { timeout: 20000 }),
    page.waitForEvent('download', { timeout: 20000 }),
    askExport(box, { kind: 'purchase', id: target.id, format: 'xlsx', expectedVersion: target.version }, '把采购单 ' + target.number + ' 导出成 Excel'),
  ]);
  const card = page.locator('[data-global-assistant] .export-file-card').last();
  await card.waitFor({ timeout: 15000 });
  const status = await call(page, 'GET', new URL(request.url()).pathname.replace(/^\/api|\/file$/g, ''));
  if (!/\.xlsx$/.test(file.suggestedFilename())) fail('助手导出 Excel，页面下载的却是：' + file.suggestedFilename());
  else if (status.deliveryStatus !== 'completed') fail('助手导出的文件页面下载了，导出记录却不是交付完成：' + JSON.stringify(status).slice(0, 200));
  else ok('助手导出：页面自己下载 ' + file.suggestedFilename() + '、交付完成，消息下面留了文件卡片');
  if ((await purchase(third.id)).businessStatus !== '待订货') fail('不改状态的导出把采购单改了');
  // 文件过期：再下载回 410（服务端那句话），卡片照原话说，不说交付成功
  await page.route('**/api/documents/*/file', (route) =>
    route.fulfill({ status: 410, contentType: 'application/json', body: JSON.stringify({ message: '文件已过期（导出文件只保留 180 天），请重新导出。', code: 'export_expired' }) }),
  );
  await card.getByRole('button', { name: '下载文件' }).click();
  await card.getByText(/已过期/).waitFor({ timeout: 8000 });
  const said = await card.innerText();
  await shot('文件卡片过期');
  await page.unroute('**/api/documents/*/file');
  if (/文件已交付/.test(said)) fail('文件过期了，卡片还说交付成功：' + said);
  else if (!/请重新导出/.test(said)) fail('文件过期时卡片没说要重新导出：' + said);
  else ok('文件过期：卡片说“' + said.split('\n').pop() + '”');
});

await step('助手导出订货单要确认，确认后自动下载再改状态', async () => {
  const target = await purchase(third.id);
  const box = page.locator('[data-global-assistant] .ga-panel textarea').first();
  await askExport(box, { kind: 'purchase', id: target.id, format: 'docx', markOrdered: true, expectedVersion: target.version }, '给采购单 ' + target.number + ' 下订货单');
  const assistant = page.locator('[data-global-assistant]');
  await assistant.getByRole('button', { name: '查看修改内容并确认' }).last().click({ timeout: 15000 });
  const confirm = assistant.locator('.ga-review-actions').getByRole('button', { name: '确认执行' });
  await confirm.waitFor({ timeout: 8000 });
  await shot('导出订货单卡片');
  if ((await purchase(third.id)).businessStatus !== '待订货') fail('没点确认，采购单就变了');
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), confirm.click()]);
  let state = '';
  for (let i = 0; i < 40 && state !== '已订货'; i++) {
    state = (await purchase(third.id)).businessStatus;
    if (state !== '已订货') await page.waitForTimeout(250);
  }
  if (state !== '已订货') fail('确认后下载了 ' + file.suggestedFilename() + '，采购单却没变待到货：' + state);
  else ok('助手导出订货单：确认后页面自己下载 ' + file.suggestedFilename() + '，采购单变待到货');
  await page.keyboard.press('Escape');
});

checkConsole(consoleErrors, /status of (401|409|410)/);
await context.close();
